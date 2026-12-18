/**
 * 路径归一化 301/308 的 query 保留断言（P1-1）
 * ============================================================================
 * 背景（2026-12-18，线上实测）：
 *   /wotu/?job=lease → 200 正常渲染租赁管家；
 *   /wotu?job=lease  → 301 Location: https://fengsheng.tech/wotu/ ，?job=lease 被整条丢掉，
 *                      用户落到默认买卖经纪人；/knowledge?q=x 的搜索词同样被吞。
 *   根因：_worker.js 的 trailing-slash 归一化分支只拼 pathname，漏了 url.search。
 *
 * 本用例断言：
 *   A. 尾斜杠归一化 301 保留完整 query（/wotu、/knowledge、/mentor、/workspace、/partner）；
 *   B. 已是规范地址时不跳转（不制造两跳）；
 *   C. 非归一化路径（/scene）不改写、不跳转，query 原样透传给 ASSETS；
 *   D. Location 恒为同源绝对地址，不反射请求里的外部 Host（无开放重定向）；
 *   E. /api/* 与静态资源路径不被新逻辑误伤（不产生 301/308，query 完整）。
 *
 * 运行：node --test tests/worker-redirect-query.test.mjs
 * 依赖：零第三方依赖（只用 node:fs / node:test / node:os / node:path）
 * ============================================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CANONICAL_ORIGIN = 'https://fengsheng.tech';

// Worker 运行时依赖的全局缓存
globalThis.caches = {
  default: {
    match: async () => null,
    put: async () => undefined,
    delete: async () => false,
  },
};

// _worker.js 没有 "type":"module"，复制成 .mjs 后再 import
const tmpDir = await mkdtemp(path.join(tmpdir(), 'fs-worker-redirect-'));
const workerPath = path.join(tmpDir, 'worker.mjs');
await copyFile(path.join(ROOT, '_worker.js'), workerPath);
const worker = (await import(pathToFileURL(workerPath).href)).default;

/** ASSETS 桩：/data/** 读真实文件（供 /api/entries 走真实加载链），其余返回 text/plain 占位 */
const assetCalls = [];
const env = {
  ASSETS: {
    fetch: async (req) => {
      const url = new URL(req.url);
      assetCalls.push(url.pathname + url.search);
      if (url.pathname.startsWith('/data/')) {
        try {
          const body = await readFile(path.join(ROOT, decodeURIComponent(url.pathname)));
          return new Response(body, {
            status: 200,
            headers: { 'content-type': 'application/json; charset=utf-8' },
          });
        } catch {
          return new Response('not found', { status: 404 });
        }
      }
      // 非 HTML：绕开 SPA 兜底 / 视口 VI 注入，专注路由断言
      return new Response('STATIC ' + url.pathname, {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    },
  },
};
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };

function request(urlString) {
  return new Request(urlString, {
    headers: {
      Host: 'fengsheng.tech',
      Origin: CANONICAL_ORIGIN,
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
    },
  });
}

async function hit(pathAndQuery, origin = CANONICAL_ORIGIN) {
  assetCalls.length = 0;
  const resp = await worker.fetch(request(origin + pathAndQuery), env, ctx);
  const location = resp.headers.get('Location');
  const text = await resp.text();
  return { status: resp.status, location, text, assetCalls: [...assetCalls] };
}

const isRedirect = (s) => s === 301 || s === 302 || s === 307 || s === 308;

// ===== A. 尾斜杠归一化 301 必须保留 query =====
const trailingCases = [
  ['/wotu?job=lease', '/wotu/?job=lease'],
  ['/knowledge?q=x', '/knowledge/?q=x'],
  ['/mentor?x=1', '/mentor/?x=1'],
  ['/workspace?x=1', '/workspace/?x=1'],
  ['/partner?x=1', '/partner/?x=1'],
];

for (const [from, expectedPathAndQuery] of trailingCases) {
  test(`尾斜杠 301 保留 query：${from} → ${expectedPathAndQuery}`, async () => {
    const r = await hit(from);
    assert.equal(r.status, 301, `${from} 应为 301，实际 ${r.status}`);
    assert.equal(r.location, CANONICAL_ORIGIN + expectedPathAndQuery, `Location 应带完整 query，实际 ${r.location}`);
    // 状态码语义不变：仍是 301 永久重定向，不改成 302/307
    assert.equal(r.status, 301);
  });
}

test('多参数与参数顺序原样保留：/wotu?job=lease&utm_source=wx&utm_campaign=1218', async () => {
  const r = await hit('/wotu?job=lease&utm_source=wx&utm_campaign=1218');
  assert.equal(r.status, 301);
  assert.equal(
    r.location,
    CANONICAL_ORIGIN + '/wotu/?job=lease&utm_source=wx&utm_campaign=1218',
    `Location 实际 ${r.location}`
  );
});

test('保留 query 时路径仍是单斜杠收口（不产生 // 或重复 ?）：/wotu?job=lease', async () => {
  const r = await hit('/wotu?job=lease');
  assert.ok(r.location.startsWith(CANONICAL_ORIGIN + '/wotu/?'), `Location 实际 ${r.location}`);
  assert.equal((r.location.match(/\?/g) || []).length, 1, 'Location 只应有 1 个 ?');
});

// ===== B. 规范地址不跳转 =====
test('已带尾斜杠的 /wotu/?job=lease 不再跳转（200，无两跳）', async () => {
  const r = await hit('/wotu/?job=lease');
  assert.equal(isRedirect(r.status), false, `/wotu/?job=lease 不应重定向，实际 ${r.status} → ${r.location}`);
  assert.equal(r.status, 200);
});

// ===== C. /scene 等非归一化路径不改写 =====
test('/scene?dim=4 不跳转，query 原样透传给 ASSETS', async () => {
  const r = await hit('/scene?dim=4');
  assert.equal(isRedirect(r.status), false, `/scene?dim=4 不应重定向，实际 ${r.status} → ${r.location}`);
  assert.ok(
    r.assetCalls.includes('/scene?dim=4'),
    `/scene?dim=4 应原样交给 ASSETS，实际 ${JSON.stringify(r.assetCalls)}`
  );
});

// ===== D. 同源绝对 Location，不反射外部 host =====
test('Location 不反射外部 Host（/wotu?job=lease 打到 evil.example 仍回 fengsheng.tech）', async () => {
  const r = await hit('/wotu?job=lease', 'https://evil.example');
  assert.equal(r.status, 301);
  assert.equal(r.location, CANONICAL_ORIGIN + '/wotu/?job=lease', `Location 实际 ${r.location}`);
  assert.equal(new URL(r.location).hostname, 'fengsheng.tech');
  assert.ok(!r.location.includes('evil.example'), 'Location 不得出现外部 host');
});

test('所有尾斜杠 301 的 Location 都是 https 同源绝对地址', async () => {
  for (const [from] of trailingCases) {
    const r = await hit(from);
    const u = new URL(r.location);
    assert.equal(u.protocol, 'https:');
    assert.equal(u.host, 'fengsheng.tech');
    assert.equal(u.username, '');
    assert.equal(u.password, '');
  }
});

// ===== E. /api/* 与静态资源不被误伤 =====
test('/api/entries?limit=1 不被归一化逻辑改写，query 完整进 ASSETS', async () => {
  const r = await hit('/api/entries?limit=1');
  assert.equal(isRedirect(r.status), false, `/api/entries 不应重定向，实际 ${r.status} → ${r.location}`);
  assert.equal(r.status, 200, `接口应正常返回，实际 ${r.status}`);
  const json = JSON.parse(r.text);
  assert.equal(json.limit, 1, `query 应生效（limit=1），实际 ${JSON.stringify(json.limit)}`);
  assert.ok(
    r.assetCalls.some((u) => u.startsWith('/data/domains/')),
    `/api/entries 应加载域分片，实际 ${JSON.stringify(r.assetCalls)}`
  );
});

test('/assets/truth-loader.js?v=9 静态资源不跳转且保留 query', async () => {
  const r = await hit('/assets/truth-loader.js?v=9');
  assert.equal(isRedirect(r.status), false, `静态资源不应重定向，实际 ${r.status} → ${r.location}`);
  assert.ok(
    r.assetCalls.includes('/assets/truth-loader.js?v=9'),
    `静态资源 query 应透传，实际 ${JSON.stringify(r.assetCalls)}`
  );
});

// ===== 既有友好 URL 行为不回退 =====
test('/wotu/lease 友好 URL 仍 301 到 /wotu/?job=lease 且保留额外参数', async () => {
  const r = await hit('/wotu/lease?utm_source=wx');
  assert.equal(r.status, 301);
  assert.equal(r.location, CANONICAL_ORIGIN + '/wotu/?job=lease&utm_source=wx', `Location 实际 ${r.location}`);
});

test('/wotu/broker/ 友好 URL 带尾斜杠同样 301 到 /wotu/?job=broker', async () => {
  const r = await hit('/wotu/broker/');
  assert.equal(r.status, 301);
  assert.equal(r.location, CANONICAL_ORIGIN + '/wotu/?job=broker', `Location 实际 ${r.location}`);
});

// ===== new_home 单跳（不再 301 → 页面回落的双重死链）=====
test('/wotu/new_home 单跳到 /wotu/，不再带 job=new_home', async () => {
  const r = await hit('/wotu/new_home');
  assert.equal(r.status, 301, `应为单次 301，实际 ${r.status}`);
  assert.equal(r.location, CANONICAL_ORIGIN + '/wotu/', `应单跳到 /wotu/，实际 ${r.location}`);
  assert.ok(!r.location.includes('job='), '不得把 job=new_home 带到目标页（否则又回落一次）');
});

test('/wotu/new_home?utm_source=wx 单跳并保留其它参数、剔除 job', async () => {
  const r = await hit('/wotu/new_home?utm_source=wx');
  assert.equal(r.status, 301);
  assert.equal(r.location, CANONICAL_ORIGIN + '/wotu/?utm_source=wx', `Location 实际 ${r.location}`);
});

test('/knowledge.html 遗留页 301 到 /knowledge/ 且保留 query', async () => {
  const r = await hit('/knowledge.html?q=x');
  assert.equal(r.status, 301);
  assert.equal(r.location, CANONICAL_ORIGIN + '/knowledge/?q=x', `Location 实际 ${r.location}`);
});
