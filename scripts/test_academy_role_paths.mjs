import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

import {
  ACADEMY_DOMAINS,
  EXAM_BANK_DOMAINS,
  SHARED_DIMENSION_DOMAINS,
  SHARED_DIMENSION_PREFIX,
  buildAcademyHref,
  buildRolePaths,
  buildPracticeRecommendations,
  buildNextLearningAction,
  buildSharedDomainCards,
  buildSharedDomainNextAction,
  isSharedDimensionDomain,
  sceneDim,
  positionKey,
} from '../academy/role-paths.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const authority = JSON.parse(readFileSync(resolve(root, 'data/v3/dimensions_multi.json'), 'utf8'));
const dataset = JSON.parse(readFileSync(resolve(root, 'data/academy-v1.4.2.json'), 'utf8'));
const require = createRequire(import.meta.url);

function syntheticAuthority(positions, domain = 'ASSET') {
  return {
    domains: {
      [domain]: {
        domain_name: '测试领域',
        positions,
      },
    },
  };
}

function position(id, dimensions) {
  return {
    position_id: id,
    position_name: id,
    dimensions: dimensions.map(([dim, weight]) => ({
      dim_id: String(dim).replace(/^DIM-/, ''),
      weight,
    })),
  };
}
const practiceHtml = readFileSync(resolve(root, 'academy/practice/index.html'), 'utf8');
const indexHtml = readFileSync(resolve(root, 'academy/index.html'), 'utf8');
const courseHtml = readFileSync(resolve(root, 'academy/core-courses/index.html'), 'utf8');
const examHtml = readFileSync(resolve(root, 'academy/exam/index.html'), 'utf8');

const scenes = [
  { id: 'acquisition', domain: 'TRANSACTION', dim: 'DIM-1' },
  { id: 'negotiation', domain: 'TRANSACTION', dim: 'DIM-4' },
  { id: 'decor-design', domain: 'DECOR', dim: 'DIM-3' },
  { id: 'decor-handoff', domain: 'DECOR', dim: 'DIM-6' },
];

test('权威配置：5 个领域共 15 个领域岗位组合，权重完整且和为 1', () => {
  const expected = {
    TRANSACTION: ['BROKER', 'NEW_HOME', 'LEASE'],
    ASSET: ['PM', 'LANDLORD'],
    DECOR: ['DESIGNER', 'PM_DECOR', 'CRAFTSMAN', 'FOREMAN', 'QA_INSPECTOR'],
    AFTER: ['REPAIR', 'CLEANER'],
    SPECIAL: ['ELDER', 'TRAVEL', 'COMMERCIAL'],
  };
  const paths = buildRolePaths(authority);
  assert.equal(paths.length, 15);
  assert.deepEqual(Object.fromEntries(Object.entries(expected).map(([domain, ids]) => [
    domain,
    paths.filter((p) => p.domain === domain).map((p) => p.position_id),
  ])), expected);

  const uniqueKeys = new Set(paths.map((p) => positionKey(p.domain, p.position_id)));
  assert.equal(uniqueKeys.size, 15, '跨领域复用岗位 ID 时必须用 domain:position 唯一键');
  paths.forEach((p) => {
    assert.equal(p.dimensions.length, 7, p.key);
    assert.ok(Math.abs(p.dimensions.reduce((sum, d) => sum + d.weight, 0) - 1) < 1e-9, p.key);
    assert.deepEqual(p.topDims, p.dimensions.slice(0, 3).map((d) => d.dim), p.key);
    assert.ok(p.courseHref.includes(`domain=${p.domain}`), p.key);
    assert.ok(p.courseHref.includes(`position=${p.position_id}`), p.key);
    assert.ok(p.practiceHref.includes(`domain=${p.domain}`), p.key);
    assert.ok(p.examHref.includes(`domain=${p.domain}`), p.key);
    assert.ok(p.examHref.includes(`position=${p.position_id}`), p.key);
    assert.equal(p.hasLocalExamBank, p.domain === 'TRANSACTION' || p.domain === 'DECOR');
    assert.equal(p.hasLocalPractice, p.domain === 'TRANSACTION' || p.domain === 'DECOR');
  });
});

test('positionKey 使用领域命名空间，避免跨领域同名岗位冲突', () => {
  assert.equal(positionKey('TRANSACTION', 'LEASE'), 'TRANSACTION:LEASE');
  assert.equal(positionKey('ASSET', 'LEASE'), 'ASSET:LEASE');
  assert.notEqual(positionKey('TRANSACTION', 'LEASE'), positionKey('ASSET', 'LEASE'));
});

test('buildAcademyHref 按需保留和省略上下文参数，并编码特殊字符', () => {
  assert.equal(buildAcademyHref('/academy/practice/', 'AFTER', 'REPAIR'), '/academy/practice/?domain=AFTER&position=REPAIR');
  assert.equal(buildAcademyHref('/academy/exam/', 'SPECIAL'), '/academy/exam/?domain=SPECIAL');
  assert.equal(buildAcademyHref('/academy/'), '/academy/');
  assert.equal(buildAcademyHref('/academy/', 'A&B', 'P 1'), '/academy/?domain=A%26B&position=P+1');
  const preserving = buildAcademyHref('/academy/core-courses/learn/?id=8&chapter=2&domain=OLD', 'DECOR', 'DESIGNER');
  assert.match(preserving, /[?&]id=8/);
  assert.match(preserving, /[?&]chapter=2/);
  assert.match(preserving, /[?&]domain=DECOR/);
  assert.doesNotMatch(preserving, /domain=OLD/);
  assert.match(preserving, /[?&]position=DESIGNER/);
});

