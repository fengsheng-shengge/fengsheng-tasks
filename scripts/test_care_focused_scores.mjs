import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const html = readFileSync(resolve(root, 'care-test/index.html'), 'utf8');

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function mainScript(source) {
  const re = /<script([^>]*)>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = re.exec(source))) {
    const attrs = match[1] || '';
    const body = match[2] || '';
    if (!/\bsrc\s*=/.test(attrs) && body.includes('function calcScores')) return body;
  }
  throw new Error('未找到测评主脚本');
}

function setup(t, search = '?domain=TRANSACTION&position=BROKER&dim=DIM-1') {
  const dom = new JSDOM(html, {
    url: `https://fengsheng.tech/care-test/${search}`,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const careSubmissions = [];
  const quizRequests = [];
  window.fetch = (url) => {
    quizRequests.push(String(url));
    return new Promise(() => {});
  };
  window.setTimeout = () => 1;
  window.scrollTo = () => {};
  window.Person = function PersonStub() {
    this.submitCareTest = (scores) => careSubmissions.push(scores);
  };
  window.eval(mainScript(html));
  t.after(() => window.close());

  function answerDim(dim, correctCount = 4) {
    const questions = Array.from({ length: 5 }, (_, i) => ({
      id: `${dim}-q${i + 1}`,
      dim,
      stage: null,
      options: [
        { text: 'good', score: i < correctCount ? 5 : 1 },
        { text: 'other', score: 1 },
      ],
    }));
    window.QUESTIONS = questions;
    window.quizSet = questions;
    window.answers = {};
    questions.forEach((q) => { window.answers[q.id] = 0; });
  }

  function answerFirstDim(correctCount = 4) {
    answerDim('获客触达', correctCount);
  }

  return { window, careSubmissions, quizRequests, answerFirstDim, answerDim };
}

test('只答一个维度时，其他七维值保持 null，岗位覆盖率只算实测权重', (t) => {
  const ctx = setup(t);
  const w = ctx.window;
  w.CURRENT_POSITION = 'BROKER';
  w.POSITION_DATA.BROKER = {
    position_id: 'BROKER',
    position_name: '经纪人',
    weights: { 'DIM-1': 0.2, 'DIM-2': 0.2, 'DIM-3': 0.15, 'DIM-4': 0.15, 'DIM-5': 0.1, 'DIM-6': 0.1, 'DIM-7': 0.1 },
  };
  ctx.answerFirstDim(4);

  const result = w.calcScores();
  assert.equal(result.avg['获客触达'], 84);
  for (const dim of w.DIMS.slice(1)) {
    assert.ok(result.avg[dim] == null, `${dim} 未作答必须缺失或为 null`);
  }
  assert.equal(result.total, 84, '综合分只按本次实测维度计算');
  assert.equal(result.positionScore, 84);
  assert.equal(result.positionCoverage, 0.2);
});

test('专项报告只把实测维度传给 Person，不覆盖同领域已有其他实测基线', (t) => {
  const ctx = setup(t);
  const w = ctx.window;
  const baselineScores = {
    获客触达: 70,
    需求洞察: 61,
    专业方案: 62,
    带看谈判: 63,
    交易履约: 64,
    售后复购: 65,
    数字化协同: 66,
  };
  w.localStorage.setItem('fs_care_profile', JSON.stringify({
    domain: 'TRANSACTION',
    position_id: 'BROKER',
    dim_scores: baselineScores,
  }));
  ctx.answerFirstDim(5);

  w.showReport();

  const stored = JSON.parse(w.localStorage.getItem('fs_care_profile'));
  assert.equal(stored.dim_scores['获客触达'], 100);
  assert.equal(stored.dim_scores['需求洞察'], 61, '同领域既有实测值应保留');
  assert.equal(stored.dim_scores['数字化协同'], 66);
  assert.equal(stored.dim_scores['专业方案'] == null, false);

  assert.equal(ctx.careSubmissions.length, 1);
  assert.deepEqual(plain(ctx.careSubmissions[0]), {
    'DIM-1': 100,
    'DIM-2': 61,
    'DIM-3': 62,
    'DIM-4': 63,
    'DIM-5': 64,
    'DIM-6': 65,
    'DIM-7': 66,
  }, 'Person 只接收真实实测/历史实测值，不接收 null 或补位 50');

  assert.deepEqual(plain(w.weakDimsGlobal), ['获客触达'], '弱项只能来自本次实测维度');
  const nextSteps = w.document.getElementById('next-step-grid').textContent;
  assert.match(nextSteps, /获客触达/);
  for (const dim of w.DIMS.slice(1)) {
    assert.doesNotMatch(nextSteps, new RegExp(`${dim} · 去练场景`));
  }
  assert.doesNotMatch(w.document.getElementById('dim-list').textContent, /null分/);
  const reportRadar = w.document.getElementById('radar-svg');
  assert.equal(reportRadar.querySelectorAll('.care-radar-data-point').length, 1);
  assert.equal(reportRadar.querySelectorAll('.care-radar-data-area').length, 0);
  assert.doesNotMatch(reportRadar.textContent, /null/);

  const history = JSON.parse(w.localStorage.getItem('fs_care_history'));
  const latest = history.at(-1);
  assert.deepEqual(Object.keys(latest.dim_scores), ['获客触达'], '历史记录只描述本次作答，不把旧基线伪装成本次成绩');
  assert.equal(latest.domain, 'TRANSACTION');
});

test('旧专项报告补出的 50 分不作为历史实测进入 Person', (t) => {
  const ctx = setup(t);
  const w = ctx.window;
  w.localStorage.setItem('fs_care_profile', JSON.stringify({
    domain: 'TRANSACTION',
    mode: 'focused',
    dim_scores: { 获客触达: 70, 需求洞察: 50, 专业方案: 50 },
  }));
  ctx.answerFirstDim(5);

  w.showReport();

  assert.deepEqual(plain(ctx.careSubmissions[0]), { 'DIM-1': 100 });
  const stored = JSON.parse(w.localStorage.getItem('fs_care_profile'));
  assert.equal(stored.dim_scores['需求洞察'], undefined);
  assert.equal(stored.dim_scores['专业方案'], undefined);
});

test('连续专项累积真实成绩，第二次不会丢掉第一次实测维度', (t) => {
  const ctx = setup(t);
  const w = ctx.window;

  ctx.answerFirstDim(5);
  w.showReport();
  ctx.answerDim('需求洞察', 3);
  w.showReport();

  const stored = JSON.parse(w.localStorage.getItem('fs_care_profile'));
  assert.equal(stored.dim_scores['获客触达'], 100);
  assert.equal(stored.dim_scores['需求洞察'], 68);
  assert.equal(stored.dim_scores['专业方案'], undefined);
  assert.deepEqual(plain(ctx.careSubmissions.at(-1)), { 'DIM-1': 100, 'DIM-2': 68 });
  assert.deepEqual(plain(w.weakDimsGlobal), ['需求洞察'], '本次弱项仍只来自第二次作答');
});

test('其他领域的旧测评不并入专项结果，也不进入 Person', (t) => {
  const ctx = setup(t);
  const w = ctx.window;
  w.localStorage.setItem('fs_care_profile', JSON.stringify({
    domain: 'DECOR',
    dim_scores: {
      品牌获客: 40,
      住户画像: 41,
      全案设计: 42,
      方案呈现: 43,
      施工交底: 44,
      交付兑现: 45,
      数字化工具: 46,
    },
  }));
  ctx.answerFirstDim(3);

  w.showReport();

  const stored = JSON.parse(w.localStorage.getItem('fs_care_profile'));
  assert.equal(stored.domain, 'TRANSACTION');
  assert.deepEqual(stored.dim_scores, { 获客触达: 68 });
  assert.deepEqual(plain(ctx.careSubmissions[0]), { 'DIM-1': 68 });
});

test('培养助理出口不用 0 补齐未测维度', (t) => {
  const ctx = setup(t);
  const w = ctx.window;
  ctx.answerFirstDim(5);
  const result = w.calcScores();

  const target = new URL(w.buildBreederUrl(result.avg, ['获客触达']));
  assert.equal(target.searchParams.get('template'), 'care');
  assert.equal(target.searchParams.get('weakness'), '获客触达');
  assert.equal(target.searchParams.get('scores'), null);
  assert.equal(target.searchParams.get('measured_dimensions'), '1');
});

test('工作台欢迎摘要不把未测维度补成次弱 50 分', (t) => {
  const workspaceHtml = readFileSync(resolve(root, 'workspace/index.html'), 'utf8');
  const start = workspaceHtml.indexOf('function showWelcomeBack(){');
  const end = workspaceHtml.indexOf('function getDimId(', start);
  assert.ok(start >= 0 && end > start, '应读取真实工作台欢迎摘要函数');

  const dom = new JSDOM('<!doctype html><div id="welcome-back-bar"><div id="wb-title"></div><div id="wb-summary"></div></div>', {
    url: 'https://fengsheng.tech/workspace/',
    runScripts: 'outside-only',
  });
  t.after(() => dom.window.close());
  dom.window.localStorage.setItem('fs_care_profile', JSON.stringify({
    avg: { 获客触达: 84 },
    weakest_dim: '获客触达',
    total: 84,
    mode: 'focused',
  }));
  dom.window.eval('function getKeyword(){ return "获客"; } function getDimId(){ return 1; }');
  dom.window.eval(workspaceHtml.slice(start, end));
  dom.window.showWelcomeBack();

  const summary = dom.window.document.getElementById('wb-summary').textContent;
  assert.match(summary, /最弱/);
  assert.doesNotMatch(summary, /次弱/);
  assert.doesNotMatch(summary, /需求洞察 50分/);
});

test('ASSET/AFTER 允许体验测评：复用交易通用题库，但明确不计分、不写画像、不参与等级晋升', (t) => {
  for (const domain of ['ASSET', 'AFTER']) {
    const ctx = setup(t, `?domain=${domain}&position=${domain === 'ASSET' ? 'PM' : 'REPAIR'}`);
    const w = ctx.window;

    assert.equal(w.DOMAIN_EXPERIENCE_ONLY, true, `${domain} 应走体验模式`);
    assert.equal(w.DOMAIN_TEST_SUPPORTED, true, `${domain} 应允许开测，不断闭环`);
    assert.equal(w.DOMAIN_CONFIGS[domain], w.DOMAIN_CONFIGS.TRANSACTION, `${domain} 体验复用交易题库配置`);

    // 首屏显著标注：通用题库、非岗位专属、不计分
    ctx.answerFirstDim(4);
    w.updateIntro();
    const notice = w.document.getElementById('care-fallback-notice');
    assert.ok(notice, `${domain} 应显示体验提示`);
    assert.match(notice.textContent, /通用题库/);
    assert.match(notice.textContent, /非岗位专属/);
    assert.match(notice.textContent, /不计分/);
    assert.match(notice.textContent, /不写能力画像/);
    assert.match(notice.textContent, /不参与等级晋升/);
    assert.equal(w.document.querySelector('.start-btn').disabled, false, `${domain} 应可开始测评`);

    // 结果页：明确提示不计分，且不落任何成绩
    w.showReport();
    const reportNotice = w.document.getElementById('report-experience-notice');
    assert.equal(reportNotice.style.display, 'block', `${domain} 结果页应显示体验提示`);
    assert.match(reportNotice.textContent, /不计分/);
    assert.match(reportNotice.textContent, /不写能力画像/);
    assert.match(reportNotice.textContent, /fs_exam_results/);
    assert.match(w.document.getElementById('report-grade').textContent, /不参与等级晋升/);
    assert.equal(w.localStorage.getItem('fs_care_profile'), null, `${domain} 不得写能力画像`);
    assert.equal(w.localStorage.getItem('fs_care_history'), null, `${domain} 不得写测评历史`);
    assert.equal(ctx.careSubmissions.length, 0, `${domain} 不得把成绩传给 Person`);
    assert.equal(w.document.getElementById('breeder-btn').style.display, 'none', `${domain} 不得提供同步结果入口`);
    // 体验模式确实复用交易题库（而不是静默切换到别的领域题库）
    assert.equal(ctx.quizRequests.some((url) => url.includes('quiz.json')), true, `${domain} 应加载交易通用题库`);
    assert.equal(ctx.quizRequests.some((url) => url.includes('quiz_decor.json')), false, `${domain} 不应加载家装题库`);
  }
});
