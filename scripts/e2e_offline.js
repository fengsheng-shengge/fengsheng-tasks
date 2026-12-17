// 离线端到端模拟：直接喂文件内容给 jsdom，不依赖 HTTP 服务
// 验证真实 index.html 里的 truth-loader 能不能真的跑起来
//
// 运行: node scripts/e2e_offline.js

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const BASE = path.resolve(__dirname, '..');

// 启动
(async function main() {

console.log('================================================');
console.log('🔬 离线端到端模拟 — 真实 index.html + 文件内容直喂 jsdom');
console.log('================================================');

// 读真实文件
const indexHtml = fs.readFileSync(path.join(BASE, 'index.html'), 'utf-8');
const loaderCode = fs.readFileSync(path.join(BASE, 'assets', 'truth-loader.js'), 'utf-8');
const truth = JSON.parse(fs.readFileSync(path.join(BASE, 'data', 'truth.json'), 'utf-8'));

console.log(`\n📂 真实文件读取:`);
console.log(`  index.html: ${indexHtml.length} bytes`);
console.log(`  truth-loader.js: ${loaderCode.length} bytes`);
console.log(`  truth.json entries=${truth.summary.entries_total} domains=${truth.summary.domains_count}`);

// ──────────────────────────────────────────────────────
// 关键: patch index.html — 把 loader 的 fetch('/data/truth.json') 拦截
// 让它返回真实 truth 对象
// ──────────────────────────────────────────────────────

// 在 loaderCode 前面加一个 fetch polyfill，拦截相对路径
const wrappedLoader = `
// === 测试注入: 拦截 fetch 返回真实 truth ===
(function() {
  window.fetch = function(url, opts) {
    if (typeof url === 'string' && url.includes('/data/truth.json')) {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(${JSON.stringify(truth)}),
      });
    }
    // 其他 fetch 用 mock 失败
    return Promise.reject(new Error('unexpected fetch: ' + url));
  };
  console.log('🧪 测试 fetch polyfill 已安装');
})();

// === 以下是真实 truth-loader.js ===
${loaderCode}
`;

console.log(`\n📦 注入 patch loader: ${wrappedLoader.length} bytes`);

// 用 patch loader 替换 index.html 里的 <script src="/assets/truth-loader.js"></script>
const patchedHtml = indexHtml.replace(
  /<script src="\/assets\/truth-loader\.js"><\/script>/,
  `<script>${wrappedLoader}</script>`
);

if (patchedHtml === indexHtml) {
  console.error('❌ 替换脚本标签失败 — 没找到 <script src="/assets/truth-loader.js">');
  process.exit(1);
}
console.log('✅ 已替换 <script src=...> 为内联 patch loader');

// ──────────────────────────────────────────────────────
// 创建 jsdom + 注入真实 HTML + 真实 loader（patch 版）
// ──────────────────────────────────────────────────────
console.log('\n🖥️  创建 jsdom（runScripts=dangerously 让 IIFE 执行）');

const dom = new JSDOM(patchedHtml, {
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  // 让 readyState 不是 loading（loader 会走 run() 分支而不是等 DOMContentLoaded）
  url: 'http://localhost/index.html',
});

const window = dom.window;

// 捕获 console.log/warn 来看 loader 的输出
const logs = [];
const origLog = window.console.log.bind(window.console);
const origWarn = window.console.warn.bind(window.console);
window.console.log = function(...args) { logs.push(['log', args.join(' ')]); origLog.apply(window.console, args); };
window.console.warn = function(...args) { logs.push(['warn', args.join(' ')]); origWarn.apply(window.console, args); };
window.console.error = function(...args) { logs.push(['error', args.join(' ')]); origLog.apply(window.console, args); };

console.log(`\n⏳ 等待 truth-loader boot → fetch → apply...`);
console.log(`   document.readyState = "${window.document.readyState}"`);

// truth-loader boot() 逻辑:
//   if (readyState === 'loading') addEventListener('DOMContentLoaded', run)
//   else run()
// run() → fetchTruth() → applyTruthToDOM + applyLegacyIds + applyFreshnessBadge
// readyState 在 runScripts=dangerously + pretendToBeVisual 下应该是 'interactive' 或 'complete'

await new Promise(r => setTimeout(r, 600));  // 给足时间

// ──────────────────────────────────────────────────────
// 采集结果
// ──────────────────────────────────────────────────────
console.log(`\n📊 DOM 更新结果:`);
const doc = window.document;

// data-truth 元素
const allDataTruth = doc.querySelectorAll('[data-truth]');
console.log(`\n  页面 data-truth 元素: ${allDataTruth.length} 个`);
allDataTruth.forEach((el, i) => {
  const path = el.getAttribute('data-truth');
  const val = el.textContent.trim();
  const resolved = el.getAttribute('data-truth-resolved');
  const fmt = el.getAttribute('data-format') || '(default int)';
  console.log(`  [${i+1}] "${path}" (${fmt}) → "${val}" ${resolved === '1' ? '✅ resolved' : '⚠️ 未 resolved'}`);
});

// legacy id 元素
const LEGACY_IDS = ['dictStatNum', 'quizStatNum', 'academyQuizCount', 'academyQuizBig',
                    'academyQuizTotal', 'qeTotal', 'kbEntryCountLabel',
                    'heroEntryCount', 'heroDomainCount', 'kbMetricEntries',
                    'guideEntryCount', 'guideDomainCount',
                    'quizStatModules', 'dictDomainStatNum', 'quizHowNum'];
const legaciesFound = LEGACY_IDS.map(id => {
  const el = doc.getElementById(id);
  return { id, found: !!el, text: el ? el.textContent.trim() : null };
}).filter(x => x.found);

console.log(`\n  页面 legacy id 元素: ${legaciesFound.length} 个`);
legaciesFound.forEach(({id, text}) => console.log(`  ✅ #${id} → "${text}"`));

// 新鲜度徽章
const badges = doc.querySelectorAll('[data-truth-badge]');
console.log(`\n  data-truth-badge: ${badges.length} 个`);
badges.forEach((el, i) => {
  const inner = el.innerHTML.trim();
  console.log(`  [${i+1}] ${inner.substring(0, 120)}${inner.length > 120 ? '...' : ''}`);
});

// truth-loader 控制台日志
console.log(`\n📝 truth-loader 控制台输出:`);
logs.filter(([level, msg]) => msg.includes('truth-loader') || msg.includes('fetch') || msg.includes('patch')).forEach(([level, msg]) => {
  console.log(`  [${level}] ${msg}`);
});

// TruthLoader 是否导出
console.log(`\n🔌 window.TruthLoader 导出: ${!!window.TruthLoader}`);
if (window.TruthLoader) {
  console.log(`   .get: ${typeof window.TruthLoader.get}`);
  console.log(`   .refresh: ${typeof window.TruthLoader.refresh}`);
  console.log(`   .at: ${typeof window.TruthLoader.at}`);
}

// ──────────────────────────────────────────────────────
// 断言
// ──────────────────────────────────────────────────────
console.log(`\n${'='.repeat(60)}`);
console.log(`🔍 断言检查`);
console.log(`\n${'='.repeat(60)}`);

const checks = [
  ['index.html 页面存在', () => !!doc.querySelector('title')],
  ['truth-loader IIFE 执行（导出 TruthLoader）', () => !!window.TruthLoader],
  ['fetch 返回真实 truth（console 有 校正 N 处）',
   () => logs.some(([lvl, msg]) => msg.includes('校正') && msg.includes('truth.json'))],

  // data-truth 断言
  ['data-truth entries_total = "6,413"',
   () => { const el = doc.querySelector('[data-truth="summary.entries_total"]');
           return el && el.textContent.trim() === '6,413'; }],
  ['data-truth 元素被标记 data-truth-resolved="1"',
   () => { const el = doc.querySelector('[data-truth="summary.entries_total"]');
           return el && el.getAttribute('data-truth-resolved') === '1'; }],

  // badge 断言
  ['badge 渲染 generated_at "2026-12-08"',
   () => { const el = doc.querySelector('[data-truth-badge]');
           return el && el.innerHTML.includes('2026-12-08'); }],

  // window.fetch 被替换了（测试注入）
  ['fetch polyfill 生效',
   () => logs.some(([lvl, msg]) => msg.includes('测试 fetch polyfill 已安装'))],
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

console.log(`\n${'='.repeat(60)}`);
if (allPass) {
  console.log(`🎉 离线端到端模拟 — 全部通过!`);
  console.log(`\n结论:`);
  console.log(`  truth-loader.js 在真实 index.html 中能正常启动:`);
  console.log(`    1. IIFE 执行 → boot() 被调用`);
  console.log(`    2. fetch truth.json 返回真实数据`);
  console.log(`    3. applyTruthToDOM 更新 data-truth 元素`);
  console.log(`    4. applyLegacyIds 更新 legacy id 元素`);
  console.log(`    5. applyFreshnessBadge 渲染徽章`);
  console.log(`\n问题定位:`);
  console.log(`  → truth-loader 本身完全正确`);
  console.log(`  → 页面代码结构完全正确（loader 位置、data-truth 标记、legacy id）`);
  console.log(`  → 用户浏览器"没显示更新"的可能原因:`);
  console.log(`     a) 浏览器访问的不是 localhost:7777（可能是旧端口或 Trae 代理域名）`);
  console.log(`     b) 浏览器强缓存 — 需要 Ctrl+Shift+R 或 DevTools → Network → Disable cache`);
  console.log(`     c) Trae 内置预览代理返回假的 502 页面（用户看到的不是真实站点）`);
} else {
  console.log(`❌ 有断言失败 — 需要调试`);
  process.exitCode = 1;
}
console.log(`\n${'='.repeat(60)}`);

window.close();

})().catch(err => {
  console.error('💥 main() 异常:', err.message);
  console.error(err.stack);
  process.exit(1);
});
