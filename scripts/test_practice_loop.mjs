import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { buildAcademyHref } from '../academy/role-learning.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const practiceHtml = readFileSync(resolve(root, 'academy/practice/index.html'), 'utf8');
const examHtml = readFileSync(resolve(root, 'academy/exam/index.html'), 'utf8');
const profileHtml = readFileSync(resolve(root, 'academy/profile/index.html'), 'utf8');
const academyHtml = readFileSync(resolve(root, 'academy/index.html'), 'utf8');
const personSource = readFileSync(resolve(root, 'js/person.js'), 'utf8');
const configSource = readFileSync(resolve(root, 'js/domain-config.js'), 'utf8');

const journalUrl = new URL('../academy/practice/practice-journal.mjs', import.meta.url);

async function loadJournal() {
  return import(`${journalUrl.href}?test=${Date.now()}`);
}

function createPersonHarness(savedPerson = null) {
  const storage = {
    fs_person_v2: savedPerson ? JSON.stringify(savedPerson) : null,
  };
  const context = {
    console,
    Date,
    Math,
    Object,
    JSON,
    localStorage: {
      getItem(key) { return storage[key] == null ? null : storage[key]; },
      setItem(key, value) { storage[key] = String(value); },
    },
    location: { search: '?domain=DECOR' },
    URLSearchParams,
  };
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(configSource, context);
  vm.runInContext(personSource, context);
  return { Person: context.Person, storage, context };
}

test('每次进入或重玩练习都使用全新计数，重复选择只记一次当前作答', async () => {
  const j = await loadJournal();
  const first = j.createAttemptCounter();
  j.recordPracticeChoice(first, 'good');
  j.recordPracticeChoice(first, 'bad');
  assert.equal(j.practiceAttemptScore(first), 50);

  const replayed = j.createAttemptCounter();
  assert.equal(j.practiceAttemptScore(replayed), null);
  j.recordPracticeChoice(replayed, 'good');
  assert.equal(j.practiceAttemptScore(replayed), 100);
  assert.deepEqual(first, { choiceCount: 2, goodCount: 1 });
});

test('练习记录按 domain 和 scene 隔离，累计次数并保留最佳/最近成绩', async () => {
  const j = await loadJournal();
  const at = '2026-12-14T01:00:00.000Z';
  let raw = j.recordPracticeAttempt(null, {
    domain: 'DECOR', sceneId: 'decor-waterproof', dim: 'DIM-5', score: 60, timestamp: at,
  });
  raw = j.recordPracticeAttempt(raw, {
    domain: 'DECOR', sceneId: 'decor-waterproof', dim: 'DIM-5', score: 100,
    timestamp: '2026-12-14T02:00:00.000Z',
  });
  raw = j.recordPracticeAttempt(raw, {
    domain: 'TRANSACTION', sceneId: 'decor-waterproof', dim: 'DIM-4', score: 20,
  });

  const decor = j.practiceDomainSummary(raw, 'DECOR', ['decor-waterproof']);
  assert.equal(decor.completed, 1);
  assert.equal(decor.attempts, 2);
  assert.equal(decor.averageBestScore, 100);
  assert.equal(decor.records[0].lastScore, 100);
  assert.equal(decor.records[0].dim, 'DIM-5');
  const transaction = j.practiceDomainSummary(raw, 'TRANSACTION', ['decor-waterproof']);
  assert.equal(transaction.records[0].bestScore, 20);
  assert.equal(j.practiceDomainSummary(raw, 'DECOR', ['other']).completed, 0);
});

test('旧 fs_practice_done 只迁移完成标记，不伪造次数或正确率', async () => {
  const j = await loadJournal();
  const raw = j.mergeLegacyPracticeDone(null, {
    'decor-old-scene': { timestamp: '2026-12-10T00:00:00.000Z' },
    'false-scene': false,
    ignored: true,
  }, 'DECOR', ['decor-old-scene', 'false-scene']);
  const summary = j.practiceDomainSummary(raw, 'DECOR', ['decor-old-scene', 'false-scene']);
  assert.equal(summary.completed, 1);
  assert.equal(summary.attempts, 0);
  assert.equal(summary.averageBestScore, null);
  assert.equal(summary.records[0].legacyDone, true);
  assert.equal(summary.records.some(r => r.sceneId === 'false-scene'), false);
});

