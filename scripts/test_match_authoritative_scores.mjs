import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const config = JSON.parse(readFileSync(resolve(root, 'data/v3/dimensions_multi.json'), 'utf8'));
const HARD_NAMES = config.domains.TRANSACTION.positions[0].dimensions.map((d) => d.dim_name);
const SOFT_NAMES = ['共情能力', '判断能力', '责任担当', '职业素养', '服务意识'];

function loadScore() {
  return require('../academy/match-score.js');
}

function allScores(value) {
  return {
    hard: Object.fromEntries(HARD_NAMES.map((name) => [name, value])),
    soft: Object.fromEntries(SOFT_NAMES.map((name) => [name, value])),
    hardNames: HARD_NAMES,
    softNames: SOFT_NAMES
  };
}

test('权威 BROKER 权重来自 dimensions_multi，而不是静态获客型角色', () => {
  const { positionFromConfig } = loadScore();
  const broker = positionFromConfig(config, 'TRANSACTION', 'BROKER');
  assert.equal(broker.authoritative, true);
  assert.equal(broker.name, '买卖经纪人');
  assert.deepEqual(broker.hardWeights, [0.15, 0.15, 0.2, 0.2, 0.15, 0.1, 0.05]);
  assert.equal(positionFromConfig(config, 'TRANSACTION', 'UNKNOWN'), null);
});

test('只有硬技能 100 时不丢成 60%，并明确软技能覆盖率为 0', () => {
  const { score, positionFromConfig } = loadScore();
  const broker = positionFromConfig(config, 'TRANSACTION', 'BROKER');
  const info = allScores(null);
  HARD_NAMES.forEach((name) => { info.hard[name] = 100; });
  const result = score(broker, info);
  assert.equal(result.matchPct, 100);
  assert.equal(result.hardPct, 100);
  assert.equal(result.softPct, null);
  assert.equal(result.hardMeasured, 7);
  assert.equal(result.softMeasured, 0);
  assert.ok(result.coverage > 0.55 && result.coverage < 0.65, '总覆盖率约为硬 60% 权重');
});

test('硬软都实测时按 6:4 合成，缺失维度不归一化伪造满分', () => {
  const { score, positionFromConfig } = loadScore();
  const broker = positionFromConfig(config, 'TRANSACTION', 'BROKER');
  const info = allScores(null);
  info.hard['获客触达'] = 80;
  info.soft['职业素养'] = 60;
  const result = score(broker, info);
  assert.equal(result.hardPct, 80);
  assert.equal(result.softPct, 60);
  assert.equal(result.matchPct, 72);
  assert.equal(result.hardMeasured, 1);
  assert.equal(result.softMeasured, 1);
  assert.ok(result.coverage < 0.2);
});

