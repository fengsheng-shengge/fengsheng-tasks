import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const catalog = require('../academy/decor-catalog.js');
const learning = require('../academy/decor-learning.js');

const { DECOR_ROLES, DECOR_COURSES, WORKBENCH_LEARN_MAP, getRole, getCourse } = catalog;
const entries = JSON.parse(readFileSync(new URL('../data/domains/家装服务.json', import.meta.url), 'utf8'));
const entryById = new Map(entries.map((entry) => [entry.id, entry]));

function memoryStorage() {
  const values = new Map();
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    value(key) { return values.get(key); },
  };
}

test('八个正式岗位加工长都有独立学习路径，课程不使用旧 DIM 名称冒充内容', () => {
  const expected = ['DESIGNER', 'PM_DECOR', 'FOREMAN', 'ELECTRICIAN', 'TILER', 'CARPENTER', 'PAINTER', 'WATERPROOF', 'QA_INSPECTOR'];
  assert.deepEqual(DECOR_ROLES.map((role) => role.id), expected);
  assert.ok(DECOR_COURSES.length >= 36);

  for (const role of DECOR_ROLES) {
    assert.ok(role.name && role.description, role.id);
    const courses = DECOR_COURSES.filter((course) => course.roleId === role.id);
    assert.ok(courses.length >= 4, `${role.id} 至少需要 4 门任务课`);
    for (const course of courses) {
      assert.ok(course.title && course.summary, course.id);
      assert.ok(course.stageId && course.stageName, course.id);
      assert.ok(Array.isArray(course.entryIds) && course.entryIds.length > 0, `${course.id} 需要真实课件条目`);
      assert.ok(!/^(品牌获客|住户画像|全案设计|方案呈现|施工交底|交付兑现|数字化工具)$/.test(course.title), `${course.id} 不得用维度名代替任务名`);
      for (const id of course.entryIds) {
        const entry = entryById.get(id);
        assert.ok(entry, `${course.id} 引用不存在的词条 ${id}`);
        assert.equal(entry.domain, '家装服务', `${course.id}/${id} 必须是家装词条`);
      }
    }
  }
});

test('关键岗位课程引用对应施工与验收知识，而不是通用交易课', () => {
  const expectations = [
    ['decor-designer-survey', ['JZ-D1-001', 'JZ-D1-002']],
    ['decor-designer-quote', ['JZ-ABIL-DSGN-003', 'JZ-CON-001']],
    ['decor-electrician-pressure', ['JZ-STD-HYD-001', 'JZ-STD-HYD-003']],
    ['decor-tiler-tile', ['JZ-T2-001', 'JZ-P4-003']],
    ['decor-carpenter-ceiling', ['JZ-T3-001', 'JZ-PROC-001']],
    ['decor-painter-wall', ['JZ-T4-001', 'JZ-T4-002']],
    ['decor-waterproof-application', ['JZ-PROC-002', 'JZ-STD-WPF-001']],
    ['decor-qa_inspector-hidden', ['JZ-P4-002']],
  ];
  for (const [courseId, entryIds] of expectations) {
    const course = getCourse(courseId);
    assert.ok(course, `缺少课程 ${courseId}`);
    for (const entryId of entryIds) assert.ok(course.entryIds.includes(entryId), `${courseId} 应包含 ${entryId}`);
    const sourceText = course.entryIds.map((id) => `${entryById.get(id).name} ${entryById.get(id).oneLineAnswer || ''}`).join(' ');
    assert.ok(!/二手房|网签|过户|税费|带看|房源/.test(sourceText), `${courseId} 不应混入房产交易内容`);
  }
});

