import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';

import {
  CONTENT_PACKS, PACK_COURSE_ROUTES, PACK_HARD_LINES, BEHAVIOR_ANCHORS,
  packIdForCourse, packPath, packEntryHref, packHardLines, loadContentPack, loadPackSupplements,
  validateContentPack, validateSupplements, scoreKnowledge, scoreDiagnostic,
  evaluateLiteracyGate, scoreBehavior, evaluatePack,
  buildDiagnosticCareUpdate, readDiagnosticScore, buildExamWriteback,
  formatDim2Record, buildNextStep, buildPracticeJournalUpdate,
  buildProbeLedgerWritebacks, buildSecondaryWritebacks, secondaryDimensionsOf, probeTierPoints,
} from '../academy/content-pack.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const pack = JSON.parse(readFileSync(resolve(root, 'data/academy-pk-bk-dim2.json'), 'utf8'));
const dataset = JSON.parse(readFileSync(resolve(root, 'data/academy-v1.4.2.json'), 'utf8'));
const datasetV143 = JSON.parse(readFileSync(resolve(root, 'data/academy-v1.4.3.json'), 'utf8'));
const diagnostic = JSON.parse(readFileSync(resolve(root, 'data/academy-pk-bk-dim2-diagnostic.json'), 'utf8'));
const practice = JSON.parse(readFileSync(resolve(root, 'data/academy-pk-bk-dim2-practice-extension.json'), 'utf8'));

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

test('两层素养门（BK-03）：2 题全对才过，1 题错即不过', () => {
  const bk03 = JSON.parse(readFileSync(resolve(root, 'data/academy-pk-bk-03.json'), 'utf8'));
  assert.equal(bk03.literacyGate.length, 2);
  const all = Object.fromEntries(bk03.literacyGate.map((g) => [g.id, g.answer]));
  assert.equal(evaluateLiteracyGate(bk03.literacyGate, all).passed, true);
  const wrong = { ...all, [bk03.literacyGate[0].id]: (bk03.literacyGate[0].answer + 1) % bk03.literacyGate[0].options.length };
  assert.equal(evaluateLiteracyGate(bk03.literacyGate, wrong).passed, false);
  assert.equal(evaluateLiteracyGate([], {}).passed, false, '没有素养门不得放行');
});

test('评分可复算按包内 passSuggested 与题数走（A4）', () => {
  const bk09 = JSON.parse(readFileSync(resolve(root, 'data/academy-pk-bk-09.json'), 'utf8'));
  const all = Object.fromEntries(bk09.items.map((it) => [it.id, it.answer]));
  const per = Math.round(100 / bk09.items.length);
  const full = scoreKnowledge(bk09.items, all, { pointsPerItem: per, passLine: bk09.scoring.passSuggested });
  assert.equal(full.score, 100);
  assert.equal(full.passed, true);
  const drop = { ...all };
  delete drop[bk09.items[0].id];
  delete drop[bk09.items[1].id];
  assert.equal(scoreKnowledge(bk09.items, drop, { pointsPerItem: per, passLine: 80 }).score, 80);
  assert.equal(scoreKnowledge(bk09.items, drop, { pointsPerItem: per, passLine: 81 }).passed, false, '通过线按包内值判定');
});

test('考→评写回按包取维度与模式（A4）', () => {
  const payload = buildExamWriteback({ passed: true, knowledgeScore: 90, packId: 'PK-BK-07', id: 'x', ts: '2026-12-22T00:00:00.000Z' });
  assert.equal(payload.dim, 'DIM-5');
  assert.equal(payload.mode, 'PK-BK-07');
  assert.equal(payload.domain, 'TRANSACTION');
  assert.equal(payload.positionId, 'BK');
  assert.equal(buildExamWriteback({ passed: false, knowledgeScore: 90, packId: 'PK-BK-07' }), null);
});

