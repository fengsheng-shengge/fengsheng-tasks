#!/usr/bin/env node
/**
 * ============================================================
 * scripts/test_e2e_hard_refresh.js
 * ============================================================
 * 硬刷新后 truth-loader 真实浏览器渲染端到端验证
 *
 * 工作原理:
 *   1. 启动 / 确认 Node 静态服务 serve_static.js 运行
 *   2. 从真实 HTTP 拉取 HTML / truth-loader.js / truth.json
 *   3. 创建 JSDOM — 禁用外部资源加载（绕过 tailwind/lucide 依赖）
 *   4. 内联注入 patched loader（fetch polyfill → 真实 HTTP 服务）
 *   5. 等待 truth-loader boot → fetch truth.json → apply DOM
 *   6. 断言: window.TruthLoader 导出 / data-truth-resolved / legacy id 值 / badge 日期
 *
 * 运行:
 *   node scripts/test_e2e_hard_refresh.js              # 默认端口 7777
 *   node scripts/test_e2e_hard_refresh.js 7777          # 指定端口
 *   node scripts/test_e2e_hard_refresh.js 7777 --quiet  # 只输出汇总
 *
 * 与 test_truth_loader.js 的区别:
 *   - test_truth_loader.js: 纯函数单元测试（getTruthAtPath / formatValue / LEGACY_MAP）
 *   - test_e2e_hard_refresh.js: 端到端浏览器真实渲染链路验证
 *     （真实 HTTP 服务 + 真实 HTML + 真实 truth-loader IIFE）
 * ============================================================
 */

'use strict';

const { JSDOM } = require('jsdom');
const fetch = require('node-fetch');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

// ========== 配置 ==========
const portArg = process.argv.slice(2).find(a => /^\d+$/.test(a));
const BASE_PORT = parseInt(portArg || '7777', 10);
const QUIET = process.argv.includes('--quiet');
const BASE = `http://127.0.0.1:${BASE_PORT}`;

// 产品页面 — 每个页面列: 路径, 关键断言（只列适用于该页面的）
const PAGES = [
  {
    path: 'index.html',
    asserts: {
      truthLoaderExport: true,
      dataTruthAtLeast: 1,
      dataTruthResolvedAtLeast: 1,
      badgeContains: '__TRUTH_DATE__',
      entriesValue: '__ENTRIES_TOTAL__',
      consoleLogMustContain: 'truth-loader',
    }
  },
  {
    path: 'academy/index.html',
    asserts: {
      truthLoaderExport: true,
      // academy 用 legacy id，data-truth 数量 0 是正常的
      legacyAny: true,
      // 学院岗位考试口径（合并 qbank 后的理论上限），不是自测题 215
      legacyQuizBig: '__EXAM_MAX__',
      legacyQuizCount: '__EXAM_MAX__',
      badgeContains: '__TRUTH_DATE__',
      consoleLogMustContain: 'legacy id',
    }
  },
  {
    path: 'knowledge/index.html',
    asserts: {
      truthLoaderExport: true,
      legacyAny: true,
      badgeContains: '__TRUTH_DATE__',
      consoleLogMustContain: 'legacy id',
    }
  },
  {
    path: 'toolkit/index.html',
    asserts: {
      truthLoaderExport: true,
      dataTruthAtLeast: 1,
      dataTruthResolvedAtLeast: 1,
      badgeContains: '__TRUTH_DATE__',
      entriesValue: '__ENTRIES_TOTAL__',
      consoleLogMustContain: 'truth-loader',
    }
  },
  {
    path: 'dictionary/index.html',
    asserts: {
      truthLoaderExport: true,
      dataTruthAtLeast: 1,
      dataTruthResolvedAtLeast: 1,
      badgeContains: '__TRUTH_DATE__',
      entriesValue: '__ENTRIES_TOTAL__',
      consoleLogMustContain: 'truth-loader',
    }
  },
  {
    path: 'workspace/index.html',
    asserts: {
      truthLoaderExport: true,
      legacyAny: true,
      badgeContains: '__TRUTH_DATE__',
      consoleLogMustContain: 'legacy id',
    }
  },
  {
    path: 'about/index.html',
    asserts: {
      truthLoaderExport: true,
      dataTruthAtLeast: 1,
      dataTruthResolvedAtLeast: 1,
      badgeContains: '__TRUTH_DATE__',
      entriesValue: '__ENTRIES_TOTAL__',
      consoleLogMustContain: 'truth-loader',
    }
  },
  {
    path: 'scene/index.html',
    asserts: {
      truthLoaderExport: true,
      // scene 只有 loader + badge，没有 data-truth / legacy id 被覆盖
      // badge 渲染 = truth-loader 跑了的充分证据
      badgeContains: '__TRUTH_DATE__',
    }
  },
  {
    path: 'wotu/index.html',
    asserts: {
      truthLoaderExport: true,
      dataTruthAtLeast: 1,
      dataTruthResolvedAtLeast: 1,
      badgeContains: '__TRUTH_DATE__',
      consoleLogMustContain: 'truth-loader',
    }
  },
  {
    path: 'agent-academy/index.html',
    asserts: {
      truthLoaderExport: true,
      dataTruthAtLeast: 1,
      dataTruthResolvedAtLeast: 1,
      badgeContains: '__TRUTH_DATE__',
      entriesValue: '__ENTRIES_TOTAL__',
      consoleLogMustContain: 'truth-loader',
    }
  },
  {
    path: 'academy/exam/index.html',
    asserts: {
      truthLoaderExport: true,
      // 只有 loader + badge
      badgeContains: '__TRUTH_DATE__',
    }
  },
  {
    path: 'knowledge/quiz/index.html',
    asserts: {
      truthLoaderExport: true,
      // 只有 loader + badge（题库动态化由 quiz 页面自己 fetch v3 文件实现）
      badgeContains: '__TRUTH_DATE__',
    }
  },
  {
    path: 'care-test/index.html',
    asserts: {
      truthLoaderExport: true,
      // 只有 loader + badge（data-truth 在测评 report 页面才动态渲染）
      badgeContains: '__TRUTH_DATE__',
    }
  },
];

