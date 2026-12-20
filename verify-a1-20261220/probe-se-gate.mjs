import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const ROOT = '/tmp/a1/repo';
globalThis.caches = { default: { match: async () => null, put: async () => undefined, delete: async () => false } };
const env = { ASSETS: { fetch: async req => {
  const url = new URL(req.url); const rel = decodeURIComponent(url.pathname);
  let file = path.normalize(path.join(ROOT, rel)); if (rel.endsWith('/')) file = path.join(file, 'index.html');
  try { return new Response(await readFile(file), { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }); }
  catch { return new Response('not found', { status: 404 }); } } } };
const ctx = { waitUntil(){}, passThroughOnException(){} };
const BAI = 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)';
const GOO = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const GPT = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)';
const CASES = [
  ['Baiduspider GET /', '/', 'GET', BAI],
  ['Baiduspider GET /knowledge/', '/knowledge/', 'GET', BAI],
  ['Baiduspider GET /dashboard/', '/dashboard/', 'GET', BAI],
  ['Baiduspider GET /migrations/', '/migrations/', 'GET', BAI],
  ['Baiduspider GET /docs/', '/docs/', 'GET', BAI],
  ['Baiduspider GET /风声管理/', '/%E9%A3%8E%E5%A3%B0%E7%AE%A1%E7%90%86/', 'GET', BAI],
  ['Baiduspider POST /', '/', 'POST', BAI],
  ['Googlebot GET /dashboard/', '/dashboard/', 'GET', GOO],
  ['浏览器 GET /dashboard/', '/dashboard/', 'GET', BROWSER],
  ['GPTBot GET /dashboard/', '/dashboard/', 'GET', GPT],
];
for (const which of ['/tmp/a1/w-p02.mjs', '/tmp/a1/w-head.mjs']) {
  console.log(`\n===== ${which.includes('head') ? 'HEAD b464e37' : 'P0-2 dff5244'} =====`);
  console.log('CASE\tSTATUS\tX-Blocked\tLocation');
  for (const [name, p, method, ua] of CASES) {
    const w = (await import(pathToFileURL(which).href + `?c=${encodeURIComponent(name)}${Math.random()}`)).default;
    const r = await w.fetch(new Request('https://fengsheng.tech' + p, { method, headers: { Host: 'fengsheng.tech', 'User-Agent': ua } }), env, ctx);
    await r.text();
    console.log([name, r.status, r.headers.get('x-blocked') ?? '(none)', r.headers.get('location') ?? '(none)'].join('\t'));
  }
}
