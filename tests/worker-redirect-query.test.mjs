/**
 * 路径归一化重定向的 query 保留断言（P1-1 / 复验修订）
 * ============================================================================
 * 背景（2026-12-18，线上实测）：
 *   /wotu/?job=lease → 200 正常渲染租赁管家；
 *   /wotu?job=lease  → 301 Location: https://fengsheng.tech/wotu/ ，?job=lease 被整条丢掉，
 *                      用户落到默认买卖经纪人；/knowledge?q=x 的搜索词同样被吞。
 *   根因：_worker.js 的 trailing-slash 归一化分支只拼 pathname，漏了 url.search。
 *
 * 本用例断言：
 *   A. 尾斜杠归一化 302 保留完整 query，且带 Cache-Control: no-store（/wotu、/knowledge、/mentor、/workspace、/partner）；
 *   B. 已是规范地址时不跳转（不制造两跳）；
 *   C. 非归一化路径（/scene）不改写、不跳转，query 原样透传给 ASSETS；
 *   D. Location 恒为同源绝对地址，不反射请求里的外部 Host（无开放重定向）；
 *   E. /api/* 与静态资源路径不被新逻辑误伤（不产生 3xx，query 完整）。
 *   F. 一律不返回 301：参数化 URL 的跳转被永久缓存后无法回滚。
 *   注：Cloudflare Pages 资产层的 308 由托管层产生，Worker 内没有 308，本机也验不到该层。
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
  return { status: resp.status, location, cacheControl: resp.headers.get('Cache-Control'), text, assetCalls: [...assetCalls] };
}

const isRedirect = (s) => s === 301 || s === 302 || s === 307 || s === 308;

// ===== A. 尾斜杠归一化 302 必须保留 query，且不可缓存 =====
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
    // 2026-12-19 收紧：容器补尾斜杠属页面路径永久地址 → 301，保留完整 query，可被缓存；
    // 唯一例外是 /wotu?job=（参数归一，保持 302 + no-store，避免被永久缓存锁死）。
    const isJobAlias = /^\/wotu\?job=/.test(from);
    const expectStatus = isJobAlias ? 302 : 301;
    assert.equal(r.status, expectStatus, `${from} 应为 ${expectStatus}，实际 ${r.status}`);
    assert.equal(r.location, CANONICAL_ORIGIN + expectedPathAndQuery, `Location 应带完整 query，实际 ${r.location}`);
    if (isJobAlias) {
      assert.match(String(r.cacheControl), /no-store/, `参数归一应带 no-store，实际 ${r.cacheControl}`);
    } else {
      assert.ok(!/no-store/.test(String(r.cacheControl || '')), `301 不应带 no-store，实际 ${r.cacheControl}`);
    }
  });
}

test('多参数与参数顺序原样保留：/wotu?job=lease&utm_source=wx&utm_campaign=1218', async () => {
  const r = await hit('/wotu?job=lease&utm_source=wx&utm_campaign=1218');
  assert.equal(r.status, 302);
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
  assert.equal(r.status, 302);
  assert.equal(r.location, CANONICAL_ORIGIN + '/wotu/?job=lease', `Location 实际 ${r.location}`);
  assert.equal(new URL(r.location).hostname, 'fengsheng.tech');
  assert.ok(!r.location.includes('evil.example'), 'Location 不得出现外部 host');
});

test('所有尾斜杠 302 的 Location 都是 https 同源绝对地址', async () => {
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
// 合并口径（A6 岗位独立页 + A5 参数归一）：/wotu/lease 现在是静态岗位页，不再 302；
// 参数归一仍由 ?job= 承担，两条路由并存。
test('/wotu/lease 走 A6 独立岗位页 200，?job=lease 仍 302 归一', async () => {
  const page = await hit('/wotu/lease?utm_source=wx');
  assert.equal(page.status, 200, `/wotu/lease 应为岗位页 200，实际 ${page.status}${page.location ? ' → ' + page.location : ''}`);
  assert.equal(page.location, null, '/wotu/lease 不应再跳 ?job=');
  const q = await hit('/wotu?job=lease&utm_source=wx');
  assert.equal(q.status, 302);
  assert.equal(q.location, CANONICAL_ORIGIN + '/wotu/?job=lease&utm_source=wx', `Location 实际 ${q.location}`);
});

test('/wotu/broker/ 带尾斜杠同样走独立岗位页 200（A6），不跳 ?job=', async () => {
  const r = await hit('/wotu/broker/');
  assert.equal(r.status, 200, `实际 ${r.status}${r.location ? ' → ' + r.location : ''}`);
  assert.equal(r.location, null);
  // 大小写归一是页面侧行为（wotu/index.html 的 jobUrl()/replaceState），
  // Worker 只负责放行并原样保留 query，这里断言不被 Worker 改写。
  // /wotu 无尾斜杠仍按容器归一 302 到 /wotu/，query 原样保留（大小写不由 Worker 改写）
  const q = await hit('/wotu?job=BROKER');
  assert.equal(q.status, 302);
  assert.equal(q.location, CANONICAL_ORIGIN + '/wotu/?job=BROKER', `Location 实际 ${q.location}`);
});

// ===== new_home 单跳（不再 301 → 页面回落的双重死链）=====
test('/wotu/new_home 单跳到 /wotu/，不再带 job=new_home', async () => {
  const r = await hit('/wotu/new_home');
  assert.equal(r.status, 302, `应为单次 302，实际 ${r.status}`);
  assert.equal(r.location, CANONICAL_ORIGIN + '/wotu/', `应单跳到 /wotu/，实际 ${r.location}`);
  assert.ok(!r.location.includes('job='), '不得把 job=new_home 带到目标页（否则又回落一次）');
});

test('/wotu/new_home?utm_source=wx 单跳并保留其它参数、剔除 job', async () => {
  const r = await hit('/wotu/new_home?utm_source=wx');
  assert.equal(r.status, 302);
  assert.equal(r.location, CANONICAL_ORIGIN + '/wotu/?utm_source=wx', `Location 实际 ${r.location}`);
});

test('/knowledge.html 遗留页 301 到 /knowledge/ 且保留 query', async () => {
  const r = await hit('/knowledge.html?q=x');
  assert.equal(r.status, 301);
  assert.equal(r.location, CANONICAL_ORIGIN + '/knowledge/?q=x', `Location 实际 ${r.location}`);
});

// ===== F. 三类跳转分开断言（2026-12-19 收紧）=====
// 302 + no-store = 参数归一（?job= 别名、/wotu/new_home），可回滚、不永久缓存；
// 301            = 页面路径永久地址（legacy .html/死链/v16 表/补尾斜杠、大小写归位），SEO 需可缓存；
// 200            = 规范地址直渲染，不跳。
test('F1 302 + no-store 仅限参数归一：/wotu?job= 与 /wotu/new_home', async () => {
  const paths = ['/wotu?job=lease', '/wotu?job=LEASE', '/wotu?job=lease&utm_source=wx', '/wotu/new_home'];
  for (const p of paths) {
    const r = await hit(p);
    assert.equal(r.status, 302, `${p} 应为 302，实际 ${r.status}（${r.location}）`);
    assert.match(String(r.cacheControl), /no-store/, `${p} 缺 no-store，实际 ${r.cacheControl}`);
    assert.ok(String(r.location).startsWith('https://fengsheng.tech/'), `${p} Location 非站内绝对地址：${r.location}`);
  }
});

test('F2 legacy 永久跳转回到 301（保留 query），不再降级为 302+no-store', async () => {
  const paths = [
    '/knowledge?q=x', '/mentor?x=1', '/workspace?x=1', '/partner?x=1', '/care-test?x=1',
    '/ip-design?x=1', '/s1-report?x=1', '/knowledge.html?q=x',
    '/assessment?x=1', '/skills?x=1', '/practice?x=1', '/quiz?x=1', '/knowledge/api?x=1',
  ];
  for (const p of paths) {
    const r = await hit(p);
    assert.equal(r.status, 301, `${p} 应为 301，实际 ${r.status}（${r.location}）`);
    const q = p.split('?')[1];
    if (q) assert.ok(String(r.location).includes('?' + q), `${p} 丢了 query，实际 ${r.location}`);
    assert.ok(String(r.location).startsWith('https://fengsheng.tech/'), `${p} Location 非站内绝对地址：${r.location}`);
    assert.ok(!/no-store/.test(String(r.cacheControl || '')), `${p} 301 不应带 no-store（否则无法被缓存复用），实际 ${r.cacheControl}`);
  }
});

// ===== F3. 页面路径大小写归位：非规范写法 301 → /wotu/PRE-BROKER/，保留 query =====
test('/wotu/pre-broker、/wotu/pre-broker/、/wotu/Pre-Broker 一律 301 到规范路径', async () => {
  for (const p of ['/wotu/pre-broker', '/wotu/pre-broker/?utm_source=wx', '/wotu/Pre-Broker?from=share', '/wotu/PRE-broker']) {
    const r = await hit(p);
    const expect = p.includes('utm_source')
      ? CANONICAL_ORIGIN + '/wotu/PRE-BROKER/?utm_source=wx'
      : p.includes('from=share')
        ? CANONICAL_ORIGIN + '/wotu/PRE-BROKER/?from=share'
        : CANONICAL_ORIGIN + '/wotu/PRE-BROKER/';
    assert.equal(r.status, 301, `${p} 应为 301，实际 ${r.status}（${r.location}）`);
    assert.equal(r.location, expect, `${p} Location 实际 ${r.location}`);
  }
});

test('/wotu/PRE-BROKER 与 /wotu/PRE-BROKER/ 保持 200 直渲染，不跳转', async () => {
  for (const p of ['/wotu/PRE-BROKER', '/wotu/PRE-BROKER/']) {
    const r = await hit(p);
    assert.equal(r.status, 200, `${p} 应直渲染 200，实际 ${r.status}${r.location ? ' → ' + r.location : ''}`);
    assert.equal(r.location, null, `${p} 不应带 Location`);
  }
});

// ===== G. #491 已下线路由保持 410，不被归一化改写 =====
test('已下线路由仍是 410（#491 gonePageRoutes），归一化不得把它改成 302', async () => {
  for (const p of ['/quality-test?x=1', '/survey', '/shuowenjiedao/', '/quality-test.html']) {
    const r = await hit(p);
    assert.equal(r.status, 410, `${p} 应为 410，实际 ${r.status}${r.location ? ' → ' + r.location : ''}`);
  }
});
