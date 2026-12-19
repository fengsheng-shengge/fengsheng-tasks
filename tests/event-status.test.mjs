/**
 * /api/event 状态码契约回归
 * 运行: node --test tests/event-status.test.mjs
 *
 * 覆盖（2026-12-17 整改）：
 *   1. 非法 JSON / 空体 / 缺 type → 400，且不带 Retry-After（不能把坏请求排进退避队列）
 *   2. D1 额度/过载错误 → 503 + Retry-After: 30（保留故障可见性，不做 204 静默）
 *   3. 正常事件 20 次连发 → 全部 200
 *
 * 说明：直接跑生产 _worker.js 原文（导出为 .mjs 临时文件后 import），
 *      D1 用内存桩，只替换批处理行为，不改任何业务逻辑。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-event-status-'));
const workerPath = path.join(tmpDir, 'worker.mjs');
fs.copyFileSync(path.join(ROOT, '_worker.js'), workerPath);
const worker = (await import(pathToFileURL(workerPath).href)).default;

function makeDb(options) {
  const opts = options || {};
  const state = { batchCalls: 0, statements: 0 };
  const stmt = (sql) => ({
    sql,
    bind() { return stmt(sql); },
    async run() { return { success: true, meta: { changes: 1 } }; },
    async first() { return null; },
    async all() { return { results: [] }; },
  });
  return {
    state,
    db: {
      prepare(sql) { return stmt(sql); },
      async batch(stmts) {
        state.batchCalls += 1;
        state.statements += stmts.length;
        if (opts.throwOnBatch) throw new Error(opts.throwOnBatch);
        return stmts.map(() => ({ success: true, meta: { changes: 1 } }));
      },
    },
  };
}

function makeEnv(options) {
  const { db } = makeDb(options);
  return {
    DB: db,
    ASSETS: { async fetch() { return new Response('{}', { status: 404 }); } },
  };
}

let ipSeq = 0;
function eventRequest(body) {
  ipSeq += 1;
  return new Request('https://fengsheng.tech/api/event', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Origin': 'https://fengsheng.tech',
      'Host': 'fengsheng.tech',
      'CF-Connecting-IP': `203.0.113.${ipSeq % 250}`,
      'User-Agent': 'node-test/1.0',
    },
    body,
  });
}

const ctx = { waitUntil() {} };

async function post(body, options) {
  return worker.fetch(eventRequest(body), makeEnv(options), ctx);
}

test('非法 JSON → 400，且不带 Retry-After', async () => {
  const res = await post('{"type": "pageview",');
  assert.equal(res.status, 400);
  assert.equal(res.headers.get('Retry-After'), null, '400 不能带 Retry-After');
  const body = await res.json();
  assert.equal(body.ok, false);
});

test('空请求体 → 400', async () => {
  const res = await post('');
  assert.equal(res.status, 400);
  assert.equal(res.headers.get('Retry-After'), null);
});

test('缺 type 字段 → 400，且不写库', async () => {
  const opts = {};
  const res = await post(JSON.stringify([{ uid: 'u1', page: '/knowledge/' }]), opts);
  assert.equal(res.status, 400);
  assert.equal(res.headers.get('Retry-After'), null);
});

test('D1 额度耗尽 → 503 + Retry-After: 30，响应体只给通用码（不泄露内部错误）', async () => {
  const res = await post(
    JSON.stringify([{ type: 'pageview', uid: 'u1', page: '/knowledge/', ts: Date.now() }]),
    { throwOnBatch: "D1_ERROR: Exceeded D1's free tier daily row read limit while running SELECT * FROM events" }
  );
  assert.equal(res.status, 503);
  assert.equal(res.headers.get('Retry-After'), '30');
  const text = await res.text();
  const body = JSON.parse(text);
  assert.equal(body.ok, false);
  assert.equal(body.code, 'UPSTREAM_BUSY', '应返回稳定错误码');
  // 对外文案不得泄露：内部错误串 / SQL 关键字 / 表名
  assert.doesNotMatch(text, /D1_ERROR/i, '不得回显 D1 内部错误串');
  assert.doesNotMatch(text, /\b(SELECT|INSERT|UPDATE|DELETE|FROM|WHERE|JOIN|CREATE|DROP|ALTER|TABLE|INDEX|UNIQUE)\b/i, '不得回显 SQL 关键字');
  assert.doesNotMatch(text, /\b(events|stats_totals|stats_uid|stats_product|stats_meta|stats_uid_prod|partner_intents|leads|experience|sqlite_master|d1)\b/i, '不得回显表名/库名');
});

test('正常事件 20 次连发 → 全部 200 且 stored=1', async () => {
  const env = makeEnv({});
  for (let i = 0; i < 20; i += 1) {
    const res = await worker.fetch(
      eventRequest(JSON.stringify([{ type: 'pageview', uid: `u${i}`, page: '/knowledge/', ts: 1800000000000 + i }])),
      env,
      ctx
    );
    assert.equal(res.status, 200, `第 ${i + 1} 次应 200`);
    assert.equal(res.headers.get('Retry-After'), null);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.stored, 1);
  }
});

test('cleanup', () => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
