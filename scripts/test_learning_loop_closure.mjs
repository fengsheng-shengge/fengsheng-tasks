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
const read = (path) => readFileSync(resolve(root, path), 'utf8');

function inlineScript(html, marker) {
  const bodies = [...html.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  const code = bodies.find((body) => body.includes(marker));
  assert.ok(code, `找到脚本：${marker}`);
  return code;
}

function extractFunctions(code, names) {
  return names.map((name) => {
    const start = code.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `找到函数 ${name}`);
    const bodyStart = code.indexOf('{', start);
    let depth = 0;
    for (let i = bodyStart; i < code.length; i++) {
      if (code[i] === '{') depth++;
      else if (code[i] === '}') {
        depth--;
        if (depth === 0) return code.slice(start, i + 1);
      }
    }
    throw new Error(`函数未闭合 ${name}`);
  }).join('\n');
}

function makeDom(t, html, url, ids = []) {
  const dom = new JSDOM('<!doctype html><html><body>' + ids.map((id) => `<div id="${id}"></div>`).join('') + '</body></html>', {
    url, runScripts: 'outside-only', pretendToBeVisual: true
  });
  t.after(() => dom.window.close());
  dom.window.fetch = () => new Promise(() => {});
  dom.window.scrollTo = () => {};
  dom.window.confirm = () => true;
  return dom.window;
}

const examIds = ['exam-grid', 'exam-overlay', 'em-title', 'em-body', 'em-q', 'em-opts', 'em-progress', 'em-progress-label', 'em-bar', 'em-fill', 'em-foot',
  'history-panel', 'history-list', 'history-empty', 'roleChips', 'examPositionBar'];

function examWindow(t, domain = 'DECOR', storage = {}) {
  const html = read('academy/exam/index.html');
  const w = makeDom(t, html, `https://fengsheng.tech/academy/exam/?domain=${domain}&position=DESIGNER`, examIds);
  w.ExamResultsStore = require('../academy/exam-results.js');
  w.Person = function () { this.submitExam = () => {}; };
  w.fsTrackSafe = () => {};
  w.AcademyContext = { syncLinks() {} };
  Object.entries(storage).forEach(([key, value]) => {
    w.localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
  });
  const code = inlineScript(html, 'function buildExamCard');
  w.EXAM_DB = {
    'DIM-1': { name: '获客触达', total: 10, questions: [] },
    'DIM-2': { name: '住户画像', total: 10, questions: [] }
  };
  w.EXAM_Q_PER_DIM = 5;
  w.CURRENT_DOMAIN = domain;
  w.EXAM_POSITION = 'DESIGNER';
  w.currentRole = 'all';
  w.examDomainName = (value) => ({ TRANSACTION: '交易服务', DECOR: '家装服务' }[value] || value);
  let rendered = 0;
  w.renderGrid = () => { rendered++; };
  w.eval(extractFunctions(code, [
    'loadResults', 'loadDomainResults', 'loadHistory', 'saveResults', 'gradeOf',
    'buildExamCard', 'showHistoryPanel', 'showExamHistoryDetail', 'escapeExamHistoryText',
    'buildWrongSnapshot', 'startExam', 'closeExam', 'retakeExam',
    'renderQuestion', 'submitExam', 'buildExamResultLinks',
    'saveExamDraft', 'clearExamDraft', 'hideExamDraftPrompt'
  ]));
  w.renderQuestion = () => {};
  w.__renderCount = () => rendered;
  return w;
}

test('考试卡片只显示当前领域成绩，by_domain 缺少 answers 也不报错', (t) => {
  const w = examWindow(t, 'DECOR', {
    fs_exam_results: {
      'DIM-1': { pct: 99, domain: 'TRANSACTION', by_domain: { TRANSACTION: { pct: 99, answers: [3] } } },
      'DIM-2': { pct: 42, domain: 'DECOR', by_domain: { DECOR: { pct: 42 } } }
    }
  });
  const results = w.loadDomainResults('DECOR');
  assert.equal(results['DIM-1'], undefined);
  assert.equal(results['DIM-2'].pct, 42);
  const other = w.buildExamCard('DIM-1', results, {});
  assert.match(other.textContent, /未开始/);
  assert.doesNotMatch(other.textContent, /99分|undefined|NaN/);
  const current = w.buildExamCard('DIM-2', results, {});
  assert.match(current.textContent, /上次 42分/);
  assert.match(current.textContent, /已考 0\/5/);
});

