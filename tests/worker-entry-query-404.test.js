/**
 * /entry/?id=<不存在 id> 真 404 回归
 *
 * 背景：词条深链 /entry/<id> 已在 0002 补丁收口为真 404；canonical 地址
 * /entry/?id=<id> 仍是 200 + 页面空态，搜索引擎会把无效页当有效页收录。
 *
 * 断言：
 *   1. 不存在 id → 404 + noindex + 知识底座/搜索入口，走安全头
 *   2. 有效 id → 200；/entry/ 无 id → 200
 *   3. 数据层不可用（域分片读取失败）→ fail-open 维持 200，不误杀
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const { copyFile, mkdtemp, readFile, stat } = require('node:fs/promises');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const CHROME_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

// 复制 _worker.js 为 .mjs（仓库 package.json 是 commonjs，不能直接 import）
async function loadWorker(env, name) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'fs-worker-entry-'));
  const target = path.join(dir, `${name}.mjs`);
  await copyFile(path.join(ROOT, '_worker.js'), target);
  return (await import(pathToFileURL(target).href)).default;
}

// 用本地磁盘模拟 Cloudflare Pages 静态托管
function createAssets({ failShards = false } = {}) {
  return {
    fetch: async req => {
      const url = new URL(req.url);
      let rel;
      try {
        rel = decodeURIComponent(url.pathname);
      } catch {
        rel = url.pathname;
      }
      if (rel === '/') rel = '/index.html';
      if (rel.endsWith('/')) rel += 'index.html';
      const file = path.normalize(path.join(ROOT, rel));
      if (!file.startsWith(ROOT)) return new Response('forbidden', { status: 403 });
      // 模拟分片读取失败：manifest 正常，域分片 500 → entryIdExists 应返回 null
      if (failShards && rel.startsWith('/data/domains/') && !rel.endsWith('_manifest.json')) {
        return new Response('shard unavailable', { status: 500 });
      }
      try {
        const info = await stat(file);
        if (!info.isFile()) return new Response('not found', { status: 404 });
        const body = await readFile(file);
        return new Response(body, {
          status: 200,
          headers: { 'content-type': CONTENT_TYPES[path.extname(file)] || 'application/octet-stream' },
        });
      } catch {
        return new Response('not found', { status: 404 });
      }
    },
  };
}

function request(pathname) {
  return new Request(`https://fengsheng.tech${pathname}`, {
    headers: { Host: 'fengsheng.tech', 'User-Agent': CHROME_UA },
  });
}

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };

test('词条 query 形式：不存在 id 返回真 404 + noindex + 回退入口', async () => {
  const worker = await loadWorker();
  const env = { ASSETS: createAssets() };
  const resp = await worker.fetch(request('/entry/?id=FS-NOT-EXIST-9999'), env, ctx);
  const body = await resp.text();

  assert.equal(resp.status, 404);
  assert.match(resp.headers.get('Content-Type') || '', /text\/html/);
  assert.match(resp.headers.get('X-Robots-Tag') || '', /noindex/);
  assert.equal(resp.headers.get('X-Frame-Options'), 'DENY');
  assert.match(body, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(body, /FS-NOT-EXIST-9999/);
  assert.match(body, /href="\/knowledge\/"/);
  assert.match(body, /href="\/search\/\?q=FS-NOT-EXIST-9999"/);
});

test('词条 query 形式：有效 id 与无 id 仍 200', async () => {
  const worker = await loadWorker();
  const env = { ASSETS: createAssets() };
  const manifest = JSON.parse(await readFile(path.join(ROOT, 'data/domains/_manifest.json'), 'utf8'));
  const domainNames = Array.isArray(manifest.domains)
    ? manifest.domains.map(d => (typeof d === 'string' ? d : d && d.domain)).filter(Boolean)
    : Object.keys(manifest.files || manifest.counts || {});
  const firstFile = manifest.files[domainNames[0]];
  const firstShard = JSON.parse(await readFile(path.join(ROOT, 'data/domains', firstFile), 'utf8'));
  const realId = firstShard.find(e => e && e.id).id;

  const validResp = await worker.fetch(request(`/entry/?id=${encodeURIComponent(realId)}`), env, ctx);
  assert.equal(validResp.status, 200);
  assert.match(await validResp.text(), /<html/i);

  const emptyResp = await worker.fetch(request('/entry/'), env, ctx);
  assert.equal(emptyResp.status, 200);
});

test('词条 query 形式：数据层不可用时 fail-open 维持 200', async () => {
  const worker = await loadWorker();
  const env = { ASSETS: createAssets({ failShards: true }) };
  const resp = await worker.fetch(request('/entry/?id=FS-NOT-EXIST-9999'), env, ctx);
  assert.equal(resp.status, 200);
});