// 这些 legacy id 应该被 truth-loader INTEGER_IDS 白名单覆盖
const LEGACY_IDS_CHECK = [
  'dictStatNum', 'dictDomainStatNum', 'quizStatNum', 'quizStatModules',
  'quizHowNum', 'heroEntryCount', 'heroDomainCount', 'kbMetricEntries',
  'guideEntryCount', 'guideDomainCount',
  'academyQuizCount', 'academyQuizCount2', 'academyQuizBig',
  'academyQuizTotal', 'qeTotal', 'kbEntryCountLabel'
];

// ========== 启动 / 检查 HTTP 服务 ==========
async function ensureServer() {
  try {
    const resp = await fetch(`${BASE}/data/truth.json`);
    if (resp.status === 200) {
      if (!QUIET) console.log(`  ✅ 已有 Node 静态服务在 ${BASE} 运行`);
      return true;
    }
  } catch (e) { /* 服务没跑 */ }

  if (!QUIET) console.log(`  🔧 Node 静态服务未运行，正在启动...`);
  const serveScript = path.join(__dirname, 'serve_static.js');
  const child = spawn('node', [serveScript, String(BASE_PORT)], {
    stdio: 'ignore',
    detatched: true,
  });
  child.unref();

  // 等最多 5 秒
  for (let i = 0; i < 10; i++) {
    await new Promise(r => setTimeout(r, 500));
    try {
      const r2 = await fetch(`${BASE}/data/truth.json`);
      if (r2.status === 200) {
        if (!QUIET) console.log(`  ✅ Node 静态服务已启动: ${BASE}`);
        return true;
      }
    } catch (e) { /* retry */ }
  }
  throw new Error(`无法在 ${BASE} 启动/连接 Node 静态服务`);
}

// ========== 拉取 truth.json 作断言基准 ==========
async function fetchTruth() {
  const resp = await fetch(`${BASE}/data/truth.json?_=${Date.now()}`);
  if (!resp.ok) throw new Error(`truth.json HTTP ${resp.status}`);
  return resp.json();
}

