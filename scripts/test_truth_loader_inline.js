#!/usr/bin/env node
/**
 * test_truth_loader_inline.js — truth-loader 内联修复链路的回归测试
 * ============================================================================
 * 背景（本次事故）:
 *   Trae 预览代理会屏蔽外部 <script src="/assets/truth-loader.js">，因此把
 *   loader 源码内联进 14 个产品页面。第一次内联时，源码 JSDoc 注释里的
 *   "</script>" 被 HTML 解析器当作脚本结束标签，导致 IIFE 被截断、后半段
 *   JS 以裸文本渲染。旧的 test_e2e_hard_refresh.js 会先删除全部 <script>
 *   再 eval 外部源码，恰好绕过了真实 HTML 里的内联代码，无法发现该问题。
 *
 * 本测试专门覆盖"内联产物本身"：
 *   L0 环境前置：node / jsdom / truth.json / loader 源码 / 14 页存在
 *   L1 源码安全：loader 源码不含未转义的 </script>（HTML script 闭合陷阱）
 *   L2 页面契约：每页恰有一个内联块、与源文件逐字一致、无外部引用残留、
 *                badge 存在、内联块是 HTML 解析器眼中最后一个完整 script
 *   L3 真实执行：用 jsdom 解析真实 HTML，提取解析后的内联 loader 脚本并
 *                在同一个 window 中执行，fetch 指向真实 truth.json，
 *                断言 window.TruthLoader / data-truth-resolved / badge 日期
 *   L4 工具行为：inline_truth_loader.js 重复执行幂等；对含危险 </script>
 *                的源码能自动转义；--check 能检测漂移（不写文件）
 *   L5 变异自检：故意把 </script> 注入测试样本，断言测试能捕获（证明不是
 *                "永远通过"的橡皮图章）
 *
 * 运行:
 *   node scripts/test_truth_loader_inline.js
 *   node scripts/test_truth_loader_inline.js --quiet
 *
 * 退出码: 0 全部通过；1 有失败
 * ============================================================================
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { JSDOM, VirtualConsole } = require('jsdom');

const BASE = path.resolve(__dirname, '..');
const LOADER_REL = 'assets/truth-loader.js';
const LOADER_PATH = path.join(BASE, LOADER_REL);
const TRUTH_PATH = path.join(BASE, 'data/truth.json');
const TOOL_PATH = path.join(__dirname, 'inline_truth_loader.js');
const QUIET = process.argv.includes('--quiet');

// 与 inline_truth_loader.js 保持一致的页面清单（测试自身也持有一份，
// 以便在工具导出被破坏时仍能对真实页面做契约检查）
const PAGES = [
  'index.html',
  'about/index.html',
  'toolkit/index.html',
  'knowledge/index.html',
  'knowledge/quiz/index.html',
  'knowledge/atlas/index.html',
  'academy/index.html',
  'academy/exam/index.html',
  'agent-academy/index.html',
  'workspace/index.html',
  'care-test/index.html',
  'dictionary/index.html',
  'scene/index.html',
  'wotu/index.html',
];

const MARKER = 'data-truth-loader-inline';
const GENERATED_COMMENT = 'truth-loader inline source - auto-generated';

// ========== 极简测试框架 ==========
let passed = 0;
let failed = 0;
const failures = [];
let currentSuite = '';

function suite(name) {
  currentSuite = name;
  if (!QUIET) console.log(`\n[${name}]`);
}

function test(name, fn) {
  try {
    const ret = fn();
    if (ret && typeof ret.then === 'function') {
      throw new Error('async test must be handled by testAsync()');
    }
    passed++;
    if (!QUIET) console.log(`  ✅ ${name}`);
  } catch (e) {
    failed++;
    failures.push({ suite: currentSuite, name, err: e });
    console.log(`  ❌ ${name}`);
    console.log(`     ${String(e.message).split('\n')[0]}`);
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    passed++;
    if (!QUIET) console.log(`  ✅ ${name}`);
  } catch (e) {
    failed++;
    failures.push({ suite: currentSuite, name, err: e });
    console.log(`  ❌ ${name}`);
    console.log(`     ${String(e.message).split('\n')[0]}`);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg || '断言失败');
}
function assertEq(actual, expected, msg) {
  if (actual !== expected) {
    throw new Error(`${msg || '值不等'}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
function assertIncludes(haystack, needle, msg) {
  if (!String(haystack).includes(needle)) {
    throw new Error(`${msg || '未包含'}: 缺少 ${JSON.stringify(needle)}`);
  }
}

// ========== 被测对象读取 ==========
const truth = JSON.parse(fs.readFileSync(TRUTH_PATH, 'utf-8'));
const loaderSource = fs.readFileSync(LOADER_PATH, 'utf-8');
const expectedDate = truth.meta && truth.meta.generated_at;
const expectedEntries = Number(truth.summary.entries_total).toLocaleString('en-US');

/**
 * 模拟 HTML 解析器对 <script> 原始文本的结束判定：
 * 在 script data 状态下，遇到大小写不敏感的 </script 后跟空白/'>'/'/' 即闭合。
 * 返回第一个闭合标签的起始偏移；若没有则返回 -1。
 */
