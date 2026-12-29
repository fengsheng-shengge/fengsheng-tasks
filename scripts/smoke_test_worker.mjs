// 部署前本地冒烟：直接加载 _worker.js，用本地 data/ 模拟 ASSETS，验证四条核心接口。
import { copyFile, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(process.cwd());

// _worker.js 没有 "type":"module"，复制成 .mjs 后再 import
const tmpDir = await mkdtemp(path.join(tmpdir(), 'fs-worker-smoke-'));
const workerPath = path.join(tmpDir, 'worker.mjs');
await copyFile(path.join(ROOT, '_worker.js'), workerPath);
const worker = (await import(pathToFileURL(workerPath).href)).default;

// Worker 运行时依赖的全局缓存。预置修复前 v10 详情响应，确保发布时升级缓存键，
// 不让数组层级的旧 active=[] 继续从边缘缓存返回。
const staleEntryCacheKey = 'https://cache.local/v10/api/entry?id=PRE-FINA-082';
const staleEntryResponse = new Response(JSON.stringify({
  id: 'PRE-FINA-082',
  layerPath: [{ layer: 'dao', label: '道', active: false }],
}), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
globalThis.caches = {
  default: {
    match: async request => request.url === staleEntryCacheKey ? staleEntryResponse.clone() : null,
    put: async () => undefined,
    delete: async () => false,
  },
};

const manifest = JSON.parse(await readFile(path.join(ROOT, 'data/domains/_manifest.json'), 'utf8'));
const domainNames = Array.isArray(manifest.domains)
  ? manifest.domains.map(d => (typeof d === 'string' ? d : d && d.domain)).filter(Boolean)
  : Object.keys(manifest.files || manifest.counts || {});
const firstDomain = domainNames[0];
const firstFile = (manifest.files && manifest.files[firstDomain]) || `${firstDomain}.json`;
const firstShard = JSON.parse(
  await readFile(path.join(ROOT, 'data/domains', firstFile), 'utf8')
);
const firstEntry = firstShard.find(e => e && e.id);

const env = {
  ASSETS: {
    fetch: async req => {
      const url = new URL(req.url);
      let rel;
      try {
        rel = decodeURIComponent(url.pathname);
      } catch {
        rel = url.pathname;
      }
      let file = path.normalize(path.join(ROOT, rel));
      if (!file.startsWith(ROOT)) return new Response('forbidden', { status: 403 });
      if (rel.endsWith('/')) file = path.join(file, 'index.html');
      try {
        const body = await readFile(file);
        return new Response(body, {
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        });
      } catch {
        return new Response('not found', { status: 404 });
      }
    },
  },
};
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };

async function call(pathname) {
  const req = new Request(`https://fengsheng.tech${pathname}`, {
    headers: {
      Host: 'fengsheng.tech',
      Origin: 'https://fengsheng.tech',
      'User-Agent': 'Mozilla/5.0',
    },
  });
  const resp = await worker.fetch(req, env, ctx);
  const text = await resp.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: resp.status, json, text };
}

const failures = [];
function check(name, ok, detail) {
  if (ok) {
    console.log(`  ✅ ${name}: ${detail}`);
  } else {
    console.log(`  ❌ ${name}: ${detail}`);
    failures.push(name);
  }
}

console.log(`manifest total=${manifest.total} domains=${domainNames.length} first=${firstDomain}`);

const stats = await call('/api/knowledge-stats');
check(
  'GET /api/knowledge-stats',
  stats.status === 200 && stats.json && stats.json.total_entries === manifest.total && (stats.json.domains || []).length > 0,
  `HTTP ${stats.status}, total_entries=${stats.json && stats.json.total_entries}, domains=${stats.json && (stats.json.domains || []).length}`
);