// ========== 指标可加载性守卫 ==========
// truth.json 计入的每个题库文件，必须能通过真实 HTTP 拿到 JSON，
// 且 questions 实际长度与指标一致。防止把“本地生成但未部署”的题量算进去。
async function verifyPublishedQuizFiles(truth) {
  const failures = [];
  const files = Object.keys(truth.quiz?.files || {});
  // 本地静态目录可能含有未提交文件，HTTP 可访问 ≠ 会部署。
  // 因此先要求 truth.files 必须全部在 git 跟踪清单内。
  let tracked = new Set();
  try {
    const { execFileSync } = require('child_process');
    const out = execFileSync('git', ['ls-files', 'data/v3/quiz*.json'], {
      cwd: path.resolve(__dirname, '..'), encoding: 'utf8',
    });
    tracked = new Set(out.split('\n').map(l => path.basename(l.trim())).filter(Boolean));
  } catch (e) {
    failures.push(`无法读取 git 跟踪清单: ${e.message}`);
  }
  for (const name of files) {
    if (tracked.size && !tracked.has(name)) {
      failures.push(`${name}: 未被 git 跟踪，不会随 Cloudflare 部署，禁止计入对外题量`);
    }
  }
  let sum = 0;
  for (const name of files) {
    const url = `${BASE}/data/v3/${name}?_=${Date.now()}`;
    try {
      const resp = await fetch(url);
      const ctype = resp.headers.get('content-type') || '';
      if (!resp.ok) { failures.push(`${name}: HTTP ${resp.status}`); continue; }
      if (!ctype.includes('application/json')) {
        failures.push(`${name}: content-type=${ctype || '(空)'}（可能是 SPA HTML 回退）`);
        continue;
      }
      const data = await resp.json();
      const actual = Array.isArray(data.questions) ? data.questions.length : -1;
      const expected = truth.quiz.files[name].total;
      if (actual !== expected) {
        failures.push(`${name}: 实际 ${actual} 题，truth 记录 ${expected}`);
      } else {
        sum += actual;
      }
    } catch (e) {
      failures.push(`${name}: ${e.message}`);
    }
  }
  if (sum !== truth.summary.quiz_total_questions) {
    failures.push(`quiz_total=${truth.summary.quiz_total_questions}，可加载文件合计=${sum}`);
  }
  return { files: files.length, sum, failures };
}

