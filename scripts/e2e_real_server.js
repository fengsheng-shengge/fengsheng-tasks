// 真实 HTTP 服务端到端测试：从 Node 静态服务拉 index.html → jsdom 执行 → 验证 DOM 更新
//
// 运行: node scripts/e2e_real_server.js
// （前提: serve_static.js 已在 7777 端口跑着）

const { JSDOM } = require('jsdom');
const nodeFetch = require('node-fetch');

const BASE = 'http://127.0.0.1:7777';

(async function main() {
  console.log('================================================');
  console.log('🔬 真实 HTTP 服务端到端测试 (Node static server + jsdom)');
  console.log('================================================');

  // 1. 从真实 HTTP 服务拉所有资源
  console.log('\n📥 步骤 1: 从 Node 静态服务拉取资源');
  const [indexResp, loaderResp, truthResp] = await Promise.all([
    nodeFetch(BASE + '/index.html'),
    nodeFetch(BASE + '/assets/truth-loader.js'),
    nodeFetch(BASE + '/data/truth.json'),
  ]);

  const indexHtml = await indexResp.text();
  const loaderCode = await loaderResp.text();
  const truthData = JSON.parse(await truthResp.text());

  console.log(`  ✅ index.html     HTTP ${indexResp.status} · ${indexHtml.length} bytes`);
  console.log(`  ✅ truth-loader.js HTTP ${loaderResp.status} · ${loaderCode.length} bytes`);
  console.log(`  ✅ truth.json     HTTP ${truthResp.status} · entries=${truthData.summary.entries_total}`);

  // 验证 Cache-Control 头
  console.log('\n🔒 Cache-Control 头检查:');
  console.log(`  index.html:     ${indexResp.headers.get('cache-control')}`);
  console.log(`  truth-loader:   ${loaderResp.headers.get('cache-control')}`);
  console.log(`  truth.json:     ${truthResp.headers.get('cache-control')}`);

  // 2. 创建 jsdom — 用真实 HTTP URL 让它自动 fetch 资源
  console.log('\n🖥️  步骤 2: 创建 jsdom (自动从真实服务 fetch script)');

  const dom = new JSDOM(indexHtml, {
    url: BASE + '/index.html',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    resources: 'usable',
    beforeParse(window) {
      // 关键: override fetch 指向我们的真实 HTTP 服务
      window.fetch = async function(url, opts) {
        let full = url;
        if (typeof url === 'string') {
          if (!url.startsWith('http')) {
            full = `${BASE}${url.startsWith('/') ? url : '/' + url}`;
          }
        } else if (url instanceof URL) {
          full = url.toString();
        }
        console.log(`     fetch("${full}")`);
        return nodeFetch(full, opts || {});
      };
    },
  });

  // 捕获 console
  const logs = [];
  const origLog = dom.window.console.log.bind(dom.window.console);
  const origWarn = dom.window.console.warn.bind(dom.window.console);
  dom.window.console.log = (...args) => { logs.push(['log', args.join(' ')]); origLog.apply(dom.window.console, args); };
  dom.window.console.warn = (...args) => { logs.push(['warn', args.join(' ')]); origWarn.apply(dom.window.console, args); };
  dom.window.console.error = (...args) => { logs.push(['error', args.join(' ')]); origLog.apply(dom.window.console, args); };

  // 3. 等待所有 script 加载 + 执行（包括异步 fetch truth.json）
  console.log('\n⏳ 步骤 3: 等待 script 加载 + truth-loader 执行...');
  console.log(`   readyState before wait = "${dom.window.document.readyState}"`);

  // truth-loader 启动逻辑：
  //   if (readyState === 'loading') addEventListener('DOMContentLoaded', run)
  //   else run()
  // jsdom runScripts=dangerously + resources=usable 会自动加载外部 script
  // 需要足够的时间让：
  //   a) lucide.min.js 加载 → OK
  //   b) tracker.js 加载 → OK（不存在会 404）
  //   c) truth-loader.js 加载 → IIFE 执行 → boot() → run() → fetchTruth() → apply*

  // 等久一点 — 让 resources queue 清空
  await new Promise(r => setTimeout(r, 1500));

  console.log(`   readyState after wait = "${dom.window.document.readyState}"`);

  // 4. 采集 DOM 更新结果
  const doc = dom.window.document;
  console.log('\n📊 步骤 4: DOM 更新结果采集');

  const dataTruths = doc.querySelectorAll('[data-truth]');
  console.log(`\n  data-truth 元素 (${dataTruths.length}):`);
  dataTruths.forEach((el, i) => {
    const path = el.getAttribute('data-truth');
    const val = el.textContent.trim();
    const resolved = el.getAttribute('data-truth-resolved');
    console.log(`    [${i+1}] "${path}" → "${val}" ${resolved === '1' ? '✅' : '⚠️ 未 resolved'}`);
  });

  const LEGACY_IDS = ['dictStatNum', 'quizStatNum', 'academyQuizCount', 'academyQuizBig',
                      'academyQuizTotal', 'qeTotal', 'kbEntryCountLabel',
                      'heroEntryCount', 'heroDomainCount', 'kbMetricEntries',
                      'guideEntryCount', 'guideDomainCount',
                      'quizStatModules', 'dictDomainStatNum', 'quizHowNum'];
  console.log(`\n  legacy id 元素 (页面上存在的):`);
  LEGACY_IDS.forEach(id => {
    const el = doc.getElementById(id);
    if (el) console.log(`    ✅ #${id} → "${el.textContent.trim()}"`);
  });

  const badges = doc.querySelectorAll('[data-truth-badge]');
  console.log(`\n  data-truth-badge (${badges.length}):`);
  badges.forEach((el, i) => {
    const inner = el.innerHTML.trim().substring(0, 150);
    console.log(`    [${i+1}] ${inner}`);
  });

  // TruthLoader 导出
  const TL = dom.window.TruthLoader;
  console.log(`\n  window.TruthLoader 导出: ${!!TL}`);

  // truth-loader 控制台日志
  console.log(`\n  truth-loader 控制台输出:`);
  logs.filter(([lvl, msg]) => msg.includes('truth-loader') ||
                               msg.includes('校正') ||
                               msg.includes('fetch')).forEach(([lvl, msg]) => {
    console.log(`    [${lvl}] ${msg}`);
  });

  // 5. 断言
  console.log(`\n${'='.repeat(60)}`);
  console.log(`🔍 断言检查`);
  console.log(`${'='.repeat(60)}`);

  const checks = [
    ['truth-loader IIFE 执行（导出 window.TruthLoader）',
     () => !!dom.window.TruthLoader],
    ['console 有 "truth-loader" 日志',
     () => logs.some(([lvl, msg]) => msg.includes('truth-loader'))],
    ['data-truth entries_total 被更新为 "6,368"（带千分位）',
     () => { const el = doc.querySelector('[data-truth="summary.entries_total"]');
             return el && el.textContent.trim() === '6,368'; }],
    ['data-truth 元素有 data-truth-resolved="1"',
     () => { const el = doc.querySelector('[data-truth="summary.entries_total"]');
             return el && el.getAttribute('data-truth-resolved') === '1'; }],
    ['badge 渲染 generated_at "2026-12-08"',
     () => { const el = doc.querySelector('[data-truth-badge]');
             return el && el.innerHTML.includes('2026-12-08'); }],
  ];

  let allPass = true;
  checks.forEach(([name, fn]) => {
    try {
      const ok = fn();
      if (!ok) allPass = false;
      console.log(`  ${ok ? '✅' : '❌'} ${name}`);
    } catch (e) {
      allPass = false;
      console.log(`  ❌ ${name} — 异常: ${e.message}`);
    }
  });

  // 6. lucide 是否有错误（可能阻断 script 执行）
  const lucideErrors = logs.filter(([lvl, msg]) =>
    (lvl === 'error' || lvl === 'warn') && (msg.includes('lucide') || msg.includes('Script error'))
  );
  console.log(`\n  lucide 相关错误: ${lucideErrors.length}`);
  lucideErrors.forEach(([lvl, msg]) => console.log(`    [${lvl}] ${msg.substring(0, 120)}`));

  console.log(`\n${'='.repeat(60)}`);
  if (allPass) {
    console.log(`🎉 真实 HTTP 服务端到端测试 — 全部通过!`);
    console.log(`\n   → truth-loader 在真实 HTML 中能正常 fetch + 更新 DOM`);
    console.log(`   → 问题完全定位: 是浏览器缓存了旧 HTML（无 data-truth 标记）`);
    console.log(`   → 新 Node 静态服务已加 Cache-Control: no-store 修复`);
  } else {
    console.log(`❌ 有断言失败`);
  }
  console.log(`${'='.repeat(60)}`);

  dom.window.close();
  process.exit(allPass ? 0 : 1);
})().catch(err => {
  console.error('💥 main() 异常:', err.message);
  console.error(err.stack);
  process.exit(1);
});