test('匹配页真实 loadScores 读取 fs_exam_results 的 SOFT 键和同领域测评', (t) => {
  const html = readFileSync(resolve(root, 'academy/match/index.html'), 'utf8');
  const code = [...html.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => m[1]).find((body) => body.includes('function loadScores'));
  assert.ok(code);
  assert.match(html, /\/academy\/match-score\.js/);

  const ids = [...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
  const dom = new JSDOM('<!doctype html>' + ids.map((id) => `<div id="${id}"></div>`).join(''), {
    url: 'https://fengsheng.tech/academy/match/?domain=TRANSACTION&position=BROKER',
    runScripts: 'outside-only'
  });
  t.after(() => dom.window.close());
  dom.window.ExamResultsStore = require('../academy/exam-results.js');
  dom.window.localStorage.setItem('fs_exam_results', JSON.stringify({
    'SOFT-4': { pct: 88, domain: 'TRANSACTION', by_domain: { TRANSACTION: { pct: 88 } } },
    'DIM-1': { pct: 77, domain: 'TRANSACTION', by_domain: { TRANSACTION: { pct: 77 } } }
  }));
  dom.window.localStorage.setItem('fs_care_profile', JSON.stringify({
    domain: 'DECOR', dim_scores: { 获客触达: 40 }
  }));
  dom.window.eval(code);
  const info = dom.window.loadScores();
  assert.equal(info.hard['获客触达'], 77, '其他领域测评不得覆盖本领域考试');
  assert.equal(info.soft['职业素养'], 88);
  assert.equal(info.careDomain, null, 'DECOR 测评不得冒充 TRANSACTION 测评');
  assert.equal(info.domain, 'TRANSACTION');
});

test('岗位列表来自配置中的全部真实岗位，软技能只标等权参考', () => {
  const { rolesFromConfig } = loadScore();
  const roles = rolesFromConfig(config, 'DECOR');
  assert.deepEqual(roles.map((r) => r.key), ['DESIGNER', 'PM_DECOR', 'CRAFTSMAN', 'FOREMAN', 'QA_INSPECTOR']);
  assert.equal(roles.every((r) => r.authoritative), true);
  assert.deepEqual(roles[0].softWeights, [0.2, 0.2, 0.2, 0.2, 0.2]);
  assert.equal(roles[0].softWeightSource, 'equal-reference');
  assert.equal(rolesFromConfig(config, 'UNKNOWN').length, 0);
});

test('匹配页评分与自定义 JD 不把未测维度当 0，学习摘要已移除', (t) => {
  const html = readFileSync(resolve(root, 'academy/match/index.html'), 'utf8');
  const code = [...html.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => m[1]).find((body) => body.includes('function loadScores'));
  const ids = [...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
  const dom = new JSDOM('<!doctype html>' + ids.map((id) => `<div id="${id}"></div>`).join(''), {
    url: 'https://fengsheng.tech/academy/match/?domain=TRANSACTION&position=BROKER',
    runScripts: 'outside-only'
  });
  t.after(() => dom.window.close());
  dom.window.ExamResultsStore = require('../academy/exam-results.js');
  dom.window.MatchScore = loadScore();
  dom.window.fetch = () => new Promise(() => {});
  dom.window.localStorage.setItem('fs_exam_results', JSON.stringify({
    'DIM-1': { pct: 80, domain: 'TRANSACTION', by_domain: { TRANSACTION: { pct: 80 } } },
    'DIM-2': { pct: 100, domain: 'DECOR', by_domain: { DECOR: { pct: 100 } } }
  }));
  dom.window.eval(code);

  const role = loadScore().positionFromConfig(config, 'TRANSACTION', 'BROKER');
  const info = allScores(null);
  info.hard['获客触达'] = 80;
  assert.equal(dom.window.computeRoleScore(role, info), 80);
  const detail = dom.window.scoreRole(role, info);
  assert.equal(detail.softPct, null);
  assert.equal(detail.matchPct, 80);

  dom.window.computeCustomJD();
  const jd = dom.window.document.getElementById('custom-jd-result').textContent;
  assert.match(jd, /硬技能匹配\s*80%/);
  assert.match(jd, /软技能匹配\s*暂无实测/);
  assert.match(jd, /未测维度不计 0/);

  const current = dom.window.loadScores();
  assert.equal(dom.window.document.getElementById('agent-proof-here'), null, '按确认要求移除我的学习能力摘要');
  assert.doesNotMatch(html, /我的学习能力摘要|考试成绩徽章/);
  // 口径（2026-12-16，产品定稿）：renderAgentProof 只保留定义，不渲染入口、不挂载、不调用；
  // 页面不得出现对外分享话术，也不得存在能力证明挂载点。
  assert.equal((html.match(/renderAgentProof/g) || []).length, 1, '能力证明函数只保留定义，不得有调用点');
  assert.equal((html.match(/renderAgentProof\s*\(/g) || []).length, 1, '只允许函数声明处出现一次，不得被调用');
  assert.doesNotMatch(html, /id=["']agent-proof-here["']/, '不得保留能力证明挂载点');
  assert.doesNotMatch(html, /可分享给机构雇主|分享给机构雇主|给机构雇主/, '不得出现对外分享话术');
  assert.match(dom.window.document.getElementById('match-cards').textContent, /岗位|匹配/);
  dom.window.renderMatchCards(current);
  assert.match(dom.window.document.getElementById('match-cards').textContent, /岗位|匹配/);
});

test('匹配页只应用权威岗位配置，加载失败不回退旧岗位权重', () => {
  const html = readFileSync(resolve(root, 'academy/match/index.html'), 'utf8');
  assert.match(html, /dimensions_multi\.json/);
  assert.match(html, /applyRoleModel/);
  assert.doesNotMatch(html, /通用参考模型/);
  assert.match(html, /不会回退到旧岗位权重/);
});
