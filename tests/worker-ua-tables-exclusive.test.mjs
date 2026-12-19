/**
 * A1-final 静态断言：搜索爬虫表与 AI 训练爬虫表互斥（2026-12-20）
 * 运行：node --test tests/worker-ua-tables-exclusive.test.mjs
 *
 * 背景：P0-2 把合法搜索 UA 整体移出 AI 表，判定顺序改为「先搜索放行、再 AI 拦截」。
 * 一旦有人把同一个 UA 重新塞回两张表，或新增搜索 UA 时与 AI 模式撞车，
 * 运行时会出现「放行还是拦截取决于判断顺序」的隐性冲突，测试不一定报错。
 * 本文件只读源码里的两张表做静态比对，不启动 Worker、不依赖网络。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(process.cwd());
const source = await readFile(path.join(ROOT, '_worker.js'), 'utf8');

function tableBlock(name) {
  const start = source.indexOf(`const ${name} = [`);
  assert.notEqual(start, -1, `未找到 ${name} 定义`);
  const end = source.indexOf('\n];', start);
  assert.notEqual(end, -1, `${name} 未正确闭合`);
  return source.slice(start, end);
}

// 只取表格内部的 /pattern/flags 字面量，注释里的示例不会误抓（注释无前后斜杠配对）
function patternsOf(name) {
  const block = tableBlock(name);
  const out = [];
  const re = /\/((?:\\.|[^/\n])+)\/([a-z]*)/g;
  let m;
  while ((m = re.exec(block)) !== null) {
    out.push({ raw: m[0], regex: new RegExp(m[1], m[2]) });
  }
  return out;
}

const searchPatterns = patternsOf('SEARCH_ENGINE_UA_PATTERNS');
const aiPatterns = patternsOf('AI_SCRAPER_UA_PATTERNS');

const SEARCH_UA_SAMPLES = [
  'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
  'msnbot/2.0b (+http://search.msn.com/msnbot.htm)',
  'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)',
  'Sogou web spider/4.0 (+http://www.sogou.com/docs/help/webmasters.htm#07)',
  'Mozilla/5.0 (compatible; 360Spider/1.0)',
  'Mozilla/5.0 (compatible; HaosouSpider/1.0)',
];

const AI_UA_SAMPLES = [
  'Mozilla/5.0 (compatible; GPTBot/1.0; +https://openai.com/gptbot)',
  'Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
  'CCBot/2.0 (https://commoncrawl.org/faq/)',
  'Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com)',
  'Mozilla/5.0 (compatible; PerplexityBot/1.0)',
  'Mozilla/5.0 (compatible; ChatGPT-User/1.0)',
];

const matchAny = (patterns, ua) => patterns.some(p => p.regex.test(ua));

test('两张 UA 表都非空（防止正则漏抓导致空表空转）', () => {
  assert.ok(searchPatterns.length >= 7, `搜索表模式数异常：${searchPatterns.length}`);
  assert.ok(aiPatterns.length >= 20, `AI 表模式数异常：${aiPatterns.length}`);
});

test('源码层面无同一个正则字面量同时出现在两张表', () => {
  const searchRaw = new Set(searchPatterns.map(p => p.raw));
  const dup = aiPatterns.filter(p => searchRaw.has(p.raw)).map(p => p.raw);
  assert.deepEqual(dup, [], `同一模式同时登记于搜索表与 AI 表：${dup.join(', ')}`);
});

test('每个搜索 UA 只命中搜索表，不命中 AI 表', () => {
  for (const ua of SEARCH_UA_SAMPLES) {
    assert.equal(matchAny(searchPatterns, ua), true, `搜索表漏登记：${ua}`);
    assert.equal(matchAny(aiPatterns, ua), false, `搜索 UA 被 AI 表命中（互斥被破坏）：${ua}`);
  }
});

test('每个 AI UA 只命中 AI 表，不命中搜索表', () => {
  for (const ua of AI_UA_SAMPLES) {
    assert.equal(matchAny(aiPatterns, ua), true, `AI 表漏登记：${ua}`);
    assert.equal(matchAny(searchPatterns, ua), false, `AI UA 被搜索表命中（互斥被破坏）：${ua}`);
  }
});

test('搜索表正则不覆盖任何 AI 样例（双向交叉验证）', () => {
  for (const p of searchPatterns) {
    for (const ua of AI_UA_SAMPLES) {
      assert.equal(p.regex.test(ua), false, `搜索模式 ${p.raw} 误伤 AI UA：${ua}`);
    }
  }
  for (const p of aiPatterns) {
    for (const ua of SEARCH_UA_SAMPLES) {
      assert.equal(p.regex.test(ua), false, `AI 模式 ${p.raw} 误伤搜索 UA：${ua}`);
    }
  }
});

test('A1-final：Baiduspider 只由搜索表判定，源码中不再有 BAIDU_SPIDER_RE 专用豁免', () => {
  const code = source.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal(/\bBAIDU_SPIDER_RE\b/.test(code), false, 'BAIDU_SPIDER_RE 应已删除');
  assert.equal(/function\s+isBaiduSpider\s*\(/.test(code), false, 'isBaiduSpider 应已删除');
  assert.equal(isSearchEngineUAUsed(code), true, '搜索判定应统一走 isSearchEngineUA()');
});

function isSearchEngineUAUsed(src) {
  const calls = src.match(/isSearchEngineUA\(/g) || [];
  // 1 处定义之外，至少限流与 UA 拦截两处调用
  return calls.length >= 3;
}
