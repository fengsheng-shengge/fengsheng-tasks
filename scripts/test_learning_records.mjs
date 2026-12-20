import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const records = require('../academy/learning-records.js');
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

function storage(initial = {}) {
  const dom = new JSDOM('<!doctype html>', { url: 'https://fengsheng.tech/' });
  for (const [key, value] of Object.entries(initial)) {
    dom.window.localStorage.setItem(key, JSON.stringify(value));
  }
  return dom.window.localStorage;
}

test('课程按真实总章数判定完成，旧章节数组无需迁移', () => {
  const partial = records.courseSummary({ 'DIM-1': [0, 1, 2, 3] });
  assert.equal(partial.byDim['DIM-1'].completed, false);
  assert.equal(partial.completedCount, 0);
  assert.equal(partial.byDim['DIM-1'].chaptersDone, 4);

  const complete = records.courseSummary({ 'DIM-1': [0, 1, 2, 3, 4], 'DIM-6': [0, 1, 2, 3] });
  assert.deepEqual(complete.completedDims, ['DIM-1', 'DIM-6']);
  assert.equal(complete.completedCount, 2);
  assert.equal(complete.byDim['DIM-1'].chaptersDone, 5);

  const legacyObject = records.courseSummary({ 'DIM-2': { completed: true } });
  assert.equal(legacyObject.byDim['DIM-2'].completed, true);
  assert.equal(legacyObject.byDim['DIM-2'].chaptersDone, 5);
});

test('练习完成记录保留领域岗位，旧无领域记录不跨域计入', () => {
  const ls = storage();
  records.markPracticeDone(ls, 'contract-signing', 80, { domain: 'AFTER', position: 'REPAIR', sceneName: '签约当天客户反悔' });
  const done = JSON.parse(ls.getItem('fs_practice_done'));
  assert.equal(done['contract-signing'].score, 80);
  assert.equal(done['contract-signing'].domain, 'AFTER');
  assert.equal(done['contract-signing'].position, 'REPAIR');
  assert.equal(done['contract-signing'].sceneName, '签约当天客户反悔');
  const attempts = JSON.parse(ls.getItem('fs_practice_records'));
  assert.equal(attempts['contract-signing'][0].sceneName, '签约当天客户反悔');

  assert.equal(records.practiceSummary(done, 'AFTER').count, 1);
  assert.equal(records.practiceSummary(done, 'TRANSACTION').count, 0);

  const withLegacy = { ...done, old_scene: { timestamp: '2026-01-01' } };
  // 无域旧记录按场景 id 前缀归位到单一域（不跨域广播）：old_scene 归 TRANSACTION。
  assert.equal(records.practiceSummary(withLegacy, 'TRANSACTION').count, 1);
  assert.equal(records.practiceSummary(withLegacy, 'AFTER').count, 1, '已带域记录仍只计 AFTER');
  assert.equal(records.practiceSummary(withLegacy, 'DECOR').count, 0);
  assert.equal(records.practiceSummary(withLegacy, 'TRANSACTION', { old_scene: 'AFTER' }).count, 0, '显式场景域映射优先于前缀推断');
});

test('练习进度 journal + legacy 合并，分域归位且不跨域广播', () => {
  const ls = storage();
  const journal = {
    version: 1,
    domains: {
      TRANSACTION: {
        'price-haggle': { dim: 'DIM-4', attempts: 1, lastScore: 80, bestScore: 80, lastPracticedAt: '2026-12-16T00:00:00.000Z' },
      },
      DECOR: {
        'decor-waterproof': { dim: 'DIM-5', attempts: 2, lastScore: 90, bestScore: 90, lastPracticedAt: '2026-12-16T01:00:00.000Z' },
      },
    },
  };
  ls.setItem('fs_practice_journal_v1', JSON.stringify(journal));
  ls.setItem('fs_practice_done', JSON.stringify({
    'contract-signing': { domain: 'TRANSACTION', score: 70 },
    'decor-old': { timestamp: '2026-12-10T00:00:00.000Z' },
    'decor-other': { domain: 'TRANSACTION', score: 60 },
  }));
  const tx = records.practiceSummary(JSON.parse(ls.getItem('fs_practice_done')), 'TRANSACTION', null, ls.getItem('fs_practice_journal_v1'));
  assert.deepEqual(tx.sceneIds.sort(), ['contract-signing', 'decor-other', 'price-haggle'].sort());
  const decor = records.academySummary(ls, 'DECOR').practice;
  assert.deepEqual(decor.sceneIds.sort(), ['decor-old', 'decor-waterproof'].sort(), 'DECOR 只计本域 journal 与前缀归位的旧记录');
  assert.equal(records.practiceSummary(null, 'ASSET', null, ls.getItem('fs_practice_journal_v1')).count, 0, 'ASSET 不被交易/家装记录广播');
});

