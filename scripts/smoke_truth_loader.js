// 真实浏览器运行时模拟 — 启动一个 mock http server，把 truth-loader.js 完整跑一遍
// 验证: fetch("/data/truth.json") → applyTruthToDOM → applyLegacyIds → applyFreshnessBadge
//
// 运行: node scripts/smoke_truth_loader.js

const http = require('http');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const BASE = path.resolve(__dirname, '..');
const truthPath = path.join(BASE, 'data', 'truth.json');
const loaderPath = path.join(BASE, 'assets', 'truth-loader.js');
const truth = JSON.parse(fs.readFileSync(truthPath, 'utf-8'));
const loaderCode = fs.readFileSync(loaderPath, 'utf-8');

// 期望值一律从 truth.json 现读，避免把数字写死在断言里（truth 会持续刷新）
const fmtInt = n => Number(n).toLocaleString('en-US');
const EXPECT = {
  entries:    fmtInt(truth.summary.entries_total),
  quizTotal:  fmtInt(truth.summary.quiz_total_questions),
  domains:    fmtInt(truth.summary.domains_count),
  // 无 domain 参数时 academyQuizCount 映射 summary.exam_transaction_max_questions（见 truth-loader LEGACY_MAP）
  academyQuiz: fmtInt(truth.summary.exam_transaction_max_questions),
};

console.log('================================================');
console.log('🚀 truth-loader 运行时烟雾测试（真实 jsdom + HTTP mock）');
console.log('================================================');
console.log(`truth.json: entries=${truth.summary.entries_total}, domains=${truth.summary.domains_count}, quiz=${truth.summary.quiz_total_questions}`);
console.log(`loader.js: ${loaderCode.split('\n').length} 行`);
console.log();

// ──────────────────────────────────────────────────────
// 1. 启动一个 mock HTTP server
// ──────────────────────────────────────────────────────
const PORT = 18999;
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/data/truth.json')) {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8',
                         'Cache-Control': 'no-cache' });
    res.end(JSON.stringify(truth));
  } else if (req.url.startsWith('/assets/truth-loader.js')) {
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
    res.end(loaderCode);
  } else {
    res.writeHead(404);
    res.end('not found: ' + req.url);
  }
});

