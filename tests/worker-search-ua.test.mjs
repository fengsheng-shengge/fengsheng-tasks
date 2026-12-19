/**
 * P0-2 回归：搜索爬虫 UA 与 AI 训练爬虫 UA 拆分（2026-12-20）
 * 运行：node --test tests/worker-search-ua.test.mjs
 *
 * 断言两件事：
 *   1) robots.txt 的 Allow / Disallow 名单与 _worker.js 的两张 UA 表双向一致；
 *   2) 判定顺序「先搜索放行、再 AI 拦截」——搜索 UA 200，AI UA 403 ai-scraper，空 UA 403 ua。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(process.cwd());
const tmpDir = await mkdtemp(path.join(tmpdir(), 'fs-worker-search-ua-'));
const workerPath = path.join(tmpDir, 'worker.mjs');
await copyFile(path.join(ROOT, '_worker.js'), workerPath);
const worker = (await import(pathToFileURL(workerPath).href)).default;

globalThis.caches = {
  default: {
    match: async () => null,
    put: async () => undefined,
    delete: async () => false,
  },
};

const env = {
  ASSETS: {
    fetch: async req => {
      const url = new URL(req.url);
      let rel;
      try { rel = decodeURIComponent(url.pathname); } catch { rel = url.pathname; }
      let file = path.normalize(path.join(ROOT, rel));
      if (!file.startsWith(ROOT)) return new Response('forbidden', { status: 403 });
      if (rel.endsWith('/')) file = path.join(file, 'index.html');
      try {
        return new Response(await readFile(file), {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      } catch {
        return new Response('not found', { status: 404 });
      }
    },
  },
};
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };

async function call(pathname, ua) {
  const headers = { Host: 'fengsheng.tech', Origin: 'https://fengsheng.tech' };
  if (ua !== undefined) headers['User-Agent'] = ua;
  const response = await worker.fetch(
    new Request(`https://fengsheng.tech${pathname}`, { headers }),
    env,
    ctx,
  );
  await response.text();
  return response;
}

// robots.txt 里显式登记 UA 的分组（User-agent 行后紧跟 Allow/Disallow）
async function robotsGroups() {
  const text = await readFile(path.join(ROOT, 'robots.txt'), 'utf8');
  const groups = [];
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const [, key, value] = m;
    if (/^user-agent$/i.test(key)) {
      current = { ua: value.trim(), rules: [] };
      groups.push(current);
    } else if (current && /^(allow|disallow)$/i.test(key)) {
      current.rules.push({ key: key.toLowerCase(), value: value.trim() });
    }
  }
  return groups;
}

const SEARCH_UAS = [
  ['Baiduspider', 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)'],
  ['Bingbot', 'Mozilla/5.0 (compatible; Bingbot/2.0; +http://www.bing.com/bingbot.htm)'],
  ['bingbot 小写', 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)'],
  ['msnbot', 'msnbot/2.0b (+http://search.msn.com/msnbot.htm)'],
  ['msnbot-media', 'msnbot-media/1.1 (+http://search.msn.com/msnbot.htm)'],
  ['Googlebot', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'],
  ['Sogou', 'Sogou web spider/4.0(+http://www.sogou.com/docs/help/webmasters.htm#07)'],
  ['360Spider', 'Mozilla/5.0 (compatible; 360Spider)'],
  ['HaosouSpider', 'Mozilla/5.0 (compatible; HaosouSpider; +http://www.haosou.com/help/webmasters)'],
];

test('搜索爬虫 UA 公开页放行：Baidu/Bing/msnbot/Google/Sogou/360 均 200 且不带 X-Blocked', async () => {
  for (const [label, ua] of SEARCH_UAS) {
    const resp = await call('/', ua);
    assert.equal(resp.status, 200, `${label} 应为 200，实际 ${resp.status}（x-blocked=${resp.headers.get('x-blocked')}）`);
    assert.equal(resp.headers.get('x-blocked'), null, `${label} 不应被拦截`);
  }
});

test('AI 训练爬虫仍 403 ai-scraper：GPTBot / Bytespider / ClaudeBot / CCBot', async () => {
  const uas = [
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)',
    'Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com)',
    'Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
    'CCBot/2.0 (https://commoncrawl.org/faq/)',
  ];
  for (const ua of uas) {
    const resp = await call('/', ua);
    assert.equal(resp.status, 403, `${ua} 应为 403，实际 ${resp.status}`);
    assert.equal(resp.headers.get('x-blocked'), 'ai-scraper', `${ua} 应标记 ai-scraper`);
  }
});

test('空 UA / 缺 UA 仍 403 ua（不因放行搜索 UA 而放松）', async () => {
  for (const ua of [undefined, '']) {
    const resp = await call('/', ua);
    assert.equal(resp.status, 403, `空 UA 应为 403，实际 ${resp.status}`);
    assert.equal(resp.headers.get('x-blocked'), 'ua');
  }
});

test('robots.txt Allow 名单 = 代码搜索白名单（逐条实测 200）', async () => {
  const groups = await robotsGroups();
  const allow = groups.filter(g => g.ua !== '*' && g.rules.some(r => r.key === 'allow' && r.value === '/'));
  assert.ok(allow.length >= 7, `robots.txt 显式 Allow 组过少：${allow.length}`);
  for (const g of allow) {
    // robots 的 UA token 直接当 UA 串喂给 Worker，验证「robots 说 Allow，代码就不拦」
    const resp = await call('/', `${g.ua}/2.0`);
    assert.equal(resp.status, 200, `robots.txt Allow 的 ${g.ua} 被 Worker 拦截（${resp.status} / ${resp.headers.get('x-blocked')}）`);
  }
});

test('robots.txt Disallow 名单 = 代码 AI 黑名单（逐条实测 403）', async () => {
  const groups = await robotsGroups();
  const disallow = groups.filter(g => g.ua !== '*' && g.rules.some(r => r.key === 'disallow' && r.value === '/'));
  assert.ok(disallow.length >= 20, `robots.txt 显式 Disallow 组过少：${disallow.length}`);
  for (const g of disallow) {
    const resp = await call('/', `${g.ua}/1.0`);
    assert.equal(resp.status, 403, `robots.txt Disallow 的 ${g.ua} 未被 Worker 拦截（${resp.status}）`);
  }
});