test('运行时 JSON 路径已登记且文件存在（五包）', () => {
  assert.equal(packPath('PK-BK-DIM2'), '/data/academy-pk-bk-dim2.json');
  assert.deepEqual(Object.keys(CONTENT_PACKS), ['PK-BK-DIM2', 'PK-BK-03', 'PK-BK-04', 'PK-BK-07', 'PK-BK-09']);
  for (const meta of Object.values(CONTENT_PACKS)) {
    assert.ok(existsSync(resolve(root, meta.path.replace(/^\//, ''))), meta.packId + ' 主包文件缺失');
    assert.ok(existsSync(resolve(root, meta.practicePath.replace(/^\//, ''))), meta.packId + ' 练习文件缺失');
    if (meta.diagnosticPath) assert.ok(existsSync(resolve(root, meta.diagnosticPath.replace(/^\//, ''))), meta.packId + ' 诊断文件缺失');
  }
  assert.equal(packIdForCourse('BK-01'), 'PK-BK-DIM2');
  assert.equal(packIdForCourse('BK-02'), 'PK-BK-DIM2');
  assert.equal(packIdForCourse('BK-03'), 'PK-BK-03');
  assert.equal(packIdForCourse('BK-04'), 'PK-BK-04');
  assert.equal(packIdForCourse('BK-07'), 'PK-BK-07');
  assert.equal(packIdForCourse('BK-09'), 'PK-BK-09');
  assert.equal(packIdForCourse('BK-99'), '');
  assert.deepEqual(Object.keys(PACK_COURSE_ROUTES).sort(), ['BK-01', 'BK-02', 'BK-03', 'BK-04', 'BK-07', 'BK-09']);
  assert.equal(packEntryHref('PK-BK-03'), '/academy/pack/?pack=PK-BK-03&domain=TRANSACTION&position=BK');
  assert.equal(packEntryHref('PK-UNKNOWN'), '');
  assert.equal(PACK_HARD_LINES.length, 4);
  assert.ok(packHardLines(pack, diagnostic).length >= 4, 'DIM-2 沿用内容源硬话');
  assert.ok(packHardLines({ packId: 'PK-BK-03', literacyGate: [{}, {}], softProbes: [] }).some((x) => x.includes('素养 2 题')), '其他包按包内门数生成');
});

test('五包契约：主包 + 练习都在泛化闸下 []，课程数保持 126', () => {
  assert.equal(datasetV143.courses.length, 126);
  for (const [packId, meta] of Object.entries(CONTENT_PACKS)) {
    const body = JSON.parse(readFileSync(resolve(root, meta.path.replace(/^\//, '')), 'utf8'));
    const practiceBody = JSON.parse(readFileSync(resolve(root, meta.practicePath.replace(/^\//, '')), 'utf8'));
    assert.equal(body.packId, packId);
    assert.deepEqual(validateContentPack(body, datasetV143, { practice: practiceBody }), [], packId + ' 未过泛化闸');
    assert.deepEqual(validateSupplements(null, practiceBody, datasetV143, body), [], packId + ' 练习结构不合法');
    assert.equal(body.duration.quiz, body.items.length, packId + ' quiz 分钟与题数不一致');
    assert.ok(!datasetV143.courses.some((c) => c.id === packId), packId + ' 不得写入 courses[]');
  }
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
  // #541 A1 验收：未注册 packId 必须报「未注册」，不得静默回落 DIM-2
  await assert.rejects(() => loadContentPack('PK-UNKNOWN', { fetchImpl: async () => ({ ok: true, json: async () => ({}) }) }), /未注册学习包/);
  assert.throws(() => packPath('PK-UNKNOWN'), /未注册学习包/);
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

test('测：5 题诊断只写 DIM-2，不计合格线，未测不补 0', () => {
  assert.deepEqual(validateSupplements(diagnostic, practice, dataset, pack), []);
  assert.equal(diagnostic.questions.length, 5);
  assert.equal(diagnostic.scoring.passLine, null);
  const all = Object.fromEntries(diagnostic.questions.map((q) => [q.id, q.answer]));
  const full = scoreDiagnostic(diagnostic, all);
  assert.equal(full.score, 100);
  assert.equal(full.max, 100);
  assert.equal(full.correct, 5);
  const partial = scoreDiagnostic(diagnostic, { ...all, [diagnostic.questions[0].id]: (diagnostic.questions[0].answer + 1) % diagnostic.questions[0].options.length });
  assert.equal(partial.score, 80);

  const before = { domain: 'TRANSACTION', dim_scores: { 'DIM-1': 66 } };
  const after = buildDiagnosticCareUpdate(before, 80);
  assert.equal(after.dim_scores['DIM-2'], 80);
  assert.equal(after.dim_scores['DIM-1'], 66);
  assert.equal(after.dim_scores['DIM-3'], undefined, '未测维度不能补 0');
  assert.equal(readDiagnosticScore(after), 80);
  assert.equal(readDiagnosticScore({ dim_scores: {} }), null);
});

test('练：主场景 4 轮含选项/正确项/逐项反馈/答案句，2 个变式', () => {
  const rounds = practice.main.rounds;
  assert.equal(rounds.length, 4);
  assert.equal(rounds.filter((r) => Array.isArray(r.options)).length, 3);
  for (const round of rounds.filter((r) => Array.isArray(r.options))) {
    assert.equal(round.options.length, 4);
    assert.ok(round.options.some((o) => o.key === round.correct));
    assert.ok(round.options.every((o) => o.feedback));
  }
  const recap = rounds.find((r) => r.required === true);
  assert.ok(recap.modelAnswer && recap.rule);
  assert.equal(practice.variants.length, 2);
  assert.ok(practice.variants.every((v) => v.prompt && v.questions.length > 0));

  const journal = buildPracticeJournalUpdate({ domains: { DECOR: { x: { attempts: 1 } } } }, { score: 100, ts: '2026-12-21T00:00:00.000Z' });
  assert.equal(journal.domains.TRANSACTION['PK-BK-DIM2-PRACTICE'].lastScore, 100);
  assert.equal(journal.domains.TRANSACTION['PK-BK-DIM2-PRACTICE'].attempts, 1);
  assert.ok(journal.domains.DECOR.x, '不得碰其他域');
  const again = buildPracticeJournalUpdate(journal, { score: 60, ts: '2026-12-21T01:00:00.000Z' });
  assert.equal(again.domains.TRANSACTION['PK-BK-DIM2-PRACTICE'].attempts, 2);
  assert.equal(again.domains.TRANSACTION['PK-BK-DIM2-PRACTICE'].bestScore, 100);
});

test('考→评：三层全过才写 DIM-2，pct=知识层 score；未测显示未测', () => {
  assert.equal(buildExamWriteback({ passed: false, knowledgeScore: 100 }), null);
  const payload = buildExamWriteback({ passed: true, knowledgeScore: 90, id: 'x', ts: '2026-12-21T00:00:00.000Z' });
  assert.deepEqual(payload, {
    domain: 'TRANSACTION', dim: 'DIM-2', pct: 90, score: 90, total: 100,
    mode: 'PK-BK-DIM2', positionId: 'BK', id: 'x', ts: '2026-12-21T00:00:00.000Z',
  });
  assert.deepEqual(formatDim2Record(null), { tested: false, text: '未测（不补 0）' });
  assert.equal(formatDim2Record({ best: 90, last: 80, lastTs: '2026-12-21T00:00:00.000Z' }).tested, true);
});

test('评：行为锚点 5 维齐全，下一步按最短板给', () => {
  for (const tier of pack.scoring.tiers) {
    for (const level of [2, 1, 0]) assert.ok(BEHAVIOR_ANCHORS[tier.name][level], tier.name + ' 缺 ' + level + ' 档锚点');
  }
  assert.equal(buildNextStep({ knowledge: { passed: false }, behavior: {}, literacy: {} }).href, '#exam');
  assert.equal(buildNextStep({ knowledge: { passed: true }, behavior: { passed: false }, literacy: {} }).href, '#practice');
  assert.equal(buildNextStep({ knowledge: { passed: true }, behavior: { passed: true }, literacy: { passed: false } }).href, '#gate');
  assert.equal(buildNextStep({ knowledge: { passed: true }, behavior: { passed: true }, literacy: { passed: true } }).href, '#learn');
});

test('loadPackSupplements 读取测 / 练登记路径', async () => {
  const calls = [];
  const loaded = await loadPackSupplements('PK-BK-DIM2', {
    fetchImpl: async (url) => {
      calls.push(url);
      return { ok: true, status: 200, json: async () => (url.includes('diagnostic') ? diagnostic : practice) };
    },
  });
  assert.equal(loaded.diagnostic.questions.length, 5);
  assert.equal(loaded.practice.main.rounds.length, 4);
  assert.deepEqual(calls.sort(), ['/data/academy-pk-bk-dim2-diagnostic.json', '/data/academy-pk-bk-dim2-practice-extension.json']);
});

test('AcademyLedger.record 写入后 snapshot().exams["DIM-2"] 可读，未写其他维度', () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: (key) => { store.delete(key); },
  };
  const require = createRequire(import.meta.url);
  const Ledger = require('../js/academy-ledger.js');
  const payload = buildExamWriteback({ passed: true, knowledgeScore: 90, id: 'test-1', ts: '2026-12-21T00:00:00.000Z' });
  Ledger.record(payload);
  const snap = Ledger.snapshot({ domain: 'TRANSACTION' });
  assert.equal(snap.exams['DIM-2'].pct, 90);
  assert.equal(snap.exams['DIM-2'].last, 90);
  assert.deepEqual(Object.keys(snap.exams), ['DIM-2'], '只写 DIM-2');
  const afterReload = Ledger.snapshot({ domain: 'TRANSACTION' });
  assert.equal(afterReload.exams['DIM-2'].best, 90, '刷新后仍在');
  delete globalThis.localStorage;
});

// —— A5 探针写回：Ledger 出现 dim:'SOFT-4'，pct=该题档位分 20/12/0 ——
const readPack = (id) => JSON.parse(readFileSync(resolve(root, 'data/academy-pk-' + id + '.json'), 'utf8'));

test('A5 探针写回：SOFT-4 档位分 2/1/0 → Ledger pct 20/12/0', () => {
  const bk07 = readPack('bk-07');
  const probe = bk07.softProbes.find((p) => p.dimension === 'SOFT-4');
  assert.ok(probe, 'BK-07 必须有 SOFT-4 探针');
  assert.equal(probeTierPoints(probe, 2), 20);
  assert.equal(probeTierPoints(probe, 1), 12);
  assert.equal(probeTierPoints(probe, 0), 0);

  const rows = buildProbeLedgerWritebacks({ pack: bk07, answers: { [probe.id]: 2 }, ts: '2026-12-22T00:00:00.000Z' });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].dim, 'SOFT-4');
  assert.equal(rows[0].pct, 20);
  assert.equal(rows[0].mode, 'PK-BK-07:PROBE');
});

test('A5 探针写回 Ledger 后刷新仍在，且不进知识层 100 分', () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: (key) => { store.delete(key); },
  };
  const require = createRequire(import.meta.url);
  const Ledger = require('../js/academy-ledger.js');
  const bk07 = readPack('bk-07');
  const probe = bk07.softProbes.find((p) => p.dimension === 'SOFT-4');
  buildProbeLedgerWritebacks({ pack: bk07, answers: { [probe.id]: 1 } }).forEach((row) => Ledger.record(row));
  const snap = Ledger.snapshot({ domain: 'TRANSACTION' });
  assert.equal(snap.exams['SOFT-4'].pct, 12, '1 档 = 12 分入账');
  assert.equal(Ledger.snapshot({ domain: 'TRANSACTION' }).exams['SOFT-4'].last, 12, '刷新后仍在');
  // 探针不占知识层：10 题全对仍是 100 分满分
  const all = Object.fromEntries(bk07.items.map((it) => [it.id, it.answer]));
  assert.equal(scoreKnowledge(bk07.items, all).score, 100);
  delete globalThis.localStorage;
});

// —— A7 次维写回：包只声明主维，次维题分单列入账 ——
test('A7 次维推导：BK-09→DIM-1、BK-07→SOFT-4，主维不重复', () => {
  assert.deepEqual(secondaryDimensionsOf(readPack('bk-09'), datasetV143), ['DIM-1']);
  assert.deepEqual(secondaryDimensionsOf(readPack('bk-07'), datasetV143), ['SOFT-4']);
  assert.deepEqual(secondaryDimensionsOf(readPack('bk-03'), datasetV143), [], 'BK-03 能力项全在主维 DIM-3');
});

test('A7 次维写回：BK-09 的 BK-S7-3 题分入 DIM-1，不与主维 DIM-6 混算', () => {
  const bk09 = readPack('bk-09');
  const detail = bk09.items.map((it) => ({ id: it.id, correct: it.competencyId === 'BK-S7-3', answer: 0, given: 0 }));
  const rows = buildSecondaryWritebacks({ pack: bk09, dataset: datasetV143, detail, ts: '2026-12-22T00:00:00.000Z' });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].dim, 'DIM-1');
  assert.equal(rows[0].items, 4, 'BK-S7-3 名下 4 题');
  assert.equal(rows[0].pct, 100, '这 4 题全对 → 次维 100');
  assert.ok(!rows.some((r) => r.dim === bk09.dimensionCode), '主维不重复写');
  assert.equal(rows[0].mode, 'PK-BK-09:SEC');
});

// —— 注册表与包内维度必须一致（BK-09 曾出现注册表 DIM-7 / 包内 DIM-6，分数记错维度）——
test('注册表 dimensionCode/domainCode 与五个包文件逐一对齐', () => {
  for (const packId of Object.keys(CONTENT_PACKS)) {
    const body = JSON.parse(readFileSync(resolve(root, CONTENT_PACKS[packId].path.replace(/^\//, '')), 'utf8'));
    assert.equal(body.packId, packId);
    assert.equal(body.dimensionCode, CONTENT_PACKS[packId].dimensionCode, packId + ' 维度码不一致');
    assert.equal(body.domainCode, CONTENT_PACKS[packId].domainCode, packId + ' 域码不一致');
    assert.equal(body.positionCode, CONTENT_PACKS[packId].positionCode, packId + ' 岗位码不一致');
  }
});