test('历史无域完成标记不广播：只在 TRANSACTION 计完成，ASSET/AFTER/SPECIAL 保持 0', async () => {
  const j = await loadJournal();
  const legacy = {
    'price-haggle': { timestamp: '2026-12-10T00:00:00.000Z' },
    'contract-signing': { timestamp: '2026-12-10T00:00:00.000Z' },
    'decor-waterproof': { timestamp: '2026-12-10T00:00:00.000Z' },
  };
  const counts = {};
  for (const domain of ['TRANSACTION', 'ASSET', 'AFTER', 'SPECIAL', 'DECOR']) {
    const ids = (await import('../academy/practice/practice-scene-catalog.mjs')).practiceSceneIds(domain);
    const merged = j.mergeLegacyPracticeDone(null, legacy, domain, ids);
    counts[domain] = j.practiceDomainSummary(merged, domain, ids).completed;
  }
  assert.deepEqual(counts, {
    TRANSACTION: 2,
    ASSET: 0,
    AFTER: 0,
    SPECIAL: 0,
    DECOR: 1,
  }, '历史无域记录只回到 TRANSACTION / DECOR，不得广播到 ASSET/AFTER/SPECIAL');
  assert.equal(j.legacyPracticeDoneDomain('price-haggle', { timestamp: 'x' }), 'TRANSACTION');
  assert.equal(j.legacyPracticeDoneDomain('decor-waterproof', { timestamp: 'x' }), 'DECOR');
  assert.equal(j.legacyPracticeDoneDomain('price-haggle', { domain: 'asset' }), 'ASSET', '带域记录按域归属');
});

test('分域完成数不串账：练交易只加 TRANSACTION，练 ASSET 只加 ASSET', async () => {
  const j = await loadJournal();
  const catalog = await import('../academy/practice/practice-scene-catalog.mjs');
  const idsOf = (domain) => catalog.practiceSceneIds(domain);
  const completed = (raw, domain) => j.practiceDomainSummary(raw, domain, idsOf(domain)).completed;

  const afterTransaction = j.recordPracticeAttempt(null, {
    domain: 'TRANSACTION', sceneId: 'price-haggle', dim: 'DIM-4', score: 80,
  });
  assert.equal(completed(afterTransaction, 'TRANSACTION'), 1);
  assert.equal(completed(afterTransaction, 'ASSET'), 0);
  assert.equal(completed(afterTransaction, 'AFTER'), 0);
  assert.equal(completed(afterTransaction, 'SPECIAL'), 0);

  const afterAsset = j.recordPracticeAttempt(afterTransaction, {
    domain: 'ASSET', sceneId: 'contract-signing', dim: 'DIM-5', score: 90,
  });
  assert.equal(completed(afterAsset, 'TRANSACTION'), 1, '练 ASSET 不得让交易域 +1');
  assert.equal(completed(afterAsset, 'ASSET'), 1);
  assert.equal(completed(afterAsset, 'AFTER'), 0);
  assert.equal(completed(afterAsset, 'SPECIAL'), 0);
});

test('损坏的练习记录安全回退，非法场景/成绩拒绝写入', async () => {
  const j = await loadJournal();
  assert.deepEqual(j.practiceDomainSummary('{bad json', 'DECOR', []).records, []);
  assert.throws(() => j.recordPracticeAttempt(null, { domain: 'DECOR', sceneId: '', score: 80 }), /sceneId/);
  assert.throws(() => j.recordPracticeAttempt(null, { domain: 'DECOR', sceneId: 's', score: 101 }), /score/);
  const invalidDim = j.recordPracticeAttempt(null, { domain: 'DECOR', sceneId: 's', dim: 'SOFT-7', score: 80 });
  assert.equal(invalidDim.domains.DECOR.s.dim, '', 'SOFT 只有 1–5；非法编码按未分类保存');
});

