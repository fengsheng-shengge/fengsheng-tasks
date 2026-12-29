/**
 * 场景卡「相关循证依据」卡片级匹配单测
 *
 * 覆盖：
 *   - evidenceRef 优先 + 按引用顺序 + 去重 + 不足补足
 *   - localStorage 残留 SPECIAL 时的模块回退（不出现 0 条）
 *   - 卡 26 这类「只有 2 条达到阈值」的短结果（不塞无关词条、不返回 0）
 *   - 完全没有命中时回退旧的顺序取前 6
 *   - cardId 命中优先、泛化 alias 不参与计分
 *
 * 运行：node --test tests/kb-evidence-match.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const matcher = require('../lib/evidence/scene-evidence-match.js');

function mkEntry(id, name, extra) {
  extra = extra || {};
  return Object.assign({
    entry_id: id,
    name: name,
    alias: [],
    consumerQ: '',
    stage_tags: ['b1'],
    consumer_tags: ['buyer'],
    module_tags: ['TRANSACTION'],
    entryType: 'PROC'
  }, extra);
}

const BUYER_STAGE = ['b1'];
const BASE_CTX = {
  stageTags: BUYER_STAGE,
  consumer: 'buyer',
  module: 'TRANSACTION',
  expectedModule: 'TRANSACTION',
  evidenceRef: [],
  keyword: '',
  title: '',
  useTitleFallback: false
};

test('evidenceRef 按引用顺序优先，去重后补足到 6 条', () => {
  const pool = [
    mkEntry('E1', '预算怎么定'),
    mkEntry('E2', '学区划片规则'),
    mkEntry('E3', '中介费怎么收'),
    mkEntry('E4', '首付比例'),
    mkEntry('E5', '贷款年限'),
    mkEntry('E6', '税费计算'),
    mkEntry('E7', '交房流程'),
    mkEntry('E8', '户口迁移')
  ];
  const result = matcher.matchCardEvidence(pool, Object.assign({}, BASE_CTX, {
    evidenceRef: ['E5', 'E2', 'E5']
  }));

  assert.deepStrictEqual(result.matches.map((e) => e.entry_id), ['E5', 'E2', 'E1', 'E3', 'E4', 'E6']);
  assert.strictEqual(result.meta.evidenceCount, 2);
  assert.strictEqual(result.meta.legacyFallback, false);
});

test('evidenceRef 可命中候选池外的词条（卡片自带依据优先于 stage 过滤）', () => {
  const pool = [
    mkEntry('E1', '普通词条'),
    mkEntry('REF-DECOR', '跨模块精选依据', { stage_tags: ['d1'], module_tags: ['DECOR'] })
  ];
  const result = matcher.matchCardEvidence(pool, Object.assign({}, BASE_CTX, {
    evidenceRef: ['REF-DECOR']
  }));
  assert.strictEqual(result.matches[0].entry_id, 'REF-DECOR');
});

test('localStorage 残留 SPECIAL 时回退到岗位模块，不出现 0 条', () => {
  const pool = [];
  for (let i = 1; i <= 8; i++) {
    pool.push(mkEntry('B' + i, '购房预算超支方案' + i));
  }
  const result = matcher.matchCardEvidence(pool, Object.assign({}, BASE_CTX, {
    module: 'SPECIAL',
    expectedModule: 'TRANSACTION',
    keyword: '购房预算超支了怎么办'
  }));

  assert.ok(result.matches.length > 0, 'SPECIAL 残留不得返回 0 条');
  assert.strictEqual(result.meta.moduleUsed, 'TRANSACTION');
  assert.strictEqual(result.meta.moduleFallback, true);
});

test('卡 26 场景：只有 2 条达到阈值时返回 2 条，不塞无关词条', () => {
  const pool = [
    mkEntry('MED-1', '买房要不要找中介', {
      alias: ['找中介', '中介费'], consumerQ: '要不要找中介帮您算笔账'
    }),
    mkEntry('MED-2', '买房一定要中介吗可以自己谈吗', {
      alias: ['自己谈', '不通过中介'], consumerQ: '自己能谈吗'
    }),
    mkEntry('X-1', '装修预算怎么分配'),
    mkEntry('X-2', '房贷利率怎么算'),
    mkEntry('X-3', '物业费怎么交'),
    mkEntry('X-4', '过户需要哪些材料'),
    mkEntry('X-5', '学区房怎么查'),
    mkEntry('X-6', '新房开盘流程')
  ];
  const result = matcher.matchCardEvidence(pool, Object.assign({}, BASE_CTX, {
    keyword: '要不要找中介？自己能谈吗？给您算笔账'
  }));

  assert.strictEqual(result.matches.length, 2);
  assert.deepStrictEqual(result.matches.map((e) => e.entry_id).sort(), ['MED-1', 'MED-2']);
  assert.strictEqual(result.meta.qualifiedCount, 2);
  assert.strictEqual(result.meta.legacyFallback, false);
});

test('完全没有达到阈值的词条时回退旧逻辑，顺序取前 6', () => {
  const pool = [];
  for (let i = 1; i <= 8; i++) {
    pool.push(mkEntry('OLD-' + i, '火星基地建设' + i));
  }
  const result = matcher.matchCardEvidence(pool, Object.assign({}, BASE_CTX, {
    keyword: '海王星轨道',
    useTitleFallback: false
  }));

  assert.deepStrictEqual(
    result.matches.map((e) => e.entry_id),
    ['OLD-1', 'OLD-2', 'OLD-3', 'OLD-4', 'OLD-5', 'OLD-6']
  );
  assert.strictEqual(result.meta.legacyFallback, true);
});

test('cardId 显式命中时优先于文本高分', () => {
  const pool = [
    mkEntry('TEXT-1', '购房预算超支怎么办'),
    mkEntry('CARD-1', '普通条目', { cardId: 'SC-TEST-01' })
  ];
  const result = matcher.matchCardEvidence(pool, Object.assign({}, BASE_CTX, {
    cardId: 'SC-TEST-01',
    keyword: '购房预算超支'
  }));

  assert.strictEqual(result.matches[0].entry_id, 'CARD-1');
});

test('泛化 alias（自己买房）不参与计分，避免跑到担保类词条', () => {
  const tokens = matcher.tokenize('自己买房');
  const genericAliasEntry = mkEntry('G-1', '担保人责任', { alias: ['自己买房'] });
  const nameHitEntry = mkEntry('G-2', '自己买房预算超支怎么办', { consumerQ: '自己买房预算超支' });

  assert.strictEqual(matcher.scoreEntry(genericAliasEntry, tokens, BASE_CTX), 0);
  assert.ok(matcher.scoreEntry(nameHitEntry, tokens, BASE_CTX) > 0);
});

test('非 BROKER 无关键词时保持旧逻辑顺序', () => {
  const pool = [];
  for (let i = 1; i <= 7; i++) {
    pool.push(mkEntry('L-' + i, '租赁带看流程' + i, { consumer_tags: ['renter'] }));
  }
  const result = matcher.matchCardEvidence(pool, Object.assign({}, BASE_CTX, {
    consumer: 'renter',
    keyword: '',
    useTitleFallback: false
  }));

  assert.deepStrictEqual(
    result.matches.map((e) => e.entry_id),
    ['L-1', 'L-2', 'L-3', 'L-4', 'L-5', 'L-6']
  );
  assert.strictEqual(result.meta.query, '');
});
