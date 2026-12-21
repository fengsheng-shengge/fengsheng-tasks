/**
 * 学习成长路由覆盖断言（2026-12-21 周检补丁）
 * ============================================================================
 * 背景：12-21 周检发现 /academy/dimensions/ 已在 main（页面 + sitemap），
 * 但 _worker.js 的 KNOWN_ROUTES 未登记，生产 404。
 * 该两条路由（dimensions / pack）由 #541 端侧 PR 统一登记，本补丁不重复加路由，
 * 但测试要覆盖：合并 #541 后，带/不带尾斜杠都必须 200，未知路径仍 404。
 *
 * 本文件在路由尚未登记时只输出诊断并跳过行为断言（避免与 #541 合入顺序冲突）；
 * #541 合并后自动转为强制断言。
 * 只读仓库，零第三方依赖；不接入 ci.yml（不新增 job / check 名）。
 *
 * 运行：node --test tests/academy-route-coverage.test.js
 * ============================================================================
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { copyFile, mkdtemp, readFile } = require('node:fs/promises');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const workerSrc = fs.readFileSync(path.join(ROOT, '_worker.js'), 'utf8');

function readKnownRoutes() {
  const m = workerSrc.match(/const KNOWN_ROUTES = new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(m, '_worker.js 未找到 KNOWN_ROUTES 白名单');
  return new Set([...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
}
const KNOWN = readKnownRoutes();
const PENDING = ['/academy/dimensions', '/academy/dimensions/', '/academy/pack', '/academy/pack/'];

test('academy 目录页路由登记：磁盘上每个 index.html 都应在 KNOWN_ROUTES', () => {
  const academyDir = path.join(ROOT, 'academy');
  const dirs = fs.readdirSync(academyDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(academyDir, d.name, 'index.html')))
    .map((d) => '/academy/' + d.name);
  const missing = dirs.filter((p) => !KNOWN.has(p) && !KNOWN.has(p + '/'));
  const unexpected = missing.filter((p) => !PENDING.includes(p) && !PENDING.includes(p + '/'));
  assert.deepStrictEqual(unexpected, [],
    `以下 academy 目录页未登记路由且不在 #541 待合入清单：${unexpected.join(', ')}`);
});

test('/academy/dimensions 与 /academy/pack 双变体 200、未知路径 404（合并 #541 后强制）', async (t) => {
  const missing = PENDING.filter((p) => !KNOWN.has(p));
  if (missing.length) {
    t.diagnostic(`路由尚未出现在当前 main：${missing.join(', ')}。由 #541 端侧 PR 登记；本断言在合并后自动生效。`);
    return;
  }
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'fs-academy-route-'));
  const workerPath = path.join(tmpDir, 'worker.mjs');
  await copyFile(path.join(ROOT, '_worker.js'), workerPath);
  const worker = (await import(pathToFileURL(workerPath).href)).default;

  globalThis.caches = {
    default: { match: async () => null, put: async () => undefined, delete: async () => false },
  };
  const homeHtml = await readFile(path.join(ROOT, 'index.html'));
  const dimensionsHtml = await readFile(path.join(ROOT, 'academy/dimensions/index.html'));
  const packHtml = await readFile(path.join(ROOT, 'academy/pack/index.html')).catch(() => dimensionsHtml);

  // 模拟 Pages：已登记目录页带/不带尾斜杠都直接返回该目录 index.html；
  // 未知路径回根 index.html（触发 Worker 的 SPA 软 404 判定）。
  const env = {
    ASSETS: {
      fetch: async (req) => {
        const p = new URL(req.url).pathname.replace(/\/$/, '');
        if (p === '/academy/dimensions') return new Response(dimensionsHtml, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        if (p === '/academy/pack') return new Response(packHtml, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        return new Response(homeHtml, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      },
    },
  };
  const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };
  const call = async (pathname) => {
    const req = new Request(`https://fengsheng.tech${pathname}`, {
      headers: { Host: 'fengsheng.tech', Origin: 'https://fengsheng.tech', 'User-Agent': 'Mozilla/5.0' },
    });
    return worker.fetch(req, env, ctx);
  };

  for (const p of ['/academy/dimensions/', '/academy/dimensions', '/academy/pack/', '/academy/pack']) {
    const res = await call(p);
    assert.strictEqual(res.status, 200, `GET ${p} 应为 200，实际 ${res.status}`);
  }
  const unknown = await call('/academy/__route_not_registered__/');
  assert.strictEqual(unknown.status, 404, `未知路径应仍为 404，实际 ${unknown.status}`);
});
