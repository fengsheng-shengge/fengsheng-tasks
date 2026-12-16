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
  stageNextAction,
  readJson,
  readStrictDecorExams,
  buildStageHref,
  buildAcademyHref,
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
  new Function('window', read('academy/decor-stages.generated.js'))(globalThis);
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
  const start = generated.indexOf('window.DECOR_STAGES_BY_POSITION = ') + 'window.DECOR_STAGES_BY_POSITION = '.length;
  const end = generated.indexOf('\n};', start) + 2;
  const byPosition = JSON.parse(generated.slice(start, end));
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

// ===== 页面级 E2E（真实 DOM）=====
import { JSDOM } from 'jsdom';

function loadHomeDesign(role, stage) {
  const html = read('home-design/index.html');
  const search = '?role=' + role + (stage ? '&stage=' + stage : '');
  const dom = new JSDOM(html, {
    url: 'https://fengsheng.tech/home-design/' + search,
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = async () => ({ ok: false, json: async () => ({}) });
      for (const file of [
        'js/domain-config.js',
        'academy/decor-stages.generated.js', 'academy/decor-catalog.js',
        'academy/decor-learning.js', 'academy/exam-results.js',
        'academy/learning-records.js', 'academy/decor-scene-map.js',
        'academy/decor-scene-results.js', 'academy/context-links.js',
      ]) {
        window.eval(read(file));
      }
    },
  });
  return dom;
}

function installStageLoopModule(window, stageApi) {
  const html = read('home-design/index.html');
  const m = html.match(/<script type="module">([\s\S]*?)<\/script>/g) || [];
  const block = m.find((x) => x.includes('renderDecorStageLoop'));
  if (!block) return false;
  let code = block.replace(/^<script type="module">/, '').replace(/<\/script>$/, '');
  code = code.replace(/^import[^;]*;\s*$/gm,
    'const { DECOR_POSITIONS, normalizePosition, roleIdOf, getDecorStage, stagesForPosition, readJson, readStrictDecorExams, stageLearningStatus, stageNextAction, buildStageHref, buildAcademyHref, stageReportPrefill, REPORT_PREFILL_KEY } = window.__STAGE;');
  window.__STAGE = stageApi;
  // 模块里有顶层 await（读取词条名），包一层 async IIFE，在 jsdom window 上下文里执行，
  // 这样 document / location / localStorage 都指向真实页面环境。
  const run = window.eval('(async () => {' + code + '\n})()');
  window.__stageLoopReady = run;
  return run;
}

test('工作台 DOM：PROJ p3 / QA q1 的阶段练习链接带正确岗位与阶段', async () => {
  const dom = loadHomeDesign('DSGN');
  const { window } = dom;
  try {
    await installStageLoopModule(window, { DECOR_POSITIONS, normalizePosition, roleIdOf, getDecorStage, stagesForPosition, readJson, readStrictDecorExams, stageLearningStatus, stageNextAction, buildStageHref, buildAcademyHref, stageReportPrefill: () => ({}), REPORT_PREFILL_KEY: 'fs_decor_report_prefill_v1' });
    window.switchPositionTstep('PROJ');
    window.currentStage = 'p3';
    window.renderDecorStageLoop();
    const projLink = window.document.querySelector('#lc-practice-tasks a');
    assert.ok(projLink, 'PROJ 阶段练习入口必须渲染');
    const projUrl = new URL(projLink.getAttribute('href'), 'https://fengsheng.tech/');
    assert.equal(projUrl.searchParams.get('position'), 'FOREMAN');
    assert.equal(projUrl.searchParams.get('stage'), 'p3');
    assert.equal(projUrl.searchParams.get('from'), 'home-design');

    window.switchPositionTstep('QA');
    window.currentStage = 'q1';
    window.renderDecorStageLoop();
    const qaLink = window.document.querySelector('#lc-practice-tasks a');
    assert.ok(qaLink, 'QA 阶段练习入口必须渲染');
    const qaUrl = new URL(qaLink.getAttribute('href'), 'https://fengsheng.tech/');
    assert.equal(qaUrl.searchParams.get('position'), 'QA_INSPECTOR');
    assert.equal(qaUrl.searchParams.get('stage'), 'q1');
  } finally {
    window.close();
  }
});