test('练习逐题明细随最近快照和逐次记录保存，旧记录没有明细时保持缺省', () => {
  const ls = storage();
  const answers = [
    { turnIndex: 1, choiceIndex: 0, correct: true, choiceText: '核对图纸', fbText: '正确' },
    { turnIndex: 3, choiceIndex: 1, correct: false, choiceText: '直接答应', fbText: '应书面确认' }
  ];
  records.markPracticeDone(ls, 'decor-briefing-confirm', 50, {
    domain: 'DECOR', sceneName: '三方交底确认', answers
  });
  const done = JSON.parse(ls.getItem('fs_practice_done'));
  const attempts = JSON.parse(ls.getItem('fs_practice_records'));
  assert.deepEqual(done['decor-briefing-confirm'].answers, answers);
  assert.equal(done['decor-briefing-confirm'].correctCount, 1);
  assert.equal(done['decor-briefing-confirm'].choiceCount, 2);
  assert.deepEqual(attempts['decor-briefing-confirm'][0].answers, answers);
  assert.equal(attempts['decor-briefing-confirm'][0].correctCount, 1);

  records.markPracticeDone(ls, 'old-scene', 80, { domain: 'DECOR', sceneName: '旧场景' });
  const oldDone = JSON.parse(ls.getItem('fs_practice_done'));
  assert.equal(Object.hasOwn(oldDone['old-scene'], 'answers'), false);
});

test('学院首页统计只计当前领域考试，并区分学习中与完成课程', () => {
  const ls = storage({
    fs_course_progress: { 'DIM-1': [0, 1, 2, 3, 4], 'DIM-2': [0] },
    fs_practice_done: {
      a: { domain: 'TRANSACTION', score: 100 },
      b: { domain: 'DECOR', score: 100 }
    },
    fs_exam_results: {
      'DIM-1': { pct: 90, domain: 'TRANSACTION', by_domain: { TRANSACTION: { pct: 90 } } },
      'DIM-2': { pct: 80, domain: 'DECOR', by_domain: { DECOR: { pct: 80 } } },
      'SOFT-1': { pct: 70, domain: 'TRANSACTION', by_domain: { TRANSACTION: { pct: 70 } } }
    }
  });
  const selector = (all, domain) => Object.fromEntries(Object.entries(all).filter(([, v]) => v.domain === domain));
  const summary = records.academySummary(ls, 'TRANSACTION', selector);
  assert.equal(summary.courses.completedCount, 1);
  assert.equal(summary.learned, true);
  assert.equal(summary.practice.count, 1);
  assert.equal(summary.hardExamCount, 1);
  assert.equal(summary.examCount, 2);
  assert.equal(summary.examined, true);
});

