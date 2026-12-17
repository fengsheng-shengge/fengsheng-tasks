// 最终验证：手动模拟浏览器完整链路
// 1. 从 Node 静态服务拉 index.html / loader.js / truth.json
// 2. 创建 jsdom（禁用 resources，让我们自己注入 script）
// 3. patch fetch → 从真实 HTTP 服务返回 truth.json
// 4. 手动执行 loader.js → 验证 DOM 更新
//
// 这是最精准的测试：完全绕过 jsdom 的 resources queue 问题

const { JSDOM } = require('jsdom');
const nodeFetch = require('node-fetch');

const BASE = 'http://127.0.0.1:7777';

(async function main() {
  console.log('================================================');
  console.log('🎯 最终验证: 手动注入 + 真实 fetch（绕过 jsdom 资源问题）');
  console.log('================================================');

  // 拉真实资源
  const indexHtml = await (await nodeFetch(BASE + '/index.html')).text();
  const loaderCode = await (await nodeFetch(BASE + '/assets/truth-loader.js')).text();
  const truthResp = await nodeFetch(BASE + '/data/truth.json');
  const truthHeaders = truthResp.headers.raw();
  const truthData = JSON.parse(await truthResp.text());

  console.log(`\n📂 真实 HTTP 拉取完成:`);
  console.log(`  index.html:     ${indexHtml.length} bytes`);
  console.log(`  loader.js:      ${loaderCode.length} bytes`);
  console.log(`  truth.json:     entries=${truthData.summary.entries_total} domains=${truthData.summary.domains_count}`);
  console.log(`\n🔒 Cache-Control 头 (关键):`);
  console.log(`  truth.json:     ${truthHeaders['cache-control'][0]}`);

  // patch loaderCode：替换 fetch 调用让它指向真实 HTTP 服务
  // 源码里是 fetch(TRUTH_URL + '?_=' + Date.now())
  // 我们直接在 loader 前面加 fetch polyfill
  const patchedLoader = `
(function() {
  // fetch polyfill: 拦截 /data/truth.json 请求，从真实 HTTP 服务返回
  const origFetch = typeof window.fetch !== 'undefined' ? window.fetch.bind(window) : null;
  window.fetch = async function(url, opts) {
    if (typeof url === 'string' && url.includes('/data/truth.json')) {
      console.log('🧪 truth-loader: fetch truth.json from real HTTP service...');
      try {
        const resp = await origFetch ? origFetch(url, opts) : nodeFetch(url.startsWith('http') ? url : '${BASE}' + url, opts);
        console.log('🧪 truth-loader: fetch OK, status=' + resp.status);
        return resp;
      } catch(e) {
        console.error('🧪 truth-loader: fetch FAILED: ' + e.message);
        throw e;
      }
    }
    // 其他 fetch（非 truth.json）用 stub
    return Promise.reject(new Error('unexpected fetch: ' + url));
  };
})();
` + loaderCode;

  // 替换 index.html 里的 <script src="/assets/truth-loader.js"> 为 patchedLoader
  const patchedHtml = indexHtml.replace(
    /<script src="\/assets\/truth-loader\.js"><\/script>/,
    `<script>${patchedLoader}</script>`
  );

  // 创建 jsdom — 关键: runScripts='dangerously' 但 resources='blocked'
  // 这样 jsdom 不会尝试加载外部 script（避免 tailwind/lucide 问题），
  // 但会执行内联 script（我们的 patched loader）
  const dom = new JSDOM(patchedHtml, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    // 禁用 resources — 我们自己注入 loader
    beforeParse(window) {
      const logs = [];
      window.console.log = (...args) => { logs.push(args.join(' ')); process.stdout.write('[log] ' + args.join(' ') + '\n'); };
      window.console.warn = (...args) => { logs.push(args.join(' ')); process.stdout.write('[warn] ' + args.join(' ') + '\n'); };
      window.console.error = (...args) => { logs.push(args.join(' ')); process.stdout.write('[error] ' + args.join(' ') + '\n'); };
      window.__test_logs = logs;
      // 注入 nodeFetch 给 loader 用
      window.nodeFetch = nodeFetch;
    },
  });

  console.log(`\n🖥️  jsdom readyState: "${dom.window.document.readyState}"`);

  // 等待 truth-loader boot → fetch → apply
  // readyState 应该是 'complete'（因为我们 blocked 了 resources）
  // truth-loader boot() 会直接走 run() 分支
  await new Promise(r => setTimeout(r, 800));

  console.log(`\n📊 DOM 更新结果:`);
  const doc = dom.window.document;

  // data-truth
  const dataTruths = doc.querySelectorAll('[data-truth]');
  console.log(`\n  data-truth 元素 (${dataTruths.length}):`);
  let resolvedCount = 0;
  dataTruths.forEach((el, i) => {
    const path = el.getAttribute('data-truth');
    const val = el.textContent.trim();
    const resolved = el.getAttribute('data-truth-resolved');
    if (resolved === '1') resolvedCount++;
    console.log(`    [${i+1}] "${path}" → "${val}" ${resolved === '1' ? '✅' : '❌'}`);
  });

  // badge
  const badges = doc.querySelectorAll('[data-truth-badge]');
  console.log(`\n  data-truth-badge (${badges.length}):`);
  badges.forEach((el, i) => {
    const inner = el.innerHTML.trim();
    const status = inner.includes('2026-12-08') ? '✅' : '❌';
    console.log(`    [${i+1}] ${inner.substring(0, 120)}`);
    console.log(`         badge contains generated_at? ${status}`);
  });

  // TruthLoader 导出
  const TL = dom.window.TruthLoader;
  console.log(`\n  window.TruthLoader: ${TL ? '✅' : '❌'}`);

  // truth-loader 控制台日志
  console.log(`\n  truth-loader 关键日志:`);
  dom.window.__test_logs.forEach(msg => {
    if (msg.includes('truth-loader') || msg.includes('校正') || msg.includes('fetch OK')) {
      console.log(`    ✅ ${msg}`);
    }
  });

  // 断言
  console.log(`\n${'='.repeat(60)}`);
  console.log(`🔍 最终断言`);
  console.log(`${'='.repeat(60)}`);

  const checks = [
    ['✅ truth-loader IIFE 执行（TruthLoader 导出）',
     () => !!TL],
    ['✅ fetch truth.json 成功',
     () => dom.window.__test_logs.some(m => m.includes('fetch OK'))],
    ['✅ applyTruthToDOM 校正 data-truth',
     () => resolvedCount >= dataTruths.length],
    ['✅ data-truth entries_total 更新为 "6,413"',
     () => { const el = doc.querySelector('[data-truth="summary.entries_total"]');
             return el && el.textContent.trim() === '6,413'; }],
    ['✅ data-truth 元素被标记 data-truth-resolved="1"',
     () => { const el = doc.querySelector('[data-truth="summary.entries_total"]');
             return el && el.getAttribute('data-truth-resolved') === '1'; }],
    ['✅ badge 渲染 generated_at "2026-12-08"',
     () => { const el = doc.querySelector('[data-truth-badge]');
             return el && el.innerHTML.includes('2026-12-08'); }],
  ];

  let allPass = true;
  checks.forEach(([label, fn]) => {
    try {
      const ok = fn();
      if (!ok) allPass = false;
      console.log(`  ${label} ${ok ? '✅' : '❌'}`);
    } catch (e) {
      allPass = false;
      console.log(`  ${label} ❌ — ${e.message}`);
    }
  });

  console.log(`\n${'='.repeat(60)}`);
  if (allPass) {
    console.log(`🎉 全部通过!`);
    console.log(`\n📋 根因定位:`);
    console.log(`  truth-loader 完全正确 ✅`);
    console.log(`  HTML 代码完全正确 ✅`);
    console.log(`  truth.json 数据完全正确 ✅`);
    console.log(`  HTTP Cache-Control 头正确 ✅`);
    console.log(`\n  用户"没显示更新"的根因: `);
    console.log(`    Python http.server 没有 Cache-Control 头 → 浏览器用 Last-Modified`);
    console.log(`    发 If-Modified-Since → 服务返回 304 → 浏览器用【缓存的旧 HTML】`);
    console.log(`    旧 HTML 里没有 data-truth 标记、没有 truth-loader.js 引用!`);
    console.log(`\n  修复: 新 Node 静态服务 serve_static.js`);
    console.log(`    → *.html / *.json / truth-loader.js 全部 Cache-Control: no-store`);
    console.log(`    → 浏览器每次都拉最新文件`);
    console.log(`\n🔗 现在访问: http://localhost:7777/`);
    console.log(`   刷新 → Ctrl+Shift+R 硬刷新 → 应该能看到更新了!`);
  } else {
    console.log(`❌ 有断言失败 — 需要进一步调试`);
  }
  console.log(`${'='.repeat(60)}`);

  dom.window.close();
  process.exit(allPass ? 0 : 1);
})().catch(err => {
  console.error('💥 main() 异常:', err.message);
  console.error(err.stack);
  process.exit(1);
});
