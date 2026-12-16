// 样板报告路由契约 Harness（b3 / decor / l2 共用）
// 直接加载真实 _worker.js，模拟 Cloudflare Pages 静态托管 + SPA 兜底（未命中文件时返回根 index.html 200），
// 断言的是真实 HTTP 状态码，而不是源码里的字面量匹配。
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { copyFile, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOST = 'https://fengsheng.tech';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

export const REPORT_SAMPLES = [
  { slug: 'sample-b3', page: 'reports/sample-b3.html' },
  { slug: 'sample-decor', page: 'reports/sample-decor.html' },
  { slug: 'sample-l2', page: 'reports/sample-l2.html' },
];

// 模拟 Pages 静态托管：命中文件返回 200；未命中返回根 index.html + 200（软 404 的来源）
function createAssetFetcher() {
  let rootHtml = null;
  return async (req) => {
    const rel = decodeURIComponent(new URL(req.url).pathname);
    const candidates = rel.endsWith('/')
      ? [path.join(ROOT, rel, 'index.html')]
      : [path.join(ROOT, rel), path.join(ROOT, rel, 'index.html')];
    for (const file of candidates) {
      try {
        const body = await readFile(file);
        return new Response(body, {
          status: 200,
          headers: { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' },
        });
      } catch {
        // 继续尝试下一个候选路径
      }
    }
    rootHtml ??= await readFile(path.join(ROOT, 'index.html'));
    return new Response(rootHtml, { status: 200, headers: { 'content-type': MIME['.html'] } });
  };
}

let harnessPromise = null;

function getRoute() {
  harnessPromise ??= (async () => {
    // _worker.js 没有 "type":"module"，复制成 .mjs 后再 import（与 smoke_test_worker.mjs 同口径）
    const tmpDir = await mkdtemp(path.join(tmpdir(), 'fs-report-route-'));
    const workerPath = path.join(tmpDir, 'worker.mjs');
    await copyFile(path.join(ROOT, '_worker.js'), workerPath);
    globalThis.caches = {
      default: { match: async () => null, put: async () => undefined, delete: async () => false },
    };
    const worker = (await import(pathToFileURL(workerPath).href)).default;
    const env = { ASSETS: { fetch: createAssetFetcher() } };
    const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };
    return (pathname) => worker.fetch(
      new Request(HOST + pathname, { headers: { Host: 'fengsheng.tech', 'User-Agent': 'Mozilla/5.0' } }),
      env,
      ctx,
    );
  })();
  return harnessPromise;
}

export async function routeStatus(pathname) {
  const route = await getRoute();
  const resp = await route(pathname);
  return resp.status;
}

// 需要同时看状态码与正文时用这个（正文用于识别「200 + 首页」软 404）
export async function routeResponse(pathname) {
  const route = await getRoute();
  const resp = await route(pathname);
  return { status: resp.status, body: await resp.text() };
}

// 契约：/reports/sample-* 与 /reports/sample-*.html 必须登记且真实 200；
// 尾斜杠写法不得登记（磁盘无该目录），且真实请求必须 404，不能靠 SPA 兜底成 200 首页。
export async function assertReportSampleRouteContract({ workerSource, samples = REPORT_SAMPLES } = {}) {
  assert.ok(typeof workerSource === 'string' && workerSource.length > 0, '需要传入 _worker.js 源码');

  const homeHtml = await readFile(path.join(ROOT, 'index.html'), 'utf8');
  const homeTitle = (homeHtml.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '';
  assert.ok(homeTitle, '首页缺 <title>，软 404 指纹断言失效');

  // 反向保护：根目录首页深链必须仍可用，不能被「正文与首页相同」的软 404 防线误伤。
  // 与 / 的实际响应比对（页面会经 applyFsVi 注入，不能拿磁盘原文直接比）。
  const rootIndex = await routeResponse('/index.html');
  const home = await routeResponse('/');
  assert.equal(home.status, 200, '前置条件：/ 应为 200');
  assert.equal(rootIndex.status, 200, '/index.html 应返回 200（首页不得被判软 404）');
  assert.equal(rootIndex.body, home.body, '/index.html 正文应与首页一致');

  for (const { slug, page } of samples) {
    assert.ok(existsSync(path.join(ROOT, page)), `样板页文件缺失：${page}`);
    for (const p of [`/reports/${slug}`, `/reports/${slug}.html`]) {
      assert.ok(workerSource.includes(`'${p}'`), `KNOWN_ROUTES 缺 ${p}`);
      assert.equal(await routeStatus(p), 200, `${p} 应有实体页面并返回 200`);
    }
    assert.ok(
      !workerSource.includes(`'/reports/${slug}/'`),
      `KNOWN_ROUTES 不应登记 /reports/${slug}/：磁盘无该目录，登记后会被 SPA 兜底成 200 首页`,
    );
    assert.equal(await routeStatus(`/reports/${slug}/`), 404, `/reports/${slug}/ 应返回 404`);

    // 回归（P1-1 软 404）：.html 是叶子页不是目录，/x.html/index.html 不得被目录判定放行；
    // 无扩展名别名同理：/x/index.html 磁盘没有该目录，Pages 会回 200 + 首页。
    // 两条路径都断言状态码 404 + 正文不含首页指纹（首页 <title>）。
    for (const pseudoDir of [`/reports/${slug}.html/index.html`, `/reports/${slug}/index.html`]) {
      const pseudo = await routeResponse(pseudoDir);
      assert.equal(pseudo.status, 404, `${pseudoDir} 应返回 404（不得被目录判定放行）`);
      assert.ok(pseudo.body.includes('页面不存在'), `${pseudoDir} 未返回 404 页正文`);
      assert.ok(!pseudo.body.includes(homeTitle), `${pseudoDir} 正文含首页指纹「${homeTitle}」，仍属软 404`);
      assert.notEqual(pseudo.body, homeHtml, `${pseudoDir} 正文与首页逐字相同，仍属软 404`);
    }
  }

  for (const p of ['/reports', '/reports/']) {
    assert.ok(workerSource.includes(`'${p}'`), `原有路由 ${p} 不得丢失`);
    assert.equal(await routeStatus(p), 200, `${p} 应返回 200`);
  }
}