test('章节总数与学习页真实 COURSES 配置及列表展示一致', () => {
  const learnHtml = readFileSync(resolve(root, 'academy/core-courses/learn/index.html'), 'utf8');
  const start = learnHtml.indexOf('var COURSES = {');
  const end = learnHtml.indexOf('// ===== 渲染 =====', start);
  const source = learnHtml.slice(start, end);
  const courseBlock = source.match(/^\s{2}(\d+):\s*\{[\s\S]*?^\s{2}\},?$/gm) || [];
  assert.equal(courseBlock.length, 12);
  const totals = {};
  courseBlock.forEach((block) => {
    const id = Number(block.match(/(\d+):\s*\{/)[1]);
    const dim = block.match(/dim:\s*'([^']+)'/)[1];
    const chapters = block.match(/chapters:\s*\[([\s\S]*?)\n    \]/);
    assert.ok(chapters, `课程 ${id} 应含章节数组`);
    totals[dim] = (chapters[1].match(/\{title:/g) || []).length;
  });
  assert.deepEqual(totals, records.COURSE_CHAPTER_TOTALS);
  const listHtml = readFileSync(resolve(root, 'academy/core-courses/index.html'), 'utf8');
  const cards = [...listHtml.matchAll(/<a class="card"[^>]*href="[^"]*id=(\d+)"[\s\S]*?<span class="c-dim[^"]*">((?:DIM|SOFT)-\d+)[^<]*<\/span>[\s\S]*?<div class="c-meta"><span>(\d+) 章节<\/span>/g)];
  assert.equal(cards.length, 12);
  cards.forEach((card) => {
    assert.equal(Number(card[3]), totals[card[2]], `${card[2]} 列表章数应与学习页一致`);
  });
  assert.equal(Object.values(totals).reduce((sum, n) => sum + n, 0), 58);
});

test('学习页真实 markDone 使用同一进度键，满章后共享统计判定完成', (t) => {
  const html = readFileSync(resolve(root, 'academy/core-courses/learn/index.html'), 'utf8');
  const code = [...html.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((match) => match[1]).find((body) => body.includes('var COURSES'));
  const dom = new JSDOM(html, {
    url: 'https://fengsheng.tech/academy/core-courses/learn/?id=1',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  t.after(() => dom.window.close());
  dom.window.fsTrackSafe = () => {};
  dom.window.AcademyContext = { syncLinks() {} };
  dom.window.eval(code);
  dom.window.event = { stopPropagation() {} };

  const course = dom.window.COURSES[1];
  for (let i = 0; i < course.chapters.length; i++) dom.window.markDone(1, i);

  const progress = JSON.parse(dom.window.localStorage.getItem('fs_course_progress'));
  const summary = records.courseSummary(progress);
  assert.equal(summary.byDim['DIM-1'].totalChapters, course.chapters.length);
  assert.equal(summary.byDim['DIM-1'].completed, true);
});

test('学习页 chapter 参数展开指定章节，非法章节不展开', (t) => {
  const html = readFileSync(resolve(root, 'academy/core-courses/learn/index.html'), 'utf8');
  const code = [...html.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((match) => match[1]).find((body) => body.includes('var COURSES'));
  const dom = new JSDOM(html, {
    url: 'https://fengsheng.tech/academy/core-courses/learn/?id=1&chapter=2',
    runScripts: 'outside-only', pretendToBeVisual: true
  });
  t.after(() => dom.window.close());
  dom.window.fsTrackSafe = () => {};
  dom.window.AcademyContext = { syncLinks() {} };
  dom.window.eval(code);
  const chapters = [...dom.window.document.querySelectorAll('#course-root .chapter')];
  assert.equal(chapters[2].classList.contains('chapter-open'), true, 'chapter=2 展开第 3 章');
  assert.equal(chapters.filter((el) => el.classList.contains('chapter-open')).length, 1);

  dom.window.history.replaceState({}, '', '/academy/core-courses/learn/?id=1&chapter=99');
  dom.window.render();
  assert.equal(dom.window.document.querySelectorAll('#course-root .chapter-open').length, 0);
});

test('学院首页真实统计脚本使用共享领域记录，而非顶层考试键', (t) => {
  const html = readFileSync(resolve(root, 'academy/index.html'), 'utf8');
  const code = [...html.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((match) => match[1]).find((body) => body.includes('my-record-bar'));
  assert.ok(code, '应找到首页学习记录统计脚本');
  assert.match(code, /LearningRecords\.academySummary/, '首页应调用共享学习记录统计');

  const dom = new JSDOM('<!doctype html><div id="my-record-bar"></div>' +
    ['test', 'learn', 'practice', 'exam', 'profile', 'match'].map((loop) =>
      '<a class="loop-step" data-loop="' + loop + '"><span class="ls-go">去</span></a>').join(''), {
    url: 'https://fengsheng.tech/academy/?domain=TRANSACTION',
    runScripts: 'outside-only'
  });
  t.after(() => dom.window.close());
  dom.window.localStorage.setItem('fs_exam_results', JSON.stringify({
    'DIM-1': { pct: 90, domain: 'DECOR', by_domain: { DECOR: { pct: 90 } } },
    'DIM-2': { pct: 80, domain: 'TRANSACTION', by_domain: { TRANSACTION: { pct: 80 } } }
  }));
  dom.window.ExamResultsStore = require('../academy/exam-results.js');
  dom.window.LearningRecords = records;
  dom.window.eval(code);
  const timelineCode = [...html.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((match) => match[1]).find((body) => body.includes("data-loop"));
  dom.window.eval(timelineCode);

  assert.match(dom.window.document.getElementById('my-record-bar').textContent, /专业考核 1\/7 维度/);
  assert.deepEqual([...dom.window.document.querySelectorAll('.loop-step.done')].map((el) => el.dataset.loop), ['exam', 'profile', 'match']);
});