test('考试历史只显示本域及可兼容的旧记录', (t) => {
  const w = examWindow(t, 'DECOR', {
    fs_exam_history: [
      { dim: 'DIM-1', pct: 91, domain: 'TRANSACTION', timestamp: '2026-12-15T08:00:00Z' },
      { dim: 'DIM-2', pct: 72, domain: 'DECOR', timestamp: '2026-12-15T09:00:00Z' },
      { dim: 'DIM-3', pct: 60, timestamp: '2026-12-15T10:00:00Z' }
    ]
  });
  w.showHistoryPanel();
  const text = w.document.getElementById('history-list').textContent;
  assert.match(text, /DIM-2/);
  assert.doesNotMatch(text, /DIM-1|DIM-3/);
});

test('交卷关闭后立即刷新卡片，重考清理上一轮答案', (t) => {
  const w = examWindow(t, 'TRANSACTION');
  w.EXAM_Q_PER_DIM = 1;
  w.EXAM_DB['DIM-1'] = { name: '获客触达', total: 1, questions: [{ q: '题', opts: ['A', 'B'], a: 0, roles: '' }] };
  w.startExam('DIM-1');
  w.currentExam.answers[0] = w.currentExam._qs[0].a;
  w.currentExam.idx = 0;
  w.submitExam();
  assert.equal(w.document.querySelector('#em-body .er-score').textContent, '100');
  const beforeClose = w.__renderCount();
  w.closeExam();
  assert.equal(w.__renderCount(), beforeClose + 1, '关闭结果页后应刷新考试卡片');
  const saved = w.loadDomainResults('TRANSACTION')['DIM-1'];
  assert.equal(saved.pct, 100);
  assert.equal(saved.answers.length, 1);
  assert.equal(saved.pct, 100);
  w.startExam('DIM-1');
  assert.equal(JSON.stringify(w.currentExam.answers), '[null]');
  assert.equal(w.currentExam.idx, 0);

  w.currentExam.answers[0] = w.currentExam._qs[0].a === 0 ? 1 : 0;
  w.submitExam();
  const history = JSON.parse(w.localStorage.getItem('fs_exam_history'));
  assert.equal(history[0].wrongs.length, 1);
  w.showHistoryPanel();
  w.showExamHistoryDetail(0);
  const detail = w.document.getElementById('exam-history-detail-0').textContent;
  assert.match(detail, /题/);
  assert.match(detail, /正确答案/);
});

test('岗位详情学习链接保留弹窗岗位，不被页面旧岗位覆盖', () => {
  const html = read('academy/match/index.html');
  const code = inlineScript(html, 'function roleContextHref');
  const start = code.indexOf('function roleContextHref');
  const end = code.indexOf('function applyRoleModel', start);
  const factory = new Function('CURRENT_DOMAIN', 'location', code.slice(start, end) + '\nreturn roleContextHref;');
  const roleContextHref = factory('DECOR', { href: 'https://x.test/academy/match/?domain=DECOR&position=DESIGNER' });
  const role = { key: 'CRAFTSMAN' };
  const href = roleContextHref('/academy/core-courses/', role, 'DIM-5', { focus: '1' });
  const url = new URL(href, 'https://x.test');
  assert.equal(url.searchParams.get('position'), 'CRAFTSMAN');
  assert.equal(url.searchParams.get('domain'), 'DECOR');
  assert.equal(url.searchParams.get('dim'), 'DIM-5');
});

test('权威岗位也生成按 DIM 编码的弱项修复路径', () => {
  const score = require('../academy/match-score.js');
  const config = JSON.parse(read('data/v3/dimensions_multi.json'));
  for (const domain of Object.keys(config.domains)) {
    for (const position of config.domains[domain].positions) {
      const role = score.positionFromConfig(config, domain, position.position_id);
      assert.equal(role.weakHardFix.length, 7, `${position.position_id} 应有完整学习维度映射`);
      assert.ok(role.weakHardFix.every((index) => Number.isInteger(index) && index >= 0 && index < 7));
    }
  }
});

