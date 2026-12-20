/**
 * P0-1「D1 读放大与降级」四项止血回归（2026-12-20）
 * 运行: node --test tests/d1-stop-bleeding.test.mjs
 *
 * 覆盖：
 *   1. /api/health 与 /mentor-api/health 合并成一份缓存 + KV 探针频率闸门；
 *      D1 真异常如实返回 degraded（且不回显内部错误串）。
 *   2. /api/stats/* ：噪声缓存参数不再各建一份缓存；D1 出错时回「上一次成功快照」
 *      （标 degraded:true + snapshot_age_s），summary 不再用 200+全 0 表达失败。
 *   3. /api/event ：数组批量落库的写放大显著低于逐条发送；
 *      429 / 503 + Retry-After 语义不变（由既有 event-status / rate-limit 套件把守）。
 *   4. 每日 rollup 降频为每周 + 保留 workflow_dispatch 按需触发。
 *
 * D1 用 tests/support/d1-rowcount.mjs（真 SQLite 执行 + rows_read/rows_written 计数），
 * 不是「接口自报」也不是估算：同样的请求样本、同样的数据集，改前/改后的差值是实测量。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, copyFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createCountingD1, createCacheStubs } from './support/d1-rowcount.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const tmp = await mkdtemp(path.join(tmpdir(), 'fs-p01-'));
const workerPath = path.join(tmp, 'worker.mjs');
await copyFile(path.join(ROOT, '_worker.js'), workerPath);

let seq = 0;
async function newIsolate() {
  seq += 1;
  return (await import(pathToFileURL(workerPath).href + `?iso=${seq}`)).default;
}

const MIGRATIONS = ['001_create_events.sql', '004_create_stats_rollup.sql',
  '007_add_events_query_indexes.sql', '010_add_events_dedupe_unique_index.sql'];
let schema = null;
async function buildDb(events = []) {
  if (!schema) {
    schema = [];
    for (const f of MIGRATIONS) schema.push(await readFile(path.join(ROOT, 'migrations', f), 'utf8'));
  }
  const counting = createCountingD1({ schemaSql: schema, events });
  return counting;
}
async function buildDbWithRollup(events = []) {
  const counting = await buildDb(events);
  counting.execScript(await readFile(path.join(ROOT, 'migrations', '005_rebuild_stats_rollup.sql'), 'utf8'));
  return counting;
}

function seedRows(n) {
  const products = ['home', 'knowledge', 'workspace'];
  const ts0 = Date.UTC(2026, 11, 19, 6, 0, 0);
  return Array.from({ length: n }, (_, i) => ({
    uid: `s${i % 60}`, event_type: i % 3 === 0 ? 'scroll_depth' : 'pageview',
    page: `/${products[i % 3]}/`, product: products[i % 3], source: '{}', data: '{}',
    ts: ts0 - i * 60_000, created_at: Math.floor((ts0 - i * 60_000) / 1000),
  }));
}

const ctx = { waitUntil: (p) => { if (p && p.catch) p.catch(() => {}); }, passThroughOnException() {} };
const ASSETS = { fetch: async () => new Response('not found', { status: 404 }) };

function request(pathname, { method = 'GET', body, ip = '198.51.100.7' } = {}) {
  return new Request(`https://fengsheng.tech${pathname}`, {
    method,
    headers: {
      Host: 'fengsheng.tech',
      Origin: 'https://fengsheng.tech',
      'CF-Connecting-IP': ip,
      'User-Agent': 'Mozilla/5.0 (compatible; p01-test)',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body } : {}),
  });
}

function installCaches(edgeEnabled = true) {
  const stubs = createCacheStubs();
  if (!edgeEnabled) {
    stubs.caches.default.match = async () => undefined;
    stubs.caches.default.put = async () => undefined;
  }
  globalThis.caches = stubs.caches;
  return stubs;
}

// 统计「真的打到 D1 的健康探针次数」：只有 lastEvent 那条查询是探针独有的
function probeCounter(counting) {
  let probes = 0;
  const db = {
    prepare(sql) {
      if (/ORDER BY ts DESC LIMIT 1/i.test(sql)) probes += 1;
      return counting.DB.prepare(sql);
    },
    batch: (list) => counting.DB.batch(list),
  };
  return { db, probes: () => probes };
}

// ---------------------------------------------------------------- 1. health
test('health：/api/health 与 /mentor-api/health 共用一份缓存（同一份数据只探 1 次）', async () => {
  const stubs = installCaches(true);
  const counting = await buildDbWithRollup(seedRows(300));
  const counter = probeCounter(counting);
  const env = { DB: counter.db, FEEDBACK_KV: stubs.KV, ASSETS };

  const a = await newIsolate();
  const b = await newIsolate();
  const r1 = await a.fetch(request('/api/health', { ip: '198.51.100.31' }), env, ctx);
  const r2 = await b.fetch(request('/mentor-api/health', { ip: '198.51.100.32' }), env, ctx);

  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal((await r1.json()).status, 'ok');
  assert.equal((await r2.json()).status, 'ok');
  assert.equal(counter.probes(), 1, '两条健康路由必须共用一次探针，实际 ' + counter.probes() + ' 次');
});

test('health：边缘缓存不可用时由 KV 频率闸门兜住，10 次请求只探 1 次 D1', async () => {
  const stubs = installCaches(false); // 模拟边缘缓存未命中 / 被逐出
  const counting = await buildDbWithRollup(seedRows(300));
  const counter = probeCounter(counting);
  const env = { DB: counter.db, FEEDBACK_KV: stubs.KV, ASSETS };

  const cachesSeen = [];
  for (let i = 0; i < 10; i += 1) {
    const w = await newIsolate();
    const res = await w.fetch(request('/api/health', { ip: `198.51.100.${100 + i}` }), env, ctx);
    assert.equal(res.status, 200);
    cachesSeen.push(res.headers.get('X-Stats-Cache'));
  }

  assert.equal(counter.probes(), 1, '60s 闸门内最多 1 次探针，实际 ' + counter.probes() + ' 次');
  assert.equal(cachesSeen[0], 'MISS');
  assert.deepEqual(cachesSeen.slice(1), Array(9).fill('COALESCED'), '后续请求应标注 COALESCED');
});

test('health：D1 真异常 → 如实 degraded，不吞成 ok，也不回显内部错误串', async () => {
  installCaches(false);
  const w = await newIsolate();
  const throwing = {
    prepare() { throw new Error("D1_ERROR: Exceeded D1's free tier daily row read limit (SELECT * FROM events)"); },
    async batch() { throw new Error('D1_ERROR: daily row read limit'); },
  };
  const res = await w.fetch(request('/api/health', { ip: '198.51.100.41' }), { DB: throwing, ASSETS }, ctx);
  const text = await res.text();
  const body = JSON.parse(text);

  assert.equal(res.status, 200, '健康检查用 200 + degraded 表达降级，不用 5xx 打断监控');
  assert.equal(body.status, 'degraded');
  assert.equal(body.db_connected, false);
  assert.equal(body.error, 'd1_query_failed', '对外只给稳定枚举');
  assert.doesNotMatch(text, /D1_ERROR|daily row read limit|SELECT/i, '不得回显内部错误串');
});

// ---------------------------------------------------------------- 2. stats
test('stats：?_=时间戳 这类噪声参数不再各建一份缓存（避免被缓存击穿直打 D1）', async () => {
  const stubs = installCaches(true);
  const counting = await buildDbWithRollup(seedRows(400));
  const env = { DB: counting.DB, FEEDBACK_KV: stubs.KV, ASSETS };

  const w1 = await newIsolate();
  const first = await w1.fetch(request('/api/stats/summary?_=1700000001', { ip: '198.51.100.51' }), env, ctx);
  assert.equal(first.status, 200);
  const readsAfterFirst = counting.snapshot().rows_read;
  assert.ok(readsAfterFirst > 0, '首次请求应真的读库');

  const w2 = await newIsolate();
  const second = await w2.fetch(request('/api/stats/summary?_=1700000002', { ip: '198.51.100.52' }), env, ctx);
  assert.equal(second.status, 200);
  assert.equal(counting.snapshot().rows_read, readsAfterFirst, '第二次请求不应再读 D1');
  assert.equal(second.headers.get('X-Stats-Cache'), 'HIT');
});

test('stats：D1 出错时回上一次成功快照（明确标 degraded，不是 200+全 0）', async () => {
  const stubs = installCaches(false); // 边缘缓存不可用，只能靠 KV 快照
  const counting = await buildDbWithRollup(seedRows(400));
  const env = { DB: counting.DB, FEEDBACK_KV: stubs.KV, ASSETS };

  const w1 = await newIsolate();
  const ok = await w1.fetch(request('/api/stats/summary', { ip: '198.51.100.61' }), env, ctx);
  const okBody = await ok.json();
  assert.equal(ok.status, 200);
  assert.ok(okBody.total_users > 0, '首次应拿到真实读数');

  const throwing = {
    prepare() { throw new Error("D1_ERROR: Exceeded D1's free tier daily row read limit"); },
    async batch() { throw new Error('D1_ERROR: daily row read limit'); },
  };
  const w2 = await newIsolate();
  const degraded = await w2.fetch(
    request('/api/stats/summary', { ip: '198.51.100.62' }),
    { DB: throwing, FEEDBACK_KV: stubs.KV, ASSETS }, ctx
  );
  const body = await degraded.json();

  assert.equal(degraded.status, 200, '有快照时返回 200 + degraded，而不是 500');
  assert.equal(degraded.headers.get('X-Stats-Cache'), 'SNAPSHOT');
  assert.equal(body.degraded, true);
  assert.equal(body.source, 'snapshot');
  assert.equal(typeof body.snapshot_age_s, 'number');
  assert.equal(body.total_users, okBody.total_users, '快照内容应是上一次成功读数');
  assert.equal(body.error, undefined, '不得把内部错误串带进快照响应');
  assert.equal(degraded.headers.get('Cache-Control'), 'no-cache, no-store, must-revalidate');
});

test('stats：没有快照时保持原错误语义（pages 500 / sources 503），不放宽断言', async () => {
  installCaches(false);
  const w = await newIsolate();
  const throwing = {
    prepare() { throw new Error('D1_ERROR: daily row read limit'); },
    async batch() { throw new Error('D1_ERROR: daily row read limit'); },
  };
  const env = { DB: throwing, ASSETS };
  const pages = await w.fetch(request('/api/stats/pages?days=7', { ip: '198.51.100.71' }), env, ctx);
  assert.equal(pages.status, 500, '无快照可回时 pages 仍是 500');

  installCaches(false);
  const w2 = await newIsolate();
  const sources = await w2.fetch(request('/api/stats/sources?days=30', { ip: '198.51.100.72' }), env, ctx);
  assert.equal(sources.status, 503, '无快照可回时 sources 仍是 503');
  const sBody = await sources.json();
  assert.equal(sBody.available, false);
});

test('stats：summary 读库失败不再伪装成「今天没流量」（0 → null + degraded）', async () => {
  installCaches(false);
  const w = await newIsolate();
  const throwing = {
    prepare() { throw new Error('D1_ERROR: daily row read limit'); },
    async batch() { throw new Error('D1_ERROR: daily row read limit'); },
  };
  const res = await w.fetch(request('/api/stats/summary', { ip: '198.51.100.81' }), { DB: throwing, ASSETS }, ctx);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.total_users, null, '读不到必须是 null，不能是 0');
  assert.equal(body.total_pageviews, null);
  assert.equal(body.degraded, true);
  assert.equal(body.source, 'db_error');
});

// ---------------------------------------------------------------- 3. event
function pageLoadEvents(baseTs) {
  return [
    { type: 'pageview', uid: 'u-batch-1', page: '/knowledge/', product: 'knowledge', ts: baseTs },
    { type: 'scroll_depth', uid: 'u-batch-1', page: '/knowledge/', product: 'knowledge', ts: baseTs + 700, data: { depth: 50 } },
    { type: 'scroll_depth', uid: 'u-batch-1', page: '/knowledge/', product: 'knowledge', ts: baseTs + 1400, data: { depth: 100 } },
    { type: 'click', uid: 'u-batch-1', page: '/knowledge/', product: 'knowledge', ts: baseTs + 2100, data: { target: 'cta' } },
    { type: 'click', uid: 'u-batch-1', page: '/knowledge/', product: 'knowledge', ts: baseTs + 2800, data: { target: 'footer' } },
  ];
}

test('event：同一页面 5 个事件批量落库，写放大明显低于逐条发送', async () => {
  installCaches(false);
  const events = pageLoadEvents(Date.now());

  // A. 逐条发送（旧客户端行为）
  const single = await buildDbWithRollup([]);
  const wA = await newIsolate();
  const singleStart = { ...single.counters };
  for (const e of events) {
    const res = await wA.fetch(
      request('/api/event', { method: 'POST', body: JSON.stringify(e), ip: '198.51.100.91' }),
      { DB: single.DB, ASSETS }, ctx
    );
    assert.equal(res.status, 200);
  }
  const singleWrites = single.counters.rows_written - singleStart.rows_written;

  // B. 一次数组 POST（新 tracker 行为）
  const batched = await buildDbWithRollup([]);
  const wB = await newIsolate();
  const batchedStart = { ...batched.counters };
  const res = await wB.fetch(
    request('/api/event', { method: 'POST', body: JSON.stringify(events), ip: '198.51.100.92' }),
    { DB: batched.DB, ASSETS }, ctx
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.stored, 5, '批量写入应全部落库');
  const batchedWrites = batched.counters.rows_written - batchedStart.rows_written;

  assert.ok(
    batchedWrites < singleWrites,
    `批量写 ${batchedWrites} 行应少于逐条 ${singleWrites} 行`
  );
  assert.ok(
    batchedWrites <= Math.ceil(singleWrites * 0.85),
    `批量应至少省 15% 写放大，实际 ${batchedWrites} vs ${singleWrites}`
  );
});

test('event：批量里含非法事件时整条丢弃，不影响同批合法事件落库', async () => {
  installCaches(false);
  const counting = await buildDbWithRollup([]);
  const w = await newIsolate();
  const res = await w.fetch(
    request('/api/event', {
      method: 'POST',
      ip: '198.51.100.95',
      body: JSON.stringify([
        { type: 'pageview', uid: 'u-ok', page: '/knowledge/', ts: 1800000000000 },
        { type: 'pageview', uid: 'bad uid with spaces', page: '/knowledge/', ts: 1800000000001 },
      ]),
    }),
    { DB: counting.DB, ASSETS }, ctx
  );
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.stored, 1);
  assert.equal(body.skipped, 1);
});

// ---------------------------------------------------------------- 4. rollup
test('rollup：定时任务降为每周一次，且保留 workflow_dispatch 按需触发', async () => {
  const yml = await readFile(path.join(ROOT, '.github', 'workflows', 'd1-stats-rollup.yml'), 'utf8');
  const cron = yml.match(/cron:\s*"([^"]+)"/);
  assert.ok(cron, '应保留一个定时表达式');
  const parts = cron[1].trim().split(/\s+/);
  assert.equal(parts.length, 5, 'cron 应是 5 段：' + cron[1]);
  const [min, hour, , , dow] = parts;
  assert.match(min, /^\d+$/, '分钟应固定，避免整点叠加');
  assert.match(hour, /^\d+$/, '小时应固定');
  assert.equal(dow, '0', '应只在每周日跑（原来是每天 *）');
  assert.match(yml, /workflow_dispatch:/, '必须保留按需手动触发');
});
