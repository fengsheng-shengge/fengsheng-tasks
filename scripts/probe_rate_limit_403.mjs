#!/usr/bin/env node
// 复现/取证脚本：区分「9 字节裸 Forbidden 403」的来源
//   - Worker 限流桶：应回 429 + JSON/HTML + Retry-After（不是 403）
//   - Worker WAF（UA / 利用路径）：403 裸 Forbidden，带 X-Blocked / X-Banned
//   - Cloudflare 边缘或本地出口代理：没有 Worker 的安全头 / CF-Ray
//
// 用法：
//   node scripts/probe_rate_limit_403.mjs burst              # 单连接连打（可触发限流）
//   node scripts/probe_rate_limit_403.mjs sequential --count 8
//   node scripts/probe_rate_limit_403.mjs ua-matrix          # 页面 UA 矩阵
//
// 说明：走 curl 子进程是为了复用环境变量里的 HTTPS_PROXY（云沙箱直连会被拦），
//       curl 的 keep-alive 单连接也能稳定命中同一个 Worker isolate 的限流桶。

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BOT_UAS = {
  Googlebot: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  Baiduspider: 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)',
  Bingbot: 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
  Sogou: 'Sogou web spider/4.0(+http://www.sogou.com/docs/help/webmasters.htm#07)',
  GPTBot: 'GPTBot/1.0 (+https://openai.com/gptbot)',
  Empty: '',
  Browser: BROWSER_UA,
};

const args = process.argv.slice(2);
const mode = args[0] || 'burst';
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const base = flag('base', 'https://fengsheng.tech');
const count = Number(flag('count', 140));
const pagePath = flag('path', '/');
const apiPath = flag('api-path', '/api/health');

