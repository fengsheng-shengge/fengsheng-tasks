// 限流响应契约 + 搜索引擎放行回归（合并 0001 百度语义）
// 目的：
//   1. 限流一律 429 + Retry-After + 可读正文（人类 120/min、API 30/min、搜索 5/30s、搜索引擎 600/min）
//   2. 已放行搜索引擎（Googlebot/Bingbot/Sogou/360Spider）不占人类桶；Baiduspider 公开页放行、受保护页仍 403
//   3. GPTBot / 空 UA / 利用路径 / 内部路径 / 受保护页原有语义不变
// _worker.js 没有 "type":"module"，复制成 .mjs 后再 import（与 scripts/smoke_test_worker.mjs 同法）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const tmpDir = await mkdtemp(path.join(tmpdir(), 'fs-rate-limit-'));
const workerPath = path.join(tmpDir, 'worker.mjs');
await copyFile(path.join(ROOT, '_worker.js'), workerPath);
const worker = (await import(pathToFileURL(workerPath).href)).default;

// Worker 运行时全局缓存
globalThis.caches = {
  default: {
    match: async () => null,
    put: async () => undefined,
    delete: async () => false,
  },
};

const HOME_HTML = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>首页</title></head><body><h1>风声</h1></body></html>';
const env = {
  ASSETS: {
    fetch: async req => {
      const url = new URL(req.url);
      if (url.pathname === '/') {
        return new Response(HOME_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      return new Response('not found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
    },
  },
};
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BAIDU_UA = 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)';
const BING_UA = 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)';
const GOOGLE_UA = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const SOGOU_UA = 'Sogou web spider/4.0(+http://www.sogou.com/docs/help/webmasters.htm#07)';
const SPIDER_360_UA = 'Mozilla/5.0 (compatible; 360Spider)';
const HAOSOU_UA = 'Mozilla/5.0 (compatible; HaosouSpider; +http://www.haosou.com/help/webmasters)';

function makeRequest(pathname, ip, ua = BROWSER_UA, method = 'GET') {
  return new Request(`https://fengsheng.tech${pathname}`, {
    method,
    headers: {
      Host: 'fengsheng.tech',
      Origin: 'https://fengsheng.tech',
      'CF-Connecting-IP': ip,
      'User-Agent': ua,
    },
  });
}

async function call(pathname, ip, ua, method) {
  return worker.fetch(makeRequest(pathname, ip, ua, method), env, ctx);
}

function assertRetryAfter(resp, maxSeconds) {
  const retryAfter = resp.headers.get('Retry-After');
  assert.ok(retryAfter, '限流响应必须带 Retry-After');
  assert.match(retryAfter, /^\d+$/, `Retry-After 必须是整数秒，实际 ${retryAfter}`);
  const seconds = Number(retryAfter);
  assert.ok(seconds >= 1 && seconds <= maxSeconds, `Retry-After 应在 1..${maxSeconds}，实际 ${seconds}`);
  return seconds;
}

test('人类 120/min：429 + Retry-After + 可读 HTML，不是裸 Forbidden', async () => {
  const ip = '198.51.100.10';
  // /gate/ 命中全局限流（非 /api/，也不在页面放行名单）
  for (let i = 0; i < 120; i++) {
    const resp = await call('/gate/', ip);
    assert.notEqual(resp.status, 429, `第 ${i + 1} 次不应限流，实际 ${resp.status}`);
  }
  const limited = await call('/gate/', ip);
  assert.equal(limited.status, 429);
  const seconds = assertRetryAfter(limited, 60);
  assert.equal(limited.headers.get('X-RateLimit-Scope'), 'global');
  assert.match(limited.headers.get('Content-Type') || '', /text\/html/);
  const body = await limited.text();
  assert.notEqual(body.trim(), 'Forbidden', '页面限流不得返回 9 字节裸 Forbidden');
  assert.match(body, /请求过于频繁/);
  assert.match(body, new RegExp(`${seconds} 秒`));

  // 普通页面 GET 不进入全局限流桶
  assert.equal((await call('/', ip)).status, 200);
});

test('API 30/min：429 + Retry-After + JSON 可读提示，不是裸 Forbidden', async () => {
  const ip = '198.51.100.11';
  for (let i = 0; i < 30; i++) {
    const resp = await call('/api/__rate_limit_probe', ip);
    assert.notEqual(resp.status, 429, `第 ${i + 1} 次不应限流，实际 ${resp.status}`);
  }
  const limited = await call('/api/__rate_limit_probe', ip);
  assert.equal(limited.status, 429);
  const seconds = assertRetryAfter(limited, 60);
  assert.equal(limited.headers.get('X-RateLimit-Scope'), 'api');
  const text = await limited.text();
  assert.notEqual(text.trim(), 'Forbidden');
  const json = JSON.parse(text);
  assert.match(json.error, /请求过于频繁/);
  assert.equal(json.retry_after, seconds);
});

test('搜索接口 5/30s：429 + Retry-After + JSON，不是裸 Forbidden', async () => {
  const ip = '198.51.100.12';
  for (let i = 0; i < 5; i++) {
    const resp = await call('/api/search?q=%E6%88%BF%E4%BA%A7', ip);
    assert.notEqual(resp.status, 429, `第 ${i + 1} 次不应限流，实际 ${resp.status}`);
  }
  const limited = await call('/api/search?q=%E6%88%BF%E4%BA%A7', ip);
  assert.equal(limited.status, 429);
  const seconds = assertRetryAfter(limited, 30);
  assert.equal(limited.headers.get('X-RateLimit-Scope'), 'search');
  const text = await limited.text();
  assert.notEqual(text.trim(), 'Forbidden');
  const json = JSON.parse(text);
  assert.match(json.error, /搜索请求过于频繁/);
  assert.equal(json.retry_after, seconds);
});

test('搜索引擎桶 600/min：Baiduspider 601 次才 429，且不占人类 120 桶', async () => {
  const ip = '198.51.100.20';
  // /search/ 走全局限流（非 /api/ 且不在页面放行名单），Baiduspider 可访问
  for (let i = 0; i < 600; i++) {
    const resp = await call('/search/', ip, BAIDU_UA);
    assert.notEqual(resp.status, 429, `爬虫第 ${i + 1} 次不应限流，实际 ${resp.status}`);
  }
  const botLimited = await call('/search/', ip, BAIDU_UA);
  assert.equal(botLimited.status, 429);
  assertRetryAfter(botLimited, 60);
  assert.equal(botLimited.headers.get('X-RateLimit-Scope'), 'global-search-engine');

  // 同一 IP 的人类桶仍从 0 起算：120 次后才 429
  for (let i = 0; i < 120; i++) {
    const resp = await call('/gate/', ip);
    assert.notEqual(resp.status, 429, `人类第 ${i + 1} 次不应限流，实际 ${resp.status}`);
  }
  const humanLimited = await call('/gate/', ip);
  assert.equal(humanLimited.status, 429);
  assert.equal(humanLimited.headers.get('X-RateLimit-Scope'), 'global');
});

test('搜索引擎 UA 公开页放行：Googlebot/Bingbot/Sogou/360Spider/HaosouSpider/Baiduspider 均 200', async () => {
  const ip = '198.51.100.30';
  for (const ua of [GOOGLE_UA, BING_UA, SOGOU_UA, SPIDER_360_UA, HAOSOU_UA, BAIDU_UA]) {
    const resp = await call('/', ip, ua);
    assert.equal(resp.status, 200, `${ua.slice(0, 32)} 页面应放行，实际 ${resp.status}`);
    assert.equal(resp.headers.get('X-Blocked'), null);
  }
});

test('搜索 UA 受保护/内部路径仍 403，写方法仍 403（A1-final 统一判定后语义不变）', async () => {
  const protectedResp = await call('/dashboard/', '198.51.100.31', BAIDU_UA);
  assert.equal(protectedResp.status, 403);
  assert.equal(protectedResp.headers.get('X-Blocked'), 'search-engine-protected');
  assert.equal(await protectedResp.text(), 'Forbidden');

  const managementResp = await call('/management/', '198.51.100.32', BAIDU_UA);
  assert.equal(managementResp.status, 403);
  assert.equal(managementResp.headers.get('X-Blocked'), 'search-engine-protected');

  const internalResp = await call('/docs/tech-pipeline-v1.md', '198.51.100.33', BAIDU_UA);
  assert.equal(internalResp.status, 403);
  assert.equal(internalResp.headers.get('X-Blocked'), 'search-engine-protected');

  const postResp = await call('/', '198.51.100.34', BAIDU_UA, 'POST');
  assert.equal(postResp.status, 403);
  assert.equal(postResp.headers.get('X-Blocked'), 'search-engine-method');

  // 其他已放行搜索引擎也不因白名单进入受保护页
  const bingProtected = await call('/dashboard/', '198.51.100.35', BING_UA);
  assert.equal(bingProtected.status, 403);
  assert.equal(bingProtected.headers.get('X-Blocked'), 'search-engine-protected');

  const haosouProtected = await call('/dashboard/', '198.51.100.36', HAOSOU_UA);
  assert.equal(haosouProtected.status, 403);
  assert.equal(haosouProtected.headers.get('X-Blocked'), 'search-engine-protected');

  const spider360Protected = await call('/management/', '198.51.100.37', SPIDER_360_UA);
  assert.equal(spider360Protected.status, 403);
  assert.equal(spider360Protected.headers.get('X-Blocked'), 'search-engine-protected');
});

test('未放行 AI / 扫描 UA 仍返回 403 裸 Forbidden（WAF 语义不放宽）', async () => {
  const cases = [
    ['GPTBot/1.0 (+https://openai.com/gptbot)', 'ai-scraper'],
    ['Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com)', 'ai-scraper'],
    ['python-requests/2.31.0', 'ai-scraper'],
    ['', 'ua'],
  ];
  let n = 0;
  for (const [ua, expectedBlock] of cases) {
    const resp = await call('/', `198.51.100.4${n++}`, ua);
    assert.equal(resp.status, 403, `${ua || '(空 UA)'} 应保持 403`);
    assert.equal(resp.headers.get('X-Blocked'), expectedBlock);
    assert.equal(await resp.text(), 'Forbidden');
  }
});

test('受保护页 / 内部路径 / 利用路径的人类访问语义不变', async () => {
  const gate = await call('/dashboard/', '198.51.100.41');
  assert.equal(gate.status, 302);
  assert.match(gate.headers.get('Location') || '', /\/gate\/\?next=/);

  const internal = await call('/docs/tech-pipeline-v1.md', '198.51.100.42');
  assert.equal(internal.status, 404);

  const exploit = await call('/wp-admin', '198.51.100.43');
  assert.equal(exploit.status, 403);
  assert.equal(exploit.headers.get('X-Blocked'), 'exploit-path');

  const data = await call('/data/entries.json', '198.51.100.44');
  assert.equal(data.status, 403);
  const dataJson = JSON.parse(await data.text());
  assert.equal(dataJson.error, 'Direct file access forbidden');
});