test('领域常量覆盖五个学院领域，考核题库映射明确区分本地与通用回退', () => {
  assert.deepEqual(ACADEMY_DOMAINS.map((d) => d.id), ['TRANSACTION', 'ASSET', 'DECOR', 'AFTER', 'SPECIAL']);
  assert.deepEqual(EXAM_BANK_DOMAINS, {
    TRANSACTION: 'TRANSACTION',
    ASSET: 'TRANSACTION',
    DECOR: 'DECOR',
    AFTER: 'TRANSACTION',
    SPECIAL: 'TRANSACTION',
  });
});

test('buildRolePaths 排序、TOP3、名称缺省值和链接均来自岗位配置', () => {
  const input = syntheticAuthority([
    position('LEASE', [['DIM-2', 0.2], ['DIM-1', 0.4], ['DIM-3', 0.4], ['DIM-4', 0]]),
  ]);
  input.domains.ASSET.domain_name = '资产运营测试';
  input.domains.ASSET.positions[0].dimensions[1].dim_name = '获客测试名';
  const [role] = buildRolePaths(input);

  assert.equal(role.key, 'ASSET:LEASE');
  assert.equal(role.domainName, '资产运营测试');
  assert.deepEqual(role.dimensions.map((d) => d.dim), ['DIM-1', 'DIM-3', 'DIM-2', 'DIM-4']);
  assert.deepEqual(role.topDims, ['DIM-1', 'DIM-3', 'DIM-2']);
  assert.equal(role.names['DIM-1'], '获客测试名');
  assert.equal(role.names['DIM-3'], 'DIM-3', '缺少名称时使用维度编码');
  assert.equal(role.weights['DIM-4'], 0);
  assert.equal(role.examBankDomain, 'TRANSACTION');
  assert.equal(role.hasLocalExamBank, false);
  assert.equal(role.hasLocalPractice, false);
  assert.equal(role.courseHref, '/academy/core-courses/?domain=ASSET&position=LEASE');
  assert.equal(role.practiceHref, '/academy/practice/?domain=ASSET&position=LEASE');
  assert.equal(role.examHref, '/academy/exam/?domain=ASSET&position=LEASE');
});

test('buildRolePaths 跳过未配置领域和非数组岗位，缺少 domains 时明确报错', () => {
  const input = {
    domains: {
      ASSET: { positions: null },
      DECOR: {},
      AFTER: { positions: [position('REPAIR', [['DIM-1', 1]])] },
    },
  };
  const paths = buildRolePaths(input);
  assert.equal(paths.length, 1);
  assert.equal(paths[0].key, 'AFTER:REPAIR');
  assert.throws(() => buildRolePaths(null), /缺少岗位权威配置 domains/);
  assert.throws(() => buildRolePaths({}), /缺少岗位权威配置 domains/);
});

test('sceneDim 优先校验直接 dim，并只接受场景开头的 DIM-1~7', () => {
  assert.equal(sceneDim({ dim: 'DIM-7', scene: 'DIM-1 不应被读取' }), 'DIM-7');
  assert.equal(sceneDim({ dim: 'DIM-9', scene: 'DIM-2 回退解析' }), 'DIM-2');
  assert.equal(sceneDim({ dim: 'SOFT-1', scene: 'SOFT-1 共情' }), '');
  assert.equal(sceneDim({ scene: '前置说明 DIM-3 全案设计' }), '');
  assert.equal(sceneDim({ scene: 'DIM-3全案设计' }), '', '编号后缺少边界时不做宽松猜测');
  assert.equal(sceneDim(null), '');
  assert.equal(sceneDim(undefined), '');
});