server.listen(PORT, '127.0.0.1', async () => {
  console.log(`✅ Mock HTTP server running on http://127.0.0.1:${PORT}`);

  // ──────────────────────────────────────────────────────
  // 2. 创建 jsdom，配置 fetch 走 mock server
  // ──────────────────────────────────────────────────────
  // 关键: jsdom 的 fetch 默认发真实 HTTP。我们需要让它指向本地 mock。
  // 简单做法: 用 beforeParse 注入 fetch polyfill
  const html = `<!doctype html>
<html>
<head>
  <title>smoke test</title>
</head>
<body>
  <h1>运行时烟雾测试</h1>

  <!-- data-truth 标记 -->
  <span id="entryCount" data-truth="summary.entries_total" data-format="int">0</span> 条词条
  <span id="quizCount"  data-truth="summary.quiz_total_questions">0</span> 道题库
  <span id="domCount"   data-truth="summary.domains_count">0</span> 个知识域

  <!-- legacy id 标记 -->
  <span id="dictStatNum">old</span>
  <span id="quizStatNum">old</span>
  <span id="academyQuizCount">old</span>
  <span id="dictDomainStatNum">old</span>
  <span id="kbEntryCountLabel">old</span>

  <!-- 新鲜度徽章 -->
  <div data-truth-badge>loading...</div>

  <!-- 这里会被 loader 替换 -->
</body>
</html>`;

  // 用 runScripts: 'dangerously' 来执行 IIFE loader
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    resources: 'usable',
    url: `http://127.0.0.1:${PORT}/test.html`,  // 关键: 让相对 URL 解析到 mock server
    beforeParse(window) {
      // 注入 XMLHttpRequest / fetch 走我们的 mock server
      // 用 window.fetch override，让 loader 的 fetch('/data/truth.json') 走本地 server
      window.fetch = function(url, opts) {
        let full = url;
        if (typeof url === 'string' && !url.startsWith('http')) {
          full = `http://127.0.0.1:${PORT}${url.startsWith('/') ? url : '/' + url}`;
        } else if (url instanceof URL) {
          full = url.toString();
        }
        console.log(`     → mock fetch: ${full}`);
        // 用 node-fetch 走真实 HTTP
        return require('node-fetch')(full, opts || {});
      };
    },
  });

  // ──────────────────────────────────────────────────────
  // 3. 在 jsdom window 里执行 loader 源码
  // ──────────────────────────────────────────────────────
  console.log('\n🚀 执行 truth-loader.js...');

  try {
    // 用 script 元素注入 — 让 DOMContentLoaded 事件触发 boot()
    const scriptEl = dom.window.document.createElement('script');
    scriptEl.textContent = loaderCode;
    dom.window.document.body.appendChild(scriptEl);

    // 等待 fetch 完成（truth-loader 是异步）
    await new Promise(r => setTimeout(r, 300));

    console.log('\n📊 DOM 更新结果:');
    const w = dom.window;
    const doc = w.document;

    const entryAfter = doc.getElementById('entryCount');
    const quizAfter = doc.getElementById('quizCount');
    const domAfter = doc.getElementById('domCount');
    const dictStat = doc.getElementById('dictStatNum');
    const quizStat = doc.getElementById('quizStatNum');
    const academy = doc.getElementById('academyQuizCount');
    const domStat = doc.getElementById('dictDomainStatNum');
    const kbLabel = doc.getElementById('kbEntryCountLabel');
    const badge = doc.querySelector('[data-truth-badge]');

    console.log(`  data-truth summary.entries_total     → "${entryAfter.textContent}"  (期望 ${EXPECT.entries})`);
    console.log(`  data-truth summary.quiz_total        → "${quizAfter.textContent}"  (期望 ${EXPECT.quizTotal})`);
    console.log(`  data-truth summary.domains_count     → "${domAfter.textContent}"  (期望 ${EXPECT.domains})`);
    console.log(`  legacy dictStatNum                   → "${dictStat.textContent}"  (期望 ${EXPECT.entries})`);
    console.log(`  legacy quizStatNum                   → "${quizStat.textContent}"  (期望 ${EXPECT.quizTotal})`);
    console.log(`  legacy academyQuizCount              → "${academy.textContent}"  (期望 ${EXPECT.academyQuiz})`);
    console.log(`  legacy dictDomainStatNum             → "${domStat.textContent}"  (期望 ${EXPECT.domains})`);
    console.log(`  legacy kbEntryCountLabel             → "${kbLabel.textContent}"  (期望 ${EXPECT.entries})`);
    console.log(`  data-truth-badge                     → "${badge.innerHTML}"`);

    // 断言
    const checks = [
      ['entries_total 千分位', entryAfter.textContent.trim() === EXPECT.entries],
      ['quiz_total 千分位',    quizAfter.textContent.trim() === EXPECT.quizTotal],
      ['domains_count 原样',   domAfter.textContent.trim() === EXPECT.domains],
      ['legacy dictStatNum',   dictStat.textContent.trim() === EXPECT.entries],
      ['legacy quizStatNum',   quizStat.textContent.trim() === EXPECT.quizTotal],
      ['legacy academy',       academy.textContent.trim() === EXPECT.academyQuiz],
      ['legacy domStatNum',    domStat.textContent.trim() === EXPECT.domains],
      ['legacy kbEntryCountLabel', kbLabel.textContent.trim() === EXPECT.entries],
      ['freshness badge 日期', badge.innerHTML.includes(truth.meta.generated_at)],
    ];

    console.log('\n📋 断言检查:');
    let allPass = true;
    for (const [name, ok] of checks) {
      console.log(`  ${ok ? '✅' : '❌'} ${name}`);
      if (!ok) allPass = false;
    }

    console.log('\n' + '='.repeat(50));
    if (allPass) {
      console.log('🎉 truth-loader 运行时验证全部通过!');
    } else {
      console.log('❌ 有断言失败 — 需要调试');
      process.exitCode = 1;
    }
    console.log('='.repeat(50));

  } catch (err) {
    console.error('💥 运行时错误:', err.message);
    console.error(err.stack);
    process.exitCode = 1;
  } finally {
    server.close();
    dom.window.close();
  }
});