function findScriptClose(rawText) {
  const re = /<\/script(?=[\s>/])/gi;
  const m = re.exec(rawText);
  return m ? m.index : -1;
}

/** 从页面 HTML 中定位内联块（返回 {startOpen, contentStart, content, closeIndex, whole}） */
function extractInlineBlock(html) {
  const openRe = new RegExp(
    `<!--[^>]*truth-loader INLINE[\\s\\S]*?-->\\s*` +
    `<script([^>]*)\\s${MARKER}([^>]*)>([\\s\\S]*?)</script>`,
    'i'
  );
  const m = openRe.exec(html);
  if (!m) return null;
  return {
    attrs: (m[1] + ' ' + m[2]).trim(),
    content: m[3],
    whole: m[0],
    index: m.index,
  };
}

// ============================================================================
// L0 环境前置
// ============================================================================
suite('L0 环境与前置文件');

test('Node 版本满足 async/await 与 jsdom 要求 (>=18)', () => {
  const major = Number(process.versions.node.split('.')[0]);
  assert(major >= 18, `当前 Node ${process.versions.node} 过低`);
});

test('jsdom 可加载（真实 HTML 解析依赖）', () => {
  assert(typeof JSDOM === 'function', 'jsdom 未正确导出 JSDOM');
});

test('truth.json 存在且含关键基准字段', () => {
  assert(truth.summary && Number.isFinite(Number(truth.summary.entries_total)), 'summary.entries_total 缺失');
  assert(expectedDate, 'meta.generated_at 缺失');
});

test('loader 源码与内联工具存在', () => {
  assert(fs.existsSync(LOADER_PATH), `缺少 ${LOADER_REL}`);
  assert(fs.existsSync(TOOL_PATH), '缺少 scripts/inline_truth_loader.js');
});

for (const rel of PAGES) {
  test(`页面存在: ${rel}`, () => {
    assert(fs.existsSync(path.join(BASE, rel)), `缺少页面 ${rel}`);
  });
}

// ============================================================================
// L1 源码安全：HTML script 闭合陷阱
// ============================================================================
suite('L1 loader 源码可安全内联');

test('源码中不存在裸 </script>（注释/字符串里也不行）', () => {
  const idx = findScriptClose(loaderSource);
  if (idx !== -1) {
    const snippet = loaderSource.slice(Math.max(0, idx - 60), idx + 20);
    throw new Error(`发现未转义 </script>，内联会提前闭合: ...${snippet}...`);
  }
});

test('若出现 script 闭合，必须写成 <\\/script>', () => {
  // 兜底：允许转义形式存在；本用例确保转义写法本身可被识别
  const escaped = /<\\\/script/i;
  if (/script/i.test(loaderSource)) {
    // 不断言必须存在（当前源码已无该文本），只验证检测函数对转义形式不误报
    assertEq(findScriptClose('var x = "<\\/script>";'), -1, '转义形式被误判为闭合');
  }
});

