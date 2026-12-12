import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import {
  buildRoleCatalog,
  buildDimensionAliases,
  extractHardScores,
  scoreRole,
  rankRoles,
  roleLearningHref,
} from '../academy/match/role-match.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const authority = JSON.parse(readFileSync(resolve(here, '../data/v3/dimensions_multi.json'), 'utf8'));
const decor = authority.domains.DECOR;
const roles = buildRoleCatalog(decor);
const pm = roles.find((r) => r.position_id === 'PM_DECOR');

function allScores(value = 80) {
  return Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`DIM-${i + 1}`, value]));
}

test('岗位目录只来自权威 JSON：DECOR 为 DESIGNER/PM_DECOR/CRAFTSMAN', () => {
  assert.deepEqual(roles.map((r) => r.position_id), ['DESIGNER', 'PM_DECOR', 'CRAFTSMAN']);
  assert.equal(pm.position_name, '项目经理');
  assert.deepEqual(pm.weights, {
    'DIM-1': 0.10, 'DIM-2': 0.15, 'DIM-3': 0.20,
    'DIM-4': 0.05, 'DIM-5': 0.30, 'DIM-6': 0.15, 'DIM-7': 0.05,
  });
  assert.equal(pm.names['DIM-5'], '施工交底');
  assert.equal(pm.descriptions['DIM-5'], '工期编排、施工组织、变更增项控制、安全巡检、节点验收');
});

test('全部维度有分时，按权威权重计算匹配度', () => {
  const result = scoreRole(pm, allScores(80));
  assert.equal(result.score, 80);
  assert.equal(result.coverage, 1);
  const mixed = allScores(100);
  mixed['DIM-5'] = 40;
  // 100 - 60*0.30 = 82
  assert.equal(scoreRole(pm, mixed).score, 82);
});

test('缺失维度不按 0 分：按已测权重归一化并报告覆盖率', () => {
  const scores = {};
  ['DIM-3', 'DIM-5'].forEach((d) => { scores[d] = 60; });
  const result = scoreRole(pm, scores);
  assert.equal(result.score, 60);
  assert.equal(result.coverage, 0.5);
  assert.deepEqual(result.missingDims, ['DIM-1', 'DIM-2', 'DIM-4', 'DIM-6', 'DIM-7']);
  assert.equal(result.answeredWeight, 0.5);
});

test('没有任何有效分时返回 null，不伪造 0% 匹配', () => {
  const result = scoreRole(pm, {});
  assert.equal(result.score, null);
  assert.equal(result.coverage, 0);
  assert.equal(result.gaps.length, 0);
});

test('差距按权重×失分排序，PM 首要补强是施工交底', () => {
  const scores = allScores(90);
  scores['DIM-3'] = 50;
  scores['DIM-5'] = 50;
  const gaps = scoreRole(pm, scores).gaps;
  assert.equal(gaps[0].dim, 'DIM-5');
  assert.equal(gaps[1].dim, 'DIM-3');
  assert.equal(gaps[0].priority, 15, '0.30 × (100-50)');
  assert.equal(gaps[0].gapToTarget, 20);
  assert.ok(gaps.every((g) => g.score < 70));
});

test('岗位排序按匹配分，同分按覆盖率和 position_id 稳定排序', () => {
  const a = { position_id: 'A', weights: { 'DIM-1': 0.5, 'DIM-2': 0.5 } };
  const b = { position_id: 'B', weights: { 'DIM-1': 1 } };
  const ranked = rankRoles([a, b], { 'DIM-1': 80 });
  assert.deepEqual(ranked.map((x) => x.role.position_id), ['B', 'A'], '同分 80 时 B 覆盖率 1 优先');
});

test('历史 care 名称与考试 DIM 编码取 max，跨 domain care 不串用', () => {
  const aliases = {
    'DIM-2': ['住户画像', '需求洞察', '户型诊断'],
    'DIM-5': ['施工交底', '施工管理'],
  };
  const care = {
    domain: 'DECOR',
    dim_scores: { 户型诊断: 70, 施工管理: 55 },
  };
  const exam = { 'DIM-2': { pct: 82 }, 'DIM-5': { pct: 60 } };
  const scores = extractHardScores(care, exam, aliases, 'DECOR');
  assert.equal(scores['DIM-2'], 82);
  assert.equal(scores['DIM-5'], 60);

  const wrongDomain = { domain: 'TRANSACTION', dim_scores: { 户型诊断: 100, 施工管理: 100 } };
  const skipped = extractHardScores(wrongDomain, {}, aliases, 'DECOR');
  assert.equal(skipped['DIM-2'], null);
  assert.equal(skipped['DIM-5'], null);
});

test('domain-config 别名按显式 DIM id 归集，不能因数组乱序错维', () => {
  const reversedConfig = authority.domains.DECOR.positions[0].dimensions
    .map((d) => ({ id: `DIM-${d.dim_id}`, name: d.dim_name }))
    .reverse();
  // 用真实历史名构造乱序配置：顺序反转后，DIM-1 位于数组末尾。
  const legacyById = {
    'DIM-1': '户型诊断',
    'DIM-2': '方案呈现',
    'DIM-3': '透明报价',
    'DIM-4': '合同解读',
    'DIM-5': '施工管理',
    'DIM-6': '验收标准',
    'DIM-7': '数字化工具',
  };
  const config = reversedConfig.map((d) => ({ id: d.id, name: legacyById[d.id] }));
  const aliases = buildDimensionAliases(config, decor);
  assert.equal(aliases['DIM-1'][0], '户型诊断');
  assert.ok(aliases['DIM-1'].includes('品牌获客'));
  assert.equal(aliases['DIM-7'][0], '数字化工具');
  assert.ok(!aliases['DIM-7'].includes('户型诊断'));
  const scores = extractHardScores(
    { domain: 'DECOR', dim_scores: { 户型诊断: 95 } },
    {},
    aliases,
    'DECOR'
  );
  assert.equal(scores['DIM-1'], 95);
  assert.equal(scores['DIM-7'], null);

  const missingId = buildDimensionAliases([{ name: '无编码维度' }], null);
  assert.ok(!Object.values(missingId).flat().includes('无编码维度'), '缺少显式 id 时不得按数组下标猜测 DIM 编码');
});

test('学习链接带 DIM 课程 id、domain、position；未测维度可去测', () => {
  assert.equal(
    roleLearningHref('DIM-5', 'DECOR', 'PM_DECOR'),
    '/academy/core-courses/learn/?id=5&domain=DECOR&position=PM_DECOR'
  );
  assert.equal(
    roleLearningHref(null, 'DECOR', 'PM_DECOR'),
    '/care-test/?domain=DECOR&position=PM_DECOR'
  );
});

test('权威 3 domain 共 9 岗位均可计算，权重和为 1，且都有维度说明', () => {
  let count = 0;
  ['TRANSACTION', 'DECOR', 'SPECIAL'].forEach((domain) => {
    const catalog = buildRoleCatalog(authority.domains[domain]);
    catalog.forEach((role) => {
      assert.ok(Math.abs(Object.values(role.weights).reduce((a, b) => a + b, 0) - 1) < 1e-9);
      assert.equal(Object.keys(role.names).length, 7);
      assert.equal(Object.keys(role.descriptions).length, 7);
      const result = scoreRole(role, allScores(75));
      assert.equal(result.score, 75);
      count++;
    });
  });
  assert.equal(count, 9);
});
