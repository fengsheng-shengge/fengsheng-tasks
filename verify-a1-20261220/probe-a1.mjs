// A1 复验：503 / 400 / health / 429 四处语义行为探针（每用例独立模块实例）
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = process.argv[3] || '/tmp/a1/repo';
const which = process.argv[2];

globalThis.caches = { default: { match: async () => null, put: async () => undefined, delete: async () => false } };

const assets = {
  fetch: async req => {
    const url = new URL(req.url);
    const rel = decodeURIComponent(url.pathname);
    let file = path.normalize(path.join(ROOT, rel));
    if (rel.endsWith('/')) file = path.join(file, 'index.html');
    try { return new Response(await readFile(file), { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }); }
    catch { return new Response('not found', { status: 404 }); }
  },
};

const throwingDB = {
  prepare: () => ({
    bind() { return this; },
    first: async () => { throw new Error('D1_ERROR: simulated database is down'); },
    all: async () => { throw new Error('D1_ERROR: simulated database is down'); },
    run: async () => { throw new Error('D1_ERROR: simulated database is down'); },
  }),
  batch: async () => { throw new Error('D1_ERROR: simulated batch failure'); },
  exec: async () => { throw new Error('D1_ERROR: simulated exec failure'); },
};

const okDB = {
  prepare: () => ({
    bind() { return this; },
    first: async () => ({ cnt: 0, events: 0, feedback: 0, ts: 0, event_type: 'pageview', product: 'x', ok: 1 }),
    all: async () => ({ results: [] }),
    run: async () => ({ meta: { changes: 1 } }),
  }),
  batch: async stmts => (stmts || []).map(() => ({ meta: { changes: 1 } })),
  exec: async () => ({ success: true }),
};

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };

async function fresh() {
  return (await import(pathToFileURL(which).href + `?r=${Math.random()}`)).default;
}

function mkEnv(db) { return { ASSETS: assets, DB: db }; }

async function req(worker, pathname, { method = 'GET', ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36', body, db = okDB, sameOrigin = false } = {}) {
  const headers = { Host: 'fengsheng.tech' };
  if (ua !== null) headers['User-Agent'] = ua;
  if (sameOrigin) { headers['Origin'] = 'https://fengsheng.tech'; headers['Sec-Fetch-Site'] = 'same-origin'; }
  const init = { method, headers };
  if (body !== undefined) init.body = body;
  const r = await worker.fetch(new Request(`https://fengsheng.tech${pathname}`, init), mkEnv(db), ctx);
  const text = await r.text();
  return { status: r.status, text, headers: r.headers };
}

const rows = [];
const push = (name, o) => rows.push([name, o.status, o.headers.get('retry-after') ?? '(none)', o.headers.get('x-ratelimit-scope') ?? '(none)', o.text.slice(0, 150).replace(/\s+/g, ' ')]);

// 1) 503 写入失败 → UPSTREAM_BUSY
{
  const w = await fresh();
  push('events DB 写入失败', await req(w, '/api/events', { method: 'POST', body: JSON.stringify({ type: 'pageview', uid: 'u-test' }), db: throwingDB, sameOrigin: true }));
}
// 2) 400 空体
{
  const w = await fresh();
  push('events 空体', await req(w, '/api/events', { method: 'POST', body: '', sameOrigin: true }));
}
// 3) 400 非法 JSON
{
  const w = await fresh();
  push('events 非法 JSON', await req(w, '/api/events', { method: 'POST', body: 'not-json{{{', sameOrigin: true }));
}
// 4) 400 缺 type
{
  const w = await fresh();
  push('events 缺 type', await req(w, '/api/events', { method: 'POST', body: JSON.stringify({ uid: 'u1' }), sameOrigin: true }));
}
// 5) health 降级（D1 抛错）
{
  const w = await fresh();
  push('stats/health DB 抛错', await req(w, '/api/stats/health', { db: throwingDB }));
}
// 6) health 正常（D1 正常）
{
  const w = await fresh();
  push('stats/health DB 正常', await req(w, '/api/stats/health', { db: okDB }));
}
// 7) 429 普通 UA（全局 120 桶）
{
  const w = await fresh();
  let last;
  for (let i = 1; i <= 125; i++) { last = await req(w, `/search?q=a${i}`); if (i === 1 || i === 120 || i === 121 || i === 125) push(`/search 普通 UA 第 ${i} 次`, last); }
}
// 8) 429 搜索 UA（600 桶）
{
  const w = await fresh();
  const BAI = 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)';
  let last;
  for (let i = 1; i <= 605; i++) { last = await req(w, `/search?q=b${i}`, { ua: BAI }); if (i === 300 || i === 600 || i === 601) push(`/search 搜索 UA 第 ${i} 次`, last); }
}
console.log(`目标: ${which}`);
console.log('CASE\tSTATUS\tRetry-After\tX-RateLimit-Scope\tBODY(截断)');
for (const r of rows) console.log(r.join('\t'));