const all = await call('/api/entries?limit=10000');
check(
  'GET /api/entries?limit=10000',
  all.status === 200 && all.json && all.json.total === manifest.total && (all.json.entries || []).length > 0,
  `HTTP ${all.status}, total=${all.json && all.json.total}, entries=${all.json && (all.json.entries || []).length}`
);

if (firstEntry) {
  const detail = await call(`/api/entry?id=${encodeURIComponent(firstEntry.id)}`);
  check(
    'GET /api/entry?id=',
    detail.status === 200 && detail.json && detail.json.id === firstEntry.id,
    `HTTP ${detail.status}, id=${detail.json && detail.json.id}`
  );
} else {
  check('GET /api/entry?id=', false, '首个域分片没有可用条目');
}

for (const [entryId, expectedLayers] of [
  ['PRE-FINA-082', ['dao']],
  ['CAR-SKILL-015', ['dao', 'shu']],
]) {
  const detail = await call(`/api/entry?id=${encodeURIComponent(entryId)}`);
  const activeLayers = detail.json && Array.isArray(detail.json.layerPath)
    ? detail.json.layerPath.filter(item => item.active).map(item => item.layer)
    : null;
  check(
    `GET /api/entry layerPath ${entryId}`,
    detail.status === 200 && JSON.stringify(activeLayers) === JSON.stringify(expectedLayers),
    `HTTP ${detail.status}, active=${JSON.stringify(activeLayers)}, expected=${JSON.stringify(expectedLayers)}`
  );
}

const q =
  firstEntry && firstEntry.name && firstEntry.name.length >= 2
    ? firstEntry.name.slice(0, 2)
    : (firstDomain || '租房').slice(0, 2);
const search = await call(`/api/search?q=${encodeURIComponent(q)}`);
check(
  'GET /api/search?q=',
  search.status === 200 && search.json && search.json.total > 0,
  `HTTP ${search.status}, q=${q}, total=${search.json && search.json.total}`
);

const domain = await call(`/api/entries?domain=${encodeURIComponent(firstDomain)}&limit=3`);
check(
  'GET /api/entries?domain=',
  domain.status === 200 && domain.json && domain.json.total > 0,
  `HTTP ${domain.status}, domain=${firstDomain}, total=${domain.json && domain.json.total}`
);

const wotuPacks = await call('/api/wotu/packs');
const wotuPackList = wotuPacks.json && Array.isArray(wotuPacks.json.packs) ? wotuPacks.json.packs : [];
const preBroker = wotuPackList.find(p => p.id === 'PRE-BROKER');
const scheduleOk = preBroker && Array.isArray(preBroker.days) && preBroker.days.length === 7
  && preBroker.days.every((day, index) => day.day === index + 1
    && ['cognition', 'skill', 'practice'].includes(day.phase)
    && typeof day.title === 'string' && day.title.length > 0
    && typeof day.task === 'string' && day.task.length > 0);
check(
  'GET /api/wotu/packs v2.1 PRE-BROKER',
  wotuPacks.status === 200 && wotuPacks.json?.version === '2.1'
    && !!preBroker && scheduleOk
    && Array.isArray(preBroker.assessments) && preBroker.assessments.length > 0
    && typeof preBroker.mentor_ratio === 'string' && preBroker.mentor_ratio.length > 0
    && typeof preBroker.outcome_note === 'string' && preBroker.outcome_note.length > 0
    && !!wotuPacks.json.jobs?.broker && !!wotuPacks.json.jobs?.lease,
  `HTTP ${wotuPacks.status}, version=${wotuPacks.json?.version}, packs=${wotuPackList.length}, days=${preBroker?.days?.length}, legacyJobs=${Object.keys(wotuPacks.json?.jobs || {}).join('|')}`
);

