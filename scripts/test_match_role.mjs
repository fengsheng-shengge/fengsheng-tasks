/**
 * D5 人岗匹配回归：五岗识别、权重单一来源（#435 权威表单）、旧三岗零回归。
 * 运行：node --test scripts/test_match_role.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');

const authority = JSON.parse(read('data/v3/dimensions_multi.json'));
const decor = authority.domains.DECOR;
const DECOR_POSITIONS = ['DESIGNER', 'PM_DECOR', 'CRAFTSMAN', 'FOREMAN', 'QA_INSPECTOR'];
const DECOR_NAMES = ['品牌获客', '住户画像', '全案设计', '方案呈现', '施工交底', '交付兑现', '数字化工具'];
const SOFT_NAMES = ['共情能力', '判断能力', '责任担当', '职业素养', '服务意识'];

function loadScore() {
  return require('../academy/match-score.js');
}

const score = loadScore();
const roles = score.rolesFromConfig(authority, 'DECOR');
const byId = Object.fromEntries(roles.map((role) => [role.key, role]));

function authorityWeights(positionId) {
  const position = decor.positions.find((item) => item.position_id === positionId);
  const weights = [0, 0, 0, 0, 0, 0, 0];
  position.dimensions.forEach((dim) => { weights[Number(dim.dim_id) - 1] = Number(dim.weight); });
  return weights;
}

function hardInfo(value = 80, dims = DECOR_NAMES) {
  return {
    hard: Object.fromEntries(dims.map((name) => [name, value])),
    soft: {},
    hardNames: dims,
    hardAliases: dims.map((name) => [name]),
    softNames: SOFT_NAMES
  };
}

test('家装五岗全部进入匹配目录：DESIGNER / PM_DECOR / CRAFTSMAN / FOREMAN / QA_INSPECTOR', () => {
  assert.deepEqual(roles.map((role) => role.key), DECOR_POSITIONS);
  assert.deepEqual(roles.map((role) => role.name), ['室内设计师', '项目经理', '安装师傅', '工长', '质检监理']);
  assert.equal(roles.every((role) => role.authoritative === true), true);
  assert.equal(roles.every((role) => role.source === '/data/v3/dimensions_multi.json'), true);
});

test('五岗七维权重逐项等于权威表，页面不再保留第二份岗位权重', () => {
  DECOR_POSITIONS.forEach((positionId) => {
    assert.deepEqual(byId[positionId].hardWeights, authorityWeights(positionId), `${positionId} 权重必须取自权威表`);
  });
  const html = read('academy/match/index.html');
  assert.doesNotMatch(html, /hardWeights\s*:\s*\[/, '匹配页不得内置岗位硬技能权重数组');
  assert.doesNotMatch(html, /key:\s*'(designer|foreman|proj_mgr|trades|sales|acquisition|negotiator|aftersales)'/, '匹配页不得保留旧岗位目录');
  assert.match(html, /dimensions_multi\.json/);
  assert.match(html, /不会回退到旧岗位权重/);
});

test('工长与质检监理按 provisional-equal 七维等权，合计仍为 1', () => {
  ['FOREMAN', 'QA_INSPECTOR'].forEach((positionId) => {
    const position = decor.positions.find((item) => item.position_id === positionId);
    assert.equal(position.weight_basis, 'provisional-equal');
    assert.match(position.weight_note, /等权/);
    const weights = byId[positionId].hardWeights;
    weights.forEach((weight) => assert.ok(Math.abs(weight - 1 / 7) < 1e-5, `${positionId} 应为七维等权`));
    assert.ok(Math.abs(weights.reduce((sum, weight) => sum + weight, 0) - 1) < 1e-9, `${positionId} 权重合计应为 1`);
  });
});

test('旧三岗零回归：权重与 80 分匹配结果保持原口径', () => {
  assert.deepEqual(byId.DESIGNER.hardWeights, [0.1, 0.2, 0.25, 0.15, 0.15, 0.1, 0.05]);
  assert.deepEqual(byId.PM_DECOR.hardWeights, [0.1, 0.15, 0.2, 0.05, 0.3, 0.15, 0.05]);
  assert.deepEqual(byId.CRAFTSMAN.hardWeights, [0.05, 0.1, 0.15, 0.1, 0.3, 0.25, 0.05]);
  ['DESIGNER', 'PM_DECOR', 'CRAFTSMAN'].forEach((positionId) => {
    const detail = score.score(byId[positionId], hardInfo(80));
    assert.equal(detail.hardPct, 80, `${positionId} 硬技能匹配不得漂移`);
    assert.equal(detail.matchPct, 80, `${positionId} 全部硬技能 80 分时匹配分应为 80`);
    assert.equal(detail.hardMeasured, 7);
    assert.equal(detail.weightSource, 'authoritative-hard');
  });
  const pmWeights = byId.PM_DECOR.hardWeights;
  const topIndex = pmWeights.indexOf(Math.max(...pmWeights));
  assert.equal(DECOR_NAMES[topIndex], '施工交底', '项目经理首要权重维度应为施工交底');
});

test('五岗均可被同一匹配逻辑识别、评分并排序', () => {
  const info = hardInfo(80);
  const details = roles.map((role) => ({ role, detail: score.score(role, info) }));
  details.forEach(({ role, detail }) => {
    assert.equal(detail.matchPct, 80, `${role.key} 应可计算匹配分`);
    assert.equal(detail.softPct, null, `${role.key} 无软技能成绩时不得伪造软技能分`);
    assert.ok(detail.coverage > 0.55 && detail.coverage < 0.65, `${role.key} 覆盖率应约为硬技能 60% 名义权重`);
  });
  const mixed = { ...info.hard };
  mixed['施工交底'] = 40;
  const ranked = roles
    .map((role) => ({ key: role.key, pct: score.score(role, { ...info, hard: mixed }).matchPct }))
    .sort((a, b) => b.pct - a.pct || a.key.localeCompare(b.key));
  assert.equal(ranked.length, 5);
  const pctOf = Object.fromEntries(ranked.map((entry) => [entry.key, entry.pct]));
  assert.equal(pctOf.PM_DECOR, 68);
  assert.equal(pctOf.CRAFTSMAN, 68);
  assert.ok(pctOf.DESIGNER > pctOf.PM_DECOR, '施工交底低分对权重 0.30 的项目经理影响更大');
  assert.equal(ranked[0].key, 'DESIGNER');
});

test('读取方与 js/domain-config.js 的 ROLES.DECOR 五岗口径一致', () => {
  const sandbox = { location: { search: '' }, URLSearchParams, console };
  vm.createContext(sandbox);
  vm.runInContext(read('js/domain-config.js'), sandbox, { filename: 'js/domain-config.js' });
  const decorRoles = sandbox.DOMAIN_CONFIG.ROLES.DECOR;
  assert.equal(decorRoles.length, 5);
  assert.deepEqual(Array.from(decorRoles, (role) => role.posKey), DECOR_POSITIONS);
  assert.deepEqual(
    Array.from(decorRoles, (role) => role.posKey),
    decor.positions.map((position) => position.position_id)
  );
});

test('匹配页加载权威表后渲染五岗，并可对真实成绩出分', async (t) => {
  const html = read('academy/match/index.html');
  const code = [...html.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((match) => match[1]).find((body) => body.includes('function loadScores'));
  assert.ok(code);
  const ids = [...html.matchAll(/id="([^"]+)"/g)].map((match) => match[1]);
  const dom = new JSDOM('<!doctype html><body>' + ids.map((id) => `<div id="${id}"></div>`).join('') + '</body>', {
    url: 'https://fengsheng.tech/academy/match/?domain=DECOR',
    runScripts: 'outside-only'
  });
  t.after(() => dom.window.close());
  dom.window.MatchScore = score;
  dom.window.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve(authority) });
  dom.window.localStorage.setItem('fs_exam_results', JSON.stringify(
    Object.fromEntries(Array.from({ length: 7 }, (_, index) => [
      `DIM-${index + 1}`,
      { pct: 88, domain: 'DECOR', by_domain: { DECOR: { pct: 88 } } }
    ]))
  ));
  dom.window.eval(code);
  await new Promise((resolveTick) => dom.window.setTimeout(resolveTick, 0));

  assert.deepEqual(dom.window.ROLES.map((role) => role.key), DECOR_POSITIONS);
  const text = dom.window.document.getElementById('match-cards').textContent;
  ['室内设计师', '项目经理', '安装师傅', '工长', '质检监理'].forEach((name) => {
    assert.ok(text.includes(name), `匹配卡应渲染 ${name}`);
  });
  assert.ok(text.includes('88%'), '五岗均应使用真实成绩出分');
});
