import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const SoftProbes = require('../js/soft-probes.js');

const probe = (id, dimension) => ({
  id,
  dimension,
  competencyId: 'BK-S1-1',
  prompt: '题干 ' + id,
  source: '来源 ' + id,
  tiers: [{ level: 2, text: '满档' }, { level: 1, text: '中档' }, { level: 0, text: '零档' }],
});

test('空库：五维都显示 —(0/3)，不出分', () => {
  const summary = SoftProbes.summarize(null);
  assert.deepEqual(Object.keys(summary), SoftProbes.DIMENSIONS);
  SoftProbes.DIMENSIONS.forEach((dim) => {
    assert.equal(summary[dim].count, 0);
    assert.equal(summary[dim].score, null);
    assert.equal(summary[dim].text, '—(0/3)');
    assert.equal(summary[dim].ready, false);
  });
});

test('同维不足 3 题：只显示 —(n/3)，不出分', () => {
  const first = SoftProbes.buildSoftProbeWriteback(null, {
    packId: 'PK-BK-03',
    probes: [probe('PROBE-SOFT5-BK03-01', 'SOFT-5')],
    answers: { 'PROBE-SOFT5-BK03-01': 2 },
    ts: '2026-12-22T00:00:00.000Z',
  });
  assert.equal(first.summary['SOFT-5'].count, 1);
  assert.equal(first.summary['SOFT-5'].score, null);
  assert.equal(first.summary['SOFT-5'].text, '—(1/3)');

  const second = SoftProbes.buildSoftProbeWriteback(first.store, {
    packId: 'PK-BK-07',
    probes: [probe('PROBE-SOFT5-BK07-01', 'SOFT-5')],
    answers: { 'PROBE-SOFT5-BK07-01': 1 },
    ts: '2026-12-22T00:01:00.000Z',
  });
  assert.equal(second.summary['SOFT-5'].count, 2);
  assert.equal(second.summary['SOFT-5'].score, null);
  assert.equal(second.summary['SOFT-5'].text, '—(2/3)');
});

test('同维 ≥3 题：取全部探针题均分（0/60/100 三档）', () => {
  const probes = [
    probe('P-1', 'SOFT-5'),
    probe('P-2', 'SOFT-5'),
    probe('P-3', 'SOFT-5'),
  ];
  const out = SoftProbes.buildSoftProbeWriteback(null, {
    packId: 'PK-BK-03',
    probes,
    answers: { 'P-1': 2, 'P-2': 2, 'P-3': 0 },
    ts: '2026-12-22T00:00:00.000Z',
  });
  assert.equal(out.summary['SOFT-5'].count, 3);
  assert.equal(out.summary['SOFT-5'].score, 67, '（100+100+0）/3 四舍五入');
  assert.equal(out.summary['SOFT-5'].ready, true);
  assert.equal(out.summary['SOFT-5'].text, '67');
});

test('不取最好单题：2 题高分 + 1 题零分不得按最高分算', () => {
  const probes = [probe('Q-1', 'SOFT-1'), probe('Q-2', 'SOFT-1'), probe('Q-3', 'SOFT-1')];
  const out = SoftProbes.buildSoftProbeWriteback(null, {
    packId: 'PK-BK-09',
    probes,
    answers: { 'Q-1': 2, 'Q-2': 2, 'Q-3': 0 },
  });
  assert.notEqual(out.summary['SOFT-1'].score, 100);
  assert.equal(out.summary['SOFT-1'].score, 67);
});

test('均分按题算，不按作答次数算：同题重答只保留最近一次', () => {
  const probes = [probe('R-1', 'SOFT-4'), probe('R-2', 'SOFT-4'), probe('R-3', 'SOFT-4')];
  let out = SoftProbes.buildSoftProbeWriteback(null, {
    packId: 'PK-BK-07', probes, answers: { 'R-1': 2, 'R-2': 2, 'R-3': 2 },
  });
  assert.equal(out.summary['SOFT-4'].count, 3);
  assert.equal(out.summary['SOFT-4'].score, 100);

  out = SoftProbes.buildSoftProbeWriteback(out.store, {
    packId: 'PK-BK-07', probes: [probes[0]], answers: { 'R-1': 0 },
  });
  assert.equal(out.summary['SOFT-4'].count, 3, '重答不增加题数');
  assert.equal(out.summary['SOFT-4'].score, 67, '(0+100+100)/3');
});

test('非法维度 / 未作答不写入，不进总分', () => {
  const out = SoftProbes.buildSoftProbeWriteback(null, {
    packId: 'PK-BK-03',
    probes: [probe('S-1', 'DIM-2'), probe('S-2', 'SOFT-5')],
    answers: { 'S-1': 2, 'S-2': 1, 'S-3': 0 },
  });
  assert.deepEqual(out.written, ['S-2']);
  assert.deepEqual(out.skipped, ['S-1']);
  assert.deepEqual(Object.keys(out.store.probes), ['S-2']);
  assert.equal(out.summary['SOFT-5'].count, 1);
});

test('写回只落探针库，不改考试成绩 / 课号 / 知识层', () => {
  const out = SoftProbes.buildSoftProbeWriteback(null, {
    packId: 'PK-BK-03',
    probes: [probe('T-1', 'SOFT-5')],
    answers: { 'T-1': 2 },
  });
  assert.deepEqual(Object.keys(out.store).sort(), ['probes', 'updatedAt', 'version']);
  assert.equal(out.store.probes['T-1'].dimension, 'SOFT-5');
  assert.ok(!('score' in out.store.probes['T-1']), '探针不写分数，分数由汇总算');
  assert.ok(!('courses' in out.store));
});

test('坏 JSON 容错读：不抛错，返回空库', () => {
  assert.deepEqual(Object.keys(SoftProbes.normalize('{bad json').probes), []);
  const storage = { getItem: () => '{bad json', setItem: () => {} };
  assert.equal(SoftProbes.read(storage).version, 1);
});

test('探针结构校验：混进 10 题 / 占课号 / 有 answer / 档位不全都拦', () => {
  const valid = { items: [{ id: 'ITEM-01' }], literacyGate: [{ id: 'GATE-01' }], courseIds: ['BK-03'], softProbes: [probe('PROBE-1', 'SOFT-5')] };
  assert.deepEqual(SoftProbes.validateProbes(valid), []);

  const inItems = { ...valid, items: [{ id: 'PROBE-1' }] };
  assert.ok(SoftProbes.validateProbes(inItems).some((m) => m.includes('混进 10 题')));

  const inCourses = { ...valid, courseIds: ['BK-03', 'PROBE-1'] };
  assert.ok(SoftProbes.validateProbes(inCourses).some((m) => m.includes('占用课号')));

  const withAnswer = { ...valid, softProbes: [{ ...probe('PROBE-1', 'SOFT-5'), answer: 1 }] };
  assert.ok(SoftProbes.validateProbes(withAnswer).some((m) => m.includes('answer')));

  const badTiers = { ...valid, softProbes: [{ ...probe('PROBE-1', 'SOFT-5'), tiers: [{ level: 2, text: 'x' }] }] };
  assert.ok(SoftProbes.validateProbes(badTiers).some((m) => m.includes('三档')));

  const badDim = { ...valid, softProbes: [probe('PROBE-1', 'DIM-5')] };
  assert.ok(SoftProbes.validateProbes(badDim).some((m) => m.includes('维度非法')));
});