// ========== 核心: 跑单个页面的硬刷新验证 ==========
async function testPage(pageConfig, truth) {
  const result = {
    page: pageConfig.path,
    status: 'PENDING',
    checks: [],       // [{name, pass, detail}]
    info: [],         // 信息性输出（不算 pass/fail）
    errors: [],
    consoleLog: [],
  };

  try {
    // 1. 真实 HTTP 拉取 HTML
    const htmlResp = await fetch(`${BASE}/${pageConfig.path}?_=${Date.now()}`);
    if (!htmlResp.ok) throw new Error(`HTTP ${htmlResp.status} 拉 ${pageConfig.path}`);
    let html = await htmlResp.text();

    // 2. 检查 HTML 里是否有 truth-loader 标记（外部引用或内联块均可）
    if (!html.includes('truth-loader.js') && !html.includes('data-truth-loader-inline')) {
      throw new Error('HTML 里没有 truth-loader 引用 — 页面未注入 loader');
    }

    // 2b. 内联完整性（HTTP 层）：带 data-truth-loader-inline 的 script 必须是
    //     完整 IIFE。防止源码注释/字符串中的裸 </script> 提前闭合标签 ——
    //     旧版测试会删掉所有 <script> 再 eval 外部源码，恰好漏掉这个事故。
    const inlineMatch = html.match(
      /<script[^>]*data-truth-loader-inline[^>]*>([\s\S]*?)<\/script>/i
    );
    if (inlineMatch) {
      const inlineCode = inlineMatch[1];
      if (!inlineCode.includes('window.TruthLoader')) {
        throw new Error('内联 truth-loader 被截断：缺少 window.TruthLoader 导出（检查裸 </script>）');
      }
      if (!inlineCode.trim().endsWith('})();')) {
        throw new Error('内联 truth-loader 被截断：缺少 IIFE 结尾 })();');
      }
    }

    // 3. 真实 HTTP 拉取 truth-loader.js 源码
    const loaderResp = await fetch(`${BASE}/assets/truth-loader.js?_=${Date.now()}`);
    if (!loaderResp.ok) throw new Error(`truth-loader.js HTTP ${loaderResp.status}`);
    let loaderCode = await loaderResp.text();

    // 4. 构造 truth-loader patch: 拦截 fetch → 指向真实 HTTP 服务
    //    用 IIFE 包裹, 在 truth-loader.js 之前注入
    const patchedLoader = `
(function() {
  const origFetch = typeof window.fetch !== 'undefined' ? window.fetch.bind(window) : null;
  window.fetch = async function(url, opts) {
    let full = typeof url === 'string' ? url : url.toString();
    if (full.includes('/data/truth.json')) {
      // 走真实 HTTP 服务
      if (!full.startsWith('http')) full = '${BASE}' + (full.startsWith('/') ? full : '/' + full);
      return origFetch ? origFetch(full, opts) : fetch(full, opts);
    }
    // 非 truth.json 请求: 返回一个最小 stub（避免 tailwind/lucide 等外部资源）
    return Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
  };
  // lucide stub
  window.lucide = { createIcons() {} };
})();
${loaderCode}
    `.trim();

    // 5. 清理 HTML 里所有 <script> 标签 — 完全绕开 jsdom 的 script 加载机制
    //    runScripts='dangerously' + 原始 HTML 会触发 tailwind/lucide 加载链路（jsdom 会自动 fetch 外部资源）
    //    我们用 vm.runInContext 手动执行 truth-loader IIFE，不需要任何 HTML 里的 script
    //    只保留 truth-loader 的 data-truth / legacy id / badge 等 DOM 元素
    html = html.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '');

    // 6. 创建 JSDOM — runScripts='dangerously' 允许后续用 dom.window.eval() 手动注入 truth-loader
    //    但 HTML 里我们已经清理掉所有 <script> 标签了，所以不会自动执行任何原始页面 script
    let dom;
    try {
      dom = new JSDOM(html, {
        runScripts: 'dangerously',
        pretendToBeVisual: true,
        url: `${BASE}/${pageConfig.path}`,
        beforeParse(window) {
          // 捕获 console
          const orig = window.console.log.bind(window.console);
          window.console.log = (...args) => {
            result.consoleLog.push(args.join(' '));
            orig.apply(window.console, args);
          };
          window.console.warn = (...args) => {
            result.consoleLog.push('[WARN] ' + args.join(' '));
            orig.apply(window.console, args);
          };
          window.console.error = (...args) => {
            result.consoleLog.push('[ERROR] ' + args.join(' '));
            orig.apply(window.console, args);
          };
        },
      });
    } catch (e) {
      throw new Error(`JSDOM 创建失败: ${e.message}`);
    }

    // 7. 手动注入 truth-loader IIFE 到 jsdom window
    //    关键: 先用 dom.window.fetch = nodeFetch 绑定 node-fetch 到 jsdom window
    //    然后 eval 注入 truth-loader.js（它内部会调用 window.fetch('/data/truth.json')）
    dom.window.fetch = async function(url, opts) {
      let full = typeof url === 'string' ? url : url.toString();
      if (full.includes('/data/truth.json')) {
        if (!full.startsWith('http')) full = `${BASE}` + (full.startsWith('/') ? full : '/' + full);
        return fetch(full, opts || {});  // node-fetch (闭包引用)
      }
      // truth-loader 只会 fetch truth.json，其他请求兜底返回空
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    };

    try {
      dom.window.eval(loaderCode);  // 真实 truth-loader.js IIFE
    } catch (e) {
      throw new Error(`truth-loader IIFE 执行失败: ${e.message}`);
    }

    // 8. 等待 truth-loader boot → fetch → apply
    //    boot() 会检查 document.readyState — JSDOM 的 readyState 是什么？
    //    我们不传 runScripts，DOM 解析完 readyState 应该是 'complete'
    //    truth-loader boot(): if (readyState === 'loading') addEventListener('DOMContentLoaded', run); else run();
    //    → 应该直接走 run() 分支 → fetchTruth() → 但 truth-loader 里的 fetch 是 async 的!
    //    我们的 polyfill 返回 Promise → truth-loader 内部的 await fetch() 会异步执行
    //    所以这里要等足够长的时间
    await new Promise(r => setTimeout(r, 1500));

    const doc = dom.window.document;
    const cfg = pageConfig.asserts;

    // 8. 逐断言
    function addCheck(name, pass, detail) {
      result.checks.push({ name, pass, detail: detail || '' });
    }

    // truthLoader 导出
    const tlExport = !!dom.window.TruthLoader;
    addCheck('truthLoader 导出 window.TruthLoader', tlExport,
      tlExport ? '✓' : 'truth-loader IIFE 未执行');

    // data-truth 统计
    const dataTruths = doc.querySelectorAll('[data-truth]');
    const resolved = doc.querySelectorAll('[data-truth][data-truth-resolved="1"]');
    // 信息性输出: data-truth 元素数（不算 pass/fail）
    result.info.push(`data-truth=${dataTruths.length} resolved=${resolved.length}`);

    if (cfg.dataTruthAtLeast !== undefined) {
      addCheck(`data-truth 数量 >= ${cfg.dataTruthAtLeast}`, dataTruths.length >= cfg.dataTruthAtLeast,
        `实际 ${dataTruths.length}`);
    }
    if (cfg.dataTruthResolvedAtLeast !== undefined) {
      addCheck(`data-truth-resolved >= ${cfg.dataTruthResolvedAtLeast}`, resolved.length >= cfg.dataTruthResolvedAtLeast,
        `实际 ${resolved.length}`);
    }

    // data-truth entries_total 值（期望值随 truth.json 走，不写死存量条数）
    const entriesTotalText = Number(truth.summary.entries_total).toLocaleString('en-US');
    if (cfg.entriesValue !== undefined) {
      const el = doc.querySelector('[data-truth="summary.entries_total"]');
      const val = el?.textContent?.trim();
      const expected = cfg.entriesValue === '__ENTRIES_TOTAL__'
        ? entriesTotalText : cfg.entriesValue;
      addCheck(`entries_total 值 == "${expected}"`, val === expected, `实际 "${val}"`);
    }

    // legacy ids 存在
    const foundLegacy = [];
    LEGACY_IDS_CHECK.forEach(id => {
      const el = doc.getElementById(id);
      if (el) foundLegacy.push({ id, text: el.textContent.trim() });
    });
    if (cfg.legacyAny) {
      addCheck(`legacy id 被 truth-loader 覆盖`, foundLegacy.length > 0,
        foundLegacy.length > 0
          ? foundLegacy.map(l => `${l.id}="${l.text}"`).join(', ')
          : '页面上没找到任何 INTEGER_IDS 白名单里的 legacy id');
    }
    const examMax = Number(truth.summary.exam_transaction_max_questions).toLocaleString('en-US');
    if (cfg.legacyQuizBig) {
      const el = doc.getElementById('academyQuizBig');
      const expected = cfg.legacyQuizBig === '__EXAM_MAX__' ? examMax : cfg.legacyQuizBig;
      // big 节点内含 <small>道</small>，textContent 为 "240道"
      const actual = el?.firstChild?.nodeValue?.trim() || el?.textContent?.trim();
      addCheck(`legacy #academyQuizBig 数字 == "${expected}"`,
        actual === expected, `实际 "${actual}"`);
      addCheck('academyQuizBig 保留「道」单位',
        !!el?.querySelector('small'), `small 节点: ${!!el?.querySelector('small')}`);
    }
    if (cfg.legacyQuizCount) {
      const el = doc.getElementById('academyQuizCount');
      const expected = cfg.legacyQuizCount === '__EXAM_MAX__' ? examMax : cfg.legacyQuizCount;
      addCheck(`legacy #academyQuizCount == "${expected}"`,
        el?.textContent?.trim() === expected, `实际 "${el?.textContent?.trim()}"`);
    }

    // badge
    const badge = doc.querySelector('[data-truth-badge]');
    if (cfg.badgeContains !== undefined) {
      const expectedBadge = cfg.badgeContains === '__TRUTH_DATE__'
        ? truth.meta.generated_at : cfg.badgeContains;
      addCheck(`badge 含 "${expectedBadge}"`,
        !!badge && badge.textContent.includes(expectedBadge),
        badge?.textContent?.trim() || 'badge 元素不存在');
    }

    // truth-loader console 日志（可选：只有 cfg 配置了才检查）
    if (cfg.consoleLogMustContain !== undefined) {
      const hasLog = result.consoleLog.some(l => l.includes(cfg.consoleLogMustContain));
      addCheck(`truth-loader console 含 "${cfg.consoleLogMustContain}"`, hasLog,
        hasLog ? result.consoleLog.filter(l => l.includes(cfg.consoleLogMustContain)).join('; ')
               : '控制台没有匹配的日志');
    }

    // 汇总 PASS / FAIL
    const allPass = result.checks.every(c => c.pass);
    result.status = allPass ? 'PASS' : 'FAIL';

    dom.window.close();
  } catch (err) {
    result.status = 'ERROR';
    result.errors.push(err.message);
    result.errors.push(err.stack?.split('\n').slice(0, 3).join('\n'));
  }

  return result;
}