test('工作台身份：?role=PROJ&stage=p3 的 #rb-name 是工长交付，不再串成技术工人', () => {
  const cases = [['PROJ', 'p3', '工长交付'], ['TRADES', 't2', '技术工人'], ['DSGN', 'd1', '全案设计师'], ['MGR', 'm1', '项目经理']];
  cases.forEach(([role, stage, expected]) => {
    const dom = loadHomeDesign(role, stage);
    try {
      const name = dom.window.document.getElementById('rb-name').textContent.trim();
      assert.equal(name, expected, `${role} 首屏身份必须是 ${expected}`);
      if (role === 'PROJ') assert.notEqual(name, '技术工人', 'PROJ 不得被写成技术工人');
    } finally {
      dom.window.close();
    }
  });
});

function installStageLoop(dom) {
  return installStageLoopModule(dom.window, {
    DECOR_POSITIONS, normalizePosition, roleIdOf, getDecorStage, stagesForPosition, readJson,
    readStrictDecorExams, stageLearningStatus, stageNextAction, buildStageHref, buildAcademyHref,
    stageReportPrefill: () => ({}), REPORT_PREFILL_KEY: 'fs_decor_report_prefill_v1',
  });
}

test('学习入口：PROJ p3 的任务课链接带 course 参数并指向真实课程', async () => {
  const dom = loadHomeDesign('PROJ', 'p3');
  const { window } = dom;
  try {
    await installStageLoop(dom);
    window.switchPositionTstep('PROJ');
    window.currentStage = 'p3';
    window.renderDecorStageLoop();
    const link = window.document.querySelector('#lc-learn a[data-stage-course]');
    assert.ok(link, '学习面板必须有本阶段任务课入口');
    const url = new URL(link.getAttribute('href'), 'https://fengsheng.tech/');
    assert.equal(url.searchParams.get('course'), 'decor-foreman-schedule', '链接必须带 course=<工长 p3 任务课>');
    const catalog = require('../academy/decor-catalog.js');
    assert.equal(catalog.getCourse('decor-foreman-schedule').title, '工期节点与现场安全');
    assert.match(link.textContent, /工期节点与现场安全/, '入口文案必须显示真实课程名');
    assert.doesNotMatch(link.textContent, /课程不存在/);
  } finally {
    window.close();
  }
});

test('技术工人五个工种子入口都有工种选择器，切换后课程入口跟着换', async () => {
  const dom = loadHomeDesign('TRADES', 't2');
  const { window } = dom;
  const tradeIds = ['ELECTRICIAN', 'TILER', 'CARPENTER', 'PAINTER', 'WATERPROOF'];
  try {
    await installStageLoop(dom);
    ['t0', 't1', 't2', 't3', 't4'].forEach((stageKey) => {
      window.switchPositionTstep('TRADES');
      window.currentStage = stageKey;
      window.renderDecorStageLoop();
      const select = window.document.getElementById('stage-learn-trade');
      assert.ok(select, `${stageKey} 阶段必须有具体工种选择器`);
      assert.equal(select.options.length, 5, `${stageKey} 阶段必须列出五个工种`);
      tradeIds.forEach((id) => {
        assert.ok([...select.options].some((option) => option.value === id), `${stageKey} 缺少工种 ${id}`);
      });
    });

    window.switchPositionTstep('TRADES');
    window.currentStage = 't2';
    window.renderDecorStageLoop();
    const courseOf = () => new URL(
      window.document.querySelector('#lc-learn a[data-stage-course]').getAttribute('href'),
      'https://fengsheng.tech/',
    ).searchParams.get('course');
    const before = courseOf();
    const select = window.document.getElementById('stage-learn-trade');
    select.value = 'WATERPROOF';
    select.dispatchEvent(new window.Event('change'));
    assert.equal(window.localStorage.getItem('fs_decor_selected_trade'), 'WATERPROOF', '切换工种必须落库');
    const after = courseOf();
    assert.notEqual(after, before, '切换工种后课程入口必须变化');
    const catalog = require('../academy/decor-catalog.js');
    assert.ok(catalog.coursesForRole('WATERPROOF').some((course) => course.id === after), '切换后必须是防水工课程');
  } finally {
    window.close();
  }
});

