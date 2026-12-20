#!/usr/bin/env node
/**
 * P0-1 读/写放大实测：把同一批请求样本打到指定 _worker.js 上，输出每样本的
 * rows_read / rows_written（本地 SQLite 实执行计数，口径见 tests/support/d1-rowcount.mjs）。
 *
 * 关键建模：
 *   · 用「worker 实例池」模拟多个 isolate（每次 import 带不同 query 参数 = 独立模块状态），
 *     caches.default 与 KV 是共享的 —— 与生产一致。
 *   · 可关闭边缘缓存（--no-edge-cache）模拟缓存未命中/被逐出，这正是 KV 频率闸门要兜的场景。
 *
 * 用法：
 *   node scripts/measure_d1_rows.mjs --worker _worker.js --label after
 *   node scripts/measure_d1_rows.mjs --worker /tmp/base/_worker.js --label before --no-edge-cache
 */
import { readFile, copyFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createCountingD1, createCacheStubs } from '../tests/support/d1-rowcount.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
// Worker 内部 console.* 会污染 stdout 的 JSON —— 实测期间静音，摘要统一走 process.stderr.write
const realConsole = { log: console.log, warn: console.warn, error: console.error };
console.log = () => {};
console.warn = () => {};
console.error = () => {};
const argv = process.argv.slice(2);
function arg(name, fallback) {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
}
const workerArg = arg('worker', path.join(ROOT, '_worker.js'));
const label = arg('label', 'worker');
const SEED_EVENTS = Number(arg('events', '25000'));
const EDGE_CACHE = !argv.includes('--no-edge-cache');

// ---------- 数据集：45 天、2.4 万事件 ----------
function seedRows(n) {
  const products = ['home', 'knowledge', 'workspace', 'entry', 'reports', 'mini-program'];
  const types = ['pageview', 'pageview', 'pageview', 'pageview', 'scroll_depth', 'scroll_depth',
    'click', 'chat', 'reply_submit'];
  const nowMs = Date.UTC(2026, 11, 19, 12, 0, 0);
  const rows = [];
  for (let i = 0; i < n; i += 1) {
    const ts = nowMs - Math.floor((i / n) * 45 * 86400_000);
    rows.push({
      uid: `u${i % 2400}`,
      event_type: types[i % types.length],
      page: `/${products[i % products.length]}/`,
      product: products[i % products.length],
      referrer: i % 7 === 0 ? 'https://www.baidu.com/s?wd=x' : '',
      source: '{}',
      data: types[i % types.length] === 'scroll_depth' ? '{"depth":75}' : '{}',
      ts,
      created_at: Math.floor(ts / 1000),
    });
  }
  return rows;
}

const MIGRATIONS = ['001_create_events.sql', '004_create_stats_rollup.sql',
  '007_add_events_query_indexes.sql', '010_add_events_dedupe_unique_index.sql'];

let schemaSqlCache = null;
async function schemaSql() {
  if (schemaSqlCache) return schemaSqlCache;
  schemaSqlCache = [];
  for (const f of MIGRATIONS) schemaSqlCache.push(await readFile(path.join(ROOT, 'migrations', f), 'utf8'));
  return schemaSqlCache;
}

async function buildDb() {
  const counting = createCountingD1({ schemaSql: await schemaSql(), events: seedRows(SEED_EVENTS) });
  const rebuild = await readFile(path.join(ROOT, 'migrations', '005_rebuild_stats_rollup.sql'), 'utf8');
  counting.execScript(rebuild); // 物化层回填，统计接口切到物化路径（= 线上现状）
  return counting;
}

// ---------- Worker 实例池（模拟多 isolate） ----------
const tmp = await mkdtemp(path.join(tmpdir(), 'p01-measure-'));
const workerPath = path.join(tmp, 'worker.mjs');
await copyFile(workerArg, workerPath);

