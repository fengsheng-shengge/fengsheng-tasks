/**
 * 装饰五岗位闭环回归：岗位归一化、练习上下文落库、阶段单一源、主入口与画像 tab 解析。
 * 运行：node --test scripts/test_decor_five_roles.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

import {
  DECOR_POSITIONS,
  DECOR_STAGES,
  POSITION_ALIASES,
  normalizePosition,
  roleIdOf,
  getDecorStage,
  stagesForPosition,
  stagePracticeRecords,
  stageLearningStatus,
} from '../academy/decor-stage-loop.mjs';
import { recordPracticeAttempt } from '../academy/practice/practice-journal.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const read = (rel) => readFileSync(resolve(root, rel), 'utf8');
const require = createRequire(import.meta.url);

test('五岗位归一化覆盖工作台 key 与目录 roleId，不出现半映射', () => {
  const expect = {
    DSGN: 'DSGN', DESIGNER: 'DSGN',
    PROJ: 'PROJ', FOREMAN: 'PROJ',
    MGR: 'MGR', PM_DECOR: 'MGR',
    TRADES: 'TRADES', CRAFTSMAN: 'TRADES',
    QA: 'QA', QA_INSPECTOR: 'QA',
  };
  Object.entries(expect).forEach(([input, key]) => {
    assert.equal(normalizePosition(input), key, `${input} 应归一为 ${key}`);
  });
  assert.equal(normalizePosition('PROJ'), 'PROJ', 'PROJ 不得被映射成 CRAFTSMAN');
  assert.equal(normalizePosition('QA'), 'QA', 'QA 不得退化成只认 QA_INSPECTOR');
  assert.deepEqual(Object.keys(DECOR_POSITIONS), ['DSGN', 'MGR', 'TRADES', 'PROJ', 'QA']);
  assert.equal(roleIdOf('PROJ'), 'FOREMAN');
  assert.equal(roleIdOf('QA'), 'QA_INSPECTOR');
});

test('context-links 与阶段模块使用同一套岗位口径', () => {
  const ctx = require('../academy/context-links.js');
  assert.equal(ctx.normalizePosition('DECOR', 'PROJ'), 'FOREMAN');
  assert.equal(ctx.normalizePosition('DECOR', 'QA'), 'QA_INSPECTOR');
  assert.equal(ctx.normalizePosition('DECOR', 'FOREMAN'), 'FOREMAN');
  assert.equal(ctx.normalizePosition('DECOR', 'TRADES'), 'CRAFTSMAN');
});

test('练习上下文落库：工长 p3 与质检监理 q1 都生成 contexts，阶段聚合有记录', () => {
  const p3 = getDecorStage('PROJ', 'p3');
  const q1 = getDecorStage('QA', 'q1');
  assert.ok(p3 && q1, 'p3/q1 阶段必须存在');
  const scene = p3.sceneIds[0];
  let raw = {};
  raw = recordPracticeAttempt(raw, {
    domain: 'DECOR', sceneId: scene, dim: p3.dim, score: 86,
    position: p3.positionId, stage: p3.key, timestamp: '2026-12-16T01:00:00Z',
  });
  const stored = JSON.parse(JSON.stringify(raw));
  const context = stored.domains.DECOR[scene].contexts[p3.positionId + '__' + p3.key];
  assert.equal(context.attempts, 1, '工长 p3 练习必须写入 contexts');
  assert.equal(context.lastScore, 86);

  const qScene = q1.sceneIds[0];
  raw = recordPracticeAttempt(stored, {
    domain: 'DECOR', sceneId: qScene, dim: q1.dim, score: 90,
    position: q1.positionId, stage: q1.key, timestamp: '2026-12-16T01:05:00Z',
  });
  const qContext = raw.domains.DECOR[qScene].contexts[q1.positionId + '__' + q1.key];
  assert.equal(qContext.attempts, 1, '质检监理 q1 练习必须写入 contexts');

  const p3Records = stagePracticeRecords(raw, p3);
  assert.equal(p3Records.attempts, 1);
  assert.equal(p3Records.bestScore, 86);
  const q1Records = stagePracticeRecords(raw, q1);
  assert.equal(q1Records.attempts, 1);
  assert.equal(q1Records.bestScore, 90);
});

test('端到端：练习一次后阶段状态为可考核（练习不再显示未开始）', () => {
  const stage = getDecorStage('PROJ', 'p3');
  const scene = stage.sceneIds[0];
  const raw = recordPracticeAttempt({}, {
    domain: 'DECOR', sceneId: scene, dim: stage.dim, score: 77,
    position: stage.positionId, stage: stage.key, timestamp: '2026-12-16T02:00:00Z',
  });
  const readEntryIds = stage.entryIds.slice();
  const status = stageLearningStatus({
    stage,
    courseProgress: { [stage.dim]: [0, 1, 2, 3, 4] },
    chapterCount: 5,
    exams: {},
    care: null,
    practiceRaw: raw,
    readEntryIds,
  });
  assert.equal(status.knowledge.complete, true);
  assert.equal(status.practice.attempts, 1);
  assert.equal(status.practice.bestScore, 77);
  assert.equal(status.nextAction, 'exam', '练习记录已存在时下一步应进入考核，而不是回到 practice');
});

test('阶段单一源：生成文件与 decor-stage-loop 一致，名称对齐', () => {
  const generated = read('academy/decor-stages.generated.js');
  const json = generated.slice(generated.indexOf('{'), generated.lastIndexOf('};') + 1);
  const byPosition = JSON.parse(json);
  assert.deepEqual(Object.keys(byPosition), Object.keys(DECOR_POSITIONS));
  Object.keys(DECOR_POSITIONS).forEach((key) => {
    assert.deepEqual(byPosition[key].map((s) => s.key), stagesForPosition(key).map((s) => s.key));
    assert.deepEqual(byPosition[key].map((s) => s.name), stagesForPosition(key).map((s) => s.name));
  });
  assert.equal(byPosition.PROJ[0].key, 'p1');
  assert.equal(byPosition.PROJ[0].name, '现场复核与进场准备');
  assert.equal(byPosition.QA[0].key, 'q1');
  assert.equal(byPosition.QA[0].name, '材料与成品进场验收');
  assert.equal(byPosition.PROJ.length, 6);
  assert.equal(byPosition.QA.length, 4);
  assert.equal(DECOR_STAGES.length, 25);
});

test('工作台从生成清单派生阶段，主入口含质检监理', () => {
  const html = read('home-design/index.html');
  assert.match(html, /decor-stages\.generated\.js/, '工作台必须加载阶段生成清单');
  assert.match(html, /DECOR_STAGES_BY_POSITION \|\| \{\}\)\.PROJ/, 'PROJ_STAGES 必须派生');
  assert.match(html, /DECOR_STAGES_BY_POSITION \|\| \{\}\)\.QA/, 'QA_STAGES 必须派生');
  assert.doesNotMatch(html, /name:'现场交底'/, '不得保留第二份阶段名');
  assert.match(html, /<option value="QA">质检监理<\/option>/, '主入口必须有质检监理');
  assert.match(html, /<option value="PROJ">工长交付<\/option>/);
});

test('画像岗位解析：5 个 tab 的 positionId 都能解析到阶段源', () => {
  const profile = read('academy/profile/index.html');
  assert.match(profile, /normalizePosition/, '画像必须使用统一归一化');
  assert.doesNotMatch(profile, /CRAFTSMAN: 'ELECTRICIAN'/, '不得保留半映射');
  Object.keys(DECOR_POSITIONS).forEach((key) => {
    const positionId = DECOR_POSITIONS[key].positionId;
    assert.equal(normalizePosition(positionId), key, `${positionId} tab 必须解析为 ${key}`);
  });
  assert.equal(POSITION_ALIASES.FOREMAN, 'PROJ');
  assert.equal(POSITION_ALIASES.QA_INSPECTOR, 'QA');
});
