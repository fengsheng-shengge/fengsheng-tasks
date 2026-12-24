import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CONTENT_PACKS, PACK_COURSE_ROUTES } from '../academy/content-pack.mjs';
import { checkPack, checkRegistry, probeCoverage, runGate } from './check_pack_release_gate.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const dataset = JSON.parse(readFileSync(resolve(root, 'data/academy-v1.4.3.json'), 'utf8'));
const dim2 = JSON.parse(readFileSync(resolve(root, 'data/academy-pk-bk-dim2.json'), 'utf8'));
const dim2Practice = JSON.parse(readFileSync(resolve(root, 'data/academy-pk-bk-dim2-practice-extension.json'), 'utf8'));
const dim2Diagnostic = JSON.parse(readFileSync(resolve(root, 'data/academy-pk-bk-dim2-diagnostic.json'), 'utf8'));

const packs = Object.keys(CONTENT_PACKS).map((packId) => ({ packId, meta: CONTENT_PACKS[packId] }));

test('现行注册表：数据文件齐、课号路由一致、包内容 []', () => {
  const registryErrors = checkRegistry(packs, dataset, PACK_COURSE_ROUTES);
  assert.deepEqual(registryErrors, []);
  const packErrors = checkPack({ packId: 'PK-BK-DIM2', pack: dim2, practice: dim2Practice, diagnostic: dim2Diagnostic, dataset });
  assert.deepEqual(packErrors, []);
});

test('门禁正例：当前仓库 PASS（非严格覆盖）', () => {
  const result = runGate({ dataset, packs, routes: PACK_COURSE_ROUTES });
  assert.equal(result.verdict, 'PASS', JSON.stringify(result.errors));
});

test('门禁反例：课号被两个包占用 / 路由多出课号', () => {
  const squatter = {
    packId: 'PK-BK-99',
    meta: { packId: 'PK-BK-99', path: '/data/x.json', practicePath: '/data/x-practice.json', courseIds: ['BK-01'] },
  };
  const errors = checkRegistry(packs.concat([squatter]), dataset, PACK_COURSE_ROUTES);
  assert.ok(errors.some((m) => m.includes('同一课号被两个包占用')), errors.join('；'));
  assert.ok(errors.some((m) => m.includes('数据文件缺失')), errors.join('；'));

  const routeErrors = checkRegistry(packs, dataset, { ...PACK_COURSE_ROUTES, 'BK-99': 'PK-BK-99' });
  assert.ok(routeErrors.some((m) => m.includes('路由表多出课号')));
});

test('门禁反例：探针混进知识层 / 混进素养门 / 能力项越界', () => {
  const base = JSON.parse(JSON.stringify(dim2));
  base.softProbes = [{
    id: 'PROBE-X-01',
    dimension: 'SOFT-5',
    competencyId: 'BK-S1-1',
    prompt: '题干',
    source: '来源',
    tiers: [{ level: 2, text: 'a' }, { level: 1, text: 'b' }, { level: 0, text: 'c' }],
  }];
  assert.deepEqual(checkPack({ packId: 'PK-BK-DIM2', pack: base, practice: dim2Practice, dataset }), []);

  const intoItems = JSON.parse(JSON.stringify(base));
  intoItems.items[0].id = 'PROBE-X-01';
  assert.ok(checkPack({ packId: 'PK-BK-DIM2', pack: intoItems, practice: dim2Practice, dataset }).some((m) => m.includes('混进 10 题')));

  const intoGate = JSON.parse(JSON.stringify(base));
  intoGate.literacyGate[0].id = 'PROBE-X-01';
  assert.ok(checkPack({ packId: 'PK-BK-DIM2', pack: intoGate, practice: dim2Practice, dataset }).some((m) => m.includes('混进素养门')));

  const badComp = JSON.parse(JSON.stringify(base));
  badComp.softProbes[0].competencyId = 'BK-S9-9';
  assert.ok(checkPack({ packId: 'PK-BK-DIM2', pack: badComp, practice: dim2Practice, dataset }).some((m) => m.includes('探针能力项越界')));
});

test('覆盖统计：<3 题 ready=false，≥3 题 ready=true', () => {
  const probe = (id) => ({ id, dimension: 'SOFT-5', tiers: [] });
  const coverage = probeCoverage([
    { packId: 'PK-A', pack: { softProbes: [probe('a1'), probe('a2')] } },
    { packId: 'PK-B', pack: { softProbes: [probe('b1')] } },
  ]);
  assert.equal(coverage['SOFT-5'].count, 3);
  assert.equal(coverage['SOFT-5'].ready, true);

  const short = probeCoverage([{ packId: 'PK-A', pack: { softProbes: [probe('a1')] } }]);
  assert.equal(short['SOFT-5'].count, 1);
  assert.equal(short['SOFT-5'].ready, false);
});

test('严格模式：探针不足 3 题的维度必须拦（当前五维都不足）', () => {
  const result = runGate({ dataset, packs, routes: PACK_COURSE_ROUTES, strict: true });
  assert.equal(result.verdict, 'FAIL');
  assert.ok(result.coverageErrors.some((m) => m.includes('SOFT-5')));
});
