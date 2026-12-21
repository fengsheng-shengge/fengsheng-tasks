import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import {
  CONTENT_PACKS, PACK_COURSE_ROUTES, PACK_HARD_LINES,
  packIdForCourse, packPath, loadContentPack, validateContentPack,
  scoreKnowledge, evaluateLiteracyGate, scoreBehavior, evaluatePack,
} from '../academy/content-pack.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const pack = JSON.parse(readFileSync(resolve(root, 'data/academy-pk-bk-dim2.json'), 'utf8'));
const dataset = JSON.parse(readFileSync(resolve(root, 'data/academy-v1.4.2.json'), 'utf8'));

test('运行时学习包在 v1.4.2 契约内，课程数保持 126', () => {
  assert.deepEqual(validateContentPack(pack, dataset), []);
  assert.equal(dataset.courses.length, 126);
  assert.equal(dataset.stats.courses, 126);
  assert.deepEqual(pack.courseIds, ['BK-01', 'BK-02']);
  assert.ok(pack.courseIds.every((id) => dataset.courses.some((c) => c.id === id)));
  assert.ok(!dataset.courses.some((c) => c.id === pack.packId), '学习包不能写进 courses[]');
  assert.equal(pack.microLessons.length, 3);
  assert.equal(pack.items.length, 10);
  assert.equal(pack.literacyGate.length, 3);
  assert.equal(pack.microLessons.reduce((n, m) => n + m.minutes, 0), 24);
});

test('运行时 JSON 路径已登记且文件存在', () => {
  assert.equal(packPath('PK-BK-DIM2'), '/data/academy-pk-bk-dim2.json');
  assert.ok(existsSync(resolve(root, 'data/academy-pk-bk-dim2.json')));
  assert.deepEqual(Object.keys(CONTENT_PACKS), ['PK-BK-DIM2']);
  assert.equal(packIdForCourse('BK-01'), 'PK-BK-DIM2');
  assert.equal(packIdForCourse('BK-02'), 'PK-BK-DIM2');
  assert.equal(packIdForCourse('BK-03'), '');
  assert.deepEqual(Object.keys(PACK_COURSE_ROUTES).sort(), ['BK-01', 'BK-02']);
  assert.equal(PACK_HARD_LINES.length, 4);
});

test('loadContentPack 读取登记路径并返回同一份包', async () => {
  const calls = [];
  const loaded = await loadContentPack('PK-BK-DIM2', {
    fetchImpl: async (url, opts) => {
      calls.push({ url, opts });
      return { ok: true, status: 200, json: async () => pack };
    },
  });
  assert.equal(loaded.packId, 'PK-BK-DIM2');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/data/academy-pk-bk-dim2.json');
  assert.equal(calls[0].opts.cache, 'no-cache');
  await assert.rejects(() => loadContentPack('PK-UNKNOWN', { fetchImpl: async () => ({ ok: true, json: async () => ({}) }) }), /未知学习包/);
});

test('知识层 10 题×10 分，80 分通过', () => {
  const all = Object.fromEntries(pack.items.map((it) => [it.id, it.answer]));
  const full = scoreKnowledge(pack.items, all);
  assert.equal(full.score, 100);
  assert.equal(full.correct, 10);
  assert.equal(full.passed, true);

  const eight = { ...all };
  delete eight[pack.items[0].id];
  delete eight[pack.items[1].id];
  const partial = scoreKnowledge(pack.items, eight);
  assert.equal(partial.score, 80);
  assert.equal(partial.passed, true);

  const seven = { ...all };
  delete seven[pack.items[0].id];
  delete seven[pack.items[1].id];
  delete seven[pack.items[2].id];
  assert.equal(scoreKnowledge(pack.items, seven).score, 70);
  assert.equal(scoreKnowledge(pack.items, seven).passed, false);

  const wrong = { ...all, [pack.items[0].id]: (pack.items[0].answer + 1) % pack.items[0].options.length };
  assert.equal(scoreKnowledge(pack.items, wrong).correct, 9);
});

test('红线门 3 题必须全对，错 1 题不过', () => {
  const all = Object.fromEntries(pack.literacyGate.map((g) => [g.id, g.answer]));
  assert.equal(evaluateLiteracyGate(pack.literacyGate, all).passed, true);
  const oneWrong = { ...all, [pack.literacyGate[0].id]: (pack.literacyGate[0].answer + 1) % pack.literacyGate[0].options.length };
  const result = evaluateLiteracyGate(pack.literacyGate, oneWrong);
  assert.equal(result.passed, false);
  assert.deepEqual(result.wrong, [pack.literacyGate[0].id]);
});

test('行为层 0 档否决，1 档=满分×0.6 可复算', () => {
  const tiers = pack.scoring.tiers;
  assert.equal(scoreBehavior(tiers, Object.fromEntries(tiers.map((t) => [t.name, 2]))).score, 100);
  assert.equal(scoreBehavior(tiers, Object.fromEntries(tiers.map((t) => [t.name, 1]))).score, 60);
  const veto = scoreBehavior(tiers, Object.fromEntries(tiers.map((t) => [t.name, t.name === '复述确认' ? 0 : 2])));
  assert.equal(veto.vetoed, true);
  assert.deepEqual(veto.vetoReasons, ['复述确认 0 档']);
  assert.equal(veto.passed, false);
  const missing = scoreBehavior(tiers, {});
  assert.equal(missing.complete, false);
  assert.equal(missing.passed, false);
});

test('三层总评任一层不过即不过', () => {
  const allItems = Object.fromEntries(pack.items.map((it) => [it.id, it.answer]));
  const allGates = Object.fromEntries(pack.literacyGate.map((g) => [g.id, g.answer]));
  const knowledge = scoreKnowledge(pack.items, allItems);
  const literacy = evaluateLiteracyGate(pack.literacyGate, allGates);
  const behavior = scoreBehavior(pack.scoring.tiers, Object.fromEntries(pack.scoring.tiers.map((t) => [t.name, 2])));
  assert.equal(evaluatePack({ knowledge, literacy, behavior }).passed, true);

  const behaviorVeto = scoreBehavior(pack.scoring.tiers, Object.fromEntries(pack.scoring.tiers.map((t) => [t.name, t.name === '决策链' ? 0 : 2])));
  assert.equal(evaluatePack({ knowledge, literacy, behavior: behaviorVeto }).passed, false);

  const gateFail = evaluateLiteracyGate(pack.literacyGate, { ...allGates, [pack.literacyGate[0].id]: 0 === pack.literacyGate[0].answer ? 1 : 0 });
  assert.equal(evaluatePack({ knowledge, literacy: gateFail, behavior }).passed, false);
});

test('运行时 JSON 与内容源字段一致（无 md/selfcheck 混入）', () => {
  assert.equal(pack.schemaVersion, '0.1');
  assert.equal(pack.contentVersion, '1.1');
  assert.equal(pack.dataVersion, 'v1.4.2');
  assert.equal(pack.objectives.length, 3);
  assert.equal(pack.scoring.tiers.length, 5);
  assert.ok(!('markdown' in pack) && !('selfcheck' in pack));
  for (const it of pack.items) {
    assert.ok(Number.isInteger(it.answer));
    assert.ok(it.feedback && it.source);
  }
});
