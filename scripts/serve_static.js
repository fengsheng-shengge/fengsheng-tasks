// 简单静态服务器 — 带 Cache-Control: no-cache 确保 truth-loader/truth.json 不被缓存
// 运行: node scripts/serve_static.js [port]
// 然后访问 http://localhost:<port>/

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = parseInt(process.argv[2] || '7777');
const ROOT = path.resolve(__dirname, '..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'application/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg':  'image/svg+xml',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.ico':  'image/x-icon',
  '.txt':  'text/plain; charset=utf-8',
};

const ALWAYS_NO_CACHE = ['.html', '.json'];  // HTML 和 truth.json 永远不缓存

http.createServer((req, res) => {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';

  let filePath = path.join(ROOT, urlPath);
  // 安全检查：不能跳出 ROOT
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403); res.end('forbidden'); return;
  }

  // 目录 → index.html
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }

  if (!fs.existsSync(filePath)) {
    res.writeHead(404); res.end('not found'); return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME[ext] || 'application/octet-stream';
  const isNoCache = ALWAYS_NO_CACHE.includes(ext) ||
                    path.basename(filePath).includes('truth-loader');

  const content = fs.readFileSync(filePath);
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': content.length,
    'Cache-Control': isNoCache ? 'no-store, no-cache, must-revalidate' : 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(content);
}).listen(PORT, '0.0.0.0', () => {
  console.log(`\n🚀 风声静态服务启动`);
  console.log(`   URL:  http://localhost:${PORT}/`);
  console.log(`   root: ${ROOT}`);
  console.log(`   关键资源 Cache-Control: no-store`);
  console.log(`     → *.html (所有产品页面)`);
  console.log(`     → *.json (truth.json / entries.json)`);
  console.log(`     → truth-loader.js (动态化脚本)`);
  console.log(`\n   静态资源 Cache-Control: public, max-age=3600 (1小时)`);
  console.log(`     → *.css / lucide.min.js / tailwind / 图片等`);
  console.log();
});
