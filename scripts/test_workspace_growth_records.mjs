import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const html = readFileSync(resolve(root, 'workspace/index.html'), 'utf8');

function growthSource() {
  const start = html.indexOf('  const LEVELS = [');
  const end = html.indexOf('  /* ===== 场景卡 toggle', start);
  assert.ok(start >= 0 && end > start, '读取真实成长条实现');
  return html.slice(start, end);
}

function setup(t, storage = {}, query = 'domain=TRANSACTION&position=BROKER') {
  const ids = ['growth-bar', 'gb-domain-tag', 'gb-level-badge', 'gb-progress-fill', 'gb-progress-pct',
    'gb-path', 'gb-next-item', 'gb-next-sub'];
  const dom = new JSDOM('<!doctype html>' + ids.map((id) => `<div id="${id}"></div>`).join(''), {
    url: 'https://fengsheng.tech/workspace/?' + query,
    runScripts: 'outside-only'
  });
  t.after(() => dom.window.close());
  dom.window.LearningRecords = require('../academy/learning-records.js');
  dom.window.ExamResultsStore = require('../academy/exam-results.js');
  Object.entries(storage).forEach(([key, value]) => {
    dom.window.localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
  });
  dom.window.eval(growthSource());
  return dom.window;
}

const profile = {
  domain: 'TRANSACTION', total: 90, avg: { 获客触达: 90 }, weakest_dim: '获客触达'
};

test('工作台成长统计读取学院课程、当前领域练习和考试，不依赖旧计数键', (t) => {
  const w = setup(t, {
    fs_care_profile: profile,
    fs_workspace_domain: 'TRANSACTION',
    fs_workspace_position: 'BROKER',
    fs_course_progress: { 'DIM-1': [0, 1, 2, 3, 4], 'DIM-2': [0, 1] },
    fs_practice_done: {
      a: { domain: 'TRANSACTION', completed: true, score: 80 },
      b: { domain: 'DECOR', completed: true, score: 100 }
    },
    fs_exam_results: {
      'DIM-1': { pct: 80, domain: 'TRANSACTION', by_domain: { TRANSACTION: { pct: 80 }, DECOR: { pct: 100 } } },
      'DIM-2': { pct: 90, domain: 'TRANSACTION', by_domain: { TRANSACTION: { pct: 90 } } }
    }
  });
  w.initGrowthBar();
  const stats = w.getWorkspaceGrowthStats();
  assert.equal(stats.chapterCount, 7);
  assert.equal(stats.completedCourseCount, 1);
  assert.equal(stats.sceneCount, 1, '只统计本域学院练习，不把 DECOR 算入');
  assert.equal(stats.academyExamCount, 2);
  assert.equal(stats.knowledgeQuizCount, 0);
  assert.match(w.document.getElementById('gb-path').textContent, /学院考核/);
  assert.match(w.document.getElementById('gb-next-sub').textContent, /7\/58 章/);
});

test('知识刷题单独计数，不能冒充学院七维考试；无测评均值时显示暂无', (t) => {
  const w = setup(t, {
    fs_workspace_domain: 'DECOR',
    fs_workspace_position: 'DESIGNER',
    fs_exam_count: '4',
    fs_exam_records: [{ score: 1 }, { score: 2 }],
    fs_care_profile: { domain: 'DECOR', avg: { 品牌获客: null }, total: null },
    fs_exam_results: {
      'DIM-1': { pct: 100, domain: 'TRANSACTION', by_domain: { TRANSACTION: { pct: 100 } } }
    }
  }, 'domain=DECOR&position=DESIGNER');
  const stats = w.getWorkspaceGrowthStats();
  assert.equal(stats.knowledgeQuizCount, 4);
  assert.equal(stats.academyExamCount, 0);
  assert.equal(stats.avgScore, null);
  w.initGrowthBar();
  assert.match(w.document.getElementById('gb-next-sub').textContent, /暂无实测/);
  assert.doesNotMatch(w.document.getElementById('gb-next-sub').textContent, /测评均分 0/);
});

test('成长等级标注为学习成长参考，不显示人社映射或等级认定', () => {
  assert.match(html, /学习成长参考/);
  assert.doesNotMatch(growthSource(), /人社|职业资格认定|L[1-5].*?(初级|中级|高级).*?人社/);
});
