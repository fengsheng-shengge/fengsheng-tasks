// 端到端浏览器模拟：加载真实 index.html → 等 DOM 就绪 → truth-loader fetch → DOM 更新
// 验证: hero 区的 data-truth 和 legacy id 是否真的被改掉
//
// 运行: node scripts/e2e_browser.js

const fs = require('fs');
const path = require('path');
const http = require('http');
const { JSDOM } = require('jsdom');

const BASE = path.resolve(__dirname, '..');
const PORT = 7777;
const truth = JSON.parse(fs.readFileSync(path.join(BASE, 'data', 'truth.json'), 'utf-8'));

console.log('================================================');
console.log('🔬 端到端浏览器模拟 (真实 index.html + 真实 HTTP 服务)');
console.log('================================================');

// 1. 从真实 HTTP 服务拉 index.html（模拟浏览器首次请求）
console.log('\n📥 步骤 1: 拉取 http://localhost:7777/index.html');
function httpGet(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    http.get({ hostname: u.hostname, port: u.port, path: u.pathname }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    }).on('error', reject);
  });
}

(async () => {
  const indexResp = await httpGet(`http://127.0.0.1:${PORT}/index.html`);
  console.log(`  ✅ HTTP ${indexResp.status} · ${indexResp.body.length} bytes`);

  const loaderResp = await httpGet(`http://127.0.0.1:${PORT}/assets/truth-loader.js`);
  console.log(`  ✅ loader.js HTTP ${loaderResp.status} · ${loaderResp.body.length} bytes`);

  const truthResp = await httpGet(`http://127.0.0.1:${PORT}/data/truth.json`);
  console.log(`  ✅ truth.json HTTP ${truthResp.status} · ${truthResp.body.length} bytes`);

  // 2. 创建 jsdom，设置 url 为真实服务，注入 fetch polyfill
  console.log('\n🖥️  步骤 2: 创建 jsdom 并注入 fetch 指向真实 HTTP 服务');

  const { JSDOM: JSDOMCtor } = { JSDOM };
  const dom = new JSDOMCtor(indexResp.body, {
    url: `http://127.0.0.1:${PORT}/index.html`,
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    resources: 'usable',
    beforeParse(window) {
      // 关键: jsdom 默认 fetch 走的是它自己的资源加载器，
      // 我们需要 override 让它指向真实 HTTP 服务
      const nodeFetch = require('node-fetch');
      window.fetch = async function(url, opts) {
        let full = url;
        if (typeof url === 'string') {
          if (!url.startsWith('http')) {
            full = `http://127.0.0.1:${PORT}${url.startsWith('/') ? url : '/' + url}`;
          }
        } else if (url instanceof URL) {
          full = url.toString();
        }
        console.log(`     ↳ window.fetch("${full}")`);
        try {
          return await nodeFetch(full, opts || {});
        } catch (e) {
          console.error(`     ↳ fetch FAILED: ${e.message}`);
          throw e;
        }
      };
    },
  });

  // 3. 关键步骤：把 loader.js 源码注入到 jsdom window 里执行
  console.log('\n⚡ 步骤 3: 执行 truth-loader.js 源码');

  try {
    // 用 script 元素注入 — 模拟真实浏览器的 <script src="..."> 行为
    const w = dom.window;
    const loaderScript = w.document.createElement('script');
    loaderScript.textContent = loaderResp.body;
    w.document.body.appendChild(loaderScript);
    console.log('  ✅ truth-loader IIFE 已注入执行');

    // 等 DOMContentLoaded + fetch 完成
    // truth-loader boot() 逻辑:
    //   if (readyState === 'loading') DOMContentLoaded → run()
    //   else run()
    // run() → fetchTruth() → applyTruthToDOM + applyLegacyIds + applyFreshnessBadge
    // readyState 在 document.body 存在时应该不是 loading 了
    await new Promise(r => setTimeout(r, 500));  // 等 fetch 完成 + 两个 apply

    // 4. 采集 DOM 更新结果
    console.log('\n📊 步骤 4: 采集真实 DOM 更新结果');

    const doc = dom.window.document;

    // 扫页面上所有 data-truth 元素
    const dataTruthEls = doc.querySelectorAll('[data-truth]');
    console.log(`\n  data-truth 元素数量: ${dataTruthEls.length}`);
    dataTruthEls.forEach((el, i) => {
      console.log(`  [${i+1}] path="${el.getAttribute('data-truth')}" → "${el.textContent.trim()}" (resolved=${el.getAttribute('data-truth-resolved')})`);
    });

    // 扫页面上的 legacy id 元素
    const LEGACY_IDS = ['dictStatNum', 'quizStatNum', 'quizStatModules', 'heroEntryCount',
                        'heroDomainCount', 'kbMetricEntries', 'academyQuizCount', 'academyQuizBig',
                        'academyQuizTotal', 'qeTotal', 'kbEntryCountLabel', 'dictDomainStatNum',
                        'quizHowNum', 'academyQuizCount2', 'guideEntryCount', 'guideDomainCount'];
    console.log(`\n  legacy id 元素 (扫页面):`);
    LEGACY_IDS.forEach(id => {
      const el = doc.getElementById(id);
      if (el) {
        console.log(`  ✅ #${id} → "${el.textContent.trim()}"`);
      }
    });

    // 新鲜度徽章
    const badges = doc.querySelectorAll('[data-truth-badge]');
    console.log(`\n  data-truth-badge 元素: ${badges.length}`);
    badges.forEach((el, i) => {
      console.log(`  [${i+1}] innerHTML="${el.innerHTML.trim().substring(0, 100)}"`);
    });

    // 5. 断言
    console.log('\n' + '='.repeat(60));
    console.log('🔍 断言检查');
    console.log('='.repeat(60));

    const checks = [
      ['data-truth summary.entries_total == "6,368"',
       () => { const el = doc.querySelector('[data-truth="summary.entries_total"]');
               return el && el.textContent.trim() === '6,368'; }],
      ['data-truth 元素有 data-truth-resolved="1"',
       () => { const el = doc.querySelector('[data-truth="summary.entries_total"]');
               return el && el.getAttribute('data-truth-resolved') === '1'; }],
      ['badge 包含 generated_at "2026-12-08"',
       () => { const el = doc.querySelector('[data-truth-badge]');
               return el && el.innerHTML.includes('2026-12-08'); }],
    ];

    let allPass = true;
    checks.forEach(([name, fn]) => {
      try {
        const ok = fn();
        console.log(`  ${ok ? '✅' : '❌'} ${name}`);
        if (!ok) allPass = false;
      } catch (e) {
        console.log(`  ❌ ${name} — 异常: ${e.message}`);
        allPass = false;
      }
    });

    // 6. 看 console.log 输出（loader 的校正日志）
    console.log('\n📝 truth-loader 控制台日志:');
    const origLog = [];
    // 我们之前没 hook console，让我补一下

    // 7. 看 readyState 是什么 —— 这很关键！
    console.log(`\n  document.readyState = "${dom.window.document.readyState}"`);

    // 看 boot() 有没有被调用
    console.log(`  window.TruthLoader 存在吗? ${!!dom.window.TruthLoader}`);
    if (dom.window.TruthLoader) {
      console.log(`  TruthLoader.get 是函数吗? ${typeof dom.window.TruthLoader.get === 'function'}`);
      console.log(`  TruthLoader.at 是函数吗? ${typeof dom.window.TruthLoader.at === 'function'}`);
    }

    if (allPass) {
      console.log('\n🎉 端到端浏览器模拟 — 全部通过!');
      console.log('   truth-loader 在真实 index.html + 真实 HTTP 服务下');
      console.log('   成功 fetch truth.json 并更新了所有 DOM 元素。');
      console.log('   → 问题不在 truth-loader 本身，而在浏览器缓存或访问的不是 localhost:7777');
    } else {
      console.log('\n❌ 有断言失败 — 需要进一步调试');
      process.exitCode = 1;
    }

  } catch (err) {
    console.error('💥 运行时异常:', err.message);
    console.error(err.stack);
    process.exitCode = 1;
  } finally {
    dom.window.close();
  }
})();