test('练习推荐：同领域同维度优先，不足时明确缺口，不跨领域凑数', () => {
  const designer = buildRolePaths(authority).find((p) => p.key === 'DECOR:DESIGNER');
  const recs = buildPracticeRecommendations(designer, scenes, 3);
  assert.deepEqual(recs.items.map((s) => s.id), ['decor-design', 'decor-handoff']);
  assert.ok(recs.missingDims.includes('DIM-2'));
  assert.ok(recs.missingDims.includes('DIM-5'));
  assert.equal(recs.items.some((s) => s.id === 'acquisition'), false);

  const broker = buildRolePaths(authority).find((p) => p.key === 'TRANSACTION:BROKER');
  const brokerRecs = buildPracticeRecommendations(broker, scenes, 3);
  assert.deepEqual(brokerRecs.items.map((s) => s.id), ['negotiation', 'acquisition']);
  assert.equal(brokerRecs.matchedDimensions.has('DIM-4'), true);
  assert.equal(brokerRecs.matchedDimensions.has('DIM-1'), true);
  assert.equal(brokerRecs.missingDims.includes('DIM-2'), true);

  // 缺口统计也必须排除其他领域场景，不能因跨领域数据而误报“已覆盖”。
  const assetRole = {
    domain: 'ASSET',
    weights: { 'DIM-2': 0.4, 'DIM-5': 0.6 },
    dimensions: [{ dim: 'DIM-2', weight: 0.4 }, { dim: 'DIM-5', weight: 0.6 }],
  };
  const assetRecs = buildPracticeRecommendations(assetRole, [
    { id: 'transaction-need', domain: 'TRANSACTION', dim: 'DIM-2' },
    { id: 'transaction-fulfil', domain: 'TRANSACTION', dim: 'DIM-5' },
  ]);
  assert.equal(assetRecs.items.length, 0);
  assert.deepEqual(assetRecs.missingDims.sort(), ['DIM-2', 'DIM-5']);

  // 无 domain 的历史通用场景可推荐用于临时练习，但不算 ASSET 本地覆盖。
  const fallbackRecs = buildPracticeRecommendations(assetRole, [
    { id: 'generic-need', dim: 'DIM-2' },
    { id: 'generic-fulfil', dim: 'DIM-5' },
  ]);
  assert.equal(fallbackRecs.items.length, 2);
  assert.equal(fallbackRecs.usingGenericFallback, true);
  assert.deepEqual(fallbackRecs.missingDims.sort(), ['DIM-2', 'DIM-5']);
});

test('练习推荐：同权重保持原始顺序，每维最多 2 个，limit 在截断前完成限额', () => {
  const role = {
    domain: 'TRANSACTION',
    weights: { 'DIM-1': 0.5, 'DIM-2': 0.5 },
    dimensions: [{ dim: 'DIM-1', weight: 0.5 }, { dim: 'DIM-2', weight: 0.5 }],
  };
  const input = [
    { id: 'dim1-first', domain: 'TRANSACTION', dim: 'DIM-1' },
    { id: 'dim2-first', domain: 'TRANSACTION', dim: 'DIM-2' },
    { id: 'dim1-second', domain: 'TRANSACTION', dim: 'DIM-1' },
    { id: 'dim1-third', domain: 'TRANSACTION', dim: 'DIM-1' },
    { id: 'dim2-second', domain: 'TRANSACTION', dim: 'DIM-2' },
  ];

  assert.deepEqual(buildPracticeRecommendations(role, input, 10).items.map((s) => s.id), [
    'dim1-first', 'dim2-first', 'dim1-second', 'dim2-second',
  ]);
  assert.deepEqual(buildPracticeRecommendations(role, input, 3).items.map((s) => s.id), [
    'dim1-first', 'dim2-first', 'dim1-second',
  ]);
  assert.deepEqual(buildPracticeRecommendations(role, input, 0).items, []);
  assert.deepEqual(buildPracticeRecommendations(role, input, -1).items, []);
});

test('练习推荐：无角色、空场景和未知维度安全返回空结果，不修改输入', () => {
  const empty = buildPracticeRecommendations(null, scenes);
  assert.deepEqual(empty.items, []);
  assert.deepEqual(empty.missingDims, []);
  assert.equal(empty.matchedDimensions.size, 0);
  assert.equal(empty.usingGenericFallback, false);

  const role = {
    domain: 'DECOR',
    weights: { 'DIM-3': 1 },
    dimensions: [{ dim: 'DIM-3', weight: 1 }],
  };
  const input = [
    { id: 'soft', domain: 'DECOR', scene: 'SOFT-1 共情' },
    { id: 'other-dim', domain: 'DECOR', dim: 'DIM-9' },
    { id: 'wrong-domain', domain: 'TRANSACTION', dim: 'DIM-3' },
  ];
  const snapshot = structuredClone(input);
  const recs = buildPracticeRecommendations(role, input);
  assert.deepEqual(recs.items, []);
  assert.deepEqual(recs.missingDims, ['DIM-3']);
  assert.equal(recs.usingGenericFallback, false);
  assert.deepEqual(input, snapshot, '推荐排序和附加字段不得修改原场景');

  const noScenes = buildPracticeRecommendations(role, []);
  assert.deepEqual(noScenes.items, []);
  assert.deepEqual(noScenes.missingDims, ['DIM-3']);
});

test('练习推荐：同一维度和权重下，本领域场景排在无领域通用场景之前', () => {
  const role = {
    domain: 'ASSET',
    weights: { 'DIM-2': 1 },
    dimensions: [{ dim: 'DIM-2', weight: 1 }],
  };
  const input = [
    { id: 'generic-first', dim: 'DIM-2' },
    { id: 'local-second', domain: 'ASSET', dim: 'DIM-2' },
  ];
  const recs = buildPracticeRecommendations(role, input, 1);
  assert.deepEqual(recs.items.map((s) => s.id), ['local-second']);
  assert.equal(recs.usingGenericFallback, false, '已有本领域场景时不显示纯通用回退提示');

  const weighted = buildPracticeRecommendations({
    domain: 'ASSET',
    weights: { 'DIM-1': 0.6, 'DIM-2': 0.4 },
    dimensions: [{ dim: 'DIM-1', weight: 0.6 }, { dim: 'DIM-2', weight: 0.4 }],
  }, [
    { id: 'generic-high-weight', dim: 'DIM-1' },
    { id: 'local-low-weight', domain: 'ASSET', dim: 'DIM-2' },
  ], 2);
  assert.deepEqual(weighted.items.map((s) => s.id), ['generic-high-weight', 'local-low-weight'], '权重优先于领域来源');
});

