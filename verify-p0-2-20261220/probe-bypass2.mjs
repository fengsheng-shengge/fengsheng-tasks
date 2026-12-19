// 补充探针 v2：每个用例独立加载一份模块实例（隔离 BANNED_IPS / RATE_LIMIT 模块级状态）
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = '/tmp/verify/base';
const which = process.argv[2];
globalThis.caches = { default: { match: async () => null, put: async () => undefined, delete: async () => false } };
const env = {
  ASSETS: {
    fetch: async req => {
      const url = new URL(req.url);
      const rel = decodeURIComponent(url.pathname);
      let file = path.normalize(path.join(ROOT, rel));
      if (rel.endsWith('/')) file = path.join(file, 'index.html');
      try { return new Response(await readFile(file), { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }); }
      catch { return new Response('not found', { status: 404 }); }
    },
  },
};
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };

const CASES = [
  ['Baiduspider + sqlmap 混装', '/', 'Mozilla/5.0 (compatible; Baiduspider/2.0; sqlmap)'],
  ['Baiduspider 走漏洞路径', '/wp-admin/', 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)'],
  ['Baiduspider 走蜜罐路径', '/honeypot-trap/', 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)'],
  ['Baiduspider 可疑 query', '/?q=union%20select', 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)'],
  ['Googlebot 走漏洞路径', '/wp-login.php', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'],
  ['Googlebot 尾部夹 GPTBot', '/', 'Mozilla/5.0 (compatible; Googlebot/2.1) GPTBot/1.2'],
  ['Baiduspider 访问 API', '/api/entries', 'Mozilla/5.0 (compatible; Baiduspider/2.0)'],
  ['空 UA 访问 /api/health', '/api/health', ''],
  ['浏览器 UA 访问 /api/health', '/api/health', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'],
];

console.log('CASE\tPATH\tSTATUS\tX-Blocked\tX-Banned\tBYTES');
for (const [name, p, ua] of CASES) {
  const worker = (await import(pathToFileURL(which).href + `?case=${encodeURIComponent(name)}${Math.random()}`)).default;
  const headers = { Host: 'fengsheng.tech' };
  if (ua !== '') headers['User-Agent'] = ua;
  try {
    const r = await worker.fetch(new Request(`https://fengsheng.tech${p}`, { headers }), env, ctx);
    const body = await r.text();
    console.log([name, p, r.status, r.headers.get('x-blocked') ?? '(none)', r.headers.get('x-banned') ?? '(none)', body.length].join('\t'));
  } catch (e) {
    console.log([name, p, 'THROW', '-', '-', String(e.message).slice(0, 80)].join('\t'));
  }
}