let POOL = [];
let poolCursor = 0;
let instanceSeq = 0;
async function loadPool(size = 12) {
  POOL = [];
  for (let i = 0; i < size; i += 1) {
    // 每次用全新 query 参数 → ESM 视为新模块，等价于一个全新 isolate
    instanceSeq += 1;
    POOL.push((await import(pathToFileURL(workerPath).href + `?i=${instanceSeq}`)).default);
  }
}
function nextWorker() {
  const w = POOL[poolCursor % POOL.length];
  poolCursor += 1;
  return w;
}

let stubs = null;
function installStubs() {
  stubs = createCacheStubs();
  if (!EDGE_CACHE) {
    stubs.caches.default.match = async () => undefined;
    stubs.caches.default.put = async () => undefined;
  }
  globalThis.caches = stubs.caches;
  return stubs;
}

const ctx = { waitUntil: (p) => { if (p && p.catch) p.catch(() => {}); }, passThroughOnException() {} };
const ASSETS = { fetch: async () => new Response('not found', { status: 404 }) };

function makeEnv(counting, withKV = true) {
  return { DB: counting.DB, ...(withKV ? { FEEDBACK_KV: stubs.KV } : {}), ASSETS };
}

let ipSeq = 0;
function req(pathname, { method = 'GET', body, ip } = {}) {
  ipSeq += 1;
  return new Request(`https://fengsheng.tech${pathname}`, {
    method,
    headers: {
      Host: 'fengsheng.tech',
      Origin: 'https://fengsheng.tech',
      'CF-Connecting-IP': ip || `203.0.113.${ipSeq % 250}`,
      'User-Agent': 'Mozilla/5.0 (compatible; p01-measure)',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body } : {}),
  });
}

function headersOf(res) {
  return {
    'X-Stats-Cache': res.headers.get('X-Stats-Cache'),
    'X-Health-Source': res.headers.get('X-Health-Source'),
    'X-D1-Budget-Used': res.headers.get('X-D1-Budget-Used'),
    'Retry-After': res.headers.get('Retry-After'),
    'Cache-Control': res.headers.get('Cache-Control'),
  };
}

async function hit(worker, counting, pathname, opts) {
  counting.reset();
  const res = await worker.fetch(req(pathname, opts), makeEnv(counting), ctx);
  const text = await res.text();
  const snap = counting.snapshot();
  return {
    path: pathname, status: res.status,
    rows_read: snap.rows_read, rows_written: snap.rows_written, statements: snap.statements,
    headers: headersOf(res),
    body: text.length > 800 ? text.slice(0, 800) + '…' : text,
  };
}

async function sample(name, count, pathname, opts = {}) {
  installStubs();
  await loadPool();
  const counting = await buildDb();
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const p = typeof pathname === 'function' ? pathname(i) : pathname;
    out.push(await hit(nextWorker(), counting, p, { ...opts, ip: opts.ip || `198.51.100.${(i % 200) + 10}` }));
  }
  return {
    name, count, requests: out,
    total_rows_read: out.reduce((a, b) => a + b.rows_read, 0),
    total_rows_written: out.reduce((a, b) => a + b.rows_written, 0),
    total_statements: out.reduce((a, b) => a + b.statements, 0),
    d1_probes: out.filter(r => r.rows_read > 0).length,
  };
}

function pageLoadEvents(baseTs) {
  return [
    { type: 'pageview', uid: 'u-page-1', page: '/knowledge/', product: 'knowledge', ts: baseTs },
    { type: 'scroll_depth', uid: 'u-page-1', page: '/knowledge/', product: 'knowledge', ts: baseTs + 800, data: { depth: 50 } },
    { type: 'scroll_depth', uid: 'u-page-1', page: '/knowledge/', product: 'knowledge', ts: baseTs + 1600, data: { depth: 100 } },
    { type: 'click', uid: 'u-page-1', page: '/knowledge/', product: 'knowledge', ts: baseTs + 2400, data: { target: 'cta' } },
    { type: 'click', uid: 'u-page-1', page: '/knowledge/', product: 'knowledge', ts: baseTs + 3200, data: { target: 'footer' } },
  ];
}