test('场景维度解析只接受 DIM-1~7，不把 SOFT 或其他编号误当硬技能', () => {
  assert.equal(sceneDim({ scene: 'DIM-3 全案设计' }), 'DIM-3');
  assert.equal(sceneDim({ scene: 'DIM-4 带看谈判' }), 'DIM-4');
  assert.equal(sceneDim({ scene: 'SOFT-1 共情能力' }), '');
  assert.equal(sceneDim({ scene: 'DIM-8 不存在' }), '');
});

test('方案 C 下一步：空记录先测评，进行中课程可直接继续对应章节', () => {
  const role = buildRolePaths(authority).find((p) => p.domain === 'DECOR' && p.position_id === 'DESIGNER');
  const empty = buildNextLearningAction({ domain: 'DECOR', role, summary: {
    courses: { byDim: {} }, practice: { count: 0 }, examDims: [], hardExamDims: []
  }, care: null });
  assert.equal(empty.kind, 'test');
  assert.match(empty.href, /^\/care-test\/\?domain=DECOR&position=DESIGNER/);

  const continuing = buildNextLearningAction({ domain: 'DECOR', role, care: { total: 70 }, summary: {
    courses: { byDim: { 'DIM-3': { completed: false, chaptersDone: 2, totalChapters: 5 } } },
    practice: { count: 0 }, examDims: [], hardExamDims: []
  } });
  assert.equal(continuing.kind, 'course');
  assert.equal(continuing.dim, 'DIM-3');
  assert.match(continuing.href, /id=3/);
  assert.match(continuing.href, /dim=DIM-3/);
  assert.match(continuing.href, /chapter=2/);
  assert.match(continuing.href, /position=DESIGNER/);
  assert.equal(continuing.cta, '继续第 3 章');
});

test('方案 C 下一步：已学优先练岗位 TOP 维度，已练未考则优先考核', () => {
  const role = buildRolePaths(authority).find((p) => p.domain === 'DECOR' && p.position_id === 'DESIGNER');
  const learned = buildNextLearningAction({ domain: 'DECOR', role, care: { total: 70 }, summary: {
    courses: { byDim: { 'DIM-3': { completed: true, chaptersDone: 5, totalChapters: 5 } } },
    practice: { count: 0, sceneIds: [] }, examDims: [], hardExamDims: []
  } });
  assert.equal(learned.kind, 'practice');
  assert.match(learned.href, /^\/academy\/practice\/\?domain=DECOR&position=DESIGNER&dim=DIM-/);

  const practiced = buildNextLearningAction({ domain: 'DECOR', role, care: { total: 70 }, summary: {
    courses: { byDim: {} }, practice: { count: 1, sceneIds: ['decor-quote-expensive'] },
    examDims: [], hardExamDims: []
  } });
  assert.equal(practiced.kind, 'exam');
  assert.match(practiced.href, /^\/academy\/exam\/\?domain=DECOR&position=DESIGNER&dim=DIM-/);

  const weak = buildNextLearningAction({ domain: 'DECOR', role, care: { dim_scores: {} },
    hardScores: { 'DIM-3': 61 }, summary: {
      courses: { byDim: {} }, practice: { count: 1, sceneIds: ['decor-quote-expensive'] },
      examDims: ['DIM-3'], hardExamDims: ['DIM-3']
    } });
  assert.equal(weak.kind, 'review');
  assert.equal(weak.dim, 'DIM-3');
});

const OLD_DIM_NAME = /需求洞察|交易履约|专业方案|带看谈判|获客触达|售后复购|数字化协同/;
const SHARED_REPS = [
  { domain: 'DECOR', positionId: 'DESIGNER', prefix: 'CRF', focus: '需求转译', learnRole: 'DESIGNER' },
  { domain: 'AFTER', positionId: 'REPAIR', prefix: 'AFT', focus: '诊断与手艺' },
  { domain: 'SPECIAL', positionId: 'ELDER', prefix: 'SPC', focus: '对象评估' },
];

function sharedRole(rep) {
  return buildRolePaths(authority).find((p) => p.domain === rep.domain && p.position_id === rep.positionId);
}

function assertNoLegacyDim(actual, label) {
  assert.doesNotMatch(String(actual), /DIM-\d/, `${label} 不得出现 DIM 编码`);
  assert.doesNotMatch(String(actual), OLD_DIM_NAME, `${label} 不得出现旧七维名`);
  assert.doesNotMatch(String(actual), /[?&]dim=/, `${label} 链接不得带 dim 参数`);
}

