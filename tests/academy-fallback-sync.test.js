/**
 * 学习成长口径兜底同步断言（2026-12-21 周检补丁）
 * ============================================================================
 * 背景：页面数字在脚本加载前依赖静态兜底。12-21 周检发现三处兜底与实际数据源不一致：
 *   1. 首页 data-truth 兜底 6,413，truth.json 已是 6,427；
 *   2. 学习成长首屏岗位组合数静态兜底 15，v1.4.2 数据源已是 19，
 *      且后置脚本读旧表 data/v3/dimensions_multi.json 会把 19 覆盖回 15；
 *   3. 无脚本/弱网首访时首屏大量「—」占位，观感等同空态。
 * 本文件把「兜底值 == 数据源」固化成断言，后续任一侧漂移即红。
 * 只读 data/，零第三方依赖；不接入 ci.yml（不新增 job / check 名）。
 *
 * 运行：node --test tests/academy-fallback-sync.test.js
 * ============================================================================
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const truth = JSON.parse(read('data/truth.json'));
const academyData = JSON.parse(read('data/academy-v1.4.2.json'));
const homeHtml = read('index.html');
const academyHtml = read('academy/index.html');
const dimensionsHtml = read('academy/dimensions/index.html');

const ENTRIES_TOTAL = truth.summary.entries_total;
const ENTRIES_LABEL = ENTRIES_TOTAL.toLocaleString('en-US');
const POSITIONS_TOTAL = academyData.positions.length;

// ---------- 首页词条口径 ----------
test(`首页 data-truth 兜底等于 truth.json（${ENTRIES_LABEL}）`, () => {
  // 只看可见 HTML：truth-loader 的用法注释（<script> 内）保留 6,413 示例，不参与展示口径。
  const visible = homeHtml.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
  const fallbacks = [...visible.matchAll(/data-truth="summary\.entries_total"[^>]*>([\d,]+)</g)].map((m) => m[1]);
  assert.ok(fallbacks.length >= 2, `首页 entries_total 兜底点应至少 2 处，实际 ${fallbacks.length}`);
  fallbacks.forEach((v) => {
    assert.strictEqual(v, ENTRIES_LABEL, `首页 entries_total 兜底为 ${v}，truth.json 为 ${ENTRIES_LABEL}`);
  });
});

test('首页不再出现历史口径 6,413 的可见兜底', () => {
  const body = homeHtml.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
  assert.ok(!/>6,413</.test(body), '首页可见正文仍有 6,413 兜底');
});

test('首页「学补缺」文案正确，不再出现「学补门」', () => {
  assert.ok(homeHtml.includes('学补缺'), '首页缺少「学补缺」文案');
  assert.ok(!homeHtml.includes('学补门'), '首页仍有错别字「学补门」');
});

// ---------- 学习成长岗位组合数 ----------
test(`学习成长首屏岗位组合兜底等于 v1.4.2 positions（${POSITIONS_TOTAL}）`, () => {
  const m = academyHtml.match(/<span id="heroPositionCombos">(\d+)<\/span>/);
  assert.ok(m, '未找到 #heroPositionCombos 静态兜底');
  assert.strictEqual(Number(m[1]), POSITIONS_TOTAL,
    `#heroPositionCombos 兜底为 ${m[1]}，data/academy-v1.4.2.json positions 为 ${POSITIONS_TOTAL}`);
});

test('首屏岗位组合数运行时读 v1.4.2 表，不再被旧 15 个岗位的表覆盖', () => {
  assert.ok(academyHtml.includes("'/data/academy-v1.4.2.json'"),
    '首屏组合数脚本未指向 data/academy-v1.4.2.json');
  assert.ok(!/heroPositionCombos[\s\S]{0,800}dimensions_multi\.json/.test(academyHtml),
    '首屏组合数仍引用 data/v3/dimensions_multi.json（15 个岗位，会覆盖 19）');
});

// ---------- 无脚本/弱网首访空态 ----------
test('学习成长首屏不再用「—」做计数占位，并提供显式空态引导', () => {
  const countSpans = [...academyHtml.matchAll(/<span data-fs-count="([^"]+)">([^<]*)<\/span>/g)];
  assert.ok(countSpans.length > 0, '未找到 data-fs-count 计数位');
  countSpans.forEach(([, key, fallback]) => {
    assert.notStrictEqual(fallback.trim(), '—', `data-fs-count="${key}" 仍以「—」占位`);
  });
  assert.ok(academyHtml.includes('<noscript>'), '缺少 <noscript> 空态引导');
  assert.ok(academyHtml.includes('/academy/dimensions/'), '<noscript> 引导未给出岗位维度入口');
});

// ---------- 维度页无 position 引导 ----------
test('维度页未带 position 时明确提示默认岗位，并带空列表防护', () => {
  assert.ok(dimensionsHtml.includes('未指定岗位，已默认展示'),
    '维度页缺少「未指定岗位」的显式提示');
  assert.ok(/if \(!positions\.length\)/.test(dimensionsHtml),
    '维度页缺少 positions 空列表防护（原逻辑会因 positions[0] 抛错整页失败）');
  assert.ok(dimensionsHtml.includes('暂无可选岗位'),
    '维度页空列表时缺少明确空态文案');
});
