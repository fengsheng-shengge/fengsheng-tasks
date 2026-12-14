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
