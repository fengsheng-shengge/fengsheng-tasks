// 限流响应契约测试（第五轮巡检存疑项闭环）
// 目的：锁死「限流 = 429 + Retry-After + 可读正文」，并证明搜索引擎 UA 不占人类 IP 桶。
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

function makeRequest(pathname, ip, ua = BROWSER_UA) {
  return new Request(`https://fengsheng.tech${pathname}`, {
    headers: {
      Host: 'fengsheng.tech',
      Origin: 'https://fengsheng.tech',
      'CF-Connecting-IP': ip,
      'User-Agent': ua,
    },
  });
}

async function call(pathname, ip, ua) {
  return worker.fetch(makeRequest(pathname, ip, ua), env, ctx);
}

function assertRetryAfter(resp, maxSeconds) {
  const retryAfter = resp.headers.get('Retry-After');
  assert.ok(retryAfter, '限流响应必须带 Retry-After');
  assert.match(retryAfter, /^\d+$/, `Retry-After 必须是整数秒，实际 ${retryAfter}`);
  const seconds = Number(retryAfter);
  assert.ok(seconds >= 1 && seconds <= maxSeconds, `Retry-After 应在 1..${maxSeconds}，实际 ${seconds}`);
  return seconds;
}

test('页面型路径触发全局限流：429 + Retry-After + 可读 HTML，不是裸 Forbidden', async () => {
  const ip = '198.51.100.10';
  // /gate/ 命中全局限流（非 /api/，但也不在页面放行名单），前 120 次到 ASSETS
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

  // 同一 IP 的普通页面 GET 不受全局限流影响（页面放行）
  const page = await call('/', ip);
  assert.equal(page.status, 200);
});

test('API 路径触发限流：429 + Retry-After + JSON 可读提示，不是裸 Forbidden', async () => {
  const ip = '198.51.100.11';
  // /api/* 先过全局限流，再过 30 次/分钟的 API 桶；第 31 次由 API 桶拦下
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
  assert.equal(json.scope, 'api');
});

test('搜索接口限流：429 + Retry-After + JSON，不是裸 Forbidden', async () => {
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

test('已放行搜索引擎 UA：页面不再 403，且使用独立计数桶', async () => {
  const ip = '198.51.100.20';
  for (const ua of [GOOGLE_UA, BING_UA, BAIDU_UA, SOGOU_UA]) {
    const resp = await call('/', ip, ua);
    assert.equal(resp.status, 200, `${ua.slice(0, 30)} 页面应放行，实际 ${resp.status}`);
    assert.equal(resp.headers.get('X-Blocked'), null);
  }

  // 爬虫桶上限 600：130 次全局限流型请求不触发 429（此前会与人类桶共用 120 上限）
  for (let i = 0; i < 130; i++) {
    const resp = await call('/gate/', ip, BAIDU_UA);
    assert.notEqual(resp.status, 429, `爬虫第 ${i + 1} 次不应被限流，实际 ${resp.status}`);
  }

  // 同一 IP 的人类桶仍为 120：证明两个桶互不占用
  for (let i = 0; i < 120; i++) {
    const resp = await call('/gate/', ip);
    assert.notEqual(resp.status, 429, `人类第 ${i + 1} 次不应限流，实际 ${resp.status}`);
  }
  const humanLimited = await call('/gate/', ip);
  assert.equal(humanLimited.status, 429);
  assert.equal(humanLimited.headers.get('X-RateLimit-Scope'), 'global');
});

test('未放行的 AI / 扫描 UA 仍返回 403 裸 Forbidden（WAF 语义不放宽）', async () => {
  const cases = [
    ['GPTBot/1.0 (+https://openai.com/gptbot)', 'ai-scraper'],
    ['Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com)', 'ai-scraper'],
    ['python-requests/2.31.0', 'ai-scraper'],
    ['', 'ua'],
  ];
  let n = 0;
  for (const [ua, expectedBlock] of cases) {
    const resp = await call('/', `198.51.100.3${n++}`, ua);
    assert.equal(resp.status, 403, `${ua || '(空 UA)'} 应保持 403`);
    assert.equal(resp.headers.get('X-Blocked'), expectedBlock);
    assert.equal(await resp.text(), 'Forbidden');
  }
});

test('受保护页 / 内部路径 / 利用路径的原有语义不变', async () => {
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