test('catalog 场景覆盖练习清单：19 个家装场景全部登记，decor-empathy-budget 不再游离', async () => {
  const map = require('../academy/decor-scene-map.js');
  const { PRACTICE_SCENE_CATALOG } = await import('../academy/practice/practice-scene-catalog.mjs');
  const referenced = new Set();
  map.SCENES.forEach((scene) => (scene.practice.sceneIds || []).forEach((id) => referenced.add(id)));
  const expected = PRACTICE_SCENE_CATALOG.DECOR.map(([id]) => id);
  assert.equal(expected.length, 19, '家装练习场景清单必须 19 个');
  assert.deepEqual(expected.filter((id) => !referenced.has(id)), [], '家装练习场景必须全部登记进 catalog');
  assert.equal(referenced.has('decor-empathy-budget'), true, 'decor-empathy-budget 必须被 catalog 引用');
  const d3 = map.getScene('DSGN', 'd3');
  assert.ok(d3 && d3.practice.sceneIds.includes('decor-empathy-budget'), 'DSGN d3 必须挂上该场景');

  const dom = loadHomeDesign('DSGN', 'd3');
  try {
    const panel = dom.window.document.getElementById('stage-browse');
    assert.ok(panel, '阶段浏览面板必须存在');
    assert.equal(panel.children.length, map.scenesForWorkbench('DSGN').length, '工作台场景卡数量必须与 catalog 一致');
    assert.match(panel.textContent, /报价合同与变更边界/, 'DSGN 场景清单必须包含报价合同阶段');
  } finally {
    dom.window.close();
  }
});

