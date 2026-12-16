import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();
const tmpDir = await mkdtemp(path.join(tmpdir(), 'fs-evidence-api-'));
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

const source = {
  name: '北京市人民政府政策通知',
  site: '北京市人民政府',
  url: 'https://www.beijing.gov.cn/example',
  date: '2026-12-01',
};
const fixture = {
  id: 'EVIDENCE-API-1',
  name: '证据接口字段穿透测试',
  entryType: 'POL',
  severity: 'hard',
  ola: '用于验证搜索接口不丢证据字段',
  lastVerified: '2026-12-01',
  legalRef: '《中华人民共和国民法典》第五百七十七条',
  dataSource: [source],
  source: '北京市人民政府',
  source_url: source.url,
  authority: 'official',
  stance: 'buyer',
  signedBy: '张顾问',
  verifiedBy: '李顾问',
  owner: '王运营',
  tags: { clientType: ['buyer'], stage: ['pre'], layer: 'fa' },
};

const manifest = {
  total: 1,
  domains: ['测试域'],
  files: { 测试域: '测试域.json' },
  counts: { 测试域: 1 },
};
const files = new Map([
  ['/data/domains/_manifest.json', JSON.stringify(manifest)],
  ['/data/domains/测试域.json', JSON.stringify([fixture])],
]);

const env = {
  ASSETS: {
    fetch: async req => {
      const pathname = decodeURIComponent(new URL(req.url).pathname);
      if (files.has(pathname)) {
        return new Response(files.get(pathname), {
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        });
      }
      return new Response('not found', { status: 404 });
    },
  },
};
const ctx = { waitUntil() {}, passThroughOnException() {} };

async function call(pathname) {
  const req = new Request(`https://fengsheng.tech${pathname}`, {
    headers: {
      Host: 'fengsheng.tech',
      Origin: 'https://fengsheng.tech',
      'User-Agent': 'Mozilla/5.0',
    },
  });
  const response = await worker.fetch(req, env, ctx);
  return { status: response.status, body: await response.json() };
}

test('search v2 preserves evidence, stance, and real confirmer fields', async () => {
  const response = await call('/api/search/v2?q=' + encodeURIComponent('证据接口') + '&pageSize=1');
  assert.equal(response.status, 200);
  const entry = response.body.results[0];
  assert.ok(entry, JSON.stringify(response.body));
  assert.equal(entry.stance, 'buyer');
  assert.equal(entry.signedBy, '张顾问');
  assert.equal(entry.verifiedBy, '李顾问');
  assert.equal(entry.lastVerified, '2026-12-01');
  assert.deepEqual(entry.dataSource, [source]);
  assert.equal(entry.legalRef, fixture.legalRef);
});

test('scene detail and scene entries preserve the same evidence fields', async () => {
  const detail = await call('/api/scene/detail?clientType=buyer&stage=pre');
  assert.equal(detail.status, 200);
  const detailEntry = detail.body.groups.flatMap(layer => layer.entries).find(e => e.id === fixture.id);
  assert.ok(detailEntry);
  assert.equal(detailEntry.stance, 'buyer');
  assert.deepEqual(detailEntry.dataSource, [source]);
  assert.equal(detailEntry.signedBy, '张顾问');
  assert.equal(detailEntry.verifiedBy, '李顾问');

  const entries = await call('/api/scene/entries?clientType=buyer&stage=pre');
  assert.equal(entries.status, 200);
  const listEntry = entries.body.entries.find(e => e.id === fixture.id);
  assert.ok(listEntry);
  assert.equal(listEntry.stance, 'buyer');
  assert.deepEqual(listEntry.dataSource, [source]);
  assert.equal(listEntry.verifiedBy, '李顾问');
});
