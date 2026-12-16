import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const css = fs.readFileSync(path.join(BASE, 'assets/fs-vi.css'), 'utf8');

async function loadWorker() {
  const source = fs.readFileSync(path.join(BASE, '_worker.js'), 'utf8');
  const url = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
  return import(url);
}

function htmlResponse(body = '<!doctype html><html><head><title>x</title></head><body><h1>标题</h1></body></html>', type = 'text/html; charset=utf-8') {
  return new Response(body, { headers: { 'Content-Type': type } });
}

test('VI 基线包含规范字体、品牌色和 8px 卡片圆角', () => {
  assert.match(css, /--fs-font-sans:\s*-apple-system,\s*BlinkMacSystemFont,\s*["']PingFang SC["'],\s*["']Microsoft YaHei["'],\s*sans-serif/i);
  for (const [name, value] of Object.entries({
    '--fs-ink': '#1a1a1a',
    '--fs-accent': '#c46a3a',
    '--fs-green': '#3d5a3e',
    '--fs-warm': '#f5a623',
    '--fs-cream': '#f7f4ef',
    '--fs-line': '#e8e4d9',
    '--fs-body': '#555555',
  })) {
    assert.match(css, new RegExp(`${name}:\\s*${value}`, 'i'), `${name} 应为 ${value}`);
  }
  assert.match(css, /--fs-radius-card:\s*8px/);
  assert.match(css, /--fs-radius-button:\s*8px/);
  assert.match(css, /body\s*\{[^}]*font-family:\s*var\(--fs-font-sans\)\s*!important/s);
  assert.match(css, /body\s*\*[^}]*font-family:\s*var\(--fs-font-sans\)\s*!important/s, '组件级字体声明也必须统一');
  assert.match(css, /\.fa[\s\S]*?font-family/s, '图标字体需要明确例外');
  assert.match(css, /code[\s\S]*?monospace/);
  assert.match(css, /--fs-text-h1:\s*clamp\(48px/);
  assert.match(css, /--fs-text-h2:\s*clamp\(32px/);
  assert.match(css, /--fs-text-h3:\s*20px/);
});

test('方案 A 只在品牌与知识主视觉使用摄影，工具页使用低干扰底色', () => {
  assert.match(css, /html\[data-fs-page="brand"\]\s+#hero/);
  assert.match(css, /html\[data-fs-page="brand-sub"\][\s\S]*?hero-craftsmanship/);
  assert.doesNotMatch(css, /data-fs-page="brand"\]\s+#hero::before/);
  assert.match(css, /html\[data-fs-page="knowledge"\][\s\S]*?knowledge-hero/);
  assert.match(css, /html\[data-fs-page="utility"\][\s\S]*?fs-paper-texture/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.doesNotMatch(css, /backdrop-filter:\s*blur/i, '公共 VI 不新增毛玻璃');
});

test('Worker 为 HTML 注入一次 VI，并按页面类型标记', async () => {
  const { applyFsVi } = await loadWorker();
  const response = await applyFsVi(htmlResponse(), '/knowledge/atlas/');
  const html = await response.text();
  assert.equal(response.headers.get('Content-Type'), 'text/html; charset=utf-8');
  assert.equal((html.match(/data-fs-vi="v1"/g) || []).length, 1);
  assert.match(html, /<link[^>]+href="\/assets\/fs-vi\.css\?v=\d{8}-\d+"/);
  assert.match(html, /<html[^>]+data-fs-page="knowledge"/);
  assert.match(html, /<body data-fs-page="knowledge">/);
  assert.equal(response.headers.get('Content-Length'), null);

  const secondPass = await applyFsVi(htmlResponse(html), '/knowledge/atlas/');
  const secondHtml = await secondPass.text();
  assert.equal((secondHtml.match(/data-fs-vi="v1"/g) || []).length, 1, '重复处理不得重复注入');

  const home = await (await applyFsVi(htmlResponse(), '/')).text();
  assert.match(home, /<body data-fs-page="brand">/);
  assert.match(home, /<meta name="fs-vi"[^>]*><link rel="stylesheet"[^>]+fs-vi\.css\?v=\d{8}-\d+"><\/head>/, '公共样式应位于 head 末尾，即原有页面样式之后');
  const about = await (await applyFsVi(htmlResponse(), '/about/')).text();
  assert.match(about, /data-fs-page="brand-sub"/);
  const report = await (await applyFsVi(htmlResponse(), '/reports/')).text();
  assert.match(report, /<body data-fs-page="utility">/);
});

test('严格 CSP 的本地报告页仅放行本站样式，不放开脚本和连接', async () => {
  const { applyFsVi } = await loadWorker();
  const source = '<!doctype html><html lang="zh-CN"><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; style-src \'unsafe-inline\'; connect-src \'none\'"></head><body><h1>报告</h1></body></html>';
  const result = await applyFsVi(htmlResponse(source), '/reports/');
  const html = await result.text();
  assert.match(html, /style-src 'unsafe-inline' 'self'/);
  assert.match(html, /script-src 'self'/);
  assert.match(html, /connect-src 'none'/);
  assert.doesNotMatch(html, /script-src[^;]*https:/);
});

test('非 HTML、API、小程序、历史原型和内部留档不注入 VI', async () => {
  const { applyFsVi } = await loadWorker();
  const script = 'const x = 1;';
  const js = await applyFsVi(htmlResponse(script, 'application/javascript'), '/assets/app.js');
  assert.equal(await js.text(), script);
  assert.equal(js.headers.get('Content-Type'), 'application/javascript');

  const excludedRoutes = [
    '/fs-mini-program/dist/build/h5/', '/docs/sample.html',
    '/prototype/sample.html', '/design-prototype/index.html',
    '/design-prototype-v2.1/index.html', '/home-design/index.html',
    '/%E9%A3%8E%E5%A3%B0%E7%AE%A1%E7%90%86/sample.html',
    '/%E5%B7%A5%E5%8D%95/sample.html', '/lib/evidence/test.html',
  ];
  const source = '<html><head></head><body>independent design</body></html>';
  for (const route of excludedRoutes) {
    const result = await applyFsVi(htmlResponse(source), route);
    assert.equal(await result.text(), source, `${route} 不应被公共 VI 改写`);
  }

  const api = await applyFsVi(htmlResponse('{"ok":true}', 'application/json'), '/api/entries');
  assert.equal(await api.text(), '{"ok":true}');
});

test('全部完整 HTML 入口均可注入且只注入一次', async () => {
  const { applyFsVi, fsPageGroup } = await loadWorker();
  const excluded = new Set(['node_modules', '.git', '.superpowers', '.wrangler', 'fs-mini-program', 'dist', 'test-results', 'docs', 'prototype', 'design-prototype', 'design-prototype-v2.1', 'home-design', '风声管理', '工单', '.vi-preview']);
  const files = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (excluded.has(entry.name) || entry.name.startsWith('.') || entry.name.endsWith('.bak')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.html')) files.push(full);
    }
  }
  walk(BASE);
  const documents = [];
  for (const file of files) {
    const route = '/' + path.relative(BASE, file).split(path.sep).join('/');
    if (!fsPageGroup(route)) continue;
    const source = fs.readFileSync(file, 'utf8');
    if (/<html[\s>]/i.test(source) && /<\/head>/i.test(source)) documents.push({ file, source, route });
  }
  assert.ok(documents.length >= 50, `正式完整 HTML 数量异常: ${documents.length}`);
  for (const { file, source, route } of documents) {
    const result = await applyFsVi(htmlResponse(source), route);
    const html = await result.text();
    assert.match(html, /href="\/assets\/fs-vi\.css\?v=/, `${file} 未注入`);
    assert.match(html, /<html[^>]+data-fs-page="(brand|brand-sub|knowledge|utility)"/, `${file} 缺少分组`);
    assert.equal((html.match(/<meta name="fs-vi"/g) || []).length, 1, `${file} 重复注入`);
  }
});

test('背景图与纸张纹理均为真实站内资源', () => {
  for (const file of ['assets/knowledge-hero.jpg', 'assets/hero-craftsmanship.jpg', 'assets/fs-paper-texture.svg']) {
    const full = path.join(BASE, file);
    assert.ok(fs.existsSync(full), `缺少 ${file}`);
    assert.ok(fs.statSync(full).size > 100, `${file} 不应为空`);
  }
  const jpg = fs.readFileSync(path.join(BASE, 'assets/knowledge-hero.jpg')).subarray(0, 3).toString('hex');
  assert.equal(jpg, 'ffd8ff');
  const svg = fs.readFileSync(path.join(BASE, 'assets/fs-paper-texture.svg'), 'utf8');
  assert.match(svg, /<svg[\s\S]*<\/svg>/);
  assert.doesNotMatch(svg, /<script|(?:href|src)=["']https?:\/\//i);
});