test('共享域常量：DECOR/AFTER/SPECIAL 显式降级，DIM 域不受影响', () => {
  assert.deepEqual(SHARED_DIMENSION_DOMAINS, ['DECOR', 'AFTER', 'SPECIAL']);
  assert.deepEqual(SHARED_DIMENSION_PREFIX, { DECOR: 'CRF', AFTER: 'AFT', SPECIAL: 'SPC' });
  SHARED_DIMENSION_DOMAINS.forEach((domain) => assert.equal(isSharedDimensionDomain(domain), true));
  ['TRANSACTION', 'ASSET'].forEach((domain) => assert.equal(isSharedDimensionDomain(domain), false));
  assert.equal(isSharedDimensionDomain('after'), true);
  assert.equal(isSharedDimensionDomain(''), false);
});

test('共享域三张卡：只写域级共享内容，不带 dim，保留 domain/position/learnRole', () => {
  for (const rep of SHARED_REPS) {
    const role = sharedRole(rep);
    assert.ok(role, rep.domain + ' 代表岗位应存在');
    const cards = buildSharedDomainCards({
      domain: rep.domain, positionId: role.position_id, learnRole: rep.learnRole, practiceCount: 2,
    });
    assert.deepEqual(cards.map((c) => c.kind), ['course', 'practice', 'exam'], rep.domain);
    assert.deepEqual(cards.map((c) => c.title), ['本领域共享核心课', '本领域共享练习', '本领域岗位综合卷']);
    assert.deepEqual(cards.map((c) => c.tag), ['本领域共享核心课', '本领域共享练习', '本领域岗位综合卷']);
    cards.forEach((card) => {
      assertNoLegacyDim([card.tag, card.title, card.description, card.meta, card.cta].join(' '), rep.domain + ' 卡片文案');
      assert.match(card.description, new RegExp(`暂未按 ${rep.prefix} 新维度拆分，内容为本领域共享`));
      assert.match(card.href, new RegExp(`[?&]domain=${rep.domain}`));
      assert.match(card.href, new RegExp(`[?&]position=${role.position_id}`));
      assertNoLegacyDim(card.href, rep.domain + ' 卡片链接');
    });
    if (rep.learnRole) {
      cards.forEach((card) => assert.match(card.href, new RegExp(`learnRole=${rep.learnRole}`)));
    }
    assert.equal(cards[1].meta, '当前领域已练 2 个场景');
  }
});