function runCurl(curlArgs) {
  return execFileSync('curl', curlArgs, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function parseHeaders(dump) {
  const blocks = dump.split(/\r?\n\r?\n/).filter(b => /^HTTP\//.test(b));
  return blocks.map(block => {
    const lines = block.split(/\r?\n/);
    const status = Number((lines[0].match(/\s(\d{3})\s?/) || [])[1] || 0);
    const headers = {};
    for (const line of lines.slice(1)) {
      const idx = line.indexOf(':');
      if (idx > 0) headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
    }
    return { status, headers };
  }).filter(b => b.headers['cf-ray'] || b.headers['server'] || b.headers['content-type']);
}

function classify(entry) {
  const h = entry.headers;
  if (h['x-blocked'] || h['x-banned']) return 'worker-waf';
  if (h['x-ratelimit-scope'] || h['retry-after'] || (entry.status === 429 && h['cf-ray'])) return 'worker-rate-limit';
  if (!h['cf-ray']) return 'edge-or-proxy';
  return 'worker-other';
}

function summarize(label, results) {
  const counts = {};
  for (const r of results) counts[r.status] = (counts[r.status] || 0) + 1;
  const bareForbidden = results.filter(r => r.status === 403 && r.bodyLength === 9 && r.body.trim() === 'Forbidden');
  console.log(`\n[${label}] 请求路径=${label.includes('api') ? apiPath : pagePath} 次数=${results.length}`);
  console.log(`  状态分布: ${JSON.stringify(counts)}`);
  if (bareForbidden.length) {
    const sample = bareForbidden[0];
    console.log(`  9 字节裸 Forbidden: ${bareForbidden.length} 次，分类=${classify(sample)}`);
    console.log(`  样本响应头: ${JSON.stringify(sample.headers, null, 2)}`);
  } else {
    console.log('  9 字节裸 Forbidden: 0 次');
  }
  const firstNon200 = results.find(r => r.status !== 200 && r.status !== 404);
  if (firstNon200) {
    console.log(`  首个非 200 响应: status=${firstNon200.status} 分类=${classify(firstNon200)} body_length=${firstNon200.bodyLength}`);
    console.log(`    Content-Type=${firstNon200.headers['content-type'] || ''} Retry-After=${firstNon200.headers['retry-after'] || '(无)'} X-RateLimit-Scope=${firstNon200.headers['x-ratelimit-scope'] || '(无)'} X-Blocked=${firstNon200.headers['x-blocked'] || '(无)'} CF-Ray=${firstNon200.headers['cf-ray'] || '(无)'} Server=${firstNon200.headers['server'] || '(无)'}`);
    console.log(`    body 前 120 字符: ${firstNon200.body.slice(0, 120).replace(/\s+/g, ' ')}`);
  }
  return { counts, bareForbidden: bareForbidden.length };
}

function burstKeepAlive() {
  const dir = mkdtempSync(path.join(tmpdir(), 'fs-probe-'));
  const dumpFile = path.join(dir, 'headers.txt');
  const bodyFile = path.join(dir, 'body.txt');
  const curlArgs = ['-sS', '--http2', '-A', BROWSER_UA, '-D', dumpFile, '-w', '%{http_code} %{size_download}\n'];
  for (let i = 1; i <= count; i++) curlArgs.push('-o', bodyFile, `${base}${apiPath}?_probe=${i}`);
  let out = '';
  try {
    out = runCurl(curlArgs);
  } finally {
    const rows = out.trim().split(/\r?\n/).filter(Boolean).map(line => {
      const [status, bodyLength] = line.split(' ').map(Number);
      return { status, bodyLength };
    });
    const headers = parseHeaders(readFileSync(dumpFile, 'utf8'));
    // curl 多 URL 时 body 会顺序落到同一个文件，最后一个响应即最终态用于展示
    const body = readFileSync(bodyFile, 'utf8');
    const results = rows.map((row, idx) => ({
      ...row,
      headers: (headers[idx] || {}).headers || {},
      body: idx === rows.length - 1 ? body : '',
    }));
    // 补一次单请求，拿到被限流时的真实正文（curl 多 URL 共写一个文件时正文会被覆盖）
    if (results.some(r => r.status === 429)) {
      const sampleFile = path.join(dir, 'sample.txt');
      const sampleHeaderFile = path.join(dir, 'sample-headers.txt');
      runCurl(['-sS', '--http2', '-A', BROWSER_UA, '-D', sampleHeaderFile, '-o', sampleFile, `${base}${apiPath}?_sample=1`]);
      const sampleHeaders = parseHeaders(readFileSync(sampleHeaderFile, 'utf8'));
      const sampleBody = readFileSync(sampleFile, 'utf8');
      const sample = sampleHeaders[sampleHeaders.length - 1] || { status: 0, headers: {} };
      console.log(`\n[burst-api] 限流样本单请求: status=${sample.status} body_length=${sampleBody.length} body=${sampleBody.slice(0, 120).replace(/\s+/g, ' ')}`);
    }
    summarize('burst-api', results);
    rmSync(dir, { recursive: true, force: true });
  }
}

function sequential() {
  const results = [];
  for (let i = 1; i <= count; i++) {
    const dir = mkdtempSync(path.join(tmpdir(), 'fs-probe-'));
    const dumpFile = path.join(dir, 'headers.txt');
    const bodyFile = path.join(dir, 'body.txt');
    runCurl(['-sS', '--http2', '-A', BROWSER_UA, '-D', dumpFile, '-o', bodyFile, '-w', '%{http_code} %{size_download}\n', `${base}${apiPath}?_seq=${i}`]);
    const headerBlocks = parseHeaders(readFileSync(dumpFile, 'utf8'));
    const body = readFileSync(bodyFile, 'utf8');
    const last = headerBlocks[headerBlocks.length - 1] || { status: 0, headers: {} };
    results.push({ status: last.status, bodyLength: body.length, headers: last.headers, body });
    rmSync(dir, { recursive: true, force: true });
  }
  summarize('sequential-api', results);
}

function uaMatrix() {
  const results = [];
  for (const [name, ua] of Object.entries(BOT_UAS)) {
    const dir = mkdtempSync(path.join(tmpdir(), 'fs-probe-'));
    const dumpFile = path.join(dir, 'headers.txt');
    const bodyFile = path.join(dir, 'body.txt');
    runCurl(['-sS', '--http2', '-A', ua, '-D', dumpFile, '-o', bodyFile, '-w', '%{http_code} %{size_download}\n', `${base}${pagePath}`]);
    const headerBlocks = parseHeaders(readFileSync(dumpFile, 'utf8'));
    const body = readFileSync(bodyFile, 'utf8');
    const last = headerBlocks[headerBlocks.length - 1] || { status: 0, headers: {} };
    const entry = { ua: name, status: last.status, bodyLength: body.length, headers: last.headers, body };
    results.push(entry);
    console.log(`[ua-matrix] ${name.padEnd(11)} status=${entry.status} body_length=${entry.bodyLength} 分类=${classify(entry)} X-Blocked=${last.headers['x-blocked'] || '(无)'} body=${body.slice(0, 20).replace(/\s+/g, ' ')}`);
    rmSync(dir, { recursive: true, force: true });
  }
  const bare = results.filter(r => r.status === 403 && r.bodyLength === 9);
  console.log(`\n[ua-matrix] 9 字节裸 Forbidden: ${bare.length} 次 (${bare.map(r => r.ua).join(', ') || '无'})`);
}

if (mode === 'burst') burstKeepAlive();
else if (mode === 'sequential') sequential();
else if (mode === 'ua-matrix') uaMatrix();
else {
  console.error('未知模式，可选：burst | sequential | ua-matrix');
  process.exit(2);
}