test('IIFE 完整：以 (function 开头、})(); 结尾', () => {
  assertIncludes(loaderSource, '(function () {', '缺少 IIFE 起始');
  assert(loaderSource.trim().endsWith('})();'), '缺少 IIFE 结尾 })();');
});

// ============================================================================
// L2 每个页面的内联产物契约
// ============================================================================
suite('L2 页面内联块契约（14 页）');

const pageHtmlCache = new Map();

for (const rel of PAGES) {
  test(`${rel}: 恰有一个带 ${MARKER} 的内联块`, () => {
    const html = fs.readFileSync(path.join(BASE, rel), 'utf-8');
    pageHtmlCache.set(rel, html);
    const count = (html.match(new RegExp(MARKER, 'g')) || []).length;
    assertEq(count, 1, `${MARKER} 出现次数应为 1`);
    const block = extractInlineBlock(html);
    assert(block, '无法解析内联块结构（注释/script 标记缺失）');
  });

  test(`${rel}: 内联脚本内容与 assets/truth-loader.js 逐字一致`, () => {
    const html = pageHtmlCache.get(rel) || fs.readFileSync(path.join(BASE, rel), 'utf-8');
    const block = extractInlineBlock(html);
    assert(block, '内联块不存在');
    // 内联时在源码前后各加了一行说明/换行，这里只要求包含完整源码且无截断
    assertIncludes(block.content, loaderSource.trim(), '内联内容与源文件不一致（可能是旧版本或被截断）');
    assertIncludes(block.content, GENERATED_COMMENT, '缺少自动生成标记');
  });

  test(`${rel}: 无外部 truth-loader <script src> 残留`, () => {
    const html = pageHtmlCache.get(rel) || fs.readFileSync(path.join(BASE, rel), 'utf-8');
    // 用真实 HTML 解析器查询，避免把内联源码 JSDoc 注释里的示例标签误判为元素
    const dom = new JSDOM(html);
    const external = dom.window.document.querySelector('script[src*="truth-loader.js"]');
    assert(!external, `仍存在外部引用: ${external && external.outerHTML.slice(0, 120)}`);
    dom.window.close();
  });

  test(`${rel}: 含 data-truth-badge 挂载点`, () => {
    const html = pageHtmlCache.get(rel) || fs.readFileSync(path.join(BASE, rel), 'utf-8');
    assertIncludes(html, 'data-truth-badge', '缺少徽章挂载点');
  });

  test(`${rel}: HTML 解析器不会在内联源码中途闭合 script`, () => {
    const html = pageHtmlCache.get(rel) || fs.readFileSync(path.join(BASE, rel), 'utf-8');
    const block = extractInlineBlock(html);
    assert(block, '内联块不存在');
    const earlyClose = findScriptClose(block.content);
    assertEq(earlyClose, -1, `内联内容在偏移 ${earlyClose} 处含裸 </script>`);

    // 用真实 HTML 解析器交叉验证：解析出的带标记 script 文本必须覆盖 IIFE 结尾
    const dom = new JSDOM(html);
    const el = dom.window.document.querySelector(`script[${MARKER}]`);
    assert(el, 'JSDOM 解析后找不到内联 script（可能被提前闭合）');
    assertIncludes(el.textContent, 'window.TruthLoader', '解析出的脚本被截断：缺少 window.TruthLoader 导出');
    assert(el.textContent.trim().endsWith('})();'), '解析出的脚本被截断：缺少 IIFE 结尾');
    dom.window.close();
  });

  test(`${rel}: 页面无"孤儿 loader JS 文本"裸露在 body 中`, () => {
    const html = pageHtmlCache.get(rel) || fs.readFileSync(path.join(BASE, rel), 'utf-8');
    const dom = new JSDOM(html);
    const doc = dom.window.document;
    // TreeWalker 收集 body 中所有非 script/style 的文本节点。
    // 旧版覆盖正则在第一个 </script> 停止，曾把 loader 后半段留在 HTML 里，
    // 浏览器会把它当普通文本渲染到页面底部（本次事故的可见症状）。
    const walker = doc.createTreeWalker(doc.body, 4 /* NodeFilter.SHOW_TEXT */);
    const hits = [];
    let node;
    while ((node = walker.nextNode())) {
      if (node.parentElement && node.parentElement.closest('script,style,noscript')) continue;
      const t = node.textContent || '';
      if (t.trim().length > 40 &&
          /fetchTruth|_truthCache|applyFreshnessBadge|getTruthAtPath|data-format 说明|window\.TruthLoader|truth-loader:/.test(t)) {
        hits.push(t.trim().slice(0, 70).replace(/\s+/g, ' '));
      }
    }
    dom.window.close();
    assertEq(hits.length, 0,
      `body 中残留 ${hits.length} 段裸 loader JS 文本: ${hits.slice(0, 2).join(' | ')}`);
  });
}