test('画像返回当前领域练习，时间线按 ISO 时间倒序，复核汇总不会变成 NaN', (t) => {
  const html = read('academy/profile/index.html');
  const ids = [...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
  const w = makeDom(t, html, 'https://fengsheng.tech/academy/profile/?domain=DECOR&position=DESIGNER', ids);
  w.AcademyContext = { syncLinks() {} };
  w.LearningRecords = require('../academy/learning-records.js');
  w.ExamResultsStore = require('../academy/exam-results.js');
  w.PracticeScenes = require('../academy/practice-scenes.js');
  w.eval(read('js/domain-config.js'));
  w._cfg = w.DOMAIN_CONFIG;
  w.Person = function() {
    this.data = {};
    this.getAbilityProfile = () => [];
    this.getEthicsProfile = () => [];
    this.getWeakDims = () => [];
    this.getGrowth = () => [];
  };
  w._person = new w.Person();
  const code = inlineScript(html, 'function loadAllData');
  const reviewTagsStart = code.indexOf('var REVIEW_TAGS = [');
  const reviewTagsEnd = code.indexOf('];', reviewTagsStart) + 2;
  assert.ok(reviewTagsStart >= 0 && reviewTagsEnd > reviewTagsStart);
  w.eval(code.slice(reviewTagsStart, reviewTagsEnd));
  w.eval(extractFunctions(code, [
    'loadAllData', 'computeHardScores', 'computeSoftScores', 'computeFiveSources',
    'reviewEntriesForTag', 'reviewCountForAll', 'computeLevel', 'practiceEventName', 'renderReviewTimeline'
  ]));
  w.CURRENT_DOMAIN = 'DECOR';
  w.CURRENT_POSITION = 'DESIGNER';
  w.AUTH_DIM_NAMES = { DECOR: { 'DIM-3': '全案设计', 'DIM-4': '方案呈现' } };
  w.CONFIG_HARD_DIMS = ['品牌获客', '住户画像', '全案设计', '方案呈现', '施工交底', '交付兑现', '数字化工具'];
  w.HARD_DIMS = w.CONFIG_HARD_DIMS.slice();
  w.SOFT_DIMS = ['共情能力', '判断能力', '责任担当', '职业素养', '服务意识'];
  w.LearningRecords.courseSummary = () => ({ completedCount: 0, totalCourses: 12, chaptersDone: 0, totalChapters: 58 });
  w.localStorage.setItem('fs_practice_done', JSON.stringify({
    older: { domain: 'DECOR', sceneName: '较早练习', timestamp: '2026-01-01T00:00:00Z', score: 70 },
    newer: { domain: 'DECOR', sceneName: '较新练习', lastAt: '2026-02-01T00:00:00Z', score: 90 },
    other: { domain: 'TRANSACTION', timestamp: '2026-03-01T00:00:00Z', score: 100 },
    legacy: { timestamp: '2026-04-01T00:00:00Z', score: 100 }
  }));
  w.localStorage.setItem('fs_review_tags', JSON.stringify({
    'ethics-review': { count: 3 },
    'empathy-coach': [{ time: '2026-02-02T00:00:00Z', person: '王同事', score: 88 }]
  }));
  const d = w.loadAllData();
  assert.deepEqual(Object.keys(d.practice).sort(), ['newer', 'older']);
  assert.equal(d.practiceAttemptCount, 2, '旧记录没有逐次明细时，每个场景只计一次');
  w.localStorage.setItem('fs_person_v2', JSON.stringify({
    careTests: { by_domain: { DECOR: { scores: {}, softScores: { 'SOFT-1': 76 } } } },
    exams: {}
  }));
  w.eval(read('js/person.js'));
  w._person = new w.Person();
  w._person.getAbilityProfile = () => [];
  const personBacked = w.loadAllData();
  assert.equal(personBacked.care.soft_dim_scores['共情能力'], 76, '没有旧 care 顶层记录时也从 Person 回填软技能');
  w.localStorage.setItem('fs_practice_records', JSON.stringify({
    newer: [
      { at: '2026-02-01T00:00:00Z', score: 90, domain: 'DECOR' },
      { at: '2026-02-03T00:00:00Z', score: 100, domain: 'DECOR' }
    ],
    other: [{ at: '2026-03-01T00:00:00Z', score: 100, domain: 'TRANSACTION' }]
  }));
  const withAttempts = w.loadAllData();
  assert.equal(withAttempts.practiceAttemptCount, 3, 'newer 的两次明细 + older 的一次旧记录；不得再给 newer 补 1 次');
  assert.equal(w.reviewCountForAll(d.reviews), 4);
  w.renderReviewTimeline(d);
  const events = [...w.document.querySelectorAll('#review-timeline-here .tl-event')].map((el) => el.textContent);
  assert.equal(events.length, 3, '无时间的 count 汇总不伪造时间线事件；有时间的真实复核保留');
  assert.match(events[0], /共情教练/);
  assert.match(events[1], /较新练习/);
  assert.match(events[2], /较早练习/);
  w.renderReviewTimeline(withAttempts);
  const attemptEvents = [...w.document.querySelectorAll('#review-timeline-here .tl-event')].map((el) => el.textContent);
  assert.equal(attemptEvents.filter((text) => text.includes('较新练习') || text.includes('newer')).length, 2);
  assert.doesNotMatch(w.document.getElementById('review-timeline-here').textContent, /NaN|undefined/);
});

test('同一练习重玩会追加真实尝试，场景覆盖仍只计一个', () => {
  const storage = {
    values: new Map(),
    getItem(key) { return this.values.has(key) ? this.values.get(key) : null; },
    setItem(key, value) { this.values.set(key, String(value)); }
  };
  const records = require('../academy/learning-records.js');
  records.markPracticeDone(storage, 'same-scene', 80, { domain: 'TRANSACTION', position: 'BROKER' });
  records.markPracticeDone(storage, 'same-scene', 90, { domain: 'TRANSACTION', position: 'BROKER' });
  const attempts = JSON.parse(storage.getItem('fs_practice_records'));
  assert.equal(attempts['same-scene'].length, 2);
  assert.deepEqual(attempts['same-scene'].map((row) => row.score), [80, 90]);
  const summary = records.practiceSummary(JSON.parse(storage.getItem('fs_practice_done')), 'TRANSACTION');
  assert.equal(summary.count, 1);
});

test('练习完成次数用于成长等级，不同场景覆盖数单独保留；AI 空采集不拉低技术分', (t) => {
  const html = read('academy/profile/index.html');
  const w = makeDom(t, html, 'https://fengsheng.tech/academy/profile/', ['review-timeline-here', 'rt-count']);
  w.CURRENT_DOMAIN = 'TRANSACTION';
  w.SOFT_DIMS = ['共情能力', '判断能力', '责任担当', '职业素养', '服务意识'];
  w.HARD_DIMS = ['获客触达', '需求洞察', '专业方案', '带看谈判', '交易履约', '售后复购', '数字化协同'];
  w.AUTH_DIM_NAMES = {};
  w.CONFIG_HARD_DIMS = w.HARD_DIMS.slice();
  w.POSITION_BY_DOMAIN = { TRANSACTION: [] };
  w.localStorage.setItem('fs_practice_records', JSON.stringify({
    same: Array.from({ length: 20 }, (_, i) => ({ domain: 'TRANSACTION', completed: true, timestamp: String(i) })),
    ignored: [{ domain: 'DECOR', completed: true }]
  }));
  const code = inlineScript(html, 'function loadAllData');
  w._person = null;
  w.eval(extractFunctions(code, ['loadAllData', 'computeHardScores', 'reviewEntriesForTag', 'reviewCountForAll', 'computeLevel']));
  const d = {
    reviews: { 'ethics-review': { count: 3 } },
    practiceCount: 1,
    practiceAttemptCount: 20,
    courses: {},
    ai_usage: {}
  };
  const fs = { overall: 90, specialist: 90, technical: 90, generic: 90, case_analysis: 90, ce_hours: null };
  const lv = w.computeLevel({}, { 职业素养: 90 }, d, fs);
  assert.equal(lv.level, 'senior');
  assert.equal(lv.practiceCount, 20);
  assert.equal(lv.practiceSceneCount, 1);

  const careData = {
    ...d,
    exam: {},
    practiceCount: 0,
    practiceAttemptCount: 0,
    care: { dim_scores: Object.fromEntries(w.HARD_DIMS.map((name) => [name, 100])) },
    ai_usage: {}
  };
  const care = w.computeHardScores(careData);
  const sourcesCode = extractFunctions(code, ['computeFiveSources']);
  w.LearningRecords = { courseSummary: () => ({ completedCount: 0, totalCourses: 12, chaptersDone: 0, totalChapters: 58 }) };
  w.eval(sourcesCode);
  const withAiMissing = w.computeFiveSources(careData, care, {});
  assert.equal(withAiMissing.technical, 100, '只有测评证据时不应把练习/AI 缺失补 0');
  assert.equal(withAiMissing.ai_info.available, false);
  assert.match(withAiMissing.layer2_hint, /未采集|归一化/);
});

test('课程标记完成使用显式按钮，保存章节并保留展开；练习链接保留 domain/position/dim', (t) => {
  const html = read('academy/core-courses/learn/index.html');
  const w = makeDom(t, html, 'https://fengsheng.tech/academy/core-courses/learn/?domain=TRANSACTION&position=BROKER&dim=DIM-3', ['course-root']);
  w.fsTrackSafe = () => {};
  const code = inlineScript(html, 'function learningContextQuery');
  const courseStart = code.indexOf('var COURSES');
  const courseBody = code.indexOf('{', courseStart);
  let depth = 0, courseEnd = -1;
  for (let i = courseBody; i < code.length; i++) {
    if (code[i] === '{') depth++;
    else if (code[i] === '}' && --depth === 0) { courseEnd = i + 1; break; }
  }
  assert.ok(courseEnd > courseStart);
  w.eval(code.slice(courseStart, courseEnd) + ';var COURSES = COURSES;');
  w.eval(extractFunctions(code, [
    'safeContextDomain', 'safeContextPosition',
    'getQueryId', 'getQueryDim', 'findCourseIdByDim', 'learningContext', 'learningContextQuery',
    'getProgress', 'saveProgress', 'render', 'toggleChapter', 'markDone'
  ]));
  w.render();
  const chapter = w.document.querySelector('#course-root .chapter');
  chapter.classList.add('chapter-open');
  const button = chapter.querySelector('.ch-body-btn.primary');
  assert.match(chapter.querySelector('a[href*="/academy/practice/"]').getAttribute('href'), /domain=TRANSACTION/);
  assert.match(chapter.querySelector('a[href*="/academy/practice/"]').getAttribute('href'), /position=BROKER/);
  assert.match(chapter.querySelector('a[href*="/academy/practice/"]').getAttribute('href'), /dim=DIM-3/);
  assert.match(button.getAttribute('onclick'), /markDone\(3,0,this\)/);
  w.markDone(3, 0, button);
  const stored = JSON.parse(w.localStorage.getItem('fs_course_progress'));
  assert.deepEqual(stored['DIM-3'], [0]);
  assert.ok(w.document.querySelector('#course-root .chapter').classList.contains('chapter-open'));
  assert.match(w.document.querySelector('.course-hdr').textContent, /已完成 1\/5/);
});

test('测评角色筛选同时控制组卷和进度，软技能计分并保存同领域历史', (t) => {
  const html = read('care-test/index.html');
  const ids = [...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
  const w = makeDom(t, html, 'https://fengsheng.tech/care-test/?domain=TRANSACTION', ids);
  w.Person = function() { this.submitCareTest = () => {}; };
  w.fetch = () => new Promise(() => {});
  w.navigator.sendBeacon = undefined;
  w.DOMAIN_TEST_SUPPORTED = true;
  w.CURRENT_DOMAIN = 'TRANSACTION';
  w.CURRENT_POSITION = '';
  w.CURRENT_ROLE = 'buyer';
  w.DIMS = ['获客触达', '需求洞察', '专业方案', '带看谈判', '交易履约', '售后复购', '数字化协同'];
  w.SOFT_DIMS = ['共情能力', '判断能力', '责任担当', '职业素养', '服务意识'];
  w.SOFT_CODE_BY_NAME = { '共情能力': 'SOFT-1', '判断能力': 'SOFT-2', '责任担当': 'SOFT-3', '职业素养': 'SOFT-4', '服务意识': 'SOFT-5' };
  w.SOFT_NAME_ALIASES = {};
  w.DIM_ID_TO_NAME = {};
  w.CARETEST_DIM_NAMES = {};
  w.ABILITY_PROFILES = {};
  w.SUGGESTIONS_TEXT = {};
  w.SOLUTIONS = {};
  w.DIM_EMOJI = {};
  w.DIM_ICONS = {};
  w.DIM_COLORS = {};
  w.DOMAIN_CONFIGS = { TRANSACTION: { report_actions: {} } };
  w.currentPositionRecord = () => null;
  w.getDimCodeByName = () => '';
  w.buildNextStepLink = (path) => path;
  w.renderNextSteps = () => {};
  w.drawRadar = () => {};
  w.careTrack = () => {};
  w.showToast = () => {};
  w.showPage = () => {};
  const code = inlineScript(html, 'function buildQuizSet');
  w.eval(extractFunctions(code, [
    'canonicalSoftDim', 'filterQuestionsByRole', 'buildQuizSet', 'startQuiz', 'renderQuestion',
    'selectOption', 'nextQuestion', 'prevQuestion', 'calcScores', 'showReport',
    'careHistoryForCurrentDomain', 'careHistoryDimName', 'showCareTestHistory', 'showCareTestDetail'
  ]));
  const question = (id, dim, roles = ['buyer']) => ({
    id, dim, title: '题干 ' + id, subtitle: '题干 ' + id, _dim_code: dim,
    options: [{ text: '好', score: 5 }, { text: '差', score: 1 }], _roles: roles
  });
  w.QUESTIONS = [
    ...Array.from({ length: 20 }, (_, i) => question('h' + i, '获客触达')),
    question('s1', '共情能力'), question('other', '获客触达', ['seller'])
  ];
  w.startQuiz();
  assert.equal(w.quizSet.length, 21, '达到 20 题阈值后，角色筛选的 21 题都应进入试卷');
  w.currentQ = 20;
  w.renderQuestion();
  assert.match(w.document.getElementById('q-counter').textContent, /第 21 题 \/ 共 21 题/);
  assert.equal(w.document.getElementById('next-btn').textContent, '下一题');
  w.quizSet.forEach((q) => {
    const best = q.options.findIndex((option) => option.score === 5);
    w.answers[q.id] = best;
  });
  const result = w.calcScores();
  assert.equal(result.avg['获客触达'], 100);
  assert.equal(result.softAvg['共情能力'], 100);
  w.showReport();
  const profile = JSON.parse(w.localStorage.getItem('fs_care_profile'));
  assert.equal(profile.soft_dim_scores['共情能力'], 100);
  assert.equal(profile.assessment_source, 'domain-quiz');
  const history = JSON.parse(w.localStorage.getItem('fs_care_history'));
  assert.equal(history[0].answers.length, 21);
  assert.match(history[0].answers.find((a) => a.dim === '获客触达').question, /题干/);
  assert.equal(history[0].answers.find((a) => a.dim === '获客触达').explanation, '');

  w.localStorage.setItem('fs_care_history', JSON.stringify([
    { domain: 'DECOR', timestamp: '2026-01-01T00:00:00Z', total: 10, answers: [] },
    { domain: 'TRANSACTION', timestamp: '2026-01-01T00:00:00Z', total: 81, answers: [{ question: '交易历史题干', user_idx: -1 }] },
    { domain: 'TRANSACTION', timestamp: '2026-02-01T00:00:00Z', total: 82, answers: [{ question: '第二条交易题干', user_idx: -1 }] }
  ]));
  w.showCareTestHistory();
  w.showCareTestDetail(1);
  assert.match(w.document.getElementById('caretest-history-box').textContent, /第二条交易题干/);
  assert.doesNotMatch(w.document.getElementById('caretest-history-box').textContent, /DECOR|第一条/);
});

test('SOFT 专项 URL 不再映射到硬技能 DIM-1', () => {
  const html = read('care-test/index.html');
  const code = inlineScript(html, 'function processUrlParams');
  assert.match(code, /softMatch/);
  assert.match(code, /SOFT_DIMS\[Number\(softMatch\[1\]\) - 1\]/);
  const softIndex = code.indexOf("dimCode.match(/^SOFT-(\\d+)$/)");
  const hardParse = code.indexOf('parseInt(dimParam');
  assert.ok(softIndex >= 0 && softIndex < hardParse, 'SOFT 必须先于数字前缀回退处理');
});

test('本地 JD 推荐显示前三项并按领域隔离，缺失维度不补 0', (t) => {
  const html = read('academy/match/index.html');
  const w = makeDom(t, html, 'https://fengsheng.tech/academy/match/?domain=DECOR', ['jd-list']);
  w.CURRENT_DOMAIN = 'DECOR';
  w.HARD_DIMS = ['品牌获客', '住户画像', '全案设计', '方案呈现', '施工交底', '交付兑现', '数字化工具'];
  w.HARD_ALIASES = w.HARD_DIMS.map((name) => [name]);
  w.SOFT_DIMS = ['共情能力', '判断能力', '责任担当', '职业素养', '服务意识'];
  w.AGENT_SOFT_ALIASES = {};
  w.POOL_STORAGE = 'fs_agent_pool';
  w.JD_STORAGE = 'fs_employer_jds';
  const code = inlineScript(html, 'var AGENT_SOFT_ALIASES');
  w.eval(extractFunctions(code, ['loadJDs', 'agentHardValue', 'agentSoftValue', 'loadAgentPool', 'recommendAgentsForJD', 'renderJDList']));
  const decorAgent = {
    id: 'decor-1', name: '家装示例', domain: 'DECOR',
    hard: { 'DIM-1': 90, 'DIM-2': 80 }, soft: { 共情能力: 88 }
  };
  const transactionAgent = {
    id: 'tr-1', name: '交易示例', domain: 'TRANSACTION',
    hard: { 获客触达: 100, 需求洞察: 100 }, soft: { 共情力: 100 }
  };
  w.localStorage.setItem('fs_agent_pool', JSON.stringify([decorAgent, transactionAgent]));
  w.localStorage.setItem('fs_employer_jds', JSON.stringify([
    { id: 'jd-decor', domain: 'DECOR', title: '设计师', org: '本地示例', exp: '3年', salary: '面议', h1: 0, h2: 1, s1: 0, desc: '仅本机' },
    { id: 'jd-tr', domain: 'TRANSACTION', title: '经纪人', org: '其他领域', exp: '1年', salary: '面议', h1: 0, h2: 1, s1: 0, desc: '应隔离' }
  ]));
  const jd = JSON.parse(w.localStorage.getItem('fs_employer_jds'))[0];
  const matches = w.recommendAgentsForJD(jd);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].agent.id, 'decor-1');
  assert.equal(w.agentHardValue(decorAgent, 0), 90);
  assert.equal(w.agentHardValue(decorAgent, 6), null);
  assert.equal(w.agentSoftValue(transactionAgent, 0), null, '当前正式名与旧别名表为空时不跨题猜测');
  w.AGENT_SOFT_ALIASES = { 共情能力: ['共情力'] };
  assert.equal(w.agentSoftValue(transactionAgent, 0), 100);
  w.renderJDList();
  const text = w.document.getElementById('jd-list').textContent;
  assert.match(text, /设计师/);
  assert.match(text, /家装示例/);
  assert.doesNotMatch(text, /经纪人|交易示例|NaN/);
});