test('Person 掌握分只使用测评和考试，练习高分不再污染每个维度', () => {
  const { Person } = createPersonHarness();
  const p = new Person();
  p.submitCareTest({ 'DIM-1': 70, 'DIM-2': 60 });
  p.submitExam('DIM-1', 90);
  p.submitPractice('decor-waterproof', 100, { domain: 'DECOR', dim: 'DIM-5' });

  const profile = p.getAbilityProfile();
  const d1 = profile.find(x => x.dimId === 'DIM-1');
  const d5 = profile.find(x => x.dimId === 'DIM-5');
  assert.equal(d1.score, 81, '70*0.3 + 90*0.4 = 57，除以已存在来源权重 0.7 后四舍五入为 81');
  assert.equal(d1.measured, true);
  assert.equal(d1.breakdown.baseline, 70);
  assert.equal(d1.breakdown.exam, 90);
  assert.equal(d1.breakdown.practice, null);
  assert.equal(d5.score, null);
  assert.equal(d5.measured, false);
  assert.equal(d1.score, 81, '练习提交后 DIM-1 仍只由测评和考试决定');
});

test('真实 0 分仍是已测证据；考试记录按 domain 隔离', () => {
  const { Person } = createPersonHarness();
  const p = new Person();
  p.submitExam('DIM-1', 0);
  const d1 = p.getAbilityProfile().find(x => x.dimId === 'DIM-1');
  assert.equal(d1.score, 0);
  assert.equal(d1.measured, true);
  assert.equal(d1.breakdown.exam, 0);

  const tx = new Person();
  tx.cfg.getCurrentDomain = () => 'TRANSACTION';
  tx.submitExam('DIM-1', 0);
  const zero = tx.getAbilityProfile().find(x => x.dimId === 'DIM-1');
  assert.equal(zero.score, 0);
  assert.equal(zero.measured, true);
  const empty = new Person();
  empty.cfg.getCurrentDomain = () => 'SPECIAL';
  assert.equal(empty.getAbilityProfile().find(x => x.dimId === 'DIM-1').measured, false);
});

test('未测维度不进入弱项和伦理均分，避免被当成 0 分', () => {
  const { Person } = createPersonHarness();
  const p = new Person();
  p.submitExam('DIM-3', 80);
  assert.equal(JSON.stringify(p.getWeakDims()), JSON.stringify(['DIM-3']));
  const ethics = p.getEthicsProfile();
  assert.ok(ethics.every(e => e.score == null || e.score > 0));
});

test('六环「练」读 journal+legacy 合并：journal-only 的新练习也点亮', async () => {
  const progress = await import('../academy/practice/practice-progress.mjs');
  assert.equal(progress.hasAnyPracticeProgress(null, {}), false, '无任何记录不点亮');
  const journalOnly = JSON.stringify({
    version: 1,
    domains: {
      ASSET: { 'price-haggle': { dim: 'DIM-4', attempts: 1, lastScore: 80, bestScore: 80, lastPracticedAt: '2026-12-16T00:00:00.000Z' } },
    },
  });
  assert.equal(progress.hasAnyPracticeProgress(journalOnly, {}), true, '只写 journal 的练习必须点亮');
  assert.equal(
    progress.hasAnyPracticeProgress(null, { 'price-haggle': { timestamp: '2026-12-10T00:00:00.000Z' } }),
    true,
    '历史完成标记仍点亮'
  );
  assert.equal(progress.hasAnyPracticeProgress('{bad json', {}), false, '坏数据安全回退');

  // 页面接线：六环标记在 legacy 判断之上叠加 journal 合并结果并重绘
  assert.match(academyHtml, /practice-progress\.mjs/);
  assert.match(academyHtml, /hasAnyPracticeProgress/);
  assert.match(academyHtml, /progress\.PRACTICE_JOURNAL_KEY/);
  assert.match(academyHtml, /applyLoopDone\(\);/);
  assert.match(academyHtml, /localStorage\.getItem\('fs_practice_done'\)/, '旧完成标记兜底保留');
});

