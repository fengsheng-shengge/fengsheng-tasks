/**
 * HTTP 采集助手：统一走 curl。
 * 原因：Node 原生 fetch 不读取 http(s)_proxy 环境变量，云沙箱访问线上会 ETIMEDOUT；
 *       curl 对代理、HTTP/2、重定向行为更贴近线上真实链路。
 * 仅做 GET/HEAD 只读请求。
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const isLoopback = (url) => {
  try {
    const h = new URL(url).hostname;
    return h === '127.0.0.1' || h === 'localhost' || h === '::1';
  } catch {
    return false;
  }
};

export async function httpRequest(url, opts = {}) {
  const {
    method = 'GET',
    headers = {},
    timeoutSec = 30,
    follow = true,
    maxRedirects = 8,
  } = opts;

  const dir = await mkdtemp(path.join(tmpdir(), 'w1-http-'));
  const headerFile = path.join(dir, 'headers');
  const bodyFile = path.join(dir, 'body');
  const args = [
    '-sS',
    '-X', method,
    '--max-time', String(timeoutSec),
    '-D', headerFile,
    '-o', bodyFile,
    '-w', '%{http_code}\\n%{time_total}\\n%{url_effective}',
  ];
  if (follow) args.push('-L', '--max-redirs', String(maxRedirects));
  if (url.startsWith('https://')) args.push('--http2');
  // 云沙箱探测外网禁止 --noproxy '*'（会绕过代理导致假超时）；仅回环地址直连。
  if (isLoopback(url)) args.push('--noproxy', '*');
  for (const [k, v] of Object.entries(headers)) {
    if (v != null) args.push('-H', `${k}: ${v}`);
  }
  args.push(url);

  const started = Date.now();
  const result = await new Promise((resolve) => {
    execFile('curl', args, { timeout: (timeoutSec + 10) * 1000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ err, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
  const elapsedMs = Date.now() - started;

  let status = 0;
  let totalSec = 0;
  let finalUrl = url;
  const lines = result.stdout.trim().split('\n').filter(Boolean);
  if (lines.length >= 3) {
    status = Number(lines[lines.length - 3]) || 0;
    totalSec = Number(lines[lines.length - 2]) || 0;
    finalUrl = lines[lines.length - 1] || url;
  }

  let rawHeaders = '';
  let body = '';
  try {
    rawHeaders = await readFile(headerFile, 'utf8');
  } catch {}
  try {
    body = await readFile(bodyFile, 'utf8');
  } catch {}
  await rm(dir, { recursive: true, force: true });

  return {
    url,
    finalUrl,
    status,
    ms: Math.round(totalSec * 1000) || elapsedMs,
    headers: parseHeaders(rawHeaders),
    body,
    error: result.err ? (result.stderr.trim() || result.err.message) : null,
  };
}

function parseHeaders(raw) {
  const blocks = raw.split(/\r?\n\r?\n/).filter((b) => /^HTTP\//m.test(b));
  const last = blocks[blocks.length - 1] || '';
  const out = {};
  for (const line of last.split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const k = line.slice(0, i).trim().toLowerCase();
    const v = line.slice(i + 1).trim();
    out[k] = out[k] ? `${out[k]}, ${v}` : v;
  }
  return out;
}

export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export function jsonOf(res) {
  try {
    return JSON.parse(res.body);
  } catch {
    return null;
  }
}
