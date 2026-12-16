import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const require = createRequire(import.meta.url);

import {
  DECOR_POSITIONS,
  DECOR_STAGES,
  stagesForPosition,
  getDecorStage,
  buildStageHref,
  buildAcademyHref,
  readJson,
  strictDecorExamResults,
  stageLearningStatus,
  stagePracticeRecords,
  stageReportPrefill,
  consumeDecorReportPrefill,
} from '../academy/decor-stage-loop.mjs';

const homeHtml = readFileSync(resolve(root, 'home-design/index.html'), 'utf8');
const practiceHtml = readFileSync(resolve(root, 'academy/practice/index.html'), 'utf8');
const profileHtml = readFileSync(resolve(root, 'academy/profile/index.html'), 'utf8');
const reportsHtml = readFileSync(resolve(root, 'reports/index.html'), 'utf8');
const examHtml = readFileSync(resolve(root, 'academy/exam/index.html'), 'utf8');
const careHtml = readFileSync(resolve(root, 'care-test/index.html'), 'utf8');
const entries = JSON.parse(readFileSync(resolve(root, 'data/domains/家装服务.json'), 'utf8'));
const entryIds = new Set(entries.map(entry => entry.id));
const journalModule = await import('../academy/practice/practice-journal.mjs');

test('五个岗位 25 阶段都有真实知识词条、通用维度课和明确的练习匹配方式', () => {
  // 装饰包并入后：原三岗位 15 阶段保持不动，新增 PROJ（工长交付 6 阶段）与 QA（质检监理 4 阶段）。
  assert.deepEqual(Object.keys(DECOR_POSITIONS), ['DSGN', 'MGR', 'TRADES', 'PROJ', 'QA']);
  assert.equal(DECOR_STAGES.length, 25);
  assert.deepEqual(stagesForPosition('PROJ').map(s => s.key), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']);
  assert.deepEqual(stagesForPosition('QA').map(s => s.key), ['q1', 'q2', 'q3', 'q4']);
  const keys = new Set();
  for (const stage of DECOR_STAGES) {
    assert.equal(stage.domain, 'DECOR');
    assert.ok(['DSGN', 'MGR', 'TRADES', 'PROJ', 'QA'].includes(stage.position));
    assert.match(stage.key, /^(d[1-6]|m[1-4]|t[0-4]|p[1-6]|q[1-4])$/);
    assert.equal(keys.has(stage.key + ':' + stage.position), false);
    keys.add(stage.key + ':' + stage.position);
    assert.match(stage.dim, /^DIM-[1-7]$/);
    assert.ok(stage.courseName.length > 0);
    assert.ok(stage.entryIds.length >= 2);
    for (const id of stage.entryIds) assert.ok(entryIds.has(id), `${stage.key} 词条不存在: ${id}`);
    assert.ok(stage.sceneIds.length >= 1);
    assert.ok(['exact', 'related'].includes(stage.practiceMatch));
    assert.ok(stage.practiceNote.length > 0);
  }
  assert.equal(getDecorStage('DSGN', 'd1').name, '现场勘测');
  assert.equal(getDecorStage('MGR', 'm4').reportSample, '/reports/sample-decor.html?domain=DECOR&position=PM_DECOR&scene=d5');
});

test('阶段链接携带 position/stage/from，返回工作台时保留原岗位和阶段', () => {
  assert.equal(
    buildStageHref('/academy/practice/', getDecorStage('DSGN', 'd1'), { scene: 'decor-render-bigger' }),
    '/academy/practice/?domain=DECOR&position=DESIGNER&stage=d1&from=home-design&scene=decor-render-bigger'
  );
  assert.equal(
    buildAcademyHref('/academy/exam/', getDecorStage('MGR', 'm4')),
    '/academy/exam/?domain=DECOR&position=PM_DECOR&stage=m4&from=home-design&dim=DIM-5'
  );
  assert.equal(
    buildStageHref('/home-design/', getDecorStage('TRADES', 't1')),
    '/home-design/?role=TRADES&stage=t1'
  );
});

test('journal 保留阶段来源、本轮答题明细和知识依据，旧记录缺字段也能安全读取', () => {
  const stage = getDecorStage('DSGN', 'd1');
  const choices = [{ idx: 0, text: '先问清居住需求', feedback: 'good', fbText: '正确' }];
  let raw = journalModule.recordPracticeAttempt(null, {
    domain: 'DECOR',
    sceneId: 'decor-render-bigger',
    dim: 'DIM-1',
    score: 100,
    position: 'DESIGNER',
    stage: 'd1',
    choices,
    entryIds: stage.entryIds,
  });
  let record = raw.domains.DECOR['decor-render-bigger'];
  assert.equal(record.contexts.DESIGNER__d1.attempts, 1);
  assert.equal(record.contexts.DESIGNER__d1.lastScore, 100);
  assert.deepEqual(record.lastAttempt.choices, choices);
  assert.deepEqual(record.lastAttempt.entryIds, stage.entryIds);

  raw = journalModule.recordPracticeAttempt(raw, {
    domain: 'DECOR', sceneId: 'decor-render-bigger', dim: 'DIM-1', score: 50,
    position: 'PM_DECOR', stage: 'm4', choices: [], entryIds: [],
  });
  record = raw.domains.DECOR['decor-render-bigger'];
  assert.equal(record.attempts, 2, '总练习次数仍按场景累计');
  assert.equal(record.contexts.DESIGNER__d1.attempts, 1, '其他阶段不增加 d1 次数');
  assert.equal(record.contexts.PM_DECOR__m4.attempts, 1);
  assert.equal(record.bestScore, 100);

  const legacy = journalModule.readPracticeJournal(JSON.stringify({
    version: 1, domains: { DECOR: { 'decor-waterproof': { attempts: 1, bestScore: 80 } } },
  }));
  assert.equal(legacy.domains.DECOR['decor-waterproof'].lastAttempt, undefined);
  const rows = stagePracticeRecords(legacy, stage);
  assert.equal(rows.records.length, 0, '无阶段上下文的旧记录不得算成 d1 阶段训练');
  assert.equal(rows.attempts, 0);
});

test('阶段练习汇总区分本阶段记录与同场景历史最佳，缺失为 null', () => {
  const stage = getDecorStage('DSGN', 'd1');
  const raw = { version: 1, domains: { DECOR: {
    'decor-render-bigger': {
      attempts: 2, bestScore: 100, lastScore: 50,
      contexts: { DESIGNER__d1: { attempts: 1, bestScore: 100, lastScore: 100, lastPracticedAt: '2026-12-17T00:00:00Z' } },
    },
    'decor-live-budget': { attempts: 1, bestScore: 80 },
  } } };
  const summary = stagePracticeRecords(raw, stage);
  assert.equal(summary.attempts, 1);
  assert.equal(summary.lastScore, 100);
  assert.equal(summary.bestScore, 100);
  assert.equal(summary.records.length, 1);
  assert.equal(summary.relatedHistory.length >= 1, true);
  assert.equal(stagePracticeRecords(null, stage).attempts, 0);
  assert.equal(stagePracticeRecords(null, stage).lastScore, null);
});

test('家装阶段考试只认显式 DECOR 或 by_domain.DECOR，不把无域旧成绩/交易成绩冒充家装', () => {
  const all = {
    'DIM-1': { pct: 88, domain: 'DECOR', timestamp: '2026-12-17T00:00:00Z' },
    'DIM-2': { pct: 77, domain: 'TRANSACTION' },
    'DIM-3': { pct: 66 },
    'DIM-4': { pct: 91, by_domain: { DECOR: { pct: 91 }, _legacy: { pct: 40 } } },
  };
  const strict = strictDecorExamResults(all);
  assert.equal(strict['DIM-1'].pct, 88);
  assert.equal(strict['DIM-4'].pct, 91);
  assert.equal(strict['DIM-2'], undefined);
  assert.equal(strict['DIM-3'], undefined);
});

test('阶段学习状态保留 null：课程章节、考试、测评和练习均不补 0', () => {
  const stage = getDecorStage('DSGN', 'd1');
  const care = {
    domain: 'DECOR',
    dim_scores: { 住户画像: 72, 全案设计: 80 },
    session_dim_scores: { 住户画像: 72 },
  };
  const status = stageLearningStatus({
    stage,
    courseProgress: { 'DIM-2': [0, 2] },
    chapterCount: 5,
    exams: { 'DIM-2': { pct: 86 } },
    care,
    practiceRaw: null,
    readEntryIds: [stage.entryIds[0]],
  });
  assert.deepEqual(status.knowledge, { read: 1, total: 2, complete: false });
  assert.deepEqual(status.course, { done: 2, total: 5, complete: false });
  assert.equal(status.exam.pct, 86);
  assert.equal(status.care.pct, 72);
  const legacyCare = stageLearningStatus({
    stage, exams: {}, care: { domain: 'DECOR', dim_scores: { 方案呈现: 66 } }, practiceRaw: null, readEntryIds: [],
  });
  assert.equal(legacyCare.care.pct, 66, '兼容旧 domain-config 的同维异名成绩');
  assert.equal(status.practice.lastScore, null);

  const empty = stageLearningStatus({
    stage, courseProgress: {}, chapterCount: 5, exams: {}, care: null, practiceRaw: null, readEntryIds: [],
  });
  assert.equal(empty.knowledge.read, 0);
  assert.equal(empty.course.done, 0);
  assert.equal(empty.exam.pct, null);
  assert.equal(empty.care.pct, null);
  assert.equal(empty.practice.lastScore, null);
  assert.equal(empty.nextAction, 'learn');
});

test('从训练记录生成交付草稿只带事实摘要和待核提示，不生成现场事实或验收结论', () => {
  const stage = getDecorStage('MGR', 'm4');
  const prefill = stageReportPrefill({
    stage,
    practiceSummary: { attempts: 1, lastScore: 100, lastPracticedAt: '2026-12-17T00:00:00Z' },
    exam: { pct: 80 },
    care: { pct: null },
    course: { done: 5, total: 5, complete: true },
    knowledge: { read: 3, total: 3, complete: true },
  });
  assert.equal(prefill.serviceScene, '项目经理 · 质量巡检（m4）');
  assert.match(prefill.facts, /系统训练记录/);
  assert.match(prefill.facts, /场景练习：1 次/);
  assert.match(prefill.facts, /不是现场事实/);
  assert.match(prefill.sources, /localStorage/);
  assert.doesNotMatch(prefill.facts, /通用维度课章节/, '旧 fs_course_progress 可能来自交易课，不得写入家装阶段报告');
  assert.match(prefill.risks, /待核验/);
  assert.doesNotMatch(prefill.facts, /^验收合格|^整改完成|^现场已确认/m);
});

test('生产页面已接入阶段模块、返回链接、成长区、画像区和报告预填', () => {
  assert.match(homeHtml, /\/academy\/decor-stage-loop\.mjs/);
  assert.match(homeHtml, /stage-loop-panel/);
  assert.match(homeHtml, /renderDecorStageLoop/);
  assert.match(practiceHtml, /stage-back-link/);
  assert.match(practiceHtml, /decor-stage-loop\.mjs/);
  assert.match(practiceHtml, /choices: state\.choices/);
  assert.match(practiceHtml, /entryIds: stageContext \? stageContext\.entryIds : \[\]/);
  assert.match(profileHtml, /stage-growth-here/);
  assert.match(profileHtml, /renderDecorStageGrowth/);
  assert.match(reportsHtml, /decor-stage-report-entry\.mjs/);
  assert.match(readFileSync(resolve(root, 'academy/decor-stage-report-entry.mjs'), 'utf8'), /decor-stage-prefill\.mjs/);
  assert.match(readFileSync(resolve(root, 'assets/report-drafts.js'), 'utf8'), /decorStagePrefill|fs_decor_report_prefill_v1/);
  const returnModule = readFileSync(resolve(root, 'academy/decor-stage-return.mjs'), 'utf8');
  for (const [name, source] of [['考试', examHtml], ['测评', careHtml]]) {
    assert.match(source, /decor-stage-return\.mjs/, `${name}缺少阶段返回模块`);
  }
  assert.match(returnModule, /stage-return-link/);
  assert.match(returnModule, /buildStageHref\('\/home-design\/'/)
  assert.match(returnModule, /buildAcademyHref\('\/academy\/profile\/'/);
});

test('报告预填只接受 generic 字段，消费一次后不进入持久化草稿账本', () => {
  const storage = new Map();
  const session = {
    getItem(key) { return storage.has(key) ? storage.get(key) : null; },
    setItem(key, value) { storage.set(key, String(value)); },
    removeItem(key) { storage.delete(key); },
  };
  const payload = {
    type: 'generic',
    data: {
      serviceScene: '项目经理管理 · 质量巡检（m4）',
      facts: '系统训练记录',
      risks: '待核验',
      unexpected: '必须丢弃',
    },
  };
  session.setItem('fs_decor_report_prefill_v1', JSON.stringify(payload));
  const first = consumeDecorReportPrefill(session);
  assert.equal(first.type, 'generic');
  assert.equal(first.data.facts, '系统训练记录');
  assert.equal(first.data.unexpected, undefined);
  assert.equal(consumeDecorReportPrefill(session), null, '只能消费一次');
  assert.equal(storage.size, 0);
});
