import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();
const tmpDir = await mkdtemp(path.join(tmpdir(), 'fs-stats-sources-'));
const workerPath = path.join(tmpDir, 'worker.mjs');
await copyFile(path.join(ROOT, '_worker.js'), workerPath);
const worker = (await import(pathToFileURL(workerPath).href)).default;

globalThis.caches = {
  default: {
    match: async () => null,
    put: async () => undefined,
  },
};

function createDb({ rows = [], error = null } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return {
        bind(...params) {
          return {
            async all() {
              calls.push({ sql, params });
              if (error) throw error;
              return { results: rows };
            },
          };
        },
      };
    },
  };
}

let callSequence = 0;
async function call(pathname, env, options = {}) {
  if (!options.method && pathname.startsWith('/api/stats/sources')) {
    pathname += `${pathname.includes('?') ? '&' : '?'}_test=${++callSequence}`;
  }
  const request = new Request(`https://fengsheng.tech${pathname}`, {
    method: options.method || 'GET',
    headers: {
      Host: 'fengsheng.tech',
      Origin: 'https://fengsheng.tech',
      'User-Agent': 'Mozilla/5.0',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const response = await worker.fetch(request, env, ctx);
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON response */ }
  return { status: response.status, json, text };
}

const sourceRows = [
  { uid: 'u1', event_type: 'pageview', product: 'workspace', referrer: 'https://www.baidu.com/s?wd=x', utm_source: '', utm_medium: '', utm_campaign: '', ref: '', source: '{}', data: '{}' },
  { uid: 'u1', event_type: 'scroll_depth', product: 'workspace', referrer: '', source: '{}', data: '{"depth":75}' },
  { uid: 'u1', event_type: 'click', product: 'workspace', referrer: '', source: '{}', data: '{}' },
  { uid: 'u2', event_type: 'pageview', product: 'knowledge', referrer: 'https://www.google.com/search?q=x', utm_source: '', utm_medium: '', source: '{}', data: '{}' },
  { uid: 'u2', event_type: 'scroll_depth', product: 'knowledge', data: '{"depth":100}' },
  { uid: 'u3', event_type: 'pageview', product: 'mini-program', referrer: '', utm_source: 'wechat', utm_medium: 'miniprogram', source: '{}', data: '{}' },
  { uid: 'u4', event_type: 'pageview', product: 'home', referrer: '', utm_source: 'newsletter', utm_medium: 'email', source: '{}', data: '{}' },
  { uid: 'u5', event_type: 'click', product: 'home', referrer: 'https://m.weibo.cn/123', source: '{}', data: '{}' },
  { uid: 'u6', event_type: 'pageview', product: 'entry', referrer: '', utm_source: '', utm_medium: '', ref: '', source: JSON.stringify({ utm_source: 'zhihu', utm_medium: 'social' }), data: '{}' },
  { uid: 'u6', event_type: 'scroll_depth', product: 'entry', data: '{"depth":50}' },
  { uid: 'u9', event_type: 'scroll_depth', product: 'entry', data: '{}' },
  { uid: 'u7', event_type: 'pageview', product: 'reports', referrer: 'https://fengsheng.tech/workspace/', source: '{}', data: '{}' },
  { uid: 'u8', event_type: 'pageview', product: 'home', referrer: '', source: '{}', data: '{}' },
];

test('sources API returns web/mini-program UV, normalized acquisition and scroll quality', async () => {
  const db = createDb({ rows: sourceRows });
  const response = await call('/api/stats/sources?days=30', { DB: db });

  assert.equal(response.status, 200, response.text.slice(0, 500));
  assert.equal(response.json.window.days, 30);
  assert.equal(response.json.totals.uv, 7, 'click-only uid must not be counted as UV');
  assert.equal(response.json.totals.pv, 7);
  assert.equal(response.json.totals.clicks, 2);
  assert.equal(response.json.web.uv, 6);
  assert.equal(response.json.web.pv, 6);
  assert.equal(response.json.mini_program.uv, 1);
  assert.equal(response.json.mini_program.pv, 1);
  assert.equal(response.json.scroll.users, 3);
  assert.equal(response.json.scroll.events, 3);
  assert.equal(response.json.scroll.avg_max_depth, 75);
  assert.match(response.json.notes.clicks, /参考/);

  const byKey = Object.fromEntries(response.json.sources.by_pv.map(item => [item.key, item]));
  assert.equal(byKey.baidu.pv, 1);
  assert.equal(byKey.baidu.category, 'organic_search');
  assert.equal(byKey.google.category, 'organic_search');
  assert.equal(byKey.newsletter.category, 'email');
  assert.equal(byKey.zhihu.category, 'social');
  assert.equal(byKey.direct.pv, 1);
  assert.equal(byKey.internal.category, 'internal');
  assert.equal(byKey.weibo, undefined, 'click-only referrer must not be counted as a pageview source');

  const categories = Object.fromEntries(response.json.sources.categories.map(item => [item.category, item]));
  assert.equal(categories.organic_search.pv, 2);
  assert.equal(categories.organic_search.share_pct, 33.3);
  assert.equal(categories.social.pv, 1);
  assert.equal(categories.direct.pv, 1);
});

test('sources API classifies mobile search and social hostnames', async () => {
  const db = createDb({
    rows: [
      { uid: 'm1', event_type: 'pageview', product: 'home', referrer: 'https://m.baidu.com/s?wd=x', source: '{}' },
      { uid: 'm2', event_type: 'pageview', product: 'home', referrer: 'https://m.weibo.cn/detail/1', source: '{}' },
      { uid: 'm3', event_type: 'pageview', product: 'home', referrer: 'https://search.example.net/', utm_medium: 'organic', source: '{}' },
    ],
  });
  const response = await call('/api/stats/sources?days=7', { DB: db });
  const byKey = Object.fromEntries(response.json.sources.by_pv.map(item => [item.key, item]));

  assert.equal(byKey.baidu.category, 'organic_search');
  assert.equal(byKey.weibo.category, 'social');
  assert.equal(byKey['search-example-net'].category, 'organic_search');
});

test('sources API preserves unicode UTM identity and ignores invalid depth samples', async () => {
  const db = createDb({
    rows: [
      { uid: 'cn1', event_type: 'pageview', product: 'home', utm_source: '小红书', source: '{}' },
      { uid: 'cn2', event_type: 'pageview', product: 'home', utm_source: '知乎', source: '{}' },
      { uid: 'depth1', event_type: 'scroll_depth', product: 'home', data: '{}' },
      { uid: 'depth2', event_type: 'scroll_depth', product: 'home', data: '{"depth":"bad"}' },
    ],
  });
  const response = await call('/api/stats/sources?days=7', { DB: db });

  assert.equal(response.status, 200);
  assert.equal(response.json.sources.by_pv.length, 2);
  assert.deepEqual(response.json.sources.by_pv.map(item => item.label).sort(), ['小红书', '知乎']);
  assert.equal(response.json.scroll.users, 0);
  assert.equal(response.json.scroll.avg_max_depth, null);
});

test('sources API clamps days, caps the source table at 20 and returns null depth without samples', async () => {
  const rows = Array.from({ length: 25 }, (_, index) => ({
    uid: `u${index}`,
    event_type: 'pageview',
    product: 'home',
    referrer: `https://source${index}.example/path`,
    source: '{}',
  }));
  const db = createDb({ rows });
  const response = await call('/api/stats/sources?days=999', { DB: db });

  assert.equal(response.status, 200);
  assert.equal(response.json.window.days, 90);
  assert.equal(response.json.sources.by_pv.length, 20);
  assert.equal(response.json.sources.categories[0].category, 'referral');
  assert.equal(response.json.scroll.avg_max_depth, null);
  assert.ok(Number.isInteger(db.calls[0].params[0]));
});

test('sources API does not turn D1 failure into zero traffic', async () => {
  const db = createDb({ error: new Error('D1 read limit exceeded') });
  const response = await call('/api/stats/sources?days=7', { DB: db });

  assert.equal(response.status, 503);
  assert.equal(response.json.available, false);
  assert.equal(response.json.error, 'stats_sources_query_failed');
  assert.equal('totals' in response.json, false);
});

test('sources API reports budget exhaustion as unavailable instead of zero traffic', async () => {
  let dbPrepared = false;
  const env = {
    DB: { prepare() { dbPrepared = true; throw new Error('D1 must not be queried'); } },
    FEEDBACK_KV: {
      async get() { return JSON.stringify({ day: new Date().toISOString().slice(0, 10), used: 4_000_000 }); },
      async put() { throw new Error('should not reserve when budget exhausted'); },
    },
  };
  const response = await call('/api/stats/sources?days=1', env);

  assert.equal(response.status, 503);
  assert.equal(response.json.available, false);
  assert.equal(response.json.reason, 'd1_daily_row_budget_exhausted');
  assert.equal(dbPrepared, false);
});

test('event POST backfills top-level UTM fields from the nested source object', async () => {
  const bound = [];
  const db = {
    prepare() {
      return {
        bind(...params) {
          bound.push(params);
          return { meta: { changes: 1 } };
        },
      };
    },
    async batch() {
      return [{ meta: { changes: 1 } }];
    },
  };
  const response = await call('/api/events', { DB: db }, {
    method: 'POST',
    body: {
      uid: 'utm-test-user',
      type: 'pageview',
      product: 'entry',
      page: '/entry/',
      source: {
        utm_source: 'zhihu',
        utm_medium: 'social',
        utm_campaign: 'winter',
        ref: 'zhihu-origin',
      },
      ts: Date.now(),
    },
  });

  assert.equal(response.status, 200, response.text);
  assert.equal(response.json.stored, 1);
  assert.ok(bound.length >= 1);
  assert.equal(bound[0][7], 'zhihu');
  assert.equal(bound[0][8], 'social');
  assert.equal(bound[0][9], 'winter');
  assert.equal(bound[0][10], 'zhihu-origin');
});
