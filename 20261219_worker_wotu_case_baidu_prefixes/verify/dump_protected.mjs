#!/usr/bin/env node
// 行为等价取证：对受保护路径 × 三种 UA 打一遍，输出可 diff 的响应摘要。
// 用法：node verify/dump_protected.mjs <repoRoot>
import { copyFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(process.argv[2] || process.cwd());
const tmpDir = await mkdtemp(path.join(tmpdir(), 'fs-dump-'));
const workerPath = path.join(tmpDir, 'worker.mjs');
await copyFile(path.join(ROOT, '_worker.js'), workerPath);
const worker = (await import(pathToFileURL(workerPath).href)).default;

globalThis.caches = {
  default: { match: async () => null, put: async () => undefined, delete: async () => false },
};

const env = {
  ASSETS: {
    fetch: async req => {
      const url = new URL(req.url);
      const rel = decodeURIComponent(url.pathname);
      let file = path.normalize(path.join(ROOT, rel));
      if (rel.endsWith('/')) file = path.join(file, 'index.html');
      return new Response('asset', { status: 200, headers: { 'content-type': 'text/html' } });
    },
  },
};

const UAS = {
  human: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  baidu: 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)',
  google: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
};

const PATHS = [
  '/dashboard/', '/management/', '/agent-assessment/', '/gate/',
  '/design-prototype/', '/dashboard-manager/', '/docs/', '/风声管理/',
  '/工单/', '/知识底座生产/', '/小马丫交接区/', '/ralph_memory/',
  '/org-rules/', '/prototype/', '/migrations/', '/ops/', '/fs-mini-program/',
  '/data/entries.json', '/wp-admin', '/api/entries', '/api/no-such-route',
  '/mentor-api/no-such-route', '/wotu/', '/',
];

let seq = 0;
const rows = [];
for (const [uaName, ua] of Object.entries(UAS)) {
  for (const p of PATHS) {
    seq += 1;
    const resp = await worker.fetch(new Request('https://fengsheng.tech' + p, {
      headers: {
        Host: 'fengsheng.tech',
        'User-Agent': ua,
        'CF-Connecting-IP': `198.51.100.${seq}`,
      },
    }), env, { waitUntil: () => {} });
    rows.push([p, uaName, resp.status, resp.headers.get('x-blocked') || '-', resp.headers.get('location') || '-'].join('\t'));
  }
}
console.log(rows.join('\n'));
