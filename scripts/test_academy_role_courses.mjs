import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import {
  normalizePositionId,
  resolvePositionId,
  topWeightDims,
  rankCourses,
  buildAcademyHref,
} from '../academy/role-learning.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const authority = JSON.parse(readFileSync(resolve(here, '../data/v3/dimensions_multi.json'), 'utf8'));
const PM = authority.domains.DECOR.positions.find((p) => p.position_id === 'PM_DECOR');
const weights = Object.fromEntries(PM.dimensions.map((d) => [`DIM-${d.dim_id}`, d.weight]));
const sevenCourses = Array.from({ length: 7 }, (_, i) => ({ dim: `DIM-${i + 1}`, order: i + 1 }));

test('normalizePositionId 兼容 URL 字符串、工作台对象和非法 JSON', () => {
  assert.equal(normalizePositionId('PM_DECOR'), 'PM_DECOR');
  assert.equal(normalizePositionId({ position_id: 'PM_DECOR' }), 'PM_DECOR');
  assert.equal(normalizePositionId('{"positionId":"BROKER"}'), 'BROKER');
  assert.equal(normalizePositionId('{"id":"LEASE"}'), 'LEASE');
  assert.equal(normalizePositionId('not-json'), 'not-json');
  assert.equal(normalizePositionId(null), '');
  assert.equal(normalizePositionId({ foo: 'bar' }), '');
});

test('岗位上下文优先级：URL > 本 domain 最近测评 > domain 记忆 > 工作台', () => {
  const list = ['BROKER', 'PM_DECOR', 'CRAFTSMAN', 'COMMERCIAL'];
  const base = { list, domain: 'DECOR', urlPosition: 'UNKNOWN', care: null, domainMemory: 'PM_DECOR', workspace: 'BROKER' };
  assert.equal(resolvePositionId(base), 'PM_DECOR', 'URL 岗位不属于当前 domain 时必须跳过');
  assert.equal(resolvePositionId({ ...base, urlPosition: 'PM_DECOR' }), 'PM_DECOR');
  assert.equal(resolvePositionId({ ...base, urlPosition: '', care: { domain: 'TRANSACTION', position_id: 'BROKER' } }), 'PM_DECOR', '跨 domain 测评不能覆盖当前 domain');
  assert.equal(resolvePositionId({ ...base, domainMemory: '', workspace: { position_id: 'CRAFTSMAN' } }), 'CRAFTSMAN');
  assert.equal(resolvePositionId({ ...base, domainMemory: '', workspace: 'UNKNOWN' }), '');
});

test('TOP3 固定三项，同权重按 DIM 编码稳定排序', () => {
  assert.deepEqual(topWeightDims(weights, 3), ['DIM-5', 'DIM-3', 'DIM-2']);
  assert.deepEqual(topWeightDims({ ...weights, 'DIM-6': 0.15 }, 3), ['DIM-5', 'DIM-3', 'DIM-2']);
  assert.deepEqual(topWeightDims({}, 3), []);
});

test('课程按权重降序，同权重保持原课程顺序；无岗位时保持原顺序', () => {
  const ranked = rankCourses(sevenCourses, weights);
  assert.deepEqual(ranked.map((c) => c.dim), ['DIM-5', 'DIM-3', 'DIM-2', 'DIM-6', 'DIM-1', 'DIM-4', 'DIM-7']);
  assert.deepEqual(rankCourses(sevenCourses, {}).map((c) => c.dim), sevenCourses.map((c) => c.dim));
  assert.notEqual(ranked, sevenCourses, '不得修改原数组');
});

test('岗位课程链接保留 domain、position，并可带 focus=1', () => {
  assert.equal(
    buildAcademyHref('/academy/core-courses/', 'DECOR', 'PM_DECOR', { focus: '1' }),
    '/academy/core-courses/?domain=DECOR&position=PM_DECOR&focus=1'
  );
  assert.equal(buildAcademyHref('/academy/exam/', 'SPECIAL', 'COMMERCIAL'), '/academy/exam/?domain=SPECIAL&position=COMMERCIAL');
  assert.equal(buildAcademyHref('/care-test/', 'TRANSACTION', ''), '/care-test/?domain=TRANSACTION');
});

test('权威 3 domain × 岗位（DECOR 五岗，共 11 岗）都能产生 TOP3 重点并完整排序 7 门硬技能课', () => {
  // 依据：data/v3/dimensions_multi.json 每个 domain 的岗位数；DECOR 自 2026-12-16 起为
  // DESIGNER / PM_DECOR / CRAFTSMAN / FOREMAN / QA_INSPECTOR 五岗，其余 domain 各 3 岗，
  // 所以这里按权威 JSON 的岗位数断言，而不是另立一个容量数字。
  let count = 0;
  ['TRANSACTION', 'DECOR', 'SPECIAL'].forEach((domain) => {
    const positions = authority.domains[domain].positions;
    const expected = domain === 'DECOR' ? 5 : 3;
    assert.equal(positions.length, expected, `${domain} 权威岗位数应为 ${expected}`);
    positions.forEach((p) => {
      const w = Object.fromEntries(p.dimensions.map((d) => [`DIM-${d.dim_id}`, d.weight]));
      const tops = topWeightDims(w, 3);
      assert.equal(tops.length, 3, p.position_id);
      const ranked = rankCourses(sevenCourses, w);
      assert.equal(ranked.length, 7);
      assert.deepEqual([...ranked].sort((a, b) => a.order - b.order), sevenCourses);
      count += 1;
    });
  });
  assert.equal(count, 11, '3 domain = 3 + 5 + 3 = 11 岗');
});

test('装饰新增工长 / 质检监理：七维等权 provisional，权重合计为 1', () => {
  const equal = 1 / 7;
  ['FOREMAN', 'QA_INSPECTOR'].forEach((positionId) => {
    const position = authority.domains.DECOR.positions.find((p) => p.position_id === positionId);
    assert.ok(position, `权威 DECOR 缺少 ${positionId}`);
    assert.equal(position.position_name, positionId === 'FOREMAN' ? '工长' : '质检监理');
    assert.equal(position.total_weight, 1);
    assert.equal(position.weight_basis, 'provisional-equal', `${positionId} 权重口径必须标 provisional`);
    assert.match(position.weight_note, /等权/, `${positionId} 必须说明先等权、试点后校准`);
    assert.equal(position.dimensions.length, 7, `${positionId} 必须是七维`);
    const sum = position.dimensions.reduce((acc, d) => acc + d.weight, 0);
    assert.ok(Math.abs(sum - 1) < 1e-9, `${positionId} 权重和=${sum}`);
    position.dimensions.forEach((d, index) => {
      assert.equal(d.dim_id, index + 1, `${positionId} 维度顺序错位`);
      assert.ok(Math.abs(d.weight - equal) < 1e-5, `${positionId} DIM-${d.dim_id} 必须等权`);
    });
  });
});