test('画像复核轨迹覆盖 journal-only 练习记录（不再只遍历旧完成标记）', async () => {
  const progress = await import('../academy/practice/practice-progress.mjs');
  const journalOnly = JSON.stringify({
    version: 1,
    domains: {
      DECOR: { 'decor-waterproof': { dim: 'DIM-5', attempts: 2, lastScore: 100, bestScore: 100, lastPracticedAt: '2026-12-16T02:00:00.000Z' } },
    },
  });
  const summary = progress.practiceDomainRecords(journalOnly, {}, 'DECOR');
  assert.equal(summary.completed, 1);
  const items = progress.practiceTimelineItems(summary);
  assert.equal(items.length, 1);
  assert.equal(items[0].sceneId, 'decor-waterproof');
  assert.equal(items[0].score, 100);
  assert.equal(items[0].attempts, 2);
  assert.equal(items[0].time, '2026-12-16T02:00:00.000Z');

  // 轨迹同时覆盖旧完成标记（合并口径）
  const merged = progress.practiceDomainRecords(null, {
    'decor-waterproof': { timestamp: '2026-12-10T00:00:00.000Z' },
  }, 'DECOR');
  assert.equal(merged.completed, 1);
  assert.equal(progress.practiceTimelineItems(merged)[0].time, '2026-12-10T00:00:00.000Z');

  // 页面接线：轨迹复用 practice-progress 的合并口径，并保留旧键兜底
  assert.match(profileHtml, /practice-progress\.mjs/);
  assert.match(profileHtml, /practiceTimelineItems/);
  assert.match(profileHtml, /window\.PracticeProgress/);
  assert.match(profileHtml, /localStorage\.getItem\('fs_practice_done'\)/);
});

