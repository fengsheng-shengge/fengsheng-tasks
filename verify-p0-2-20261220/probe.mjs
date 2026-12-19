// 独立探针：不引用开发方 harness，自行加载 pre/post 两版 _worker.js，跑 UA × 路径矩阵
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = '/tmp/verify/base';
const PAGES = ['/', '/knowledge/', '/academy/', '/wotu/'];

const UAS = [
  ['Baiduspider', 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)'],
  ['Bingbot', 'Mozilla/5.0 (compatible; Bingbot/2.0; +http://www.bing.com/bingbot.htm)'],
  ['bingbot', 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)'],
  ['msnbot', 'msnbot/2.0b (+http://search.msn.com/msnbot.htm)'],
  ['msnbot-media', 'msnbot-media/1.1 (+http://search.msn.com/msnbot.htm)'],
  ['Googlebot', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'],
  ['Sogou', 'Sogou web spider/4.0(+http://www.sogou.com/docs/help/webmasters.htm#07)'],
  ['360Spider', 'Mozilla/5.0 (compatible; 360Spider; +http://www.haosou.com/help/webmasters)'],
  ['HaosouSpider', 'Mozilla/5.0 (compatible; HaosouSpider; +http://www.haosou.com/help/webmasters)'],
  ['GPTBot', 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)'],
  ['Bytespider', 'Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com)'],
  ['(空 UA / 缺头)', null],
  ['空串 UA', ''],
];

globalThis.caches = {
  default: { match: async () => null, put: async () => undefined, delete: async () => false },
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

async function load(workerFile) {
  const mod = await import(pathToFileURL(workerFile).href + `?v=${Date.now()}${Math.random()}`);
  return mod.default;
}

async function hit(worker, pathname, ua) {
  const headers = { Host: 'fengsheng.tech' };
  if (ua !== null) headers['User-Agent'] = ua;
  try {
    const resp = await worker.fetch(new Request(`https://fengsheng.tech${pathname}`, { headers }), env, ctx);
    const body = await resp.text();
    return { status: resp.status, blocked: resp.headers.get('x-blocked'), len: body.length };
  } catch (e) {
    return { status: 'THROW', blocked: '-', len: String(e && e.message).slice(0, 120) };
  }
}

const which = process.argv[2];
const worker = await load(which);
const rows = [];
for (const [label, ua] of UAS) {
  for (const p of PAGES) {
    const r = await hit(worker, p, ua);
    rows.push([label, p, r.status, r.blocked === null ? '(none)' : r.blocked, r.len]);
  }
}
console.log('UA\tPATH\tSTATUS\tX-Blocked\tBYTES');
for (const r of rows) console.log(r.join('\t'));
