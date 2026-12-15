import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const html = readFileSync(resolve(root, 'academy/core-courses/index.html'), 'utf8');

test('课程列表接入共享进度，并区分完整学完与章节进行中', () => {
  assert.match(html, /\/academy\/learning-records\.js/);
  assert.match(html, /LearningRecords\.courseSummary/);
  assert.match(html, /data-course-dim/);
});

test('课程弱项推荐使用共享领域过滤，不读取顶层其他领域成绩', () => {
  assert.match(html, /\/academy\/exam-results\.js/);
  assert.match(html, /ExamResultsStore\.profileScores\(allExamR, care, domain, hardNames, softNames\)/);
  assert.doesNotMatch(html, /var es = examR\[code\] \? examR\[code\]\.pct : null/);
  const loaderAt = html.indexOf('<script src="/academy/exam-results.js"></script>');
  const recommendationAt = html.indexOf('// ===== 画像推荐：弱项课程排序 + 标记 =====');
  assert.ok(loaderAt >= 0 && recommendationAt > loaderAt, '共享模块必须在推荐 IIFE 之前加载');
});

test('课程推荐真实执行时按 DECOR 别名读取本域测评，忽略 TRANSACTION 高分', (t) => {
  const dom = new JSDOM(`<!doctype html>
    <a class="card" data-dim="DIM-1"><span class="c-dim">DIM-1</span><h3>品牌获客</h3></a>
    <a class="card" data-dim="DIM-2"><span class="c-dim">DIM-2</span><h3>住户画像</h3></a>`, {
    url: 'https://fengsheng.tech/academy/core-courses/?domain=DECOR&position=DESIGNER',
    runScripts: 'outside-only'
  });
  t.after(() => dom.window.close());
  dom.window.ExamResultsStore = require('../academy/exam-results.js');
  dom.window.DOMAIN_CONFIG = {
    getDims: () => ['品牌获客', '住户画像', '全案设计', '方案呈现', '施工交底', '交付兑现', '数字化工具']
      .map((name) => ({ name }))
  };
  dom.window.localStorage.setItem('fs_care_profile', JSON.stringify({
    domain: 'DECOR', dim_scores: { 品牌获客: 42, 住户画像: 88 }
  }));
  dom.window.localStorage.setItem('fs_exam_results', JSON.stringify({
    'DIM-1': { pct: 100, domain: 'TRANSACTION', by_domain: { TRANSACTION: { pct: 100 } } }
  }));
  const start = html.indexOf('// ===== 画像推荐：弱项课程排序 + 标记 =====');
  const end = html.indexOf('</script>', start);
  const code = html.slice(start, end);
  dom.window.eval(code);
  const first = dom.window.document.querySelector('a.card');
  assert.equal(first.dataset.dim, 'DIM-1', '42 分的本域弱项应排在 88 分之前');
  assert.match(dom.window.document.body.textContent, /42/);
});

test('画像不再把估算学时或测评历史展示为正式人社资格', () => {
  const profile = readFileSync(resolve(root, 'academy/profile/index.html'), 'utf8');
  assert.match(profile, /学习成长等级（非职业资格认定）/);
  assert.doesNotMatch(profile, /学时 ['"] \+ fs\.ce_hours \+ ['"]h \/ 90h/);
  assert.match(profile, /继续教育学时待登记/);
  assert.doesNotMatch(profile, /required = 90|totalHours \/ required/);
  assert.match(profile, /本人测评历史不能替代导师/);
});
