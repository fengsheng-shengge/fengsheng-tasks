import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const catalog = require('../academy/decor-catalog.js');
const SceneMap = require('../academy/decor-scene-map.js');
const SceneResults = require('../academy/decor-scene-results.js');
const LearningRecords = require('../academy/learning-records.js');

const entries = JSON.parse(readFileSync(new URL('../data/domains/家装服务.json', import.meta.url), 'utf8'));
const entryIds = new Set(entries.map((entry) => entry.id));
const practiceHtml = readFileSync(new URL('../academy/practice/index.html', import.meta.url), 'utf8');
const practiceIds = new Set([...practiceHtml.matchAll(/id: '(decor-[a-z0-9-]+)'/g)].map((match) => match[1]));

function memoryStorage(initial) {
  const values = new Map(Object.entries(initial || {}));
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
  };
}

test('全量工作台阶段都有唯一场景注册，学习岗位和主任务课真实存在', () => {
  const workbenchStages = {
    DSGN: ['d1', 'd2', 'd3', 'd4', 'd5', 'd6'],
    PROJ: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
    MGR: ['m1', 'm2', 'm3', 'm4'],
    TRADES: ['t0', 't1', 't2', 't3', 't4'],
    QA: ['q1', 'q2', 'q3', 'q4'],
  };
  for (const [workbenchRole, stages] of Object.entries(workbenchStages)) {
    for (const stageId of stages) {
      const scene = SceneMap.getScene(workbenchRole, stageId);
      assert.ok(scene, `缺少 ${workbenchRole}/${stageId}`);
      assert.equal(scene.workbenchRole, workbenchRole);
      assert.equal(scene.stageId, stageId);
      assert.ok(scene.title, `${workbenchRole}/${stageId} 缺少场景名`);
      assert.ok(scene.summary, `${workbenchRole}/${stageId} 缺少任务说明`);
      assert.ok(Array.isArray(scene.roleIds) && scene.roleIds.length, scene.key);
      for (const roleId of scene.roleIds) assert.ok(catalog.getRole(roleId), `${scene.key} 岗位 ${roleId} 不存在`);
      assert.ok(scene.primaryCourseId, `${scene.key} 必须有主任务课`);
      assert.ok(catalog.getCourse(scene.primaryCourseId), `${scene.key} 主任务课不存在`);
      assert.ok(scene.entryIds.length >= 2, `${scene.key} 至少两条直接知识依据`);
      scene.entryIds.forEach((id) => assert.ok(entryIds.has(id), `${scene.key} 词条不存在：${id}`));
      assert.ok(['structured', 'ai_only'].includes(scene.practice.mode), `${scene.key} 练习模式无效`);
      if (scene.practice.mode === 'structured') {
        assert.ok(scene.practice.sceneIds.length > 0, scene.key);
        scene.practice.sceneIds.forEach((id) => assert.ok(practiceIds.has(id), `${scene.key} 练习不存在：${id}`));
      }
      assert.ok(['dim', 'general', 'none'].includes(scene.exam.mode), `${scene.key} 考核模式无效`);
      if (scene.exam.mode === 'dim') {
        assert.match(scene.exam.dim, /^DIM-[1-7]$/);
        assert.ok(scene.exam.label);
      }
      assert.ok(['decor_briefing', 'decor_hidden', 'decor_rectification', 'generic'].includes(scene.reportType), scene.key);
      assert.ok(scene.nextAction, `${scene.key} 必须有下一步`);
    }
  }
});

test('九类学习身份均被至少一个工作台场景覆盖，质检有独立四阶段', () => {
  const mappedRoles = new Set(SceneMap.SCENES.flatMap((scene) => scene.roleIds));
  catalog.DECOR_ROLES.forEach((role) => assert.ok(mappedRoles.has(role.id), `遗漏学习岗位 ${role.id}`));
  assert.deepEqual(SceneMap.scenesForWorkbench('QA').map((scene) => scene.stageId), ['q1', 'q2', 'q3', 'q4']);
  assert.equal(SceneMap.getScene('QA', 'q2').reportType, 'decor_hidden');
  assert.equal(SceneMap.getScene('QA', 'q4').reportType, 'decor_rectification');
  assert.equal(SceneMap.getScene('DSGN', 'd4').reportType, 'decor_briefing');
});