test('工作台阶段映射到具体工种；通用弹线阶段先选工种，不猜测学习岗位', () => {
  assert.equal(learning.resolveWorkbenchCourse('DSGN', 'd1').courseId, 'decor-designer-survey');
  assert.equal(learning.resolveWorkbenchCourse('MGR', 'm2').courseId, 'decor-pm-coordination');
  assert.equal(learning.resolveWorkbenchCourse('PROJ', 'p4').courseId, 'decor-foreman-hidden');
  assert.equal(learning.resolveWorkbenchCourse('TRADES', 't1').courseId, 'decor-electrician-slot');
  assert.equal(learning.resolveWorkbenchCourse('TRADES', 't3').courseId, 'decor-carpenter-setting');
  assert.equal(learning.resolveWorkbenchCourse('TRADES', 't4').courseId, 'decor-painter-base');
  assert.equal(learning.resolveWorkbenchCourse('TRADES', 't2', 'WATERPROOF').courseId, 'decor-waterproof-application');
  assert.equal(learning.resolveWorkbenchCourse('TRADES', 't2', 'TILER').courseId, 'decor-tiler-tile');
  const choose = learning.resolveWorkbenchCourse('TRADES', 't0');
  assert.equal(choose.chooseRole, true);
  assert.equal(choose.courseId, '');
  assert.ok(WORKBENCH_LEARN_MAP.TRADES.t2);
});

test('家装学习进度按岗位、课程和词条保存，不污染交易 DIM 进度', () => {
  const storage = memoryStorage();
  storage.setItem('fs_course_progress', JSON.stringify({ 'DIM-3': [0, 1] }));
  const course = getCourse('decor-designer-survey');
  const first = course.entryIds[0];

  let progress = learning.markEntryDone(storage, 'DESIGNER', course.id, first);
  assert.equal(progress.completedEntries, 1);
  assert.equal(progress.totalEntries, course.entryIds.length);
  assert.equal(progress.courseCompleted, false);
  assert.deepEqual(learning.courseProgress(storage, 'DESIGNER', course), [first]);

  const all = JSON.parse(storage.getItem('fs_decor_learning_progress'));
  assert.deepEqual(all.DESIGNER[course.id], [first]);
  assert.deepEqual(JSON.parse(storage.getItem('fs_course_progress')), { 'DIM-3': [0, 1] });

  for (const id of course.entryIds) learning.markEntryDone(storage, 'DESIGNER', course.id, id);
  progress = learning.courseProgressSummary(storage, 'DESIGNER', course);
  assert.equal(progress.completedEntries, course.entryIds.length);
  assert.equal(progress.courseCompleted, true);
  assert.equal(getRole('DESIGNER').name, '室内设计师');
});

test('课程链接只携带学习岗位与课程，不覆盖原交易课程 id/chapter', () => {
  const href = learning.courseHref(getCourse('decor-electrician-pressure'));
  const url = new URL(href, 'https://fengsheng.tech');
  assert.equal(url.pathname, '/academy/core-courses/learn/');
  assert.equal(url.searchParams.get('domain'), 'DECOR');
  assert.equal(url.searchParams.get('learnRole'), 'ELECTRICIAN');
  assert.equal(url.searchParams.get('course'), 'decor-electrician-pressure');
  assert.equal(url.searchParams.has('id'), false);
  assert.equal(url.searchParams.has('dim'), false);
});

function pageDom(file, url) {
  const filePath = file.endsWith('/') ? `${file}index.html` : file;
  const html = readFileSync(new URL(`../${filePath}`, import.meta.url), 'utf8');
  const catalogCode = readFileSync(new URL('../academy/decor-catalog.js', import.meta.url), 'utf8');
  const learningCode = readFileSync(new URL('../academy/decor-learning.js', import.meta.url), 'utf8');
  const dom = new JSDOM(html, {
    url,
    runScripts: 'outside-only',
    beforeParse(window) {
      window.eval(catalogCode);
      window.eval(learningCode);
      window.fetch = async (path) => ({
        ok: true,
        json: async () => {
          if (String(path).includes('家装服务.json')) return entries;
          throw new Error(`unexpected fetch ${path}`);
        },
      });
    },
  });
  const isCourseList = !file.includes('/learn/');
  const pageScript = isCourseList ? 'decor-course-page.js' : 'decor-learn-page.js';
  dom.window.eval(readFileSync(new URL(`../academy/${pageScript}`, import.meta.url), 'utf8'));
  if (isCourseList) dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
  else dom.window.__renderDecorLearn();
  return dom;
}

