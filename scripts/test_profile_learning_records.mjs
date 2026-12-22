import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const html = readFileSync(resolve(root, 'academy/profile/index.html'), 'utf8');
const records = await import('../academy/learning-records.js').then(() => null).catch(() => null);

function inline(marker) {
  const code = [...html.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => m[1]).find((body) => body.includes(marker));
  assert.ok(code, `找到脚本 ${marker}`);
  return code;
}

function setup(t, progress, options = {}) {
  const ids = [...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
  const query = options.domain
    ? `domain=${options.domain}&position=${options.position || ''}`
    : 'domain=TRANSACTION&position=BROKER';
  const dom = new JSDOM('<!doctype html><body>' + ids.map((id) => `<div id="${id}"></div>`).join('') + '</body>', {
    url: `https://fengsheng.tech/academy/profile/?${query}`,
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  t.after(() => dom.window.close());
  dom.window.fetch = () => new Promise(() => {});
  dom.window.AcademyContext = { syncLinks() {} };
  dom.window.LearningRecords = requireRecords();
  dom.window.ExamResultsStore = require('../academy/exam-results.js');
  dom.window.PracticeScenes = require('../academy/practice-scenes.js');
  dom.window.localStorage.setItem('fs_course_progress', JSON.stringify(progress));
  if (options.person) {
    dom.window.eval(readFileSync(resolve(root, 'js/person.js'), 'utf8'));
    dom.window.localStorage.setItem('fs_person_v2', JSON.stringify(options.person));
  }
  dom.window.eval(readFileSync(resolve(root, 'js/domain-config.js'), 'utf8'));
  dom.window.eval(inline('function loadAllData'));
  return dom.window;
}

function requireRecords() {
  // createRequire 在 ESM 测试中加载 UMD 模块。
  return globalThis.__learningRecords || (globalThis.__learningRecords = (() => {
    const module = { exports: {} };
    const code = readFileSync(resolve(root, 'academy/learning-records.js'), 'utf8');
    new Function('module', 'exports', 'globalThis', code)(module, module.exports, globalThis);
    return module.exports;
  })());
}

const hard = { 获客触达: 90, 需求洞察: 85, 专业方案: 80, 带看谈判: 75, 交易履约: 70, 售后复购: 65, 数字化协同: 60 };
const soft = { 共情能力: 80, 判断能力: 80, 责任担当: 80, 职业素养: 80, 服务意识: 80 };

test('画像课程完成率使用章节数组，不再只识别 completed 对象', (t) => {
  const w = setup(t, { 'DIM-1': [0, 1, 2, 3, 4], 'DIM-2': [0] });
  const d = w.loadAllData();
  const fs = w.computeFiveSources(d, hard, soft);
  assert.equal(fs.completed_courses, 1);
  assert.equal(fs.total_courses, 12);
  assert.equal(fs.learning_pct, Math.round(1 / 12 * 100));
  assert.equal(fs.ce_hours, null, '没有外部继续教育学时登记时不得估算');
  assert.equal(fs.ce_registered, false);
  assert.match(fs.layer5_hint, /待登记|未登记/);
});

test('等级使用真实练习数，测评历史不能冒充导师复核，估算学时不再卡住成长等级', (t) => {
  const w = setup(t, {});
  w.localStorage.setItem('fs_practice_done', JSON.stringify({
    a: { domain: 'TRANSACTION', score: 80 },
    b: { domain: 'TRANSACTION', score: 90 },
    c: { domain: 'DECOR', score: 100 }
  }));
  w.localStorage.setItem('fs_ai_tool_usage', JSON.stringify(Object.fromEntries(
    ['decoder', 'workspace', 'toolkit', 'curation', 'knowledge', 'ai-advisor', 'agent-academy', 'agent-assessment', 'assessment']
      .map((key) => [key, { uses: 1, dims: ['DIM-1', 'DIM-2', 'DIM-3', 'DIM-4', 'DIM-5', 'DIM-6', 'DIM-7'] }])
  )));
  for (let i = 1; i <= 7; i++) {
    w.localStorage.setItem('fs_exam_results', JSON.stringify({
      ...JSON.parse(w.localStorage.getItem('fs_exam_results') || '{}'),
      ['DIM-' + i]: { pct: 90, domain: 'TRANSACTION', by_domain: { TRANSACTION: { pct: 90 } } }
    }));
  }
  const strongHard = Object.fromEntries(Object.keys(hard).map((name) => [name, 100]));
  const d = w.loadAllData();
  const fs = w.computeFiveSources(d, strongHard, soft);
  const level = w.computeLevel(strongHard, soft, d, fs);
  assert.equal(d.practiceCount, 2);
  assert.equal(level.practiceCount, 2);
  assert.equal(level.reviewCount, 0, '测评历史不是导师/同事复核');
  assert.equal(level.ceHours, null);
  assert.equal(level.ceRegistered, false);
  assert.equal(level.level, 'assist', '达到课程外的成长分数条件即可到合格；不得被虚构学时门槛阻断');
  assert.match(level.levelLabel, /成长等级/);
  assert.doesNotMatch(level.levelLabel, /人社经纪人/);
});

test('真实外部学时登记才参与正式核验，且不会由考试或练习自动累加', (t) => {
  const w = setup(t, {});
  w.localStorage.setItem('fs_ce_registry', JSON.stringify({ totalHours: 30, verified: true, source: 'test-registry' }));
  const d = w.loadAllData();
  const fs = w.computeFiveSources(d, hard, soft);
  const level = w.computeLevel(hard, soft, d, fs);
  assert.equal(fs.ce_hours, 30);
  assert.equal(fs.ce_registered, true);
  assert.equal(level.ceRegistered, true);
});

test('场景名称目录与练习页真实 id/name 完全一致，防止画像回退为原始 ID', () => {
  const practiceHtml = readFileSync(resolve(root, 'academy/practice/index.html'), 'utf8');
  const actual = {};
  for (const match of practiceHtml.matchAll(/^\s{4}id: '([a-z0-9-]+)',[^\n]*\n\s{4}name: '([^']+)',/gm)) {
    actual[match[1]] = match[2];
  }
  assert.ok(Object.keys(actual).length >= 34, `应解析出全部练习场景，实际 ${Object.keys(actual).length}`);
  assert.deepEqual(require('../academy/practice-scenes.js').SCENE_NAMES, actual);
});

test('练习时间线显示真实中文场景名，旧记录和缺少名称的逐次记录也可解析', (t) => {
  const w = setup(t, {}, { domain: 'DECOR', position: 'DESIGNER' });
  w.localStorage.setItem('fs_practice_done', JSON.stringify({
    'decor-render-bigger': { domain: 'DECOR', score: 100, lastAt: '2026-12-15T08:09:46.706Z' },
    'unknown-scene': { domain: 'DECOR', score: 80, lastAt: '2026-12-14T08:09:46.706Z' }
  }));
  w.localStorage.setItem('fs_practice_records', JSON.stringify({
    'decor-render-bigger': [{ domain: 'DECOR', score: 100, at: '2026-12-15T08:09:46.706Z' }]
  }));
  const d = w.loadAllData();
  w.document.getElementById('review-timeline-here').innerHTML = '';
  w.document.getElementById('rt-count').textContent = '';
  w.renderReviewTimeline(d);
  const text = w.document.getElementById('review-timeline-here').textContent;
  assert.match(text, /客户说效果图要砸承重墙/);
  assert.doesNotMatch(text, /decor-render-bigger\s*·\s*practice/);
  assert.match(text, /unknown-scene/, '无法识别的旧 ID 保留原值，不编造名称');
});

test('Person 只回填当前领域测评，旧全局 careTest 与其他领域不进入画像', (t) => {
  const person = {
    careTest: { ts: 1, scores: { 'DIM-1': 99 } },
    careTests: { by_domain: { DECOR: { ts: 2, scores: { 'DIM-1': 44 } } } },
    exams: {}, practices: {}, snapshots: []
  };
  const w = setup(t, {}, { person });
  w.localStorage.setItem('fs_care_profile', JSON.stringify({
    domain: 'DECOR', dim_scores: { 获客触达: 66, 户型诊断: 66 }
  }));
  w.eval('var _person = new window.Person();');
  const d = w.loadAllData();
  assert.equal(d.care, null);

  person.careTests.by_domain.TRANSACTION = { ts: 3, scores: { 'DIM-1': 81 } };
  w.localStorage.setItem('fs_person_v2', JSON.stringify(person));
  w.eval('_person = new window.Person();');
  const current = w.loadAllData();
  assert.equal(current.care.dim_scores['获客触达'], 81);
  assert.equal(current.care.dim_scores['户型诊断'], undefined);
});

test('画像练习次数认 journal：journal-only 的新练习不再显示 0 次', async (t) => {
  const w = setup(t, {});
  w.PracticeProgress = await import('../academy/practice/practice-progress.mjs');
  w.localStorage.setItem('fs_practice_journal_v1', JSON.stringify({
    version: 1,
    domains: {
      TRANSACTION: {
        'price-haggle': {
          dim: 'DIM-4',
          attempts: 2,
          lastScore: 100,
          bestScore: 100,
          lastPracticedAt: '2026-12-19T06:39:51.751Z'
        }
      }
    }
  }));
  const d = w.loadAllData();
  assert.equal(d.practiceAttemptCount, 2, 'journal 的 attempts 必须计入画像练习次数');
  assert.equal(d.practiceCount, 0, '覆盖场景数仍以完成口径统计，不被 journal 次数顶替');
  const level = w.computeLevel(hard, soft, d, w.computeFiveSources(d, hard, soft));
  assert.equal(level.practiceCount, 2);
  assert.strictEqual(typeof level.practiceSceneCount, 'number', '等级对象必须携带 practiceSceneCount（覆盖场景数）');
});

test('等级面板 gap 用场景数展示：次数与场景数语义分离，避免 "场景 40/18" 失真', async (t) => {
  const w = setup(t, {});
  // 构造一个 loadAllData 返回的 d 对象：次数 6 > 覆盖场景数 2
  // 模拟 loadAllData 在 journal+legacy 合并口径下输出的数据
  const d = {
    care: null,
    exam: {},
    practiceAttemptCount: 6,  // 次数：两个场景各练 3 次
    practiceCount: 2,          // 覆盖：只覆盖 2 个不同场景
    practiceAvg: 90,
    practiceSceneIds: ['price-haggle', 'need-discovery'],
    reviews: {},
  };
  const fs = w.computeFiveSources(d, hard, soft);
  const level = w.computeLevel(hard, soft, d, fs);
  // level 对象里两者必须分离：practiceCount=次数、practiceSceneCount=覆盖场景数
  assert.equal(level.practiceCount, 6, 'level.practiceCount 承载次数');
  assert.equal(level.practiceSceneCount, 2, 'level.practiceSceneCount 承载覆盖场景数');
  assert.ok(level.practiceCount >= level.practiceSceneCount, '次数 ≥ 场景数恒成立');

  // 源码断言：profile/index.html 的 gap 渲染必须引用 practiceSceneCount，不能用 practiceCount（次数）当分子
  // 改前硬编码 lv.practiceCount 会把次数当场景数显示，出现 "场景 40/18"
  const profileSource = readFileSync(resolve(root, 'academy/profile/index.html'), 'utf8');
  // gap 模板（约 1758 行）的特征：紧接 "senior" 分支、用 practiceTotalForDomain 做分母
  const gapLine = profileSource.split('\n').find((l) =>
    l.includes('gapParts.push') && l.includes('practiceTotalForDomain')
  );
  assert.ok(gapLine, 'profile/index.html 中必须存在 gapParts.push ... practiceTotalForDomain 的 gap 行');
  assert.match(gapLine, /practiceSceneCount/, 'gap 模板必须引用 practiceSceneCount（场景数）');
  assert.doesNotMatch(
    gapLine,
    /lv\.practiceCount[^S]/,
    'gap 模板不能用 lv.practiceCount（次数）当场景分子'
  );
});