async function eventBatched() {
  installStubs();
  await loadPool(1);
  const counting = await buildDb();
  const events = pageLoadEvents(Date.now());
  counting.reset();
  const res = await nextWorker().fetch(
    req('/api/event', { method: 'POST', body: JSON.stringify(events), ip: '198.51.100.201' }),
    makeEnv(counting), ctx
  );
  const text = await res.text();
  const snap = counting.snapshot();
  return {
    name: 'event_page_load_1req', requests: [{ path: '/api/event', method: 'POST', status: res.status, ...snap, body: text }],
    events: events.length, total_rows_read: snap.rows_read, total_rows_written: snap.rows_written,
    total_statements: snap.statements, d1_probes: 1,
  };
}

async function eventSingles() {
  installStubs();
  await loadPool(1);
  const counting = await buildDb();
  const events = pageLoadEvents(Date.now());
  const rows = [];
  for (const e of events) {
    counting.reset();
    const res = await nextWorker().fetch(
      req('/api/event', { method: 'POST', body: JSON.stringify(e), ip: '198.51.100.202' }),
      makeEnv(counting), ctx
    );
    await res.text();
    rows.push(counting.snapshot());
  }
  return {
    name: 'event_page_load_5req', requests: rows.map(r => ({ ...r })), events: events.length,
    total_rows_read: rows.reduce((a, b) => a + b.rows_read, 0),
    total_rows_written: rows.reduce((a, b) => a + b.rows_written, 0),
    total_statements: rows.reduce((a, b) => a + b.statements, 0),
    d1_probes: rows.length,
  };
}

// ---------- 降级样本：D1 报额度错误（独立实例，不受前序缓存污染） ----------
async function degradedSample(name, pathname, withKV) {
  installStubs();
  await loadPool(1);
  const counting = createCountingD1({ schemaSql: [], events: [] });
  const throwing = {
    prepare() {
      throw new Error("D1_ERROR: Exceeded D1's free tier daily row read limit while running SELECT * FROM events");
    },
    async batch() {
      throw new Error("D1_ERROR: Exceeded D1's free tier daily row read limit");
    },
  };
  const env = { DB: throwing, ...(withKV ? { FEEDBACK_KV: stubs.KV } : {}), ASSETS };
  const res = await nextWorker().fetch(req(pathname, { ip: '198.51.100.222' }), env, ctx);
  const text = await res.text();
  void counting;
  return {
    name, path: pathname, status: res.status, headers: headersOf(res), body: text,
  };
}

// ---------- rollup 自吃行数（Python + 真 SQLite 逐语句实测） ----------
async function rollupSample() {
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync('python3', [
    path.join(ROOT, 'scripts', 'measure_rollup_rows.py'), String(SEED_EVENTS), '--json',
  ], { encoding: 'utf8' });
  const r = JSON.parse(out);
  return {
    name: 'rollup_rebuild_and_verify',
    events_rows: r.events_rows, events_indexes: r.events_indexes,
    events_scans: r.rebuild.events_scans + r.verify.events_scans,
    rebuild: r.rebuild, verify: r.verify,
    total_rows_read: r.per_run_rows_read, total_rows_written: r.per_run_rows_written,
  };
}

// ---------- 先成功（写快照）→ 再让 D1 报错（边缘缓存也失效）→ 看兜底实际返回 ----------
async function snapshotFailoverSample(name, pathname) {
  installStubs();
  await loadPool(2);
  const counting = await buildDb();
  const okRes = await nextWorker().fetch(req(pathname, { ip: '198.51.100.231' }), makeEnv(counting), ctx);
  const okBody = await okRes.text();
  // 模拟边缘缓存被逐出：剩下只能靠 KV 快照
  stubs.caches.default.match = async () => undefined;
  stubs.caches.default.put = async () => undefined;
  const throwing = {
    prepare() {
      throw new Error("D1_ERROR: Exceeded D1's free tier daily row read limit while running SELECT * FROM events");
    },
    async batch() { throw new Error("D1_ERROR: Exceeded D1's free tier daily row read limit"); },
  };
  const failRes = await nextWorker().fetch(
    req(pathname, { ip: '198.51.100.232' }),
    { DB: throwing, FEEDBACK_KV: stubs.KV, ASSETS }, ctx
  );
  const failBody = await failRes.text();
  return {
    name, path: pathname,
    success: { status: okRes.status, headers: headersOf(okRes), body: okBody.length > 500 ? okBody.slice(0, 500) + '…' : okBody },
    failure: { status: failRes.status, headers: headersOf(failRes), body: failBody },
  };
}

