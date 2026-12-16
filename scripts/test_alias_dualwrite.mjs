// D-02 同义对双写最小自测：
//   1) tenant 词条在双写后 tenant/renter 两套值都能查到；
//   2) alias 表损坏 / 缺失时接口降级为原样返回，不 500。
import { copyFile, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(process.cwd());
const ALIAS_REL = '/data/alias/customer_type.v0.9.json';
const tmpDir = await mkdtemp(path.join(tmpdir(), 'fs-alias-test-'));

globalThis.caches = {
  default: {
    match: async () => null,
    put: async () => undefined,
    delete: async () => false,
  },
};

const failures = [];
function check(name, ok, detail) {
  if (ok) {
    console.log(`  ✅ ${name}: ${detail}`);
  } else {
    console.log(`  ❌ ${name}: ${detail}`);
    failures.push(name);
  }
}

const manifest = JSON.parse(
  await readFile(path.join(ROOT, 'data/domains/_manifest.json'), 'utf8')
);
const domainNames = Array.isArray(manifest.domains)
  ? manifest.domains.map(d => (typeof d === 'string' ? d : d && d.domain)).filter(Boolean)
  : Object.keys(manifest.files || manifest.counts || {});

// 找一条 tenant 词条，且 consumer_tags 原本含 renter ——
// 双写后 consumer_tags 应补 tenant，clientType 应补 renter，两处变化都可观测。
async function findTenantEntry() {
  let fallback = null;
  for (const domain of domainNames) {
    const filename = (manifest.files && manifest.files[domain]) || `${domain}.json`;
    const shard = JSON.parse(
      await readFile(path.join(ROOT, 'data/domains', filename), 'utf8')
    );
    for (const entry of shard) {
      if (!entry || !entry.tags || Array.isArray(entry.tags)) continue;
      const clientType = entry.tags.clientType;
      const values = Array.isArray(clientType) ? clientType : [clientType];
      if (!values.includes('tenant')) continue;
      const found = { entry, domain };
      if (!fallback) fallback = found;
      if ((entry.consumer_tags || []).includes('renter')) return found;
    }
  }
  return fallback;
}

async function makeWorker(aliasMode, seq) {
  const workerPath = path.join(tmpDir, `worker-${seq}.mjs`);
  await copyFile(path.join(ROOT, '_worker.js'), workerPath);
  const worker = (await import(pathToFileURL(workerPath).href)).default;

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
        if (rel === ALIAS_REL) {
          if (aliasMode === 'missing') return new Response('not found', { status: 404 });
          if (aliasMode === 'corrupt') {
            return new Response('{ this is not valid json', {
              status: 200,
              headers: { 'content-type': 'application/json; charset=utf-8' },
            });
          }
        }
        const file = path.normalize(path.join(ROOT, rel));
        if (!file.startsWith(ROOT)) return new Response('forbidden', { status: 403 });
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
    const resp = await worker.fetch(
      new Request(`https://fengsheng.tech${pathname}`, {
        headers: {
          Host: 'fengsheng.tech',
          Origin: 'https://fengsheng.tech',
          'User-Agent': 'Mozilla/5.0',
        },
      }),
      env,
      ctx
    );
    const text = await resp.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: resp.status, json, text };
  }

  return { call };
}

const found = await findTenantEntry();
if (!found) {
  console.error('❌ 数据中找不到 tenant 词条，无法自测');
  process.exit(1);
}
const { entry: tenantEntry, domain } = found;
const originalConsumerTags = (tenantEntry.consumer_tags || []).slice();
const originalClientType = (tenantEntry.tags.clientType || []).slice();

console.log(`tenant 词条: ${tenantEntry.id} (${domain})`);

const good = await makeWorker('normal', 1);
const detail = await good.call(`/api/entry?id=${encodeURIComponent(tenantEntry.id)}`);
check(
  'tenant 词条详情 HTTP 200',
  detail.status === 200 && detail.json && detail.json.id === tenantEntry.id,
  `HTTP ${detail.status}`
);
const detailConsumerTags = (detail.json && detail.json.consumer_tags) || [];
const detailClientType = (detail.json && detail.json.tags && detail.json.tags.clientType) || [];
check(
  'consumer_tags 双写 tenant + renter',
  detailConsumerTags.includes('tenant') && detailConsumerTags.includes('renter'),
  JSON.stringify(detailConsumerTags)
);
check(
  'tags.clientType 双写 tenant + renter',
  detailClientType.includes('tenant') && detailClientType.includes('renter'),
  JSON.stringify(detailClientType)
);
check(
  '原有值未被覆盖',
  originalConsumerTags.every(v => detailConsumerTags.includes(v)) &&
    originalClientType.every(v => detailClientType.includes(v)),
  `原 consumer_tags=${JSON.stringify(originalConsumerTags)} 原 clientType=${JSON.stringify(originalClientType)}`
);

const byOld = await good.call(
  `/api/entries?domain=${encodeURIComponent(domain)}&clientType=tenant&limit=10000`
);
check(
  'clientType=tenant 可查到该词条',
  byOld.status === 200 &&
    ((byOld.json && byOld.json.entries) || []).some(e => e.id === tenantEntry.id),
  `HTTP ${byOld.status}`
);

const byNew = await good.call(
  `/api/entries?domain=${encodeURIComponent(domain)}&clientType=renter&limit=10000`
);
check(
  'clientType=renter 可查到该词条',
  byNew.status === 200 &&
    ((byNew.json && byNew.json.entries) || []).some(e => e.id === tenantEntry.id),
  `HTTP ${byNew.status}`
);

const dict = await good.call('/api/dictionary?pageSize=1');
const clientTypes = (dict.json && dict.json.filters && dict.json.filters.clientTypes) || [];
check(
  'dictionary 枚举同时含 tenant 与 renter',
  clientTypes.includes('tenant') && clientTypes.includes('renter'),
  JSON.stringify(clientTypes.filter(v => v === 'tenant' || v === 'renter'))
);

const corrupt = await makeWorker('corrupt', 2);
const corruptDetail = await corrupt.call(`/api/entry?id=${encodeURIComponent(tenantEntry.id)}`);
const corruptConsumerTags = (corruptDetail.json && corruptDetail.json.consumer_tags) || [];
const corruptClientType =
  (corruptDetail.json && corruptDetail.json.tags && corruptDetail.json.tags.clientType) || [];
check(
  'alias 表损坏时详情不 500',
  corruptDetail.status === 200 && corruptDetail.json && corruptDetail.json.id === tenantEntry.id,
  `HTTP ${corruptDetail.status}`
);
check(
  'alias 表损坏时 consumer_tags 原样返回',
  JSON.stringify(corruptConsumerTags) === JSON.stringify(originalConsumerTags),
  JSON.stringify(corruptConsumerTags)
);
check(
  'alias 表损坏时 tags.clientType 原样返回',
  JSON.stringify(corruptClientType) === JSON.stringify(originalClientType),
  JSON.stringify(corruptClientType)
);

const missing = await makeWorker('missing', 3);
const missingDetail = await missing.call(`/api/entry?id=${encodeURIComponent(tenantEntry.id)}`);
check(
  'alias 表缺失时详情不 500 且原样返回',
  missingDetail.status === 200 &&
    JSON.stringify((missingDetail.json && missingDetail.json.consumer_tags) || []) ===
      JSON.stringify(originalConsumerTags),
  `HTTP ${missingDetail.status}`
);

if (failures.length) {
  console.error(`\n❌ 同义对双写自测失败: ${failures.join(', ')}`);
  process.exit(1);
}
console.log('\n✅ 同义对双写自测全部通过');
