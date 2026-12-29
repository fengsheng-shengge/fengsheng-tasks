import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import { allocateQuota, buildRolePaper } from '../academy/exam/role-exam.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const authority = JSON.parse(readFileSync(resolve(here, '../data/v3/dimensions_multi.json'), 'utf8'));
const EXAM_DOMAINS = ['TRANSACTION', 'DECOR', 'SPECIAL'];

const PM_WEIGHTS = {
  'DIM-1': 0.10,
  'DIM-2': 0.15,
  'DIM-3': 0.20,
  'DIM-4': 0.05,
  'DIM-5': 0.30,
  'DIM-6': 0.15,
  'DIM-7': 0.05,
};

const DESIGNER_WEIGHTS = {
  'DIM-1': 0.10,
  'DIM-2': 0.20,
  'DIM-3': 0.25,
  'DIM-4': 0.15,
  'DIM-5': 0.15,
  'DIM-6': 0.10,
  'DIM-7': 0.05,
};

const CRAFTSMAN_WEIGHTS = {
  'DIM-1': 0.05,
  'DIM-2': 0.10,
  'DIM-3': 0.15,
  'DIM-4': 0.10,
  'DIM-5': 0.30,
  'DIM-6': 0.25,
  'DIM-7': 0.05,
};

function poolsFromAvailable(available) {
  const pools = {};
  for (const [dim, count] of Object.entries(available)) {
    pools[dim] = Array.from({ length: count }, (_, i) => ({ id: `${dim}-Q${i}`, q: `q${i}` }));
  }
  return pools;
}

const TEN_EACH = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`DIM-${i + 1}`, 10]));

test('PM_DECOR 20 题按权威权重精确分配', () => {
  const quota = allocateQuota(PM_WEIGHTS, 20, TEN_EACH);
  assert.deepEqual(quota, {
    'DIM-1': 2,
    'DIM-2': 3,
    'DIM-3': 4,
    'DIM-4': 1,
    'DIM-5': 6,
    'DIM-6': 3,
    'DIM-7': 1,
  });
});

test('DESIGNER 与 CRAFTSMAN 的 TOP 维度获得最多题量', () => {
  const designer = allocateQuota(DESIGNER_WEIGHTS, 20, TEN_EACH);
  const craftsman = allocateQuota(CRAFTSMAN_WEIGHTS, 20, TEN_EACH);
  assert.equal(designer['DIM-3'], 5);
  assert.equal(designer['DIM-2'], 4);
  assert.equal(craftsman['DIM-5'], 6);
  assert.equal(craftsman['DIM-6'], 5);
  assert.equal(Object.values(designer).reduce((a, b) => a + b, 0), 20);
  assert.equal(Object.values(craftsman).reduce((a, b) => a + b, 0), 20);
});

test('10 题短卷仍覆盖每个正权重维度，并向高权重维度倾斜', () => {
  const quota = allocateQuota(PM_WEIGHTS, 10, TEN_EACH);
  assert.deepEqual(quota, {
    'DIM-1': 1,
    'DIM-2': 1,
    'DIM-3': 2,
    'DIM-4': 1,
    'DIM-5': 3,
    'DIM-6': 1,
    'DIM-7': 1,
  });
});

test('某维度题库不足时封顶，并把剩余题量分配给其他维度', () => {
  const available = { ...TEN_EACH, 'DIM-4': 0, 'DIM-5': 2 };
  const quota = allocateQuota(PM_WEIGHTS, 20, available);
  assert.equal(quota['DIM-4'], 0);
  assert.equal(quota['DIM-5'], 2);
  assert.ok(Object.entries(quota).every(([dim, n]) => n <= available[dim]));
  assert.equal(Object.values(quota).reduce((a, b) => a + b, 0), 20);
});

test('总题量超过全库容量时只抽可用题，不超发', () => {
  const available = { ...TEN_EACH, 'DIM-1': 1, 'DIM-2': 2 };
  const quota = allocateQuota(PM_WEIGHTS, 100, available);
  assert.equal(quota['DIM-1'], 1);
  assert.equal(quota['DIM-2'], 2);
  assert.equal(Object.values(quota).reduce((a, b) => a + b, 0), 53);
});

test('buildRolePaper 按配额抽样、题目不重复且带维度编码', () => {
  const pools = poolsFromAvailable(TEN_EACH);
  const paper = buildRolePaper(PM_WEIGHTS, 20, pools, () => 0);
  assert.equal(paper.questions.length, 20);
  assert.equal(new Set(paper.questions.map((q) => q.id)).size, 20);
  assert.ok(paper.questions.every((q) => /^DIM-[1-7]$/.test(q._dim)));
  assert.deepEqual(paper.quota, {
    'DIM-1': 2,
    'DIM-2': 3,
    'DIM-3': 4,
    'DIM-4': 1,
    'DIM-5': 6,
    'DIM-6': 3,
    'DIM-7': 1,
  });
});

test('无权重或总题量为 0 时返回空卷', () => {
  assert.deepEqual(allocateQuota({}, 20, TEN_EACH), {});
  const zero = allocateQuota(PM_WEIGHTS, 0, TEN_EACH);
  assert.ok(Object.values(zero).every((n) => n === 0));
  const paper = buildRolePaper(PM_WEIGHTS, 0, poolsFromAvailable(TEN_EACH), () => 0);
  assert.equal(paper.questions.length, 0);
});

test('权威 JSON：考试 3 domain（DECOR 五岗，共 11 岗）权重和为 1，20 题配额守恒且不超池子', () => {
  // 依据：dimensions_multi.json 的岗位数；DECOR 自 2026-12-16 起为
  // DESIGNER / PM_DECOR / CRAFTSMAN / FOREMAN / QA_INSPECTOR 五岗，其余两个 domain 各 3 岗。
  const positions = [];
  EXAM_DOMAINS.forEach((domainKey) => {
    const domain = authority.domains[domainKey];
    assert.ok(domain, `缺少 domain ${domainKey}`);
    const expected = domainKey === 'DECOR' ? 5 : 3;
    assert.equal((domain.positions || []).length, expected, `${domainKey} 权威岗位数应为 ${expected}`);
    (domain.positions || []).forEach((p) => positions.push({ domainKey, p }));
  });
  assert.equal(positions.length, 11, '3 domain = 3 + 5 + 3 = 11 岗');

  positions.forEach(({ domainKey, p }) => {
    const weights = {};
    (p.dimensions || []).forEach((d) => { weights[`DIM-${d.dim_id}`] = Number(d.weight) || 0; });
    const sum = Object.values(weights).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-9, `${p.position_id} 权重和=${sum}`);
    const quota = allocateQuota(weights, 20, TEN_EACH);
    assert.equal(Object.values(quota).reduce((a, b) => a + b, 0), 20, p.position_id);
    Object.entries(quota).forEach(([dim, n]) => {
      assert.ok(n >= 1, `${p.position_id} ${dim} 未获得基础覆盖`);
      assert.ok(n <= 10, `${p.position_id} ${dim} 超过题库`);
    });
  });
});

test('商业地产 DIM-4 的权威名称是合规核查，且权重 25% 映射到同一编码', () => {
  const commercial = authority.domains.SPECIAL.positions.find((p) => p.position_id === 'COMMERCIAL');
  const dim4 = commercial.dimensions.find((d) => d.dim_id === 4);
  assert.equal(dim4.dim_name, '合规核查');
  assert.equal(dim4.weight, 0.25);
  const quota = allocateQuota({ 'DIM-4': dim4.weight }, 5, { 'DIM-4': 10 });
  assert.equal(quota['DIM-4'], 5);
});