// ========== 主流程 ==========
async function main() {
  const start = Date.now();

  console.log('================================================');
  console.log('🚀 truth-loader 硬刷新端到端验证');
  console.log(`   Node 静态服务: ${BASE}`);
  console.log(`   truth.json:  ${BASE}/data/truth.json`);
  console.log(`   truth-loader: ${BASE}/assets/truth-loader.js`);
  console.log('================================================\n');

  // Step 1: 前置检查
  if (!QUIET) console.log('📋 前置检查');
  await ensureServer();

  // 验证 truth.json 含关键数据
  let truth;
  try {
    truth = await fetchTruth();
    if (!QUIET) console.log(`  ✅ truth.json 可访问: entries=${truth.summary.entries_total.toLocaleString()} domains=${truth.summary.domains_count} quiz=${truth.summary.quiz_total_questions.toLocaleString()}\n`);
  } catch (e) {
    console.error(`  ❌ truth.json 拉取失败: ${e.message}`);
    process.exit(1);
  }

  // 验证 truth 中计入的题库都真实可加载（口径 vs 部署一致性）
  const quizGuard = await verifyPublishedQuizFiles(truth);
  if (quizGuard.failures.length) {
    console.error(`  ❌ 题库指标可加载性校验失败（${quizGuard.files} 个文件）:`);
    quizGuard.failures.forEach(f => console.error(`     - ${f}`));
    process.exit(1);
  }
  if (!QUIET) {
    console.log(`  ✅ 题库口径与可部署文件一致: ${quizGuard.files} 个文件 / ${quizGuard.sum} 题\n`);
  }

  // 验证 Cache-Control 头（确保浏览器不会缓存旧 HTML）
  const cc = await (await fetch(`${BASE}/index.html`)).headers.get('cache-control') || '';
  if (!QUIET) console.log(`  🔒 index.html Cache-Control: ${cc || '(无)'}`);
  if (cc.includes('no-store')) {
    if (!QUIET) console.log(`  ✅ Cache-Control: no-store 已设置 — 浏览器不会缓存旧 HTML\n`);
  } else {
    console.log(`  ⚠️  Cache-Control 没含 no-store — 浏览器可能缓存旧版本!`);
    console.log(`     请用: node scripts/serve_static.js ${BASE_PORT}`);
    process.exit(1);
  }

  // Step 2: 逐个页面跑验证
  if (!QUIET) console.log(`🔍 硬刷新验证 ${PAGES.length} 个产品页面\n`);

  const results = [];
  for (const page of PAGES) {
    if (!QUIET) {
      process.stdout.write(`  📄 ${page.path.padEnd(28)} ... `);
    }
    const r = await testPage(page, truth);
    results.push(r);
    if (!QUIET) {
      const icon = r.status === 'PASS' ? '✅' : (r.status === 'FAIL' ? '❌' : '💥');
      const failed = r.checks.filter(c => !c.pass).length;
      if (r.status === 'PASS') {
        console.log(`✅ (${r.checks.length} checks PASS)`);
      } else if (r.status === 'FAIL') {
        console.log(`❌ (${r.checks.length - failed}/${r.checks.length} PASS, ${failed} FAIL)`);
      } else {
        console.log(`💥 ERROR: ${r.errors[0] || 'unknown'}`);
      }
    }
  }

  // Step 3: 生成汇总
  const total = results.length;
  const passCount = results.filter(r => r.status === 'PASS').length;
  const failCount = results.filter(r => r.status === 'FAIL').length;
  const errorCount = results.filter(r => r.status === 'ERROR').length;
  const elapsed = ((Date.now() - start) / 1000).toFixed(1);

  console.log('\n================================================');
  console.log('📊 汇总');
  console.log('================================================');

  // Markdown 表格
  console.log('\n| 页面 | truthLoader | data-truth | resolved | legacy | badge | 状态 |');
  console.log('|---|---|---|---|---|---|---|');
  results.forEach(r => {
    const tlP = r.checks.find(c => c.name.includes('truthLoader 导出'))?.pass;
    const dtC = r.checks.find(c => c.name.includes('data-truth 元素数'))?.detail?.split('=')[1]?.trim() || '?';
    const badP = r.checks.find(c => c.name.includes('badge 含'))?.pass;
    const lgP = r.checks.find(c => c.name.includes('legacy id 被'))?.pass;
    const st = r.status === 'PASS' ? '✅' : (r.status === 'FAIL' ? '❌' : '💥');
    console.log(`| ${r.page.padEnd(24)} | ${tlP ? '✅' : '❌  '} | ${dtC} | ${dtC.includes('/') ? dtC.split('/')[0] : dtC} | ${lgP !== undefined ? (lgP ? '✅' : '❌  ') : '-'} | ${badP !== undefined ? (badP ? '✅' : '❌  ') : '-'} | ${st} |`);
  });

  console.log(`\n  总计: ${passCount}/${total} ✅  ${failCount > 0 ? failCount + ' ❌  ' : ''}${errorCount > 0 ? errorCount + ' 💥  ' : ''}耗时 ${elapsed}s`);

  // 失败详情
  if (failCount > 0 || errorCount > 0) {
    console.log('\n❌ 失败详情:');
    results.filter(r => r.status !== 'PASS').forEach(r => {
      console.log(`\n  📄 ${r.page}`);
      r.errors.forEach(e => console.log(`    💥 ${e}`));
      r.checks.filter(c => !c.pass).forEach(c => {
        console.log(`    ❌ ${c.name}${c.detail ? ' — ' + c.detail : ''}`);
      });
    });
  } else {
    console.log('\n🎉 全部通过!');
  }

  console.log('\n📌 truth.json 基准值:');
  console.log(`   entries=${truth.summary.entries_total.toLocaleString()}  domains=${truth.summary.domains_count}  quiz=${truth.summary.quiz_total_questions.toLocaleString()}`);
  console.log(`   meta.generated_at=${truth.meta.generated_at}`);
  console.log('\n💡 如何在真实浏览器验证:');
  console.log(`   1. 打开 http://localhost:${BASE_PORT}/`);
  console.log(`   2. Ctrl+Shift+R (硬刷新) 或 URL 加 ?_=timestamp`);
  console.log(`   3. 底部应显示 "数据更新于 ${truth.meta.generated_at}"`);
  console.log(`   4. DevTools → Console 应看到 "📚 truth-loader: 已从 truth.json 校正 N 处"`);
  console.log('================================================');

  process.exit(passCount === total ? 0 : 1);
}

main().catch(err => {
  console.error('💥 main() 异常:', err.message);
  process.exit(1);
});
