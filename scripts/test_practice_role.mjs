import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import {
  rankPracticeScenes,
  buildAcademyHref,
} from '../academy/role-learning.mjs';
import { resolveExamDimension } from '../academy/exam/role-exam.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const practiceHtml = readFileSync(resolve(here, '../academy/practice/index.html'), 'utf8');
const examHtml = readFileSync(resolve(here, '../academy/exam/index.html'), 'utf8');

const scenes = [
  { id: 'd1', scene: 'DIM-1 获客' },
  { id: 'd2', scene: 'DIM-2 需求' },
  { id: 'd3', scene: 'DIM-3 方案' },
  { id: 'd4', scene: 'DIM-4 谈判' },
];

test('练习场景先按当前岗位权重，再按画像弱项排序，同权重保持原顺序', () => {
  const weights = { 'DIM-1': 0.1, 'DIM-2': 0.3, 'DIM-3': 0.3, 'DIM-4': 0.05 };
  const scores = { 'DIM-1': 60, 'DIM-2': 90, 'DIM-3': 80, 'DIM-4': 50 };
  const ranked = rankPracticeScenes(scenes, { weights, scores });
  assert.deepEqual(ranked.map((s) => s.id), ['d3', 'd2', 'd1', 'd4'],
    '同权重时低分维度优先；权重优先级高于画像分');
  assert.notEqual(ranked, scenes, '不得修改原场景数组');
});

test('无岗位时仍按画像弱项排序，缺少成绩排后并保持稳定', () => {
  const ranked = rankPracticeScenes(scenes, {
    weights: null,
    scores: { 'DIM-1': 80, 'DIM-3': 60 },
  });
  assert.deepEqual(ranked.map((s) => s.id), ['d3', 'd1', 'd2', 'd4']);
  assert.deepEqual(rankPracticeScenes(scenes, { weights: null, scores: {} }), scenes);
});

test('学院链接可同时保留 domain、position 和合法维度深链', () => {
  assert.equal(
    buildAcademyHref('/academy/exam/', 'DECOR', 'PM_DECOR', { dim: 'DIM-5' }),
    '/academy/exam/?domain=DECOR&position=PM_DECOR&dim=DIM-5'
  );
  assert.equal(
    buildAcademyHref('/academy/profile/', 'SPECIAL', 'COMMERCIAL'),
    '/academy/profile/?domain=SPECIAL&position=COMMERCIAL'
  );
});

test('考核深链只接受题库中存在的 DIM/SOFT 编码', () => {
  const available = { 'DIM-5': { questions: [{}] }, 'SOFT-2': { questions: [{}] }, 'DIM-6': { questions: [] } };
  assert.equal(resolveExamDimension('DIM-5', available), 'DIM-5');
  assert.equal(resolveExamDimension('soft-2', available), 'SOFT-2');
  assert.equal(resolveExamDimension('DIM-4', available), '');
  assert.equal(resolveExamDimension('DIM-6', available), '', '空题库不能自动开考');
  assert.equal(resolveExamDimension('DIM-5&x=1', available), '');
  assert.equal(resolveExamDimension('../../main', available), '');
  assert.equal(resolveExamDimension('', available), '');
});

test('练习页接入共享岗位解析，并把岗位上下文带到考核与画像', () => {
  // 岗位解析只保留一条链路：main 的 resolveStoredPracticePosition（URL > 测评 > 域记忆 > 工作台 > 首位）。
  // 不再叠加 role-learning 的 resolvePositionId，避免双链路导致刷新后岗位跳变。
  assert.match(practiceHtml, /function resolveStoredPracticePosition/);
  assert.match(practiceHtml, /currentParams\.get\('position'\)/);
  assert.match(practiceHtml, /rankPracticeScenes/);
  assert.match(practiceHtml, /practiceExamHref/);
  assert.match(practiceHtml, /practiceProfileHref/);
  assert.match(practiceHtml, /buildAcademyHref/);
});

test('旧岗位参数（旧 posKey / 大小写别名）归一化到规范 position_id', () => {
  const start = practiceHtml.indexOf('function validPracticePosition');
  const fnStart = practiceHtml.indexOf('function normalizePracticePositionId');
  const fnEnd = practiceHtml.indexOf('\n}\n', fnStart);
  assert.ok(start > -1 && fnStart > -1 && fnEnd > fnStart, '练习页缺少岗位归一化实现');
  const source = practiceHtml.slice(start, fnEnd + 3);
  // 家装五岗位归一化来自同源生成文件，测试环境注入到 globalThis 后解析。
  globalThis.window = globalThis;
  new Function('window', readFileSync(resolve(here, '../academy/decor-stages.generated.js'), 'utf8'))(globalThis);
  const normalize = new Function(`${source}; return normalizePracticePositionId;`)();

  const list = [
    { position_id: 'BROKER' },
    { position_id: 'NEW_HOME' },
    { position_id: 'LEASE' },
    { position_id: 'DESIGNER' },
    { position_id: 'PM_DECOR' },
    { position_id: 'CRAFTSMAN' },
    { position_id: 'ELDER' },
  ];

  assert.equal(normalize('dsgn', list), 'DESIGNER', '旧 posKey 小写要归一');
  assert.equal(normalize('DSGN', list), 'DESIGNER');
  assert.equal(normalize(' mgr ', list), 'PM_DECOR', '前后空格要容错');
  assert.equal(normalize('trades', list), 'CRAFTSMAN');
  assert.equal(normalize('proj_mgr', list), 'PM_DECOR');
  assert.equal(normalize('newhome', list), 'NEW_HOME');
  assert.equal(normalize('designer', list), 'DESIGNER', '规范 id 小写也要归一');
  assert.equal(normalize('PM_DECOR', list), 'PM_DECOR');
  assert.equal(normalize('', list), '', '空值不臆造岗位');
  // 2026-12-16 五岗位统一：工长/质检监理是 decor-catalog 的正式 roleId，必须能被 URL 解析，
  // 不再沿用「三岗之外一律回落」的旧规则。
  assert.equal(normalize('foreman', list), 'FOREMAN', '旧 foreman 要归一到目录 roleId FOREMAN');
  assert.equal(normalize('PROJ', list), 'FOREMAN', '工作台旧工长码 PROJ 要归一到 FOREMAN');
  assert.equal(normalize('QA', list), 'QA_INSPECTOR', '工作台质检监理码 QA 要归一到 QA_INSPECTOR');
  assert.equal(normalize('qa_inspector', list), 'QA_INSPECTOR');
  assert.equal(normalize('DSGN', []), '', '当前领域无候选岗位时不得跨域命中');
  assert.match(practiceHtml, /var requested = normalizePracticePositionId\(/, 'URL 参数必须走归一化');
  assert.match(practiceHtml, /normalizePracticePositionId\(carePosition, list\)/, '测评岗位必须走归一化');
  assert.match(practiceHtml, /normalizePracticePositionId\(readPracticeStorage\('fs_care_position_' \+ domain\), list\)/,
    '域记忆岗位 fs_care_position_<domain> 必须走归一化');
  assert.match(practiceHtml, /normalizePracticePositionId\(readPracticeStorage\('fs_workspace_position'\), list\)/,
    '工作台岗位 fs_workspace_position 必须走归一化');
});

test('考核页启动时消费 dim 深链，但不绕过题库校验', () => {
  assert.match(examHtml, /resolveExamDimension/);
  assert.match(examHtml, /requestedExamDim/);
  assert.match(examHtml, /startExam\(deepLinkedDim\)/);
});
