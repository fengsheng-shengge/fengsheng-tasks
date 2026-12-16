// 新域字典字段自测：临时样例验证透传/过滤，真实数据验证缺失时接口正常。
import { copyFile, mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(process.cwd());
const NEW_FIELDS = ['trade_class', 'trade_parent', 'domain_source', 'dispute_not_migrated'];

globalThis.caches = {
  default: {
    match: async () => null,
    put: async () => undefined,
    delete: async () => false,
  },
};

async function loadWorker() {
  const dir = await mkdtemp(path.join(tmpdir(), 'fs-domain-fields-'));
  const workerPath = path.join(dir, 'worker.mjs');
  await copyFile(path.join(ROOT, '_worker.js'), workerPath);
  const worker = (await import(pathToFileURL(workerPath).href)).default;
  return worker;
}

function assetsEnv(root) {
  return {
    ASSETS: {
      fetch: async req => {
        const url = new URL(req.url);
        let rel;
        try {
          rel = decodeURIComponent(url.pathname);
        } catch {
          rel = url.pathname;
        }
        const file = path.normalize(path.join(root, rel));
        if (!file.startsWith(root)) return new Response('forbidden', { status: 403 });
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
}

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };

async function call(worker, env, pathname, init = {}) {
  const req = new Request(`https://fengsheng.tech${pathname}`, {
    ...init,
    headers: {
      Host: 'fengsheng.tech',
      Origin: 'https://fengsheng.tech',
      'User-Agent': 'Mozilla/5.0',
      ...(init.headers || {}),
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

async function makeFixture() {
  const dir = await mkdtemp(path.join(tmpdir(), 'fs-domain-fixture-'));
  const domainsDir = path.join(dir, 'data', 'domains');
  await mkdir(domainsDir, { recursive: true });
  await writeFile(
    path.join(domainsDir, '_manifest.json'),
    JSON.stringify({
      version: '2.0',
      total: 3,
      domains: 1,
      files: { 测试域: '测试域.json' },
      counts: { 测试域: 3 },
    })
  );
  await writeFile(
    path.join(domainsDir, '测试域.json'),
    JSON.stringify([
      {
        id: 'T-001',
        name: '带全部新字段的条目',
        domain: '测试域',
        sceneDomain: '测试域',
        subScene: '子场景A',
        entryType: 'INFO',
        severity: 'medium',
        priority: 'P1',
        tags: { clientType: ['buyer'], stage: ['pre'], layer: ['fa'] },
        consumerQ: 'q1',
        trade_class: 'transfer',
        trade_parent: 'trade_service',
        domain_source: '旧域A',
        dispute_not_migrated: false,
      },
      {
        id: 'T-002',
        name: '只有 subScene 的条目',
        domain: '测试域',
        sceneDomain: '测试域',
        subScene: '子场景B',
        entryType: 'INFO',
        severity: 'soft',
        priority: 'P2',
        tags: { clientType: ['buyer'], stage: ['pre'], layer: ['dao'] },
        consumerQ: 'q2',
      },
      {
        id: 'T-003',
        name: '无新字段的条目',
        domain: '测试域',
        sceneDomain: '测试域',
        entryType: 'INFO',
        severity: 'soft',
        priority: 'P3',
        tags: { clientType: ['owner'], stage: ['post'], layer: ['shu'] },
        consumerQ: 'q3',
      },
    ])
  );
  return dir;
}

function byId(entries, id) {
  return (entries || []).find(e => e.id === id);
}

async function testFixture() {
  console.log('\n[1] 临时样例：透传 / subScene 过滤 / 无占位');
  const dir = await makeFixture();
  const worker = await loadWorker();
  const env = assetsEnv(dir);

  const all = await call(worker, env, '/api/entries?domain=%E6%B5%8B%E8%AF%95%E5%9F%9F&limit=100');
  const e1 = byId(all.json && all.json.entries, 'T-001');
  const e2 = byId(all.json && all.json.entries, 'T-002');
  const e3 = byId(all.json && all.json.entries, 'T-003');
  check(
    'GET /api/entries 透传新字段',
    all.status === 200 &&
      all.json &&
      all.json.total === 3 &&
      e1 &&
      e1.subScene === '子场景A' &&
      e1.trade_class === 'transfer' &&
      e1.trade_parent === 'trade_service' &&
      e1.domain_source === '旧域A' &&
      e1.dispute_not_migrated === false,
    `HTTP ${all.status}, total=${all.json && all.json.total}, trade_class=${e1 && e1.trade_class}`
  );
  check(
    '缺失字段不塞空值',
    !!e2 && NEW_FIELDS.every(k => !(k in e2)) && !!e3 && !('subScene' in e3) && NEW_FIELDS.every(k => !(k in e3)),
    `T-002 keys=${e2 && Object.keys(e2).join(',')}`
  );

  const filtered = await call(
    worker,
    env,
    '/api/entries?domain=%E6%B5%8B%E8%AF%95%E5%9F%9F&subScene=%E5%AD%90%E5%9C%BA%E6%99%AFA&limit=100'
  );
  check(
    'GET /api/entries?subScene= 按值过滤',
    filtered.status === 200 &&
      filtered.json &&
      filtered.json.total === 1 &&
      filtered.json.entries.length === 1 &&
      filtered.json.entries[0].id === 'T-001',
    `HTTP ${filtered.status}, total=${filtered.json && filtered.json.total}`
  );

  const miss = await call(
    worker,
    env,
    '/api/entries?domain=%E6%B5%8B%E8%AF%95%E5%9F%9F&subScene=__nope__&limit=100'
  );
  check(
    'GET /api/entries?subScene= 不匹配返回 0',
    miss.status === 200 && miss.json && miss.json.total === 0,
    `HTTP ${miss.status}, total=${miss.json && miss.json.total}`
  );

  const dictFiltered = await call(
    worker,
    env,
    '/api/dictionary?domain=%E6%B5%8B%E8%AF%95%E5%9F%9F&subScene=%E5%AD%90%E5%9C%BA%E6%99%AFB&pageSize=100'
  );
  check(
    'GET /api/dictionary?subScene= 按值过滤',
    dictFiltered.status === 200 &&
      dictFiltered.json &&
      dictFiltered.json.total === 1 &&
      dictFiltered.json.entries[0].id === 'T-002',
    `HTTP ${dictFiltered.status}, total=${dictFiltered.json && dictFiltered.json.total}`
  );

  const dictAll = await call(worker, env, '/api/dictionary?domain=%E6%B5%8B%E8%AF%95%E5%9F%9F&pageSize=100');
  const d1 = byId(dictAll.json && dictAll.json.entries, 'T-001');
  const d2 = byId(dictAll.json && dictAll.json.entries, 'T-002');
  const d3 = byId(dictAll.json && dictAll.json.entries, 'T-003');
  check(
    'GET /api/dictionary 透传新字段且无占位',
    dictAll.status === 200 &&
      dictAll.json &&
      d1 &&
      d1.trade_class === 'transfer' &&
      d1.dispute_not_migrated === false &&
      d2 &&
      NEW_FIELDS.every(k => !(k in d2)) &&
      d3 &&
      NEW_FIELDS.every(k => !(k in d3)),
    `HTTP ${dictAll.status}, T-001 trade_parent=${d1 && d1.trade_parent}`
  );

  const exported = await call(worker, env, '/api/dictionary/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      format: 'json',
      fields: ['id', 'name', ...NEW_FIELDS],
      filters: { domain: '测试域' },
    }),
  });
  const x1 = byId(exported.json && exported.json.entries, 'T-001');
  const x2 = byId(exported.json && exported.json.entries, 'T-002');
  check(
    'POST /api/dictionary/export 透传新字段且无占位',
    exported.status === 200 &&
      exported.json &&
      x1 &&
      x1.trade_class === 'transfer' &&
      x1.domain_source === '旧域A' &&
      x1.dispute_not_migrated === false &&
      x2 &&
      NEW_FIELDS.every(k => !(k in x2)),
    `HTTP ${exported.status}, T-001 keys=${x1 && Object.keys(x1).join(',')}`
  );

  const csv = await call(worker, env, '/api/dictionary/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      format: 'csv',
      fields: ['id', 'trade_class', 'dispute_not_migrated'],
      filters: { domain: '测试域', subScene: '子场景A' },
    }),
  });
  check(
    'POST /api/dictionary/export CSV 保留 false 且支持 subScene',
    csv.status === 200 && /"T-001","transfer","false"/.test(csv.text) && !/"T-002"/.test(csv.text),
    `HTTP ${csv.status}, 行=T-001 only`
  );
}

async function testRealData() {
  console.log('\n[2] 真实数据：无新字段时接口正常，现有字段/条数不变');
  const sourceData = JSON.parse(await readFile(path.join(ROOT, 'data/entries.json'), 'utf8'));
  const sourceEntries = Array.isArray(sourceData) ? sourceData : sourceData.entries;
  if (!Array.isArray(sourceEntries)) throw new Error('data/entries.json 不是词条数组');
  const expectedTotal = sourceEntries.length;
  const manifest = JSON.parse(await readFile(path.join(ROOT, 'data/domains/_manifest.json'), 'utf8'));
  check(
    '主库条数与分片 manifest 一致',
    manifest.total === expectedTotal,
    `entries=${expectedTotal}, manifest.total=${manifest.total}`
  );
  const worker = await loadWorker();
  const env = assetsEnv(ROOT);
  const stats = await call(worker, env, '/api/knowledge-stats');
  const all = await call(worker, env, '/api/entries?limit=10000');
  const returnedEntries = all.json && all.json.entries || [];
  const invalidPlaceholders = returnedEntries.filter(e => NEW_FIELDS.some(k => {
    if (!(k in e)) return false;
    const value = e[k];
    return value === null || (typeof value === 'string' && value.trim() === '');
  }));
  check(
    'GET /api/knowledge-stats 与当前主库条数一致',
    stats.status === 200 && stats.json && stats.json.total_entries === expectedTotal,
    `HTTP ${stats.status}, total_entries=${stats.json && stats.json.total_entries}, expected=${expectedTotal}`
  );
  check(
    `GET /api/entries 全量正常且条数=${expectedTotal}`,
    all.status === 200 && all.json && all.json.total === expectedTotal && returnedEntries.length === expectedTotal,
    `HTTP ${all.status}, total=${all.json && all.json.total}, returned=${returnedEntries.length}, expected=${expectedTotal}`
  );
  check(
    '已登记的新域字段不含 null/空白占位',
    invalidPlaceholders.length === 0,
    `非法占位条目=${invalidPlaceholders.length}`
  );
  check(
    '现有 subScene 字段保持原样',
    (all.json && all.json.entries || []).every(e => typeof e.subScene === 'string' && e.subScene.length > 0),
    '全部条目均有非空 subScene'
  );
}

await testFixture();
await testRealData();

if (failures.length) {
  console.error(`\n❌ 新域字段自测失败: ${failures.join(', ')}`);
  process.exit(1);
}
console.log('\n✅ 新域字段自测全部通过');