const preBrokerPage = await call('/wotu/PRE-BROKER/');
check(
  'GET /wotu/PRE-BROKER/',
  preBrokerPage.status === 200 && preBrokerPage.text.includes('id="pkg-section"')
    && preBrokerPage.text.includes('<title>风声聚匠星云 · 预备经纪人 7 天训练</title>')
    && preBrokerPage.text.includes('<link rel="canonical" href="https://fengsheng.tech/wotu/PRE-BROKER/">'),
  `HTTP ${preBrokerPage.status}, bytes=${preBrokerPage.text.length}`
);
const legacyWotu = await call('/wotu/?job=broker');
check('GET /wotu/?job=broker 保持可用', legacyWotu.status === 200, `HTTP ${legacyWotu.status}`);

// 2026-12-29：场景练习页首访 503 回归 —— 页面本身必须 200，503 只在埋点链路出现过。
const practicePage = await call('/academy/practice/');
check(
  'GET /academy/practice/',
  practicePage.status === 200 && practicePage.text.includes('场景练习'),
  `HTTP ${practicePage.status}, bytes=${practicePage.text.length}`
);

async function postEvent(payload, envOverride) {
  const req = new Request('https://fengsheng.tech/api/event', {
    method: 'POST',
    headers: {
      Host: 'fengsheng.tech',
      Origin: 'https://fengsheng.tech',
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0',
    },
    body: JSON.stringify(payload),
  });
  const resp = await worker.fetch(req, envOverride, ctx);
  const text = await resp.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: resp.status, json, text };
}

const eventPayload = {
  type: 'pageview',
  url: 'https://fengsheng.tech/academy/practice/',
  page: '/academy/practice/',
  product: 'academy-practice',
  title: '场景练习',
  uid: 'smoke-user',
  ts: 1767000000000,
  data: {},
};

const healthyDb = {
  prepare: () => ({ bind: () => ({}) }),
  batch: async statements => statements.map(() => ({ meta: { changes: 1 } })),
};
const storedEvent = await postEvent(eventPayload, { ...env, DB: healthyDb });
check(
  'POST /api/event 正常落库',
  storedEvent.status === 200 && storedEvent.json && storedEvent.json.ok === true && storedEvent.json.stored === 1,
  `HTTP ${storedEvent.status}, stored=${storedEvent.json && storedEvent.json.stored}`
);

let quotaBatchCalls = 0;
const quotaDb = {
  prepare: () => ({ bind: () => ({}) }),
  batch: async () => {
    quotaBatchCalls += 1;
    throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue.");
  },
};
const quotaEvent = await postEvent({ ...eventPayload, ts: 1767000000001 }, { ...env, DB: quotaDb });
check(
  'POST /api/event D1 额度耗尽不返回 5xx',
  quotaEvent.status === 200 && quotaEvent.json && quotaEvent.json.ok === false
    && quotaEvent.json.reason === 'd1_quota_exhausted' && quotaEvent.json.dropped === 1,
  `HTTP ${quotaEvent.status}, reason=${quotaEvent.json && quotaEvent.json.reason}, dropped=${quotaEvent.json && quotaEvent.json.dropped}`
);
const quotaEventAgain = await postEvent({ ...eventPayload, ts: 1767000000002 }, { ...env, DB: quotaDb });
check(
  'POST /api/event 额度耗尽后短路不再打 D1',
  quotaEventAgain.status === 200 && quotaEventAgain.json && quotaEventAgain.json.reason === 'd1_quota_exhausted'
    && quotaBatchCalls === 1,
  `HTTP ${quotaEventAgain.status}, batchCalls=${quotaBatchCalls}`
);

for (const gonePath of [
  '/quality-test/', '/survey/', '/shuowenjiedao/',
  '/quality-test.html', '/survey.html', '/shuowenjiedao.html',
]) {
  const gone = await call(gonePath);
  check(`GET ${gonePath} → 410`, gone.status === 410, `HTTP ${gone.status}`);
}

if (failures.length) {
  console.error(`\n❌ 冒烟失败: ${failures.join(', ')}`);
  process.exit(1);
}
console.log('\n✅ Worker 冒烟测试全部通过');
