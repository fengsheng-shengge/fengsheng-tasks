import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const store = require('../academy/exam-results.js');

test('旧的无领域成绩继续兼容，明确属于其他领域的成绩不混入', () => {
  const legacy = { 'DIM-1': { pct: 72 } };
  assert.equal(store.selectForDomain(legacy, 'ASSET')['DIM-1'].pct, 72);

  const domainScoped = {
    'DIM-1': { pct: 80, domain: 'DECOR' },
    'DIM-2': { pct: 65, domain: 'TRANSACTION' },
  };
  assert.deepEqual(Object.keys(store.selectForDomain(domainScoped, 'ASSET')), []);
  const transaction = store.selectForDomain(domainScoped, 'TRANSACTION');
  assert.deepEqual(Object.keys(transaction), ['DIM-2']);
});

test('同一维度的不同领域成绩分别保存，顶层兼容字段不破坏旧读取', () => {
  let all = {};
  all = store.writeResult(all, 'DIM-1', { pct: 80, domain: 'TRANSACTION' }, 'TRANSACTION');
  all = store.writeResult(all, 'DIM-1', { pct: 91, domain: 'DECOR' }, 'DECOR');
  all = store.writeResult(all, 'DIM-2', { pct: 66, domain: 'AFTER' }, 'AFTER');

  assert.equal(all['DIM-1'].pct, 91, '顶层为最近一次写入');
  assert.equal(store.selectForDomain(all, 'TRANSACTION')['DIM-1'].pct, 80);
  assert.equal(store.selectForDomain(all, 'DECOR')['DIM-1'].pct, 91);
  assert.equal(store.selectForDomain(all, 'ASSET')['DIM-1'], undefined, '不得把其他领域当通用旧成绩');
  assert.equal(store.selectForDomain(all, 'AFTER')['DIM-2'].pct, 66);
});

test('弱项推荐按领域和 DIM 编码汇总，不把其他领域高分当本域成绩', () => {
  const all = {
    'DIM-1': { pct: 100, domain: 'DECOR', by_domain: { DECOR: { pct: 100 }, AFTER: { pct: 55 } } },
    'DIM-2': { pct: 80, domain: 'TRANSACTION', by_domain: { TRANSACTION: { pct: 80 } } },
    'SOFT-1': { pct: 40, domain: 'AFTER', by_domain: { AFTER: { pct: 40 } } }
  };
  const care = { domain: 'DECOR', dim_scores: { 获客触达: 30, 品牌获客: 35 }, soft_dim_scores: { 共情能力: 45 } };
  const scores = store.profileScores(all, care, 'DECOR', [
    ['获客触达', '品牌获客'], ['需求洞察']
  ], [['共情能力', '共情力']]);
  assert.equal(scores['DIM-1'], 100, '同维考试与测评取最高真实分');
  assert.equal(scores['DIM-2'], undefined);
  assert.equal(scores['SOFT-1'], 45, 'DECOR 测评的软技能属于当前领域，AFTER 考试不得覆盖成 40');

  const after = store.profileScores(all, care, 'AFTER', [['获客触达']], [['共情能力']]);
  assert.equal(after['DIM-1'], 55);
  assert.equal(after['SOFT-1'], 40, 'AFTER 只使用本域考试 40，不借用 DECOR 测评 45');
});

test('Person 只合并考试原始 best，不用加权综合分覆盖 fs_exam_results', () => {
  const selected = { 'DIM-1': { pct: 100, domain: 'AFTER' }, 'DIM-2': { pct: 60 } };
  const personExams = {
    'DIM-1': { best: 90 },
    'DIM-2': { best: 80 },
    'DIM-3': { best: 70 },
  };
  const merged = store.mergePersonBest(selected, personExams, 'AFTER');
  assert.equal(merged['DIM-1'].pct, 100, '同领域已有更高分时保留高分');
  assert.equal(merged['DIM-2'].pct, 80);
  assert.equal(merged['DIM-3'].pct, 70);
  assert.equal(merged['DIM-3'].domain, 'AFTER');
});

test('重复写入保留其他领域记录，且不递归嵌套 by_domain', () => {
  let all = store.writeResult({}, 'DIM-3', { pct: 70, domain: 'ASSET' }, 'ASSET');
  all = store.writeResult(all, 'DIM-3', { pct: 84, domain: 'ASSET' }, 'ASSET');
  all = store.writeResult(all, 'DIM-3', { pct: 76, domain: 'DECOR' }, 'DECOR');

  assert.equal(all['DIM-3'].by_domain.ASSET.pct, 84);
  assert.equal(all['DIM-3'].by_domain.DECOR.pct, 76);
  assert.equal(all['DIM-3'].by_domain.ASSET.by_domain, undefined);
  assert.equal(Object.keys(all['DIM-3'].by_domain).length, 2);
});