test('空域轨迹不串账：ASSET 0 条时不回退全局旧键', async () => {
  const progress = await import('../academy/practice/practice-progress.mjs');
  const legacy = {
    'price-haggle': { timestamp: '2026-12-10T00:00:00.000Z' },
    'decor-waterproof': { timestamp: '2026-12-11T00:00:00.000Z' },
  };
  const asset = progress.practiceDomainRecords(null, legacy, 'ASSET');
  assert.equal(asset.total, 18, 'ASSET 场景目录仍为 18');
  assert.equal(asset.completed, 0, '交易/家装 legacy 不得计入 ASSET');
  assert.deepEqual(progress.practiceTimelineItems(asset), [], 'ASSET 轨迹必须为空');
  // 对照：同样输入在 TRANSACTION / DECOR 下各有 1 条
  assert.equal(progress.practiceTimelineItems(progress.practiceDomainRecords(null, legacy, 'TRANSACTION')).length, 1);
  assert.equal(progress.practiceTimelineItems(progress.practiceDomainRecords(null, legacy, 'DECOR')).length, 1);

  // 页面接线：回退条件看模块是否就绪，不看条数；就绪分支不得读全局键
  assert.match(profileHtml, /if \(window\.PracticeProgress && practiceProgress\) \{/);
  assert.doesNotMatch(profileHtml, /if \(practiceItems\.length\)/);
  const start = profileHtml.indexOf('if (window.PracticeProgress && practiceProgress) {');
  const readyBranch = profileHtml.slice(start, profileHtml.indexOf('} else {', start));
  assert.ok(readyBranch.length > 0, '应能从就绪分支切到 else 兜底分支');
  assert.doesNotMatch(readyBranch, /fs_practice_done/, '模块就绪时不得回退全局旧键');
});

test('练习页接入计数重置、独立日志、本次结果和当前 domain 进度', () => {
  assert.match(practiceHtml, /createAttemptCounter/);
  assert.match(practiceHtml, /recordPracticeChoice/);
  assert.match(practiceHtml, /recordPracticeAttempt/);
  assert.match(practiceHtml, /practiceDomainSummary/);
  assert.match(practiceHtml, /mergeLegacyPracticeDone/);
  assert.match(practiceHtml, /resetAttemptState\(/);
  assert.match(practiceHtml, /本次选择/);
  assert.match(practiceHtml, /最佳/);
  // D6 单点结算：练习页不得再走 Person.submitPractice（否则与 journal 重复写入且回放成绩丢失）
  assert.doesNotMatch(practiceHtml, /submitPractice/);
  assert.equal(
    (practiceHtml.match(/recordPracticeAttempt\(/g) || []).length,
    1,
    '一轮练习只能有一处 journal 写入'
  );
});

test('ASSET/AFTER 与 SPECIAL 一样复用交易场景，但按域隔离不并入 TRANSACTION', async () => {
  const catalog = await import('../academy/practice/practice-scene-catalog.mjs');
  const journal = await loadJournal();
  const txIds = catalog.practiceSceneIds('TRANSACTION');
  for (const domain of ['SPECIAL', 'ASSET', 'AFTER']) {
    assert.equal(catalog.practiceSceneIds(domain).length, 18, `${domain} 应为 18 个场景`);
    assert.deepEqual(catalog.practiceSceneIds(domain), txIds, `${domain} 场景目录应与交易一致`);
  }
  const raw = journal.recordPracticeAttempt(null, {
    domain: 'ASSET', sceneId: 'price-haggle', dim: 'DIM-4', score: 80,
  });
  assert.equal(journal.practiceDomainSummary(raw, 'ASSET', txIds).completed, 1);
  assert.equal(journal.practiceDomainSummary(raw, 'ASSET', txIds).total, 18);
  assert.equal(journal.practiceDomainSummary(raw, 'TRANSACTION', txIds).completed, 0, 'ASSET 不得静默并入交易');
  assert.equal(journal.practiceDomainSummary(raw, 'AFTER', txIds).completed, 0);
  assert.equal(journal.practiceDomainSummary(raw, 'SPECIAL', txIds).completed, 0);
  const after = journal.recordPracticeAttempt(raw, {
    domain: 'AFTER', sceneId: 'contract-signing', dim: 'DIM-5', score: 60,
  });
  assert.equal(journal.practiceDomainSummary(after, 'AFTER', txIds).completed, 1);
  assert.equal(journal.practiceDomainSummary(after, 'ASSET', txIds).completed, 1, '两域互不覆盖');
  assert.equal(journal.practiceDomainSummary(after, 'TRANSACTION', txIds).completed, 0);
});

test('重玩成绩进入画像口径：journal 最佳/最近成绩随每轮更新', async () => {
  const journal = await loadJournal();
  const ids = (await import('../academy/practice/practice-scene-catalog.mjs')).practiceSceneIds('TRANSACTION');
  let raw = journal.recordPracticeAttempt(null, {
    domain: 'TRANSACTION', sceneId: 'contract-signing', dim: 'DIM-5', score: 0,
  });
  assert.equal(journal.practiceDomainSummary(raw, 'TRANSACTION', ids).averageBestScore, 0);
  raw = journal.recordPracticeAttempt(raw, {
    domain: 'TRANSACTION', sceneId: 'contract-signing', dim: 'DIM-5', score: 100,
  });
  const summary = journal.practiceDomainSummary(raw, 'TRANSACTION', ids);
  assert.equal(summary.attempts, 2, '重玩两次记两次训练');
  assert.equal(summary.records[0].lastScore, 100, '画像读最近一轮成绩');
  assert.equal(summary.averageBestScore, 100, '重玩 100 分后画像口径不再停在首轮 0%');
  // 画像页取数口径必须来自 journal，而不是只读旧完成标记
  assert.match(profileHtml, /practiceProgress\.averageBestScore/);
  assert.match(profileHtml, /practiceProgress\.completed/);
});

test('画像按当前 domain 的真实场景目录计算完成率，不再写死 18', async () => {
  assert.match(profileHtml, /practice-progress\.mjs/);
  assert.match(profileHtml, /PRACTICE_SCENE_CATALOG/);
  assert.match(profileHtml, /practiceTotal\s*=\s*sceneIds\.length/);
  assert.doesNotMatch(profileHtml, /practiceTotal\s*=\s*18/);
  const catalog = await import('../academy/practice/practice-scene-catalog.mjs');
  const journal = await loadJournal();
  const raw = journal.recordPracticeAttempt(null, {
    domain: 'DECOR', sceneId: 'decor-waterproof', dim: 'DIM-5', score: 75,
  });
  const txIds = catalog.practiceSceneIds('TRANSACTION');
  const decorIds = catalog.practiceSceneIds('DECOR');
  // DECOR 目录 19 条：16 条核心场景 + 3 条家装闭环样板场景（交底确认 / 打压记录 / 整改复核）
  assert.equal(journal.practiceDomainSummary(raw, 'DECOR', decorIds).total, 19);
  assert.equal(journal.practiceDomainSummary(raw, 'DECOR', decorIds).completed, 1);
  assert.equal(journal.practiceDomainSummary(raw, 'TRANSACTION', txIds).completed, 0);
});

test('场景目录与练习页真实 ID/DIM 完全一致，SPECIAL 沿用交易场景', async () => {
  const catalog = await import('../academy/practice/practice-scene-catalog.mjs');
  const between = (start, end) => practiceHtml.slice(practiceHtml.indexOf(start), practiceHtml.indexOf(end));
  const blocks = {
    TRANSACTION: between('var HARD_SCENES = [', 'var DECOR_HARD_SCENES = ['),
    DECOR: between('var DECOR_HARD_SCENES = [', 'var PRACTICE_DOMAINS = ['),
  };
  for (const domain of ['TRANSACTION', 'DECOR']) {
    const rows = catalog.PRACTICE_SCENE_CATALOG[domain];
    for (const [id, dim] of rows) {
      assert.match(blocks[domain], new RegExp(`id: '${id}'`), `${domain}/${id} 不在练习页`);
      const start = blocks[domain].indexOf(`id: '${id}'`);
      const next = blocks[domain].indexOf("id: '", start + 1);
      const sceneBlock = blocks[domain].slice(start, next < 0 ? undefined : next);
      assert.ok(sceneBlock.includes(`scene: '${dim}`) || sceneBlock.includes(`scene: "${dim}`), `${id} 应为 ${dim}`);
    }
    const idsInHtml = [...blocks[domain].matchAll(/\{\s*id: '([^']+)'/g)].map(m => m[1]);
    assert.deepEqual(rows.map(r => r[0]).sort(), idsInHtml.sort());
  }
  assert.equal(catalog.PRACTICE_SCENE_CATALOG.SPECIAL, catalog.PRACTICE_SCENE_CATALOG.TRANSACTION);
  assert.equal(catalog.PRACTICE_SCENE_CATALOG.ASSET, catalog.PRACTICE_SCENE_CATALOG.TRANSACTION);
  assert.equal(catalog.PRACTICE_SCENE_CATALOG.AFTER, catalog.PRACTICE_SCENE_CATALOG.TRANSACTION);
});

test('考试未过回练链接保留 domain、position 和 dim', () => {
  assert.match(examHtml, /practiceRetryHref/);
  assert.match(examHtml, /buildAcademyHref\('\/academy\/practice\/'/);
  assert.match(examHtml, /回这个维度练|回最低维度练/);
  assert.equal(
    buildAcademyHref('/academy/practice/', 'DECOR', 'PM_DECOR', { dim: 'DIM-5' }),
    '/academy/practice/?domain=DECOR&position=PM_DECOR&dim=DIM-5'
  );
});

test('练习次数统一口径：journal attempts + 旧逐次明细 + 旧完成标记兜底 1 次', async () => {
  const progress = await import('../academy/practice/practice-progress.mjs');
  const journalOnly = JSON.stringify({
    version: 1,
    domains: {
      TRANSACTION: {
        'price-haggle': { dim: 'DIM-4', attempts: 2, lastScore: 100, bestScore: 100, lastPracticedAt: '2026-12-19T06:39:51.751Z' },
      },
    },
  });
  // journal-only：只有 journal 也要算 2 次（旧口径会显示 0 次）
  assert.equal(progress.practiceAttemptTotal(journalOnly, {}, {}, 'TRANSACTION'), 2);
  // 旧明细与 journal 属于不同时间段，相加不重复
  assert.equal(progress.practiceAttemptTotal(journalOnly, {}, {
    'decor-waterproof': [{ at: '2026-12-10T00:00:00.000Z', domain: 'TRANSACTION' }],
  }, 'TRANSACTION'), 3);
  // 同场景既有 journal 次数又有旧明细：旧明细仍计
  assert.equal(progress.practiceAttemptTotal(journalOnly, {}, {
    'price-haggle': [{ at: '2026-12-09T00:00:00.000Z', domain: 'TRANSACTION' }],
  }, 'TRANSACTION'), 3);
  // 只有旧完成标记、没有逐次明细：补 1 次，不凭空补造重玩次数
  assert.equal(progress.practiceAttemptTotal(null, { 'price-haggle': { domain: 'TRANSACTION' } }, {}, 'TRANSACTION'), 1);
  // journal 已记录次数的场景不再补 1 次
  assert.equal(progress.practiceAttemptTotal(journalOnly, { 'price-haggle': { domain: 'TRANSACTION' } }, {}, 'TRANSACTION'), 2);
  // 分域隔离：DECOR 的旧键不串到 TRANSACTION
  assert.equal(progress.practiceAttemptTotal(null, {}, {
    'decor-waterproof': [{ at: '2026-12-10T00:00:00.000Z', domain: 'DECOR' }],
  }, 'TRANSACTION'), 0);
  // 关键：无域 decor- 前缀明细按前缀规则归 DECOR，不得硬编码归 TRANSACTION（必须修 1）
  assert.equal(progress.practiceAttemptTotal(null, {}, {
    'decor-waterproof': [{ at: '2026-12-10T00:00:00.000Z' }],
  }, 'DECOR'), 1, '无域 decor- 前缀明细应归 DECOR');
  assert.equal(progress.practiceAttemptTotal(null, {}, {
    'decor-waterproof': [{ at: '2026-12-10T00:00:00.000Z' }],
  }, 'TRANSACTION'), 0, '无域 decor- 前缀明细不得串入 TRANSACTION');
  // 无域 TRANSACTION 前缀场景（非 decor-）归 TRANSACTION
  assert.equal(progress.practiceAttemptTotal(null, {}, {
    'price-haggle': [{ at: '2026-12-10T00:00:00.000Z' }],
  }, 'TRANSACTION'), 1, '无域非 decor- 前缀明细应归 TRANSACTION');
  assert.equal(progress.practiceAttemptTotal(null, {}, {
    'price-haggle': [{ at: '2026-12-10T00:00:00.000Z' }],
  }, 'DECOR'), 0, '无域非 decor- 前缀明细不得串入 DECOR');
  // 无域 decor 明细 + 同场景无域 done 标记：明细计 DECOR，done 不重复补
  assert.equal(progress.practiceAttemptTotal(null, { 'decor-waterproof': {} }, {
    'decor-waterproof': [{ at: '2026-12-10T00:00:00.000Z' }],
  }, 'DECOR'), 1, '明细已计 DECOR，done 不再补 1 次');
  assert.equal(progress.practiceAttemptTotal(null, { 'decor-waterproof': {} }, {
    'decor-waterproof': [{ at: '2026-12-10T00:00:00.000Z' }],
  }, 'TRANSACTION'), 0, '无域 decor 明细+done 不得串 TRANSACTION');
  // 坏数据安全回退
  assert.equal(progress.practiceAttemptTotal('{bad json', '[]', '{bad json', 'TRANSACTION'), 0);

  // 页面接线：画像等级面板与首屏学习记录栏都必须走合并口径
  assert.match(profileHtml, /practiceAttemptTotal/);
  assert.match(profileHtml, /window\.PracticeProgress\.PRACTICE_JOURNAL_KEY/);
  assert.match(academyHtml, /my-record-bar/);
  assert.match(academyHtml, /practiceDomainRecords\(journalRaw, legacyDone, domain\)/);
  assert.match(academyHtml, /journalPracticeCount/);
});