// ============================================================================
// L3 真实执行页面里的内联代码（旧 E2E 的盲区）
// ============================================================================
suite('L3 内联代码在真实 DOM 中执行');

function captureUnhandledRejections(window, errors) {
  window.addEventListener('unhandledrejection', event => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    const reason = event && event.reason;
    errors.push(reason && reason.message ? reason.message : String(reason));
  });
}

function makeFetchPolyfill() {
  // 直接读磁盘模拟 HTTP，避免依赖端口/缓存；只服务 truth.json
  return function fakeFetch(url) {
    const u = String(url);
    if (u.includes('/data/truth.json')) {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(JSON.parse(fs.readFileSync(TRUTH_PATH, 'utf-8'))),
      });
    }
    return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
  };
}

async function runAsyncSuites() {
for (const rel of PAGES) {
  await testAsync(`${rel}: 执行真实内联脚本后 TruthLoader 导出且徽章渲染`, async () => {
    const html = pageHtmlCache.get(rel) || fs.readFileSync(path.join(BASE, rel), 'utf-8');
    const errors = [];
    const vc = new VirtualConsole();
    vc.on('jsdomError', e => errors.push(e.message));

    // runScripts='outside-only'：HTML 中的 script 不自动执行，
    // 但我们会手动 eval "HTML 解析器实际看到的那段内联文本" ——
    // 这正是与旧 E2E（eval 外部源码）的本质区别。
    const dom = new JSDOM(html, {
      runScripts: 'outside-only',
      virtualConsole: vc,
      url: `http://inline-test.local/${rel}`,
    });
    const { window } = dom;
    captureUnhandledRejections(window, errors);
    window.fetch = makeFetchPolyfill();

    const scriptEl = window.document.querySelector(`script[${MARKER}]`);
    assert(scriptEl, '找不到内联 script 元素');
    const code = scriptEl.textContent;
    assertIncludes(code, 'window.TruthLoader', '脚本内容不完整');

    let evalError = null;
    try {
      window.eval(code);
    } catch (e) {
      evalError = e;
    }
    assert(!evalError, `内联脚本执行抛错: ${evalError && evalError.message}`);

    // 等待 fetch → DOM 更新（fetch 为立即 resolve 的 Promise，给足微任务/宏任务时间）
    await new Promise(r => setTimeout(r, 120));

    assert(window.TruthLoader, 'window.TruthLoader 未导出 — IIFE 未完整执行');

    const badge = window.document.querySelector('[data-truth-badge]');
    assert(badge, 'badge 元素不存在');
    assertIncludes(badge.textContent, expectedDate, `badge 未渲染日期（实际 "${badge.textContent.trim()}"）`);
    assert(!badge.textContent.includes("'+") && !badge.textContent.includes('dateStr'),
      `badge 出现裸露 JS 模板文本: "${badge.textContent.trim().slice(0, 80)}"`);

    // 若页面声明了 data-truth 或含 legacy 白名单 id，则至少一处要被校正；
    // 只有 badge 的页面（quiz/exam/scene 等）badge 渲染成功即证明执行完整。
    const declaredTruth = window.document.querySelectorAll('[data-truth]').length;
    const legacyIds = ['dictStatNum', 'dictDomainStatNum', 'quizStatNum', 'quizStatModules',
      'quizHowNum', 'heroEntryCount', 'heroDomainCount', 'kbMetricEntries',
      'guideEntryCount', 'guideDomainCount', 'academyQuizCount', 'academyQuizCount2',
      'academyQuizBig', 'academyQuizTotal', 'qeTotal', 'kbEntryCountLabel'];
    const legacyEl = legacyIds.map(id => window.document.getElementById(id)).find(Boolean);
    const resolved = window.document.querySelectorAll('[data-truth-resolved="1"]').length;
    if (declaredTruth > 0) {
      assert(resolved > 0, `${declaredTruth} 个 data-truth 元素无一被校正`);
    }
    if (legacyEl) {
      // 不同 id 对应不同口径：词条 / 自测题 / 学习中心自测题，不能混为一个总数。
      const examIds = ['academyQuizCount', 'academyQuizCount2', 'academyQuizBig',
        'academyQuizTotal'];
      // 学习中心题量 = 当前域自测题库（交易/特殊 → quiz.json，家装 → quiz_decor.json）
      const pageDomain = new URLSearchParams(window.location.search).get('domain') || 'TRANSACTION';
      const selfTestFile = pageDomain === 'DECOR' ? 'quiz_decor.json' : 'quiz.json';
      const expected = examIds.includes(legacyEl.id)
        ? Number(truth.quiz.files[selfTestFile].total).toLocaleString('en-US')
        : (legacyEl.id === 'quizStatNum'
          ? Number(truth.summary.quiz_total_questions).toLocaleString('en-US')
          : (legacyEl.id === 'quizHowNum'
            ? Number(truth.summary.self_test_total).toLocaleString('en-US')
            : expectedEntries));
      const txt = legacyEl.textContent.trim();
      assert(txt.startsWith(expected),
        `legacy #${legacyEl.id} 应为 ${expected} 开头（实际 "${txt}"）`);
    }
    if (rel === 'academy/index.html') {
      const big = window.document.getElementById('academyQuizBig');
      assert(big && big.querySelector('small'),
        'academyQuizBig 的「道」单位节点必须保留，不能被 textContent 覆盖');
      const pool = Number(truth.quiz.files['quiz.json'].total).toLocaleString('en-US');
      assert(big.textContent.trim().startsWith(pool),
        `academyQuizBig 应显示交易自测题库 ${pool}（实际 "${big.textContent.trim()}"）`);
      const planText = (window.document.querySelector('.plan-grid') || {}).textContent || '';
      assert(!/40,491|78,262/.test(planText),
        `学习中心不得展示题库文件合计/角色题次（实际 "${planText.slice(0, 120)}"）`);
      assert(!window.document.getElementById('quizExplorer'),
        '题库全景面板必须已下线');
    }

    if (rel === 'knowledge/atlas/index.html') {
      const how = window.document.getElementById('quizHowNum');
      const selfTest = Number(truth.summary.self_test_total).toLocaleString('en-US');
      assert(how, 'atlas 缺少 #quizHowNum');
      assert(how.textContent.trim() === selfTest,
        `atlas #quizHowNum 应为 care-test 自测 ${selfTest}（实际 "${how.textContent.trim()}"）`);
    }

    // 对首页额外断言关键数值
    if (rel === 'index.html') {
      const el = window.document.querySelector('[data-truth="summary.entries_total"]');
      assert(el, '首页缺少 entries_total 标记元素');
      assertEq(el.textContent.trim(), expectedEntries, '首页词条数未被动态校正');

      const evidenceCount = window.document.getElementById('homeEntriesCount');
      assert(evidenceCount, '首页依据区缺少 #homeEntriesCount');
      assertEq(evidenceCount.getAttribute('data-truth'), 'summary.entries_total',
        '首页依据区词条数必须绑定 summary.entries_total');
      assertEq(evidenceCount.textContent.trim(), expectedEntries,
        `首页依据区词条数应为 ${expectedEntries}（实际 "${evidenceCount.textContent.trim()}"）`);
      assert(evidenceCount.nextSibling && evidenceCount.nextSibling.textContent.includes('+'),
        '首页依据区的“+”应位于动态数值节点之外');
    }

    assertEq(errors.length, 0, `jsdom 报告错误: ${errors.join('; ')}`);
    window.close();
  });
}

// ============================================================================
// L4 内联工具行为（隔离临时目录，不碰真实页面）
// ============================================================================
suite('L4 inline_truth_loader.js 工具行为');

function runTool(args, cwd) {
  return spawnSync(process.execPath, [TOOL_PATH, ...(args || [])], {
    cwd: cwd || BASE,
    encoding: 'utf-8',
    timeout: 30000,
  });
}

test('工具支持 --check 且当前仓库无漂移（退出码 0）', () => {
  const r = runTool(['--check']);
  assertEq(r.status, 0, `--check 失败:\n${(r.stdout || '') + (r.stderr || '')}`);
});

test('工具导出 buildInlineBlock：危险 </script> 会被自动转义', () => {
  let tool;
  try {
    tool = require(TOOL_PATH);
  } catch (e) {
    throw new Error(`无法 require 工具（需导出 API 且不自动执行）: ${e.message}`);
  }
  assertEq(typeof tool.buildInlineBlock, 'function', '缺少 buildInlineBlock 导出');
  const dangerous = '/* <script src="/x.js"></script> */\nwindow.TruthLoader={};';
  const block = tool.buildInlineBlock(dangerous);
  // 只检查 <script> 开标签之后、最终合法闭合标签之前的内容区
  const openEnd = block.indexOf('>') + 1;
  const contentArea = block.slice(openEnd, block.lastIndexOf('</script>'));
  assertEq(findScriptClose(contentArea), -1, '生成的内联块内容区仍含裸 </script>');
  assertIncludes(block, MARKER, '内联块缺少 data-truth-loader-inline 标记');
  assertIncludes(block, '<\\/script>', '未对闭合标签做转义');
});

test('injectIntoHtml 幂等：重复注入不产生多个块', () => {
  const { injectIntoHtml } = require(TOOL_PATH);
  const src = 'window.TruthLoader={};';
  const page = '<!doctype html><body><div data-truth-badge></div></body>';
  const once = injectIntoHtml(page, src).html;
  const twice = injectIntoHtml(once, src).html;
  const count = (twice.match(new RegExp(MARKER, 'g')) || []).length;
  assertEq(count, 1, '重复注入产生多个内联块');
  assertIncludes(twice, 'data-truth-badge', '注入时破坏了原页面内容');
});

test('injectIntoHtml 优先替换外部 script 引用', () => {
  const { injectIntoHtml } = require(TOOL_PATH);
  const page = '<html><body><script src="/assets/truth-loader.js"></script></body></html>';
  const result = injectIntoHtml(page, 'window.TruthLoader={};');
  assertEq(result.action, 'replace-external', `应替换外部引用，实际 ${result.action}`);
  assert(!/<script[^>]+src=["'][^"']*truth-loader\.js/.test(result.html), '外部引用未被替换');
  assertIncludes(result.html, MARKER, '未注入内联块');
});

test('injectIntoHtml 清理旧截断留下的孤儿 JS 后缀（事故复现）', () => {
  const { injectIntoHtml, buildInlineBlock } = require(TOOL_PATH);
  const src = 'window.TruthLoader = { get() {} };\nfunction fetchTruth() {}\n'.repeat(30);
  const good = buildInlineBlock(src);
  // 模拟事故结构：完整新块 + 裸露的源码后半段 + 孤立 </script>，且无新 <script> 开标签
  const orphan = '\n * data-format 说明：\n' +
    'function fetchTruth() { return _truthCache; }\n'.repeat(40) +
    '\nwindow.TruthLoader = { get: fetchTruth };\n' +
    '})();\n</script>\n';
  const page = `<html><body><div data-truth-badge></div>${good}${orphan}</body></html>`;
  const result = injectIntoHtml(page, src);
  assert(result.removedOrphans > 0, '未识别/清理孤儿残骸');
  // 用真实解析器确认 body 无裸露源码
  const dom = new JSDOM(result.html);
  const bodyText = dom.window.document.body.textContent;
  assert(!bodyText.includes('data-format 说明'), '清理后 body 仍含裸露源码');
  assertEq(dom.window.document.querySelectorAll('script').length, 1, '误删/多留了 script');
  dom.window.close();
});

// ============================================================================
// L5 变异自检：证明测试能抓住本次 bug
// ============================================================================
suite('L5 变异自检（测试有效性）');

test('findScriptClose 能识别注释中的危险 </script>（复现本次事故）', () => {
  const dangerous = '/* 示例: <script src="/x.js"></script> */\n(function(){})();';
  const idx = findScriptClose(dangerous);
  assert(idx > 0, '检测函数漏报裸 </script>');
});

test('JSDOM 能发现"注释含 </script>"导致的脚本截断', () => {
  const badHtml = `<!doctype html><body><div data-truth-badge></div>
<script ${MARKER}>
/* 示例 <script src="/x.js"></script> */
window.TruthLoader = { ok: true };
</script></body>`;
  const dom = new JSDOM(badHtml);
  const el = dom.window.document.querySelector(`script[${MARKER}]`);
  // 第一个 script 在注释处提前结束，querySelector 拿到的是被截断的脚本
  const truncated = !el || !el.textContent.includes('window.TruthLoader');
  assert(truncated, '变异样本未被识别为截断 — L2/L3 可能漏检');
  dom.window.close();
});

test('extractInlineBlock 对缺失标记返回 null（防止"零断言通过"）', () => {
  assertEq(extractInlineBlock('<html><body>no loader</body></html>'), null, '缺失标记应返回 null');
});
const TRANSACTION_POOL = Number(truth.quiz.files['quiz.json'].total).toLocaleString('en-US');
const DECOR_POOL = Number(truth.quiz.files['quiz_decor.json'].total).toLocaleString('en-US');
for (const testCase of [
  { domain: 'TRANSACTION', expected: TRANSACTION_POOL },
  { domain: 'DECOR', expected: DECOR_POOL },
  { domain: 'SPECIAL', expected: TRANSACTION_POOL },
]) {
  await testAsync(`学院 loader 在无全局领域变量时正确处理 ${testCase.domain}`, async () => {
    const html = fs.readFileSync(path.join(BASE, 'academy/index.html'), 'utf-8');
    const code = extractInlineBlock(html).content;
    const dom = new JSDOM(html, {
      runScripts: 'outside-only',
      url: `http://inline-test.local/academy/?domain=${testCase.domain}`,
    });
    const { window } = dom;
    const errors = [];
    captureUnhandledRejections(window, errors);
    window.fetch = makeFetchPolyfill();
    const initialCount = window.document.getElementById('academyQuizCount');
    assert(initialCount, '缺少 academyQuizCount 元素');
    window.eval(code);
    await new Promise(resolve => setTimeout(resolve, 120));
    const count = window.document.getElementById('academyQuizCount');
    assert(count, '缺少 academyQuizCount 元素');
    assert(count.textContent.trim().startsWith(testCase.expected),
      `${testCase.domain} 题量应为 ${testCase.expected}，实际 "${count.textContent}"；错误: ${errors.join('; ')}`);
    assertEq(errors.length, 0, `${testCase.domain} loader 异常: ${errors.join('; ')}`);
    window.close();
  });
}

} // end runAsyncSuites

// ============================================================================
// 主入口
// ============================================================================
(async function main() {
  await runAsyncSuites();

  console.log('\n================================================');
  console.log(`内联修复回归测试: ${passed}/${passed + failed} ✅`);
  if (failed > 0) {
    console.log(`\n❌ ${failed} 个失败:`);
    for (const f of failures) {
      console.log(`   - [${f.suite}] ${f.name}`);
      console.log(`     ${String(f.err.message).split('\n').slice(0, 3).join('\n     ')}`);
    }
    process.exit(1);
  }
  console.log('🎉 全部通过 — 内联产物安全、完整、与源文件同步');
})();
