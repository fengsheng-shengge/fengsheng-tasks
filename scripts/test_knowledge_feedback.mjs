import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const tmp = await mkdtemp(path.join(tmpdir(), 'fs-feedback-'));
const workerPath = path.join(tmp, 'worker.mjs');
await copyFile(path.join(root, '_worker.js'), workerPath);
const worker = (await import(pathToFileURL(workerPath).href + '?feedback-test')).default;
const rows = [];
const env = {
  DB: {
    prepare(sql) {
      assert.match(sql, /INSERT INTO events/);
      return {
        bind(...values) { rows.push({ sql, values }); return { run: async () => ({ success: true }) }; }
      };
    }
  },
  ASSETS: { fetch: async () => new Response('{}') }
};
const ctx = { waitUntil() {}, passThroughOnException() {} };

async function post(body) {
  const response = await worker.fetch(new Request('https://fengsheng.tech/api/feedback', {
    method: 'POST', headers: { 'content-type': 'application/json', host: 'fengsheng.tech', origin: 'https://fengsheng.tech', 'user-agent': 'Mozilla/5.0' }, body: JSON.stringify(body)
  }), env, ctx);
  return { status: response.status, body: await response.json() };
}

const valid = {
  product: 'knowledge', type: 'knowledge_entry_feedback', entry_id: 'BUY-021',
  issue_type: 'case_unverified', content: '该案例案号需要核验，请勿作为真实判例引用。',
  page_url: '/entry/?id=BUY-021', scene_code: 'b3', contact: ''
};

test('valid knowledge feedback is stored as pending review with bounded metadata', async () => {
  rows.length = 0;
  const result = await post(valid);
  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
  assert.equal(rows.length, 1);
  const payload = JSON.parse(rows[0].values[3]);
  assert.equal(payload.status, 'pending_review');
  assert.equal(payload.entry_id, 'BUY-021');
  assert.equal(payload.issue_type, 'case_unverified');
  assert.equal(payload.source, 'knowledge_web');
});

test('invalid issue, short content and malformed entry IDs fail closed without writes', async () => {
  rows.length = 0;
  assert.equal((await post({ ...valid, issue_type: 'approved' })).status, 400);
  assert.equal((await post({ ...valid, content: '太短' })).status, 400);
  assert.equal((await post({ ...valid, entry_id: '<script>alert(1)</script>' })).status, 400);
  assert.equal(rows.length, 0);
});

test('knowledge gap may omit entry ID and content is capped at 2000 characters', async () => {
  rows.length = 0;
  const result = await post({ ...valid, type: 'knowledge_gap', entry_id: '', issue_type: 'missing', content: '希望补充商圈板块报告所需的官方规划与核验清单。' });
  assert.equal(result.status, 200);
  const huge = await post({ ...valid, content: '知'.repeat(2001) });
  assert.equal(huge.status, 400);
  assert.equal(rows.length, 1);
});

test('non-knowledge feedback keeps legacy optional-content behavior', async () => {
  rows.length = 0;
  const result = await post({ product: 'decoder', type: 'feedback', content: '' });
  assert.equal(result.status, 200);
  assert.equal(rows.length, 1);
});