test('家装课程中心渲染九类学习岗位和当前岗位任务，不展示交易课程卡片', async () => {
  const dom = pageDom('academy/core-courses/index.html', 'https://fengsheng.tech/academy/core-courses/?domain=DECOR&learnRole=ELECTRICIAN');
  await dom.window.__decorCourseReady;
  const document = dom.window.document;
  const buttons = [...document.querySelectorAll('[data-decor-role]')];
  assert.equal(buttons.length, 9);
  assert.equal(document.querySelector('[data-decor-role="ELECTRICIAN"]').getAttribute('aria-pressed'), 'true');
  const cards = [...document.querySelectorAll('#decor-course-grid a.decor-course-card')];
  assert.ok(cards.length >= 4);
  assert.ok(cards.every((card) => card.getAttribute('href').includes('learnRole=ELECTRICIAN')));
  assert.equal(document.querySelectorAll('#course-grid a.card:not(.decor-course-card)').length, 0, '家装视图应移除交易课程卡片');
  assert.equal(document.querySelector('.ext-section').style.display, 'none', '家装视图应隐藏房产站外资源');
  dom.window.close();
});

test('工作台深链 stage 决定首屏任务，技术工人按阶段进入对应工种课', () => {
  const html = readFileSync(new URL('../home-design/index.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html, {
    url: 'https://fengsheng.tech/home-design/?role=TRADES&stage=t3',
    runScripts: 'outside-only',
    beforeParse(window) {
      window.eval(readFileSync(new URL('../academy/decor-catalog.js', import.meta.url), 'utf8'));
      window.eval(readFileSync(new URL('../academy/decor-learning.js', import.meta.url), 'utf8'));
      window.eval(readFileSync(new URL('../academy/context-links.js', import.meta.url), 'utf8'));
      window.eval(readFileSync(new URL('../academy/exam-results.js', import.meta.url), 'utf8'));
      window.eval(readFileSync(new URL('../academy/learning-records.js', import.meta.url), 'utf8'));
      window.eval(readFileSync(new URL('../academy/decor-scene-map.js', import.meta.url), 'utf8'));
      window.eval(readFileSync(new URL('../academy/decor-scene-results.js', import.meta.url), 'utf8'));
    },
  });
  const code = [...dom.window.document.querySelectorAll('script:not([src])')]
    .map((script) => script.textContent)
    .filter((text) => text.includes('var currentStage = "d1"'))
    .join('\n');
  dom.window.eval(code);
  const href = dom.window.document.querySelector('#lc-learn a.bp-learn-item').getAttribute('href');
  const url = new URL(href, 'https://fengsheng.tech');
  assert.equal(dom.window.currentStage, 't3');
  assert.equal(url.searchParams.get('course'), 'decor-carpenter-setting');
  assert.match(dom.window.document.querySelector('#lc-learn a.bp-learn-item').textContent, /放样下料|吊顶/);
  dom.window.close();
});

test('旧链接只有 position=PM_DECOR 时默认进入项目经理任务路径', async () => {
  const dom = pageDom('academy/core-courses/index.html', 'https://fengsheng.tech/academy/core-courses/?domain=DECOR&position=PM_DECOR');
  await dom.window.__decorCourseReady;
  assert.equal(dom.window.document.querySelector('[data-decor-role].active').getAttribute('data-decor-role'), 'PM_DECOR');
  dom.window.close();
});

