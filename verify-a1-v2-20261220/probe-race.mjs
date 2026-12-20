// 并发串扰探针：健康请求（慢 DB）与失败请求（快失败 DB）交错，看健康请求是否被误判 degraded
import { pathToFileURL } from 'node:url';
const which = process.argv[2];
globalThis.caches = { default: { match: async () => null, put: async () => undefined, delete: async () => false } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const slowHealthyDB = {
  prepare: () => ({ bind(){return this;},
    first: async () => { await sleep(60); return { cnt: 5, events: 5, feedback: 1, ts: 1, event_type: 'pageview', product: 'x' }; },
    all: async () => { await sleep(60); return { results: [] }; },
    run: async () => { await sleep(10); return { meta: { changes: 1 } }; } }),
  batch: async () => [], exec: async () => ({ success: true }),
};
const fastFailingDB = {
  prepare: () => ({ bind(){return this;},
    first: async () => { await sleep(10); throw new Error('D1_ERROR: race-probe'); },
    all: async () => { await sleep(10); throw new Error('D1_ERROR: race-probe'); },
    run: async () => { throw new Error('D1_ERROR: race-probe'); } }),
  batch: async () => { throw new Error('D1_ERROR: race-probe'); }, exec: async () => { throw new Error('x'); },
};
const w = (await import(pathToFileURL(which).href + '?r=' + Math.random())).default;
const ctx = { waitUntil(){}, passThroughOnException(){} };
const call = (db, q) => w.fetch(new Request(`https://fengsheng.tech/api/stats/health?${q}`, {
  headers: { Host: 'fengsheng.tech', 'User-Agent': 'Mozilla/5.0 Chrome/120.0', Origin: 'https://fengsheng.tech', 'CF-Connecting-IP': '10.0.0.9' },
}), { DB: db }, ctx).then(async r => ({ status: r.status, body: await r.json() }));

const healthy = call(slowHealthyDB, 'h=1');          // 慢、健康
await sleep(5);
const failing = call(fastFailingDB, 'f=1');          // 快、失败
const [h, f] = await Promise.all([healthy, failing]);
console.log(`${which.includes('v2') ? 'v2(68db16b)' : 'v1(b464e37)'}  健康请求: status=${h.body.status} db=${h.body.db} db_connected=${h.body.db_connected}  |  失败请求: status=${f.body.status} db=${f.body.db}`);
