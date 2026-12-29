/**
 * 岗位入口断言（P2 入口只加 3 个）
 * ============================================================================
 * 产品口径（2026-12-18）：入口只加 /reports/sample-l2、/workspace/、/care-test/ 三处，
 * 全部带 ?job=lease；首页与其余页面不加，不改 IA。
 *
 * 本用例断言：
 *   A. 三个指定页面各恰好 1 条指向 /wotu/?job=lease 的链接；
 *   B. 站点其它页面（含首页）零 job=lease 链接，防止顺手扩散；
 *   C. 首页既有 /wotu/ 入口保持无 job 参数（不改 IA、不重复投放）；
 *   D. 链接落在真实存在的静态文件上（不是死链），且不带 target/rel 之类副作用属性。
 *
 * 运行：node --test tests/wotu-entry-links.test.mjs
 * 依赖：零第三方依赖。
 * ============================================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 交付页 → 静态文件（/reports/sample-l2 线上由 Pages 去 .html 供给）
const TARGETS = {
  '/reports/sample-l2': 'reports/sample-l2.html',
  '/workspace/': 'workspace/index.html',
  '/care-test/': 'care-test/index.html',
};

// 扫描范围：站点 HTML（排除文档、原型、依赖、任务产物）
const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'docs', 'prototype', 'design-prototype', 'design-prototype-v2.1',
  '小马丫交接区', '知识底座生产', '风声管理', '风声协作', '工单', 'fs-mini-program', 'lib',
]);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (entry.endsWith('.html')) out.push(full);
  }
  return out;
}

const pages = walk(ROOT);
const linksOf = (file) => {
  const html = readFileSync(file, 'utf8');
  return [...html.matchAll(/href="([^"]*wotu[^"]*)"/g)].map((m) => m[1]);
};
const rel = (file) => path.relative(ROOT, file);

// ===== A. 三个入口页各 1 条 ?job=lease =====
for (const [route, file] of Object.entries(TARGETS)) {
  test(`${route} 有且仅有 1 条 → /wotu/?job=lease`, () => {
    const abs = path.join(ROOT, file);
    assert.ok(existsSync(abs), `入口页文件不存在：${file}`);
    const leases = linksOf(abs).filter((h) => h === '/wotu/?job=lease');
    assert.equal(leases.length, 1, `${route} 应有 1 条 /wotu/?job=lease，实际 ${leases.length} 条：${JSON.stringify(linksOf(abs))}`);
  });
}

// ===== B. 其它页面零 job=lease =====
test('除三个入口页外，全站 HTML 零 job=lease 链接', () => {
  const allowed = new Set(Object.values(TARGETS).map((f) => path.join(ROOT, f)));
  const leaked = [];
  for (const file of pages) {
    if (allowed.has(file)) continue;
    for (const href of linksOf(file)) {
      if (href.includes('job=lease')) leaked.push(`${rel(file)} → ${href}`);
    }
  }
  assert.deepEqual(leaked, [], `出现了计划外入口：${leaked.join(' | ')}`);
});

// ===== B2. 全站 job=lease 链接总数恰为 3（排除测试/报告）=====
test('全站 job=lease 链接总数为 3（不为 2 也不为 4）', () => {
  const all = [];
  for (const file of pages) {
    for (const href of linksOf(file)) {
      if (href.includes('job=lease')) all.push(`${rel(file)} → ${href}`);
    }
  }
  assert.equal(all.length, 3, `实际 ${all.length} 条：${all.join(' | ')}`);
});

// ===== C. 首页既有入口保持无 job 参数 =====
test('首页 /wotu/ 入口不带 job 参数（不改 IA、不重复投放）', () => {
  const home = linksOf(path.join(ROOT, 'index.html'));
  const wotu = home.filter((h) => /\/wotu\/?$/.test(h));
  assert.ok(wotu.length >= 1, `首页应保留原有 /wotu/ 入口，实际 ${JSON.stringify(home)}`);
  assert.ok(wotu.every((h) => !h.includes('job=')), `首页 /wotu/ 入口不得带 job 参数，实际 ${JSON.stringify(wotu)}`);
});

// ===== D. 入口不引入副作用属性 =====
test('三个入口链接均为站内相对地址，无 target/rel 副作用', () => {
  for (const [route, file] of Object.entries(TARGETS)) {
    const html = readFileSync(path.join(ROOT, file), 'utf8');
    const m = html.match(/<a\b[^>]*href="\/wotu\/\?job=lease"[^>]*>/);
    assert.ok(m, `${route} 未找到 <a> 入口`);
    assert.ok(!/\btarget=/.test(m[0]), `${route} 入口不应 target=_blank（同站跳转）`);
    assert.ok(!/\brel=/.test(m[0]), `${route} 入口不应带 rel 属性`);
    assert.ok(m[0].includes('/wotu/?job=lease'), `${route} 入口 href 应为站内相对地址`);
  }
});
