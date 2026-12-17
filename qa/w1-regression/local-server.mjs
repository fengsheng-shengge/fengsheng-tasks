#!/usr/bin/env node
/**
 * 本地 Pages 仿真服务：静态文件 + _worker.js（/api/*、路由与 404 判定）。
 *
 * 目的：让 W1 回归的本地目标具备与线上一致的 Worker 行为（读 data/、API、软 404 判定），
 *      不改被测代码。仅监听 127.0.0.1，只读仓库文件。
 *
 * 用法: node local-server.mjs --root <repo> [--port 0]
 * 启动成功输出一行: LISTENING <port>
 */
import http from 'node:http';
import { createReadStream } from 'node:fs';
import { copyFile, mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
function argValue(name, fallback) {
  const i = args.indexOf(name);
  if (i === -1 || i + 1 >= args.length) return fallback;
  return args[i + 1];
}

const ROOT = path.resolve(argValue('--root', process.cwd()));
const PORT = Number(argValue('--port', '0'));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.woff2': 'font/woff2',
  '.zip': 'application/zip',
};

globalThis.caches = {
  default: {
    match: async () => null,
    put: async () => undefined,
    delete: async () => false,
  },
};

// _worker.js 是 ESM 但仓库 package.json 为 commonjs，复制成 .mjs 后动态导入。
const tmpDir = await mkdtemp(path.join(tmpdir(), 'w1-worker-'));
const workerPath = path.join(tmpDir, 'worker.mjs');
await copyFile(path.join(ROOT, '_worker.js'), workerPath);
const worker = (await import(pathToFileURL(workerPath).href)).default;

async function fileResponse(filePath) {
  const info = await stat(filePath);
  const ext = path.extname(filePath).toLowerCase();
  return new Response(createReadStream(filePath), {
    status: 200,
    headers: {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': String(info.size),
      'Cache-Control': ['.html', '.json'].includes(ext)
        ? 'no-store, no-cache, must-revalidate'
        : 'public, max-age=3600',
    },
  });
}

function safeJoin(rel) {
  const p = path.normalize(path.join(ROOT, rel));
  return p === ROOT || p.startsWith(ROOT + path.sep) ? p : null;
}

const ASSETS = {
  fetch: async (request) => {
    const url = new URL(request.url);
    let rel;
    try {
      rel = decodeURIComponent(url.pathname);
    } catch {
      rel = url.pathname;
    }
    if (rel === '/' || rel === '') rel = '/index.html';

    let filePath = safeJoin(rel);
    if (!filePath) return new Response('forbidden', { status: 403 });

    try {
      const info = await stat(filePath);
      if (info.isDirectory()) {
        const indexPath = path.join(filePath, 'index.html');
        if ((await stat(indexPath)).isFile()) return await fileResponse(indexPath);
      } else if (info.isFile()) {
        return await fileResponse(filePath);
      }
    } catch {
      // 文件不存在，落到下面的 Pages SPA 兜底判定。
    }

    // Cloudflare Pages 默认行为：无扩展名路径未命中实体文件时回根 index.html 200，
    // 由 _worker.js 再做软 404 判定；带扩展名的静态资源缺失直接 404。
    if (!path.extname(rel)) {
      try {
        return await fileResponse(path.join(ROOT, 'index.html'));
      } catch {
        return new Response('not found', { status: 404 });
      }
    }
    return new Response('not found', { status: 404 });
  },
};

const env = { ASSETS };
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };

const server = http.createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? Buffer.concat(chunks) : null;
    const url = `http://127.0.0.1:${server.address().port}${req.url}`;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (k === 'connection' || k === 'content-length') continue;
      if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
      else if (v != null) headers.set(k, v);
    }
    const request = new Request(url, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
    });
    const response = await worker.fetch(request, env, ctx);
    const out = Buffer.from(await response.arrayBuffer());
    const outHeaders = {};
    response.headers.forEach((v, k) => {
      if (k === 'content-encoding' || k === 'transfer-encoding') return;
      outHeaders[k] = v;
    });
    outHeaders['content-length'] = String(out.length);
    res.writeHead(response.status, outHeaders);
    if (req.method === 'HEAD') res.end();
    else res.end(out);
  } catch (e) {
    console.error('[local-server] unhandled', e && e.stack || e);
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('local server error');
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`LISTENING ${server.address().port}`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
  });
}
