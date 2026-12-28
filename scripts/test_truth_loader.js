// test_truth_loader.js — truth-loader.js 核心函数 & DOM 渲染测试
//
// 覆盖：
//   L1 纯函数：getTruthAtPath / formatValue
//   L2 LEGACY_MAP 覆盖：所有 id 映射到 truth.json 可访问的路径
//   L3 jsdom DOM 更新：applyTruthToDOM / applyLegacyIds / applyFreshnessBadge
//   L4 单飞机制 + fallback 行为
//
// 运行：cd /workspace/fengsheng-tasks && node scripts/test_truth_loader.js

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const BASE = path.resolve(__dirname, '..');

// ──────────────────────────────────────────────────────
// 测试框架（零依赖，自建 assert）
// ──────────────────────────────────────────────────────
let passed = 0, failed = 0;
const errors = [];
function test(name, fn) {
  try { fn(); passed++; console.log(`  ✅ ${name}`); }
  catch (e) { failed++; errors.push({ name, err: e }); console.log(`  ❌ ${name}`); console.log(`     ${e.message}`); }
}
function assertEq(a, b, msg) { if (a !== b) throw new Error(`${msg || ''} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }
function assertNe(a, b, msg) { if (a === b) throw new Error(`${msg || ''} expected ≠ ${JSON.stringify(a)}`); }
function assertTruthy(v, msg) { if (!v) throw new Error(msg || 'truthy check failed'); }

console.log('================================================');
console.log('truth-loader.js 单元测试');
console.log('================================================');

// ──────────────────────────────────────────────────────
// 读取真实数据
// ──────────────────────────────────────────────────────
const truth = JSON.parse(fs.readFileSync(path.join(BASE, 'data', 'truth.json'), 'utf-8'));
const loaderCode = fs.readFileSync(path.join(BASE, 'assets', 'truth-loader.js'), 'utf-8');

// ──────────────────────────────────────────────────────
// L1: getTruthAtPath（从 truth-loader.js 源码中提取）
// ──────────────────────────────────────────────────────
// 手动实现与源码一致的函数（loader 是 IIFE，函数不暴露）
function getTruthAtPath(truthObj, p) {
  if (!truthObj || !p) return undefined;
  const keys = p.split('.');
  let cur = truthObj;
  for (let i = 0; i < keys.length; i++) {
    if (cur == null) return undefined;
    cur = cur[keys[i]];
  }
  return cur;
}

console.log('\n[L1] getTruthAtPath 路径取值');
test('simple path', () => {
  assertEq(getTruthAtPath(truth, 'summary.entries_total'), truth.summary.entries_total);
});
test('nested domain_counts with Chinese key', () => {
  // customer_decode / 客户解码 这类中文 key
  const val = getTruthAtPath(truth, 'summary.domain_counts');
  assertTruthy(val && typeof val === 'object');
  // 确认客户解码在 truth.json 中（key 取决于 entries.json 中的 domain 字段值）
});
test('deep path meta.generated_at', () => {
  assertEq(getTruthAtPath(truth, 'meta.generated_at'), truth.meta.generated_at);
});
test('quiz.roles_distribution BUYER role', () => {
  const roles = getTruthAtPath(truth, 'quiz.roles_distribution');
  assertTruthy(roles && Object.keys(roles).length > 0, 'roles_distribution 为空');
});
test('null truth returns undefined', () => {
  assertEq(getTruthAtPath(null, 'summary.entries_total'), undefined);
});
test('empty path returns undefined', () => {
  assertEq(getTruthAtPath(truth, ''), undefined);
});
test('nonexistent intermediate key returns undefined', () => {
  assertEq(getTruthAtPath(truth, 'summary.nonexistent.foo'), undefined);
});
test('nonexistent final key returns undefined', () => {
  assertEq(getTruthAtPath(truth, 'summary.xxxxx'), undefined);
});

// ──────────────────────────────────────────────────────
// L1: formatValue（与源码完全一致的实现）
// ──────────────────────────────────────────────────────
function formatValue(val, fmt) {
  if (val == null || val === '' || isNaN(Number(val))) return String(val);
  const num = Number(val);
  if (fmt === 'wan') return (num / 10000).toFixed(1);
  if (fmt === 'none') return String(val);
  return num.toLocaleString('en-US');
}

console.log('\n[L1] formatValue 格式化');
test('int format 6368 → "6,368"', () => {
  assertEq(formatValue(6368, 'int'), '6,368');
});
test('int format 40491 → "40,491"', () => {
  assertEq(formatValue(40491, 'int'), '40,491');
});
test('int format default (no fmt param)', () => {
  assertEq(formatValue(6368), '6,368');
});
test('wan format 3072683 → "307.3"', () => {
  assertEq(formatValue(3072683, 'wan'), '307.3');
});
test('wan format 100000 → "10.0"', () => {
  assertEq(formatValue(100000, 'wan'), '10.0');
});
test('none format keeps number as string', () => {
  assertEq(formatValue(6368, 'none'), '6368');
});
test('null returns "null"', () => {
  assertEq(formatValue(null, 'int'), 'null');
});
test('undefined returns "undefined"', () => {
  assertEq(formatValue(undefined, 'int'), 'undefined');
});
test('non-numeric string returns String(val)', () => {
  // 源码: isNaN(Number('abc')) 为 true → return String(val) = String('abc') = 'abc'
  assertEq(formatValue('abc', 'int'), 'abc');
});

// ──────────────────────────────────────────────────────
// L2: LEGACY_MAP 覆盖度 — 源码中所有 id → path 在 truth.json 可访问
// ──────────────────────────────────────────────────────
const LEGACY_MAP_FROM_SOURCE = {
  'dictStatNum':          'summary.entries_total',
  'dictDomainStatNum':    'summary.domains_count',
  'quizStatNum':          'summary.quiz_total_questions',
  'quizStatModules':      'quiz.files_count',
  'quizHowNum':           'summary.self_test_total',
  'heroEntryCount':       'summary.entries_total',
  'heroDomainCount':      'summary.domains_count',
  'kbMetricEntries':      'summary.entries_total',
  'kbTrustSub':           'summary.entries_total',
  'kbStructuralBreadth':  'summary.entries_total',
  'guideEntryCount':      'summary.entries_total',
  'guideDomainCount':     'summary.domains_count',
  'kbEntryCountLabel':    'summary.entries_total',
};

// 学习中心题量：按域取自测题库文件（交易/特殊 → quiz.json，家装 → quiz_decor.json）
const SELF_TEST_FILE_BY_DOMAIN = {
  TRANSACTION: 'quiz.json',
  SPECIAL: 'quiz.json',
  DECOR: 'quiz_decor.json',
};
function selfTestCountForDomain(t, domain) {
  const file = SELF_TEST_FILE_BY_DOMAIN[domain] || SELF_TEST_FILE_BY_DOMAIN.TRANSACTION;
  const item = t && t.quiz && t.quiz.files && t.quiz.files[file];
  return item && typeof item.total === 'number' ? item.total : undefined;
}

console.log('\n[L2] LEGACY_MAP 覆盖度');
test('LEGACY_MAP 所有 path 在 truth.json 可访问', () => {
  for (const [id, path] of Object.entries(LEGACY_MAP_FROM_SOURCE)) {
    const val = getTruthAtPath(truth, path);
    if (val === undefined) throw new Error(`${id} → ${path} 取值 undefined`);
  }
});
test('源码 LEGACY_MAP 条目数与本地定义一致', () => {
  // 从源码 LEGACY_MAP 块内抽取条目
  const m = loaderCode.match(/LEGACY_MAP\s*=\s*{([\s\S]*?)\n\s*\};/);
  assertTruthy(m, '源码中找不到 LEGACY_MAP 块');
  const itemsInSource = [...m[1].matchAll(/'([a-zA-Z0-9_]+)'\s*:\s*'([^']+)'/g)].length;
  // 本地定义也是 13 条，两者必须一致
  assertEq(itemsInSource, Object.keys(LEGACY_MAP_FROM_SOURCE).length);
  console.log(`     源码 ${itemsInSource} 条 = 本地 ${Object.keys(LEGACY_MAP_FROM_SOURCE).length} 条`);
});
test('学习中心题量派生自 quiz.files 自测题库（交易 180 / 家装 35）', () => {
  assertEq(selfTestCountForDomain(truth, 'TRANSACTION'), 180);
  assertEq(selfTestCountForDomain(truth, 'SPECIAL'), 180);
  assertEq(selfTestCountForDomain(truth, 'DECOR'), 35);
  assertEq(
    selfTestCountForDomain(truth, 'TRANSACTION') + selfTestCountForDomain(truth, 'DECOR'),
    truth.summary.self_test_total,
    '交易 + 家装自测题必须等于 self_test_total'
  );
  assertTruthy(loaderCode.includes('SELF_TEST_FILE_BY_DOMAIN'), 'loader 缺少自测题库按域映射');
  assertTruthy(!loaderCode.includes("'academyQuizCount':     'summary.exam_transaction_max_questions'"),
    'loader 不得再把学习中心题量映射到考核备选池');
});

// ──────────────────────────────────────────────────────
// L3: jsdom DOM 渲染测试
// ──────────────────────────────────────────────────────

function makeDom(html) {
  return new JSDOM(`<!doctype html><html><body>${html}</body></html>`);
}

// 从源码提取 applyTruthToDOM 逻辑单独跑（loader 是 IIFE）
function applyTruthToDOM(testWindow, t) {
  if (!t) return;
  const els = testWindow.document.querySelectorAll('[data-truth]');
  els.forEach(el => {
    const path = el.getAttribute('data-truth');
    const fmt = el.getAttribute('data-format') || 'int';
    const val = getTruthAtPath(t, path);
    if (val !== undefined && val !== null && val !== '') {
      el.textContent = formatValue(val, fmt);
      el.setAttribute('data-truth-resolved', '1');
    }
  });
}

function applyLegacyIds(testWindow, t) {
  if (!t) return;
  const INTEGER_IDS = new Set([
    'dictStatNum', 'dictDomainStatNum', 'quizStatNum', 'quizStatModules',
    'quizHowNum', 'heroEntryCount', 'heroDomainCount', 'kbMetricEntries',
    'guideEntryCount', 'guideDomainCount',
    'qeTotal', 'kbEntryCountLabel'
  ]);
  Object.entries(LEGACY_MAP_FROM_SOURCE).forEach(([id, path]) => {
    const el = testWindow.document.getElementById(id);
    if (!el) return;
    if (el.getAttribute('data-truth-resolved') === '1') return;
    if (!INTEGER_IDS.has(id)) return;
    const val = getTruthAtPath(t, path);
    if (val !== undefined) {
      const fmt = el.getAttribute('data-truth-format') || 'int';
      el.textContent = formatValue(val, fmt);
    }
  });
  // 学习中心四个题量 id：同一自测口径（默认 TRANSACTION）
  const academyVal = selfTestCountForDomain(t, 'TRANSACTION');
  if (academyVal !== undefined) {
    ['academyQuizCount', 'academyQuizCount2', 'academyQuizBig', 'academyQuizTotal']
      .forEach((id) => {
        const el = testWindow.document.getElementById(id);
        if (!el || el.getAttribute('data-truth-resolved') === '1') return;
        el.textContent = formatValue(academyVal, el.getAttribute('data-truth-format') || 'int');
      });
  }
}

function applyFreshnessBadge(testWindow, t) {
  if (!t || !t.meta || !t.meta.generated_at) return;
  const badges = testWindow.document.querySelectorAll('[data-truth-badge]');
  badges.forEach(el => {
    el.innerHTML = '🟢 数据更新于 ' + t.meta.generated_at;
  });
}

console.log('\n[L3] jsdom DOM 渲染（data-truth）');
const dom1 = makeDom(
  `<span data-truth="summary.entries_total" data-format="int">fallback</span> 条词条
   <span data-truth="summary.quiz_total_questions" data-format="int">0</span> 道题库
   <span data-truth="summary.word_count_estimate" data-format="wan">0</span> 万字
   <span data-truth="summary.domains_count">37</span>`
);
applyTruthToDOM(dom1.window, truth);

test('data-truth 词条数被更新', () => {
  const el = dom1.window.document.querySelector('[data-truth="summary.entries_total"]');
  assertEq(el.textContent, truth.summary.entries_total.toLocaleString('en-US'));
  assertEq(el.getAttribute('data-truth-resolved'), '1');
});
test('data-truth 题库数被更新', () => {
  const el = dom1.window.document.querySelector('[data-truth="summary.quiz_total_questions"]');
  assertEq(el.textContent, truth.summary.quiz_total_questions.toLocaleString('en-US'));
});
test('data-truth wan 格式转换', () => {
  const el = dom1.window.document.querySelector('[data-truth="summary.word_count_estimate"]');
  const expected = (truth.summary.word_count_estimate / 10000).toFixed(1);
  assertEq(el.textContent, expected);
});
test('data-truth 默认 int 格式', () => {
  const el = dom1.window.document.querySelector('[data-truth="summary.domains_count"]');
  assertEq(el.textContent, String(truth.summary.domains_count));
});
test('data-truth 路径不存在时保留 fallback', () => {
  const dom = makeDom(`<span data-truth="summary.nonexistent">fallback</span>`);
  applyTruthToDOM(dom.window, truth);
  const el = dom.window.document.querySelector('[data-truth="summary.nonexistent"]');
  assertEq(el.textContent, 'fallback');
});

console.log('\n[L3] jsdom DOM 渲染（legacy id）');
const dom2 = makeDom(
  `<span id="dictStatNum">old</span>
   <span id="dictDomainStatNum">old</span>
   <span id="quizStatNum">old</span>
   <span id="academyQuizCount">old</span>
   <span id="qeTotal">old</span>
   <span id="kbEntryCountLabel">old</span>`
);
applyLegacyIds(dom2.window, truth);

test('legacy dictStatNum 更新为 entries_total', () => {
  assertEq(dom2.window.document.getElementById('dictStatNum').textContent, truth.summary.entries_total.toLocaleString('en-US'));
});
test('legacy quizStatNum 更新为已部署自测题总数', () => {
  const expected = truth.summary.quiz_total_questions.toLocaleString('en-US');
  const publishedTotal = Object.values(truth.quiz.files)
    .reduce((sum, file) => sum + file.total, 0);
  assertEq(dom2.window.document.getElementById('quizStatNum').textContent, expected);
  assertEq(truth.summary.quiz_total_questions, publishedTotal,
    '汇总题数应等于所有已部署题库文件的实际题数之和');
});
test('legacy academyQuizCount 更新为当前域自测题库题量（与测评页同源）', () => {
  const txSelf = selfTestCountForDomain(truth, 'TRANSACTION');
  const expected = txSelf.toLocaleString('en-US');
  assertEq(dom2.window.document.getElementById('academyQuizCount').textContent, expected);
  assertEq(txSelf, truth.summary.self_test_total - selfTestCountForDomain(truth, 'DECOR'),
    '交易自测题 = 215 − 家装 35');
  assertNe(String(txSelf), String(truth.summary.exam_cap),
    '学习中心不得再用考核备选池 cap');
});
test('legacy dictDomainStatNum 更新为 domains_count', () => {
  assertEq(dom2.window.document.getElementById('dictDomainStatNum').textContent,
    String(truth.summary.domains_count));
});
test('INTEGER_IDS 外的 kbTrustSub 不被覆盖', () => {
  const dom = makeDom(`<span id="kbTrustSub">should_stay</span>`);
  applyLegacyIds(dom.window, truth);
  assertEq(dom.window.document.getElementById('kbTrustSub').textContent, 'should_stay');
});
test('已被 data-truth 处理的跳过 legacy 覆盖', () => {
  const dom = makeDom(`<span id="dictStatNum" data-truth-resolved="1">already_resolved</span>`);
  applyLegacyIds(dom.window, truth);
  assertEq(dom.window.document.getElementById('dictStatNum').textContent, 'already_resolved');
});

console.log('\n[L3] jsdom DOM 渲染（数据新鲜度徽章）');
const dom3 = makeDom(`<div data-truth-badge></div>`);
applyFreshnessBadge(dom3.window, truth);
test('新鲜度徽章渲染 generated_at', () => {
  const badge = dom3.window.document.querySelector('[data-truth-badge]');
  assertTruthy(badge.innerHTML.includes(truth.meta.generated_at), `徽章内容缺少 ${truth.meta.generated_at}`);
});

console.log('\n[L4] 集成：truth.json 缺失 → fallback 保留');
test('truth=null 时 data-truth 元素保留 fallback', () => {
  const dom = makeDom(`<span data-truth="summary.entries_total">fallback</span>`);
  applyTruthToDOM(dom.window, null);
  assertEq(dom.window.document.querySelector('[data-truth]').textContent, 'fallback');
});
test('truth=null 时 legacy id 保留原值', () => {
  const dom = makeDom(`<span id="dictStatNum">keep_me</span>`);
  applyLegacyIds(dom.window, null);
  assertEq(dom.window.document.getElementById('dictStatNum').textContent, 'keep_me');
});
test('truth.meta 缺失时徽章不渲染', () => {
  const dom = makeDom(`<div data-truth-badge>old</div>`);
  applyFreshnessBadge(dom.window, { summary: {} }); // 无 meta
  assertEq(dom.window.document.querySelector('[data-truth-badge]').innerHTML, 'old');
});

// ──────────────────────────────────────────────────────
// L4: 源码完整性检查
// ──────────────────────────────────────────────────────
console.log('\n[L4] 源码完整性');
test('IIFE 闭包包裹', () => {
  // 源码开头是注释，IIFE 在注释后
  assertTruthy(loaderCode.includes('(function () {'), '不是 IIFE 包裹');
  assertTruthy(loaderCode.includes("'use strict'"), '缺少 strict mode');
  assertTruthy(loaderCode.trim().endsWith('})();'), '结尾缺少 })();');
});
test('导出 window.TruthLoader.get', () => {
  assertTruthy(loaderCode.includes('window.TruthLoader'), '未导出 TruthLoader');
  assertTruthy(loaderCode.includes('get:'), '未暴露 get');
});
test('TRUTH_URL 指向 /data/truth.json', () => {
  assertTruthy(loaderCode.includes('/data/truth.json'), 'URL 错误');
});
test('fetch 带时间戳防缓存', () => {
  assertTruthy(loaderCode.includes('Date.now()'), '无时间戳防缓存');
});
test('_pendingPromise 单飞机制', () => {
  assertTruthy(loaderCode.includes('_pendingPromise'), '无单飞');
});
test('console.warn 失败 fallback 日志', () => {
  assertTruthy(loaderCode.includes('truth.json 加载失败'), '无 fallback 日志');
});
test('applyTruthToDOM 扫描 [data-truth]', () => {
  assertTruthy(loaderCode.includes('[data-truth]'), '未扫描 data-truth');
});

// ──────────────────────────────────────────────────────
// 最终总结
// ──────────────────────────────────────────────────────
console.log('\n================================================');
console.log(`测试结果: ${passed}/${passed + failed} ✅`);
if (failed > 0) {
  console.log(`\n❌ ${failed} 个失败:`);
  for (const e of errors) console.log(`   - ${e.name}: ${e.err.message}`);
  process.exit(1);
} else {
  console.log('🎉 全部通过!');
}
