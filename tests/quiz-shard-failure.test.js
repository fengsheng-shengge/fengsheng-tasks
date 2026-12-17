#!/usr/bin/env node
/**
 * 分片失败回归（P2）：分片加载失败后二次点击不得误报「没有匹配题目」。
 *
 * 直接加载 knowledge/quiz/index.html 的主内联脚本（jsdom + fetch 桩），
 * 不复制逻辑、不改页面，断言的是真实发布代码。
 *
 * 运行：node --test tests/quiz-shard-failure.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'knowledge/quiz/index.html'), 'utf8');
const MAIN_SCRIPT = (HTML.match(/<script>([\s\S]*?)<\/script>/) || [])[1];
if (!MAIN_SCRIPT) throw new Error('未能从 knowledge/quiz/index.html 提取主内联脚本');

// 两片最小 manifest：一片会被人为置为 404，一片正常
const MANIFEST = {
  schema_version: 1,
  shard_count: 2,
  source: { files: 16, rows: 3, unique_stems: 3 },
  domained_rows: 3,
  undomained_rows: 0,
  undomained_key: '',
  shards: {
    '家装服务': { file: 'd08.json', questions: 2, difficulty_sum: 6, difficulty_n: 2, bytes: 100, sha256: 'x' },
    '签约前': { file: 'd01.json', questions: 1, difficulty_sum: 2, difficulty_n: 1, bytes: 50, sha256: 'y' },
  },
};

function bootPage(failDomains) {
  const dom = new JSDOM(HTML, {
    url: 'http://localhost/knowledge/quiz/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  w.fetch = function (url) {
    const u = String(url);
    if (u.indexOf('manifest.json') >= 0) {
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(MANIFEST) });
    }
    const file = u.split('/').pop();
    const domain = Object.keys(MANIFEST.shards).find(function (d) {
      return MANIFEST.shards[d].file === file;
    });
    if (domain && failDomains.indexOf(domain) >= 0) {
      return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
    }
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ questions: [] }) });
  };
  w.eval(MAIN_SCRIPT);
  return { dom, w };
}

async function waitFor(fn, timeout) {
  const limit = timeout || 3000;
  const start = Date.now();
  while (Date.now() - start < limit) {
    if (fn()) return true;
    await new Promise(function (r) { setTimeout(r, 10); });
  }
  throw new Error('等待超时');
}

function noticeText(w) {
  return w.document.getElementById('quizNotice').textContent;
}

test('ensureShards：只剩失败分片时返回 false，不再假装成功', async () => {
  const { w } = bootPage(['家装服务']);
  await waitFor(function () { return w.qbank && w.qbank.manifest; });

  w.qbank.failed['家装服务'] = 'HTTP 404';
  const ok = await w.ensureShards(['家装服务']);
  assert.equal(ok, false, '失败分片必须让 ensureShards 返回 false');
});

test('ensureShards：分片已加载时返回 true', async () => {
  const { w } = bootPage([]);
  await waitFor(function () { return w.qbank && w.qbank.manifest; });

  w.qbank.shards['签约前'] = [{ stem: '已加载题' }];
  const ok = await w.ensureShards(['签约前']);
  assert.equal(ok, true);
});

test('分片失败后二次点击：提示「该域分片加载失败」，不误报「没有匹配题目」', async () => {
  const { w } = bootPage(['家装服务']);
  await waitFor(function () { return w.qbank && w.qbank.manifest; });

  const domSel = w.document.getElementById('domainSelect');
  domSel.value = '家装服务';

  // 第一次点击：触发分片 404
  w.startDynamicQuiz();
  await waitFor(function () { return w.qbank.failed['家装服务']; });
  await waitFor(function () { return noticeText(w) === '该域分片加载失败，请重试或刷新'; });

  // 第二次点击：修复前这里会带着空题池走进 ready()，报「没有匹配题目」
  w.startDynamicQuiz();
  await new Promise(function (r) { setTimeout(r, 50); });

  assert.equal(noticeText(w), '该域分片加载失败，请重试或刷新');
  assert.ok(noticeText(w).indexOf('没有匹配题目') === -1, '失败后二次点击不得误报无题');
});