test('三个样板准确连接场景、知识、考核和报告，不把通用考核说成专属试卷', () => {
  const briefing = SceneMap.getScene('DSGN', 'd4');
  const pressure = SceneMap.getScene('ELECTRICIAN', 'pressure');
  const hidden = SceneMap.getScene('QA', 'q2');
  const rectification = SceneMap.getScene('QA', 'q4');
  assert.ok(briefing.practice.sceneIds.includes('decor-waterproof') === false);
  assert.equal(briefing.reportType, 'decor_briefing');
  assert.ok(pressure.entryIds.includes('JZ-STD-HYD-001'));
  assert.equal(pressure.reportType, 'decor_hidden');
  assert.ok(hidden.practice.sceneIds.includes('decor-pressure-record'));
  assert.ok(rectification.entryIds.includes('JZ-STD-ACC-009'));
  for (const scene of [briefing, pressure, hidden, rectification]) {
    assert.equal(scene.exam.scope, 'general_dim');
    assert.match(scene.exam.note, /通用|维度/);
  }
});

test('场景选择支持技术工种和岗位课程反查，不猜测未知工种', () => {
  assert.equal(SceneMap.resolve('TRADES', 't1', 'ELECTRICIAN').roleId, 'ELECTRICIAN');
  assert.equal(SceneMap.resolve('TRADES', 't2', 'WATERPROOF').roleId, 'WATERPROOF');
  assert.equal(SceneMap.resolve('TRADES', 't3', 'CARPENTER').roleId, 'CARPENTER');
  assert.equal(SceneMap.resolve('TRADES', 't4', 'PAINTER').roleId, 'PAINTER');
  assert.equal(SceneMap.resolve('TRADES', 't0', '').roleId, '');
  assert.equal(SceneMap.resolve('DSGN', 'd4', '').roleId, 'DESIGNER');
  assert.equal(SceneMap.resolve('MGR', 'm4', '').roleId, 'PM_DECOR');
  assert.equal(SceneMap.resolve('PROJ', 'p4', '').roleId, 'FOREMAN');
  assert.equal(SceneMap.resolve('QA', 'q2', '').roleId, 'QA_INSPECTOR');
  assert.equal(SceneMap.sceneForCourse('decor-electrician-pressure').key, 'ELECTRICIAN:pressure');
});

test('场景结果只汇总真实记录；旧练习无明细时不补造答题内容，通用成绩不冒充场景成绩', () => {
  const storage = memoryStorage();
  const scene = SceneMap.getScene('DSGN', 'd4');
  let result = SceneResults.summarize(storage, scene, 'DESIGNER');
  assert.equal(result.course.completed, false);
  assert.equal(result.practice.status, 'missing');
  assert.equal(result.exam.status, 'missing');
  assert.equal(result.care.status, 'missing');
  assert.deepEqual(result.missing, ['course', 'practice', 'exam', 'care']);

  const course = catalog.getCourse(scene.primaryCourseId);
  course.entryIds.forEach((entryId) => learningMark(storage, 'DESIGNER', course.id, entryId));
  storage.setItem('fs_practice_done', JSON.stringify({
    [scene.practice.sceneIds[0]]: { domain: 'DECOR', score: 67, sceneName: '真实场景', lastAt: '2026-12-20T10:00:00.000Z' },
    'price-haggle': { domain: 'TRANSACTION', score: 100 },
  }));
  storage.setItem('fs_exam_results', JSON.stringify({
    'DIM-5': { pct: 80, by_domain: { DECOR: { pct: 80, timestamp: '2026-12-20T11:00:00.000Z' } } },
  }));
  result = SceneResults.summarize(storage, scene, 'DESIGNER');
  assert.equal(result.course.completed, true);
  assert.equal(result.practice.status, 'recorded');
  assert.equal(result.practice.bestScore, 67);
  assert.equal(result.practice.answerDetails.length, 0);
  assert.equal(result.practice.hasAnswerDetails, false);
  assert.equal(result.exam.status, 'general_recorded');
  assert.equal(result.exam.pct, 80);
  assert.match(result.exam.label, /通用/);
  assert.deepEqual(result.missing, ['care']);
  assert.equal(result.nextAction.href.includes('/care-test/'), true);
});

