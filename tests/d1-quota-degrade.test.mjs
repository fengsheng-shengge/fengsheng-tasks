/**
 * P0-1（2026-12-20）D1 配额止血回归
 * 运行: node --test tests/d1-quota-degrade.test.mjs
 *
 * 覆盖四件事：
 *   1. /api/event 同一请求内的重复事件只写一行；超上限截断（批量写不放大）
 *   2. D1 额度错误 → 503 + Retry-After，且冷却期内不再打 D1（不放大失败请求）
 *   3. D1 不可用 → /api/stats/summary、/api/stats/pages 返回 200 + degraded（不再 500）
 *   4. 有 KV 快照时优先回快照（200 + stale），预算耗尽时同样不打 D1
 *
 * 零第三方依赖：复制 _worker.js 为 .mjs 后 import，用假 DB / 假 KV / 假 caches。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();
const tmpDir = await mkdtemp(path.join(tmpdir(), 'fs-d1-quota-'));
const workerPath = path.join(tmpDir, 'worker.mjs');
await copyFile(path.join(ROOT, '_worker.js'), workerPath);
const worker = (await import(pathToFileURL(workerPath).href)).default;

// 边缘缓存置空：让每条路径都走「无缓存」分支，便于断言 D1 调用次数。
globalThis.caches = {
  default: {
    match: async () => null,
    put: async () => undefined,
    delete: async () => false,
  },
};

const ORIGIN = 'https://fengsheng.tech';
const ctx = { waitUntil: (p) => Promise.resolve(p).catch(() => {}) };

function makeKV() {
  const map = new Map();
  return {
    _map: map,
    get: async (k) => (map.has(k) ? map.get(k) : null),
    put: async (k, v) => { map.set(k, v); },
    delete: async (k) => { map.delete(k); },
  };
}

// 可编排的假 D1：handler(sql, kind) 返回结果；抛错即模拟 D1 失败。
function makeDb(handler) {
  const calls = [];
  function stmt(sql) {
    const bound = { sql, args: [] };
    const api = {
      bind(...args) { bound.args = args; return api; },
      async first() { calls.push({ sql, kind: 'first', args: bound.args }); return handler(sql, 'first', bound.args); },
      async all() { calls.push({ sql, kind: 'all', args: bound.args }); return handler(sql, 'all', bound.args); },
      async run() { calls.push({ sql, kind: 'run', args: bound.args }); return handler(sql, 'run', bound.args); },
    };
    return api;
  }
  return {
    calls,
    prepare(sql) { return stmt(sql); },
    async batch(stmts) {
      calls.push({ sql: 'BATCH', kind: 'batch', size: stmts.length });
      return handler('BATCH', 'batch', stmts);
    },
  };
}

const quotaError = () => { throw new Error("D1_ERROR: D1 free tier daily row read limit of 5000000 rows read reached"); };

function req(pathName, init) {
  return new Request(ORIGIN + pathName, {
    headers: {
      Origin: ORIGIN,
      Host: 'fengsheng.tech',
      'Content-Type': 'application/json',
      'User-Agent': 'node-test',
    },
    ...(init || {}),
  });
}

test('1) /api/event：同请求重复事件只写一行，超上限截断', async () => {
  const db = makeDb((sql, kind, args) => {
    if (kind === 'batch') return args.map(() => ({ meta: { changes: 1 } }));
    return null;
  });
  const env = { DB: db, FEEDBACK_KV: makeKV() };
  const mk = (ts) => ({ uid: 'u-test-1', type: 'pageview', page: '/home', product: 'home', ts, data: {} });
  const duplicates = [mk(1790000000001), mk(1790000000001), mk(1790000000001)];

  const res = await worker.fetch(req('/api/event', { method: 'POST', body: JSON.stringify(duplicates) }), env, ctx);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.stored, 1, '三条同指纹事件只应写 1 行');
  assert.equal(body.batch_duplicates, 2, '另外两条应在批内去重');
  const insertBatch = db.calls.find((c) => c.kind === 'batch' && c.size > 0);
  assert.equal(insertBatch.size, 1, 'events 批量写只应有 1 条语句');

  // 60 条不同事件 → 服务端上限 50，截断 10 条
  const many = [];
  for (let i = 0; i < 60; i += 1) many.push(mk(1790000100000 + i));
  const res2 = await worker.fetch(req('/api/event', { method: 'POST', body: JSON.stringify(many) }), env, ctx);
  const body2 = await res2.json();
  assert.equal(res2.status, 200);
  assert.equal(body2.truncated, 10, '超上限部分应被截断并如实回报');
});

test('2) /api/event：D1 额度错误 → 503 + Retry-After，冷却期内不再打 D1', async () => {
  const db = makeDb(() => quotaError());
  const env = { DB: db, FEEDBACK_KV: makeKV() };
  const evt = { uid: 'u-test-2', type: 'pageview', page: '/home', product: 'home', ts: 1790000200000, data: {} };

  const res = await worker.fetch(req('/api/event', { method: 'POST', body: JSON.stringify([evt]) }), env, ctx);
  assert.equal(res.status, 503, '额度错误必须 503');
  assert.ok(Number(res.headers.get('Retry-After')) > 0, '503 必须带可执行的 Retry-After');
  const callsAfterFirst = db.calls.length;

  // 冷却期内第二次：直接 503，不再碰 D1
  const evt2 = { ...evt, ts: evt.ts + 1 };
  const res2 = await worker.fetch(req('/api/event', { method: 'POST', body: JSON.stringify([evt2]) }), env, ctx);
  assert.equal(res2.status, 503);
  assert.equal(db.calls.length, callsAfterFirst, '冷却期内不得再发起 D1 调用');
});

test('3) D1 不可用：stats/summary 与 stats/pages 返回 200 + degraded，不再 500', async () => {
  const db = makeDb(() => quotaError());
  const env = { DB: db, FEEDBACK_KV: makeKV() };

  const r1 = await worker.fetch(req('/api/stats/summary'), env, ctx);
  const b1 = await r1.json();
  assert.equal(r1.status, 200, '/api/stats/summary 不得 500');
  assert.equal(b1.degraded, true);
  assert.equal(b1.error, 'd1_unavailable', '对外只给稳定枚举，不回显 D1 内部错误串');
  assert.equal(b1.total_users, null, '降级时不能把读数伪装成 0');

  const r2 = await worker.fetch(req('/api/stats/pages?days=7'), env, ctx);
  const b2 = await r2.json();
  assert.equal(r2.status, 200, '/api/stats/pages 不得 500（12-19 实测为 500）');
  assert.equal(b2.degraded, true);
  assert.deepEqual(b2.pages, []);
});

test('4) 有 KV 快照时回快照（200 + stale），预算耗尽时也不打 D1', async () => {
  const kv = makeKV();
  // 预置一份「最近一次成功」快照
  kv._map.set(
    'stats_last_good:/api/stats/summary?probe=snapshot',
    JSON.stringify({ total_users: 42, total_pageviews: 420, total_feedback: 3, per_product: [], updated: '2026-12-19' }),
  );
  const db = makeDb(() => quotaError());
  const env = { DB: db, FEEDBACK_KV: kv };

  const res = await worker.fetch(req('/api/stats/summary?probe=snapshot'), env, ctx);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.total_users, 42, '快照读数必须保留（不写成 0）');
  assert.equal(body.stale, true);
  assert.equal(body.degraded_reason, 'd1_unavailable');
  assert.equal(res.headers.get('X-Stats-Cache'), 'SNAPSHOT');

  // 预算耗尽：预扣直接失败 → 不碰 D1
  const today = new Date().toISOString().slice(0, 10);
  kv._map.set('d1_row_budget_utc_day', JSON.stringify({ day: today, used: 4_000_001 }));
  const dbCallsBefore = db.calls.length;
  const res2 = await worker.fetch(req('/api/stats/summary?probe=snapshot'), env, ctx);
  const body2 = await res2.json();
  assert.equal(res2.status, 200);
  assert.equal(body2.degraded_reason, 'd1_daily_row_budget_exhausted');
  assert.equal(db.calls.length, dbCallsBefore, '预算耗尽后不得再打 D1');
});
