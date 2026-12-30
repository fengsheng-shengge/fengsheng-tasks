/**
 * /api/health 降级态缓存回归（2026-12-17）
 * 运行: node --test tests/health-degraded-cache.test.mjs
 *
 * 缺陷：safeD1First 吞异常返回兜底值，兜底值看起来和「空数据」一样；
 *      熔断要连续 5 次失败才打开。于是「D1 已经在报错、熔断还没打开」这个窗口里，
 *      /api/health 会返回 status:ok / db:connected，并被共享缓存按 120s 缓存 —— 健康检查撒谎。
 *
 * 本用例只让 lastEvent 那条查询抛错（每次请求只失败 1 次，熔断始终不打开），
 * 断言 call1 / call2 都是 degraded + BYPASS（不进缓存），且第 3 次 DB 恢复后能立刻回到 ok，读到的不是旧缓存。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-health-cache-'));
const workerPath = path.join(tmpDir, 'worker.mjs');
fs.copyFileSync(path.join(ROOT, '_worker.js'), workerPath);
const worker = (await import(pathToFileURL(workerPath).href)).default;

// 只让「最近一条事件」的查询失败：每次 health 请求累计 1 次失败，远达不到熔断阈值（5）
// 2026-12-30：failLastEvent 改成可传错误串 —— 「额度耗尽」与「DB 真坏」现在要报不同的枚举。
function makeEnv({ failLastEvent, failMessage = 'D1_ERROR: internal error while executing statement' }) {
  const stmt = (sql) => ({
    sql,
    bind() { return stmt(sql); },
    async run() { return { success: true, meta: { changes: 0 } }; },
    async first() {
      if (failLastEvent && /ORDER BY ts DESC LIMIT 1/i.test(sql)) {
        throw new Error(failMessage);
      }
      return null;
    },
    async all() { return { results: [] }; },
  });
  return {
    DB: { prepare(sql) { return stmt(sql); }, async batch(list) { return list.map(() => ({ success: true, meta: { changes: 0 } })); } },
    ASSETS: { async fetch() { return new Response('{}', { status: 404 }); } },
  };
}

let ipSeq = 0;
function healthRequest(suffix = '') {
  ipSeq += 1;
  return new Request(`https://fengsheng.tech/api/health${suffix}`, {
    method: 'GET',
    headers: {
      'Origin': 'https://fengsheng.tech',
      'Host': 'fengsheng.tech',
      'CF-Connecting-IP': `198.51.100.${ipSeq % 250}`,
      'User-Agent': 'node-test/1.0',
    },
  });
}

const ctx = { waitUntil() {} };

test('D1 报错但熔断未打开 → /api/health 判降级且不进缓存（call1 / call2）', async () => {
  const broken = makeEnv({ failLastEvent: true });

  const res1 = await worker.fetch(healthRequest(), broken, ctx);
  const text1 = await res1.text();
  const body1 = JSON.parse(text1);
  assert.equal(res1.status, 200);
  assert.equal(body1.status, 'degraded', 'captured D1 异常必须判降级');
  assert.equal(body1.db, 'error');
  assert.equal(body1.db_connected, false);
  assert.equal(body1.error, 'd1_query_failed', '对外只给稳定枚举，不回显内部错误串');
  assert.equal(res1.headers.get('X-Stats-Cache'), 'BYPASS', 'call1 不得写入缓存');
  assert.doesNotMatch(text1, /D1_ERROR|daily row read limit|SELECT/i, '不得回显内部错误串');
  assert.equal(body1.d1_quota_exhausted, false, '非额度类失败不得冒领额度耗尽');

  const res2 = await worker.fetch(healthRequest(), broken, ctx);
  const body2 = await res2.json();
  assert.equal(body2.status, 'degraded', 'call2 不得命中 call1 的缓存');
  assert.equal(body2.db, 'error');
  assert.equal(res2.headers.get('X-Stats-Cache'), 'BYPASS', 'call2 仍不得命中缓存');
});

test('DB 恢复后同一个 isolate 立即返回 ok（证明没有被缓存的旧降级态/旧 ok 态干扰）', async () => {
  const healthy = makeEnv({ failLastEvent: false });
  const res = await worker.fetch(healthRequest(), healthy, ctx);
  const body = await res.json();
  assert.equal(body.status, 'ok');
  assert.equal(body.db, 'connected');
  assert.equal(body.db_connected, true);
});

test('额度耗尽 → 报 d1_quota_exhausted（而不是笼统的 d1_query_failed）', async () => {
  // 2026-12-30 20:00 线上 P1：D1 免费额度 rows read 耗尽，health 只报
  // d1_quota_exhausted:false + error:d1_query_failed，排查直接跑偏。
  const env = makeEnv({
    failLastEvent: true,
    failMessage: "D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue.",
  });
  // 换一个 cache key，避免命中上一个用例写进 isolate memo 的 ok 响应
  const res = await worker.fetch(healthRequest('?case=quota'), env, ctx);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.status, 'degraded');
  assert.equal(body.db, 'quota_exhausted');
  assert.equal(body.d1_quota_exhausted, true, '额度耗尽必须如实标记');
  assert.equal(body.error, 'd1_quota_exhausted');
  assert.equal(body.retry_at, 'next UTC midnight');
  assert.equal(res.headers.get('X-Stats-Cache'), 'BYPASS', '额度态同样不得进缓存');
});

test('cleanup', () => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