test('练习页真实覆盖由页面级 E2E 接管：不得退回抽函数或序列化模拟刷新', () => {
  // 练习页 URL 解析与「练一次 + 刷新后记录仍在」的断言落在真实浏览器 DOM 与真实 localStorage 上，
  // 由 scripts/test_decor_practice_e2e.mjs 执行；此处只守护栏，防止回退成 new Function 抽函数 /
  // JSON 序列化往返这类假页面级测试。
  const e2e = read('scripts/test_decor_practice_e2e.mjs');
  assert.match(e2e, /Page\.navigate/, 'E2E 必须真实导航页面');
  assert.match(e2e, /location\.reload\(\)/, 'E2E 必须真实刷新页面');
  assert.match(e2e, /localStorage\.getItem/, 'E2E 必须断言真实 localStorage');
  assert.match(e2e, /data-practice-position="FOREMAN"/, 'E2E 必须断言工长按钮 active');
  assert.match(e2e, /data-practice-position="QA_INSPECTOR"/, 'E2E 必须断言质检监理按钮 active');
  assert.match(e2e, /data-exam-position="FOREMAN"/, 'E2E 必须断言考试页工长落地');
  assert.doesNotMatch(e2e, /new Function\s*\(/, 'E2E 不得用 new Function 抽取页面函数');
  assert.doesNotMatch(e2e, /JSON\.parse\(\s*JSON\.stringify\(/, 'E2E 不得用序列化往返模拟刷新');
});

test('考/测落地页 DOM：FOREMAN / QA_INSPECTOR 从权威表取权重，不再标权威表待补', async () => {
  const authority = JSON.parse(read('data/v3/dimensions_multi.json'));
  const loadExam = async (position) => {
    const dom = new JSDOM(read('academy/exam/index.html'), {
      url: `https://fengsheng.tech/academy/exam/?domain=DECOR&position=${position}`,
      runScripts: 'dangerously', pretendToBeVisual: true,
      beforeParse(window) {
        window.fetch = async () => ({ ok: true, json: async () => authority });
        for (const file of ['academy/decor-stages.generated.js', 'academy/context-links.js']) window.eval(read(file));
      },
    });
    await new Promise((r) => setTimeout(r, 80));
    return dom;
  };

  const examDom = await loadExam('FOREMAN');
  const examChip = examDom.window.document.querySelector('[data-exam-position="FOREMAN"]');
  assert.ok(examChip, '考试页必须渲染工长岗位');
  assert.match(examChip.className, /active/);
  const examHintText = examDom.window.document.getElementById('position-exam-hint').textContent;
  assert.doesNotMatch(examHintText, /权威表待补|尚未进入权威岗位表/, '权威表已补齐，不得再出现待补标注');
  assert.match(examHintText, /权重 TOP3/, '工长提示区必须展示权威权重 TOP3');
  examDom.window.close();

  // 别名落地：?position=PROJ / ?position=QA 必须解析成规范 position_id 再渲染，active 不能为空
  const aliasCases = [
    { param: 'PROJ', chip: 'FOREMAN', label: '工长' },
    { param: 'QA', chip: 'QA_INSPECTOR', label: '质检监理' },
  ];
  for (const item of aliasCases) {
    const dom = await loadExam(item.param);
    try {
      const chip = dom.window.document.querySelector(`[data-exam-position="${item.chip}"]`);
      assert.ok(chip, `?position=${item.param} 必须渲染${item.label}岗位`);
      assert.match(chip.className, /active/, `?position=${item.param} 落地后${item.label}按钮必须 active`);
      assert.equal(chip.getAttribute('aria-pressed'), 'true', `?position=${item.param} 落地后${item.label}按钮 aria-pressed 必须为 true`);
      const hint = dom.window.document.getElementById('position-exam-hint').textContent;
      assert.doesNotMatch(hint, /权威表待补|尚未进入权威岗位表/, `?position=${item.param} 不得再出现待补标注`);
      assert.match(hint, /权重 TOP3/, `?position=${item.param} 提示区必须展示权威权重 TOP3`);
      assert.match(hint, new RegExp(item.label), `?position=${item.param} 提示区必须指向${item.label}`);
    } finally {
      dom.window.close();
    }
  }

  const careDom = new JSDOM(read('care-test/index.html'), {
    url: 'https://fengsheng.tech/care-test/?domain=DECOR&position=QA_INSPECTOR',
    runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = async () => ({ ok: true, json: async () => authority });
      window.eval(read('js/domain-config.js'));
      window.eval(read('academy/decor-stages.generated.js'));
    },
  });
  await new Promise((r) => setTimeout(r, 250));
  const careBtn = careDom.window.document.querySelector('[data-position="QA_INSPECTOR"]');
  assert.ok(careBtn, '测评页必须渲染质检监理岗位');
  assert.match(careBtn.className, /active/);
  const careHintText = careDom.window.document.getElementById('position-hint').textContent;
  assert.doesNotMatch(careHintText, /权威表待补|尚未进入权威岗位表/, '权威表已补齐，测评页不得再出现待补标注');
  assert.match(careHintText, /质检监理/, '测评页提示区必须指向质检监理');
  careDom.window.close();
});

test('meta description 数字与计数事实源一致（防文案漂移）', () => {
  const counts = JSON.parse(read('data/academy-counts.json'));
  const coreMeta = read('academy/core-courses/index.html').match(/<meta name="description" content="([^"]+)"/)[1];
  assert.ok(coreMeta.includes(`${counts.core_courses} 门核心课`), `core-courses meta 应为 ${counts.core_courses} 门核心课`);
  assert.ok(coreMeta.includes(`硬技能 ${counts.hard_dims} 维`), 'core-courses meta 硬技能维数漂移');
  assert.ok(coreMeta.includes(`软技能 ${counts.soft_dims} 维`), 'core-courses meta 软技能维数漂移');
  const extMeta = read('academy/ext-courses/index.html').match(/<meta name="description" content="([^"]+)"/)[1];
  assert.ok(extMeta.includes(`已上架 ${counts.ext_courses} 门`), `ext meta 应为已上架 ${counts.ext_courses} 门`);
});