test('家装成长条显示当前学习岗位的真实课程、练习与考核进度，不再只显示 SOP 数量', () => {
  const ids = ['gb-domain-tag', 'gb-level-badge', 'gb-progress-fill', 'gb-progress-pct', 'gb-path', 'gb-next-item', 'gb-next-sub'];
  const dom = new JSDOM('<!doctype html>' + ids.map((id) => `<div id="${id}"></div>`).join(''), {
    url: 'https://fengsheng.tech/home-design/?role=DSGN&stage=d1',
    runScripts: 'outside-only',
  });
  const w = dom.window;
  w.DecorCatalog = catalog;
  w.DecorLearning = learning;
  w.ExamResultsStore = require('../academy/exam-results.js');
  w.LearningRecords = require('../academy/learning-records.js');
  w.POSITION_META = { DSGN: { name: '全案设计师' }, TRADES: { name: '技术工人' } };
  w.currentPosition = 'DSGN';
  const course = getCourse('decor-designer-survey');
  for (const entryId of course.entryIds) learning.markEntryDone(w.localStorage, 'DESIGNER', course.id, entryId);
  w.localStorage.setItem('fs_practice_done', JSON.stringify({
    'decor-render-bigger': { domain: 'DECOR', score: 100, lastAt: '2026-12-15T08:09:46.706Z' },
    'price-haggle': { domain: 'TRANSACTION', score: 80 },
  }));
  w.localStorage.setItem('fs_exam_results', JSON.stringify({
    'DIM-1': { pct: 88, by_domain: { DECOR: { pct: 88, timestamp: '2026-12-15T09:00:00.000Z' } } },
    'DIM-2': { pct: 91, domain: 'TRANSACTION' },
  }));
  const html = readFileSync(new URL('../home-design/index.html', import.meta.url), 'utf8');
  const start = html.indexOf('function currentDecorLearnRole()');
  const end = html.indexOf('// 切换岗位', start);
  assert.ok(start >= 0 && end > start, '需要真实的家装成长渲染函数');
  w.eval(html.slice(start, end));
  w.renderDecorGrowth();

  assert.equal(w.document.getElementById('gb-domain-tag').textContent, '全案设计师 · 室内设计师');
  assert.match(w.document.getElementById('gb-path').textContent, /课程 1\/7 门/);
  assert.match(w.document.getElementById('gb-path').textContent, /练习 1 个场景/);
  assert.match(w.document.getElementById('gb-path').textContent, /通用考核 1 维/);
  assert.equal(w.document.getElementById('gb-progress-pct').textContent, '14%');
  assert.match(w.document.getElementById('gb-next-item').textContent, /户型诊断与方案呈现/);
  assert.match(w.document.getElementById('gb-next-sub').textContent, /0\/4 个知识条目/);
  assert.doesNotMatch(w.document.getElementById('gb-next-sub').textContent, /共 6 个阶段 SOP/);
  assert.match(w.document.getElementById('gb-next-item').getAttribute('href'), /course=decor-designer-plan/);

  w.currentPosition = 'TRADES';
  w.currentStage = 't3';
  w.localStorage.setItem('fs_decor_selected_trade', 'ELECTRICIAN');
  w.renderDecorGrowth();
  assert.equal(w.document.getElementById('gb-domain-tag').textContent, '技术工人 · 木工');
  assert.match(w.document.getElementById('gb-next-item').getAttribute('href'), /learnRole=CARPENTER/);
  dom.window.close();
});

test('家装详情读取真实词条，可标记完成并在刷新后保留，不出现交易章节', async () => {
  const course = getCourse('decor-electrician-pressure');
  const dom = pageDom('academy/core-courses/learn/', `https://fengsheng.tech/academy/core-courses/learn/?domain=DECOR&learnRole=ELECTRICIAN&course=${course.id}`);
  await dom.window.__decorLearnReady;
  const document = dom.window.document;
  assert.ok(document.querySelector('.course-hdr h1').textContent.includes('打压'));
  assert.equal(document.querySelectorAll('.decor-entry').length, course.entryIds.length);
  assert.ok(document.body.textContent.includes('室内给水管道打压试验标准'));
  assert.ok(!document.querySelector('#course-root').textContent.includes('网签'));
  const firstButton = document.querySelector('[data-decor-entry-done]');
  firstButton.click();
  await dom.window.__decorLearnReady;
  assert.ok(document.querySelector('.progress-label').textContent.includes('33%'));
  const saved = JSON.parse(dom.window.localStorage.getItem(learning.STORAGE_KEY));
  assert.deepEqual(saved.ELECTRICIAN[course.id], [course.entryIds[0]]);
  assert.equal(dom.window.localStorage.getItem('fs_course_progress'), null);
  dom.window.close();
});