test('共享域下一步：旧七维分数不当短板，有记录继续，无记录从岗位重点维度开始', () => {
  for (const rep of SHARED_REPS) {
    const role = sharedRole(rep);
    const base = { domain: rep.domain, role, focusDimName: rep.focus, learnRole: rep.learnRole };

    const start = buildSharedDomainNextAction({
      ...base,
      summary: { courses: { byDim: {} }, practice: { count: 0 }, examDims: [] },
      // 即使本地有旧七维测评分数，共享域也不把它当新维度短板。
      care: { dim_scores: { 需求洞察: 40, 交易履约: 35 } },
      hardScores: { 'DIM-2': 40, 'DIM-5': 35 },
    });
    assert.equal(start.kind, 'course');
    assert.equal(start.title, `从岗位重点维度『${rep.focus}』开始`);
    assert.match(start.description, new RegExp(`暂未按 ${rep.prefix} 新维度拆分，内容为本领域共享`));
    assertNoLegacyDim([start.title, start.description, start.cta].join(' '), rep.domain + ' 起手下一步');
    assertNoLegacyDim(start.href, rep.domain + ' 起手链接');
    assert.match(start.href, /\/academy\/core-courses\//);
    assert.match(start.href, new RegExp(`[?&]domain=${rep.domain}`));

    const continuing = buildSharedDomainNextAction({
      ...base,
      summary: {
        courses: { byDim: { 'DIM-3': { completed: false, chaptersDone: 2, totalChapters: 5 } } },
        practice: { count: 0 }, examDims: [],
      },
    });
    assert.equal(continuing.kind, 'course');
    assert.equal(continuing.title, '继续学习本领域共享核心课');
    assert.match(continuing.href, /id=3/);
    assert.match(continuing.href, /chapter=2/);
    assertNoLegacyDim([continuing.title, continuing.description, continuing.href].join(' '), rep.domain + ' 续学');

    const practiceNext = buildSharedDomainNextAction({
      ...base,
      summary: {
        courses: { byDim: { 'DIM-3': { completed: true, chaptersDone: 5, totalChapters: 5 } } },
        practice: { count: 0 }, examDims: [],
      },
    });
    assert.equal(practiceNext.kind, 'practice');
    assertNoLegacyDim([practiceNext.title, practiceNext.description, practiceNext.href].join(' '), rep.domain + ' 练习');

    const examNext = buildSharedDomainNextAction({
      ...base,
      summary: { courses: { byDim: {} }, practice: { count: 1, sceneIds: ['x'] }, examDims: [] },
    });
    assert.equal(examNext.kind, 'exam');
    assert.match(examNext.href, /\/academy\/exam\//);
    assertNoLegacyDim([examNext.title, examNext.description, examNext.href].join(' '), rep.domain + ' 考核');

    const profileNext = buildSharedDomainNextAction({
      ...base,
      summary: { courses: { byDim: {} }, practice: { count: 1 }, examDims: ['DIM-3'] },
    });
    assert.equal(profileNext.kind, 'profile');
    assert.match(profileNext.description, /旧七维口径展示，v1\.4\.2 新维度画像待迁移/);
    assertNoLegacyDim([profileNext.title, profileNext.description, profileNext.href].join(' '), rep.domain + ' 画像');
  }

  // 无 v1.4.2 维度名时降级为不带维度名的起手文案，仍不得回退到 DIM 编码。
  const fallback = buildSharedDomainNextAction({
    domain: 'AFTER', role: sharedRole(SHARED_REPS[1]), summary: { courses: { byDim: {} }, practice: { count: 0 }, examDims: [] },
  });
  assert.equal(fallback.title, '从岗位重点维度开始');
  assertNoLegacyDim([fallback.title, fallback.description, fallback.href].join(' '), '无维度名兜底');
});

test('维度域不降级：TRANSACTION/ASSET 保留 DIM 编码、与新维度同码同名', () => {
  const dimNames = new Map(
    dataset.dimensionSets.find((s) => s.prefix === 'DIM').dimensions.map((d) => [d.code, d.name]),
  );
  for (const key of ['TRANSACTION:BROKER', 'ASSET:PM']) {
    const role = buildRolePaths(authority).find((p) => p.key === key);
    assert.equal(isSharedDimensionDomain(role.domain), false);
    role.dimensions.forEach((dim) => assert.equal(dim.name, dimNames.get(dim.dim), `${key} ${dim.dim} 名称应与 v1.4.2 一致`));
    const weak = buildNextLearningAction({
      domain: role.domain, role, care: { dim_scores: {} }, hardScores: { 'DIM-5': 60 },
      summary: { courses: { byDim: {} }, practice: { count: 1 }, examDims: ['DIM-5'] },
    });
    assert.equal(weak.kind, 'review', key + ' 实测短板逻辑保持');
    assert.match(weak.title, /DIM-5/);
    assert.match(weak.href, /dim=DIM-5/);
  }
});

test('学院首页采用方案 C：首屏继续学习与推荐卡，不再重复长篇六步说明', () => {
  assert.match(indexHtml, /id="academy-next-action"/);
  assert.match(indexHtml, /id="academy-recommendation-grid"/);
  assert.doesNotMatch(indexHtml, /id="timeline"/);
  assert.match(indexHtml, /我的学习记录|学习记录/);
});

function bootRoleEntry(url, t, options = {}) {
  const ids = ['academy-next-action', 'academy-role-buttons', 'academy-role-name', 'academy-role-hint',
    'academy-role-tops', 'academy-role-actions', 'academy-role-coverage', 'academy-role-course-link',
    'next-action-title', 'academy-next-description', 'academy-next-cta', 'academy-next-kicker',
    'academy-recommendation-grid', 'mode-learn', 'mode-practice', 'mode-exam'];
  const moduleDom = new JSDOM('<!doctype html><body>' + ids.map((id) => `<div id="${id}"></div>`).join('') + '</body>', {
    url, runScripts: 'outside-only', pretendToBeVisual: true
  });
  t.after(() => moduleDom.window.close());
  const mw = moduleDom.window;
  mw.LearningRecords = require('../academy/learning-records.js');
  mw.ExamResultsStore = require('../academy/exam-results.js');
  if (options.decorCatalog !== false) {
    mw.DecorCatalog = require('../academy/decor-catalog.js');
    mw.DecorLearning = require('../academy/decor-learning.js');
  }
  mw.fetch = async (input) => ({
    ok: true,
    json: async () => (String(input).includes('academy-v1.4.2')
      ? (options.dataset === undefined ? dataset : options.dataset)
      : authority),
  });
  Object.entries(options.storage || {}).forEach(([key, value]) => mw.localStorage.setItem(key, value));
  const modules = new Map();
  for (const file of ['role-learning.mjs', 'role-paths.mjs']) {
    const source = readFileSync(resolve(root, 'academy', file), 'utf8')
      .replace(/^import[\s\S]*?from\s*'[^']+';\s*$/gm, '')
      .replace(/^export\s+/gm, '');
    const module = { exports: {} };
    const exportNames = file === 'role-learning.mjs'
      ? ['normalizePositionId', 'resolvePositionId', 'topWeightDims', 'rankCourses', 'buildAcademyHref', 'readPositionStorage']
      : ['ACADEMY_DOMAINS', 'EXAM_BANK_DOMAINS', 'SHARED_DIMENSION_DOMAINS', 'SHARED_DIMENSION_PREFIX',
        'positionKey', 'buildAcademyHref', 'buildRolePaths', 'buildNextLearningAction', 'courseIdForDim',
        'isSharedDimensionDomain', 'buildSharedDomainCards', 'buildSharedDomainNextAction'];
    const fn = new Function('window', 'globalThis', 'URLSearchParams', 'buildSharedAcademyHref', source + '\nreturn { ' + exportNames.join(', ') + ' };');
    const sharedHref = file === 'role-paths.mjs' ? modules.get('role-learning.mjs').buildAcademyHref : undefined;
    Object.assign(module.exports, fn(mw, mw, mw.URLSearchParams, sharedHref));
    modules.set(file, module.exports);
  }
  const modelExports = ['getDimensionSet', 'getDomainPositions', 'getPosition', 'positionDimensionCards',
    'caveatText', 'legacyDecorLearnRoleCode', 'legacyPositionCode'];
  const modelSource = readFileSync(resolve(root, 'academy/dimension-model.mjs'), 'utf8').replace(/^export\s+/gm, '');
  const modelFn = new Function(modelSource + '\nreturn { ' + modelExports.join(', ') + ' };');
  const entry = readFileSync(resolve(root, 'academy/role-entry.mjs'), 'utf8')
    .replace(/^import[\s\S]*?from\s*'\/academy\/role-learning\.mjs';/m, `const { resolvePositionId, buildAcademyHref, readPositionStorage } = window.__learning;`)
    .replace(/^import[\s\S]*?from\s*'\/academy\/role-paths\.mjs';/m, `const { buildRolePaths, buildNextLearningAction, courseIdForDim, isSharedDimensionDomain, buildSharedDomainCards, buildSharedDomainNextAction } = window.__paths;`)
    .replace(/^import[\s\S]*?from\s*'\/academy\/dimension-model\.mjs';/m, `const { getPosition, positionDimensionCards, legacyPositionCode, legacyDecorLearnRoleCode } = window.__model;`);
  mw.__learning = modules.get('role-learning.mjs');
  mw.__paths = modules.get('role-paths.mjs');
  mw.__model = modelFn();
  mw.eval(entry);
  return new Promise((resolve) => setTimeout(() => resolve(moduleDom), 0));
}

test('家装首页真实加载九类学习路径，下一步与推荐使用岗位任务课，切换岗位同步上下文', async (t) => {
  const moduleDom = await bootRoleEntry('https://fengsheng.tech/academy/?domain=DECOR&position=DESIGNER', t);
  const mw = moduleDom.window;

  assert.equal(mw.document.getElementById('academy-role-name').textContent, '室内设计师');
  assert.match(mw.document.getElementById('next-action-title').textContent, /量房|户型/);
  assert.match(mw.document.getElementById('academy-next-cta').getAttribute('href'), /course=decor-designer/);
  assert.match(mw.location.search, /learnRole=DESIGNER/);
  assert.equal(mw.document.querySelectorAll('.learning-card').length, 3);
  assert.equal(mw.document.querySelectorAll('[data-decor-learn-role]').length, 9);
  assert.equal(mw.document.querySelector('[data-decor-learn-role="DESIGNER"]').getAttribute('aria-pressed'), 'true');
  mw.document.querySelector('[data-decor-learn-role="QA_INSPECTOR"]').click();
  assert.equal(mw.document.getElementById('academy-role-name').textContent, '装修质检监理');
  assert.match(mw.location.search, /learnRole=QA_INSPECTOR/);
  assert.match(mw.document.getElementById('academy-next-cta').getAttribute('href'), /learnRole=QA_INSPECTOR/);
  // 质检监理不再半映射到 PM_DECOR，统一使用目录 roleId QA_INSPECTOR。
  assert.match(mw.document.getElementById('academy-next-cta').getAttribute('href'), /position=QA_INSPECTOR/);
  assert.match(mw.document.querySelector('[data-learning-kind="practice"]').getAttribute('href'), /position=QA_INSPECTOR/);
  assert.match(mw.document.querySelector('[data-learning-kind="exam"]').textContent, /通用家装考核/);
});

test('后市场首页：共享域卡片与下一步不出现 DIM 编码或旧七维名', async (t) => {
  const dom = await bootRoleEntry('https://fengsheng.tech/academy/?domain=AFTER&position=REPAIR', t);
  const d = dom.window.document;
  assert.equal(d.getElementById('academy-role-name').textContent, '维修师傅');
  assert.equal(d.getElementById('next-action-title').textContent, '从岗位重点维度『诊断与手艺』开始');
  const cta = d.getElementById('academy-next-cta').getAttribute('href');
  assert.match(cta, /[?&]domain=AFTER/);
  assert.match(cta, /[?&]position=REPAIR/);
  assert.doesNotMatch(cta, /[?&]dim=/);
  const cards = [...d.querySelectorAll('.learning-card')];
  assert.equal(cards.length, 3);
  assert.deepEqual(cards.map((c) => c.getAttribute('data-learning-kind')), ['course', 'practice', 'exam']);
  assert.match(cards[0].textContent, /本领域共享核心课/);
  assert.match(cards[1].textContent, /本领域共享练习/);
  assert.match(cards[2].textContent, /本领域岗位综合卷/);
  const visible = [
    ...cards.map((c) => c.textContent + ' ' + c.getAttribute('href')),
    d.getElementById('next-action-title').textContent,
    d.getElementById('academy-next-description').textContent,
    cta,
  ].join(' ');
  assert.doesNotMatch(visible, /DIM-\d/);
  assert.doesNotMatch(visible, /需求洞察|交易履约|专业方案|带看谈判/);
  assert.match(visible, /暂未按 AFT 新维度拆分，内容为本领域共享/);
  cards.forEach((card) => {
    assert.match(card.getAttribute('href'), /[?&]domain=AFTER/);
    assert.match(card.getAttribute('href'), /[?&]position=REPAIR/);
    assert.doesNotMatch(card.getAttribute('href'), /[?&]dim=/);
  });

  // 有学习记录时继续共享课，仍不带 dim、不出现 DIM 编码。
  const continuingDom = await bootRoleEntry('https://fengsheng.tech/academy/?domain=AFTER&position=REPAIR', t, {
    storage: { fs_course_progress: JSON.stringify({ 'DIM-3': [0, 1] }) },
  });
  const cd = continuingDom.window.document;
  assert.equal(cd.getElementById('next-action-title').textContent, '继续学习本领域共享核心课');
  const continueHref = cd.getElementById('academy-next-cta').getAttribute('href');
  assert.match(continueHref, /id=3/);
  assert.match(continueHref, /chapter=2/);
  assert.doesNotMatch(continueHref, /[?&]dim=/);
  assert.doesNotMatch(cd.getElementById('academy-next-description').textContent, /DIM-\d/);
});

test('特殊居住首页：共享域不硬映射旧 DIM，起手用 SPC 新维度名', async (t) => {
  const dom = await bootRoleEntry('https://fengsheng.tech/academy/?domain=SPECIAL&position=ELDER', t);
  const d = dom.window.document;
  assert.equal(d.getElementById('academy-role-name').textContent, '适老顾问');
  assert.equal(d.getElementById('next-action-title').textContent, '从岗位重点维度『对象评估』开始');
  assert.match(d.getElementById('academy-next-description').textContent, /暂未按 SPC 新维度拆分，内容为本领域共享/);
  const visible = [...d.querySelectorAll('.learning-card')].map((c) => c.textContent + ' ' + c.getAttribute('href')).join(' ')
    + ' ' + d.getElementById('next-action-title').textContent
    + ' ' + d.getElementById('academy-next-description').textContent;
  assert.doesNotMatch(visible, /DIM-\d/);
  assert.doesNotMatch(visible, /需求洞察|交易履约|专业方案|带看谈判/);
});

test('家装无任务课目录时降级为共享域卡片，并保留 learnRole 上下文', async (t) => {
  const dom = await bootRoleEntry(
    'https://fengsheng.tech/academy/?domain=DECOR&position=DESIGNER&learnRole=DESIGNER', t,
    { decorCatalog: false },
  );
  const d = dom.window.document;
  assert.equal(d.getElementById('next-action-title').textContent, '从岗位重点维度『需求转译』开始');
  const cards = [...d.querySelectorAll('.learning-card')];
  assert.equal(cards.length, 3);
  assert.match(cards[0].textContent, /本领域共享核心课/);
  const visible = cards.map((c) => c.textContent + ' ' + c.getAttribute('href')).join(' ');
  assert.doesNotMatch(visible, /DIM-\d/);
  assert.match(visible, /暂未按 CRF 新维度拆分，内容为本领域共享/);
  cards.forEach((card) => assert.match(card.getAttribute('href'), /learnRole=DESIGNER/));
});

test('交易/资产首页仍按 DIM 维度级推荐，不被共享域降级影响', async (t) => {
  const dom = await bootRoleEntry('https://fengsheng.tech/academy/?domain=TRANSACTION&position=BROKER', t);
  const d = dom.window.document;
  assert.equal(d.getElementById('academy-role-name').textContent, '买卖经纪人');
  const cards = [...d.querySelectorAll('.learning-card')];
  assert.equal(cards.length, 3);
  assert.match(cards[0].textContent, /专业方案 · 先学核心方法/);
  assert.doesNotMatch(cards.map((c) => c.textContent).join(' '), /本领域共享/);
  assert.match(d.getElementById('academy-role-tops').textContent, /专业方案/);

  const assetDom = await bootRoleEntry('https://fengsheng.tech/academy/?domain=ASSET&position=PM', t);
  const ad = assetDom.window.document;
  assert.equal(ad.getElementById('academy-role-name').textContent, '资管经理');
  const assetCards = [...ad.querySelectorAll('.learning-card')];
  assert.equal(assetCards.length, 3);
  assert.match(assetCards[0].textContent, /专业方案 · 先学核心方法/);
  assert.match(assetCards[0].getAttribute('href'), /dim=DIM-3/);
  assert.doesNotMatch(assetCards.map((c) => c.textContent).join(' '), /本领域共享/);
});

test('页面接入共享岗位路径，而不是继续只列三个领域', () => {
  for (const [file, html] of [
    ['academy/index.html', indexHtml],
    ['academy/core-courses/index.html', courseHtml],
    ['academy/practice/index.html', practiceHtml],
    ['academy/exam/index.html', examHtml],
  ]) {
    assert.match(html, /dimensions_multi\.json|role-entry\.mjs|role-learning\.mjs|role-paths\.mjs/, `${file} 应读取权威岗位配置或共享岗位逻辑`);
  }
  assert.match(indexHtml, /ds-asset/);
  assert.match(indexHtml, /ds-after/);
  assert.match(practiceHtml, /practice-position-buttons/);
  assert.match(practiceHtml, /practice-role-recommendations/);
});