test('练习逐题明细按场景保存、刷新可恢复，报告只引用真实训练事实并安全转义', () => {
  const storage = memoryStorage();
  const answers = [
    { turnIndex: 1, choiceIndex: 0, choiceText: '先核对图纸', correct: true, feedback: 'good', fbText: '正确' },
    { turnIndex: 3, choiceIndex: 1, choiceText: '口头答应', correct: false, feedback: 'bad', fbText: '应书面确认' },
  ];
  LearningRecords.markPracticeDone(storage, 'decor-briefing-confirm', 50, {
    sceneName: '三方交底确认', domain: 'DECOR', position: 'DESIGNER', answers,
  });
  const rows = JSON.parse(storage.getItem('fs_practice_records'))['decor-briefing-confirm'];
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].answers, answers);
  assert.equal(rows[0].correctCount, 1);
  assert.equal(rows[0].choiceCount, 2);

  const snapshot = SceneResults.buildReportData(storage, SceneMap.getScene('DSGN', 'd4'), 'DESIGNER', {
    generatedAt: '2026-12-20T12:00:00.000Z',
  });
  assert.equal(snapshot.type, 'decor_briefing');
  assert.match(snapshot.data.facts, /课程完成/);
  assert.match(snapshot.data.facts, /三方交底确认/);
  assert.match(snapshot.data.facts, /50/);
  assert.match(snapshot.data.facts, /逐题明细：2 题，正确 1 题/);
  assert.match(snapshot.data.sources, /JZ-D4-001/);
  assert.match(snapshot.data.sources, /知识依据不等于现场验收证据/);
  assert.match(snapshot.data.nextActions, /能力测评/);
  assert.doesNotMatch(snapshot.data.facts, /(?:判定|认定|确认|写为|视为)工程合格/);
  assert.match(snapshot.data.facts, /不要根据以上训练分数推断工程合格/);

  const escaped = SceneResults.escapeReportText('<script>alert(1)</script>');
  assert.equal(escaped.includes('<script>'), false);
});

test('场景报告入口在用户点击后读取本机记录并预填真实草稿，不自动生成验收结论', () => {
  const html = readFileSync(new URL('../reports/index.html', import.meta.url), 'utf8');
  const reportJs = readFileSync(new URL('../assets/report-drafts.js', import.meta.url), 'utf8');
  assert.match(html, /id="generate-scene-report"/);
  const reportHtml = readFileSync(new URL('../reports/index.html', import.meta.url), 'utf8');
  assert.match(reportHtml, /decor-scene-results\.js/);
  assert.match(reportJs, /buildReportData/);
  assert.match(reportJs, /fromScene/);
  assert.match(reportJs, /不根据学习成绩|训练记录/);
});

test('工作台五岗位均有入口和脚本，当前阶段渲染学练测考评、真实词条、结果和报告动作', () => {
  const html = readFileSync(new URL('../home-design/index.html', import.meta.url), 'utf8');
  assert.match(html, /POSITION_META[\s\S]*QA:\s*\{/);
  // 阶段名只允许来自 decor-stage-loop 派生清单，不再要求页面内自有 QA_STAGES 字面量。
  assert.match(html, /decor-stages\.generated\.js/);
  assert.match(html, /script src="\/academy\/decor-scene-map\.js"/);
  assert.match(html, /script src="\/academy\/decor-scene-results\.js"/);
  assert.match(html, /id="lc-scene-result"/);
  assert.match(html, /renderSceneResult\(/);
  assert.match(html, /data-loop="practice"/);
  assert.match(html, /data-loop="care"/);
  assert.match(html, /data-loop="exam"/);
  assert.match(html, /data-loop="profile"/);
  assert.match(html, /data-loop="report"/);
  assert.doesNotMatch(html, /stageLearnMap\[currentStage\]/);
  assert.doesNotMatch(html, /KB_PICKS/);
  assert.match(html, /entry\/\?id=/);
  assert.match(html, /loadDecorSceneEntries/);
  assert.match(html, /fetch\('\/data\/domains\/家装服务\.json'\)/);
  assert.match(html, /scenesForWorkbench\(currentPosition\)/);
  assert.match(html, /本场景结果/);
});

test('考核 URL 携带场景上下文，提交记录保留 sceneKey；旧考核记录没有场景时不伪造', () => {
  const href = SceneResults.examHref(SceneMap.getScene('QA', 'q2'), 'QA_INSPECTOR');
  const url = new URL(href, 'https://fengsheng.tech');
  assert.equal(url.pathname, '/academy/exam/');
  assert.equal(url.searchParams.get('domain'), 'DECOR');
  assert.equal(url.searchParams.get('dim'), 'DIM-5');
  assert.equal(url.searchParams.get('scene'), 'QA:q2');
  assert.equal(url.searchParams.get('learnRole'), 'QA_INSPECTOR');
  const careUrl = SceneResults.careHref(SceneMap.getScene('QA', 'q2'), 'QA_INSPECTOR');
  assert.equal(new URL(careUrl, 'https://fengsheng.tech').searchParams.get('scene'), 'QA:q2');
  const practiceUrl = SceneResults.practiceHref(SceneMap.getScene('DSGN', 'd4'), 'DESIGNER');
  assert.equal(new URL(practiceUrl, 'https://fengsheng.tech').searchParams.get('scene'), 'decor-briefing-confirm');
});

function learningMark(storage, roleId, courseId, entryId) {
  const all = JSON.parse(storage.getItem('fs_decor_learning_progress') || '{}');
  all[roleId] = all[roleId] || {};
  all[roleId][courseId] = [...new Set([...(all[roleId][courseId] || []), entryId])];
  storage.setItem('fs_decor_learning_progress', JSON.stringify(all));
}