const result = {
  label, worker: workerArg, seeded_events: SEED_EVENTS, edge_cache: EDGE_CACHE,
  index_count_events: (await buildDb()).indexCount('events'),
  samples: [],
};

result.samples.push(await sample('health_10', 10, '/api/health', { ip: '198.51.100.10' }));
result.samples.push(await sample('mentor_health_10', 10, '/mentor-api/health', { ip: '198.51.100.11' }));
result.samples.push(await sample('health_both_20', 20, (i) => (i % 2 ? '/mentor-api/health' : '/api/health'), { ip: '198.51.100.12' }));
result.samples.push(await sample('summary_probe_5', 5, (i) => `/api/stats/summary?_=17000000${i}`, { ip: '198.51.100.13' }));
result.samples.push(await sample('pages_days7_probe_3', 3, (i) => `/api/stats/pages?days=7&_=1700000${i}`, { ip: '198.51.100.14' }));
result.samples.push(await eventSingles());
result.samples.push(await eventBatched());

result.degraded = [];
result.degraded.push(await degradedSample('health_degraded_kv', '/api/health', true));
result.degraded.push(await degradedSample('health_degraded_nokv', '/api/health', false));
result.degraded.push(await degradedSample('mentor_health_degraded', '/mentor-api/health', true));
result.degraded.push(await degradedSample('summary_degraded', '/api/stats/summary', true));
result.degraded.push(await degradedSample('pages_degraded', '/api/stats/pages?days=7', true));
result.degraded.push(await degradedSample('sources_degraded', '/api/stats/sources?days=30', true));
result.failover = [];
result.failover.push(await snapshotFailoverSample('summary_failover', '/api/stats/summary'));
result.failover.push(await snapshotFailoverSample('pages_failover', '/api/stats/pages?days=7'));
result.failover.push(await snapshotFailoverSample('sources_failover', '/api/stats/sources?days=30'));
result.rollup = await rollupSample();

const p = (s) => process.stderr.write(s + '\n');
p(`\n=== ${label} (edge_cache=${EDGE_CACHE}) ===  events rows=${SEED_EVENTS} indexes=${result.index_count_events}`);
for (const s of result.samples) {
  const per = s.requests.map(r => `${r.rows_read}r/${r.rows_written}w`).join(' ');
  p(`${s.name.padEnd(24)} probes=${String(s.d1_probes).padStart(2)} read=${String(s.total_rows_read).padStart(7)} write=${String(s.total_rows_written).padStart(5)} stmt=${String(s.total_statements).padStart(3)}  [${per}]`);
}
for (const d of result.degraded) {
  p(`degraded ${d.path.padEnd(26)} HTTP ${d.status} X-Stats-Cache=${d.headers['X-Stats-Cache']} X-Health-Source=${d.headers['X-Health-Source']} Retry-After=${d.headers['Retry-After']}`);
  p(`         body: ${d.body.slice(0, 320)}`);
}
for (const f of result.failover || []) {
  p(`failover ${f.path.padEnd(26)} 成功 HTTP ${f.success.status} -> 失败 HTTP ${f.failure.status} X-Stats-Cache=${f.failure.headers['X-Stats-Cache']}`);
  p(`         body: ${f.failure.body.slice(0, 400)}`);
}
p(`rollup 005+006: read=${result.rollup.total_rows_read} write=${result.rollup.total_rows_written} events_scans=${result.rollup.events_scans}`);

process.stdout.write(JSON.stringify(result, null, 2) + '\n');
