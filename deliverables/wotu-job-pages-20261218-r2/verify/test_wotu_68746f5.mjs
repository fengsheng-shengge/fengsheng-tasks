// 路由验收：_worker.js on 68746f5 + 静态 ASSETS 模拟
import { copyFile, mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = process.env.WOTU_ROOT || '/tmp/wotu-applycheck';
const tmpDir = await mkdtemp(path.join(tmpdir(), 'wotu-worker-'));
const workerPath = path.join(tmpDir, 'worker.mjs');
await copyFile(path.join(ROOT, '_worker.js'), workerPath);
const worker = (await import(pathToFileURL(workerPath).href)).default;

globalThis.caches = {
  default: { match: async () => null, put: async () => undefined, delete: async () => false },
};

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
};
const env = {
  ASSETS: {
    fetch: async (req) => {
      const url = new URL(req.url);
      let rel = decodeURIComponent(url.pathname);
      if (rel.endsWith('/')) rel += 'index.html';
      const file = path.normalize(path.join(ROOT, rel));
      if (!file.startsWith(ROOT)) return new Response('forbidden', { status: 403 });
      try {
        if ((await stat(file)).isDirectory()) return new Response('not found', { status: 404 });
        const body = await readFile(file);
        return new Response(body, { status: 200, headers: { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' } });
      } catch { return new Response('not found', { status: 404 }); }
    },
  },
};
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };
const failures = [];
function check(name, ok, detail) {
  console.log(`${ok ? '✅' : '❌'} ${name} — ${detail}`);
  if (!ok) failures.push(name);
}
async function call(pathname, init = {}) {
  const resp = await worker.fetch(new Request(`https://fengsheng.tech${pathname}`, {
    headers: { Host: 'fengsheng.tech', Origin: 'https://fengsheng.tech', 'User-Agent': 'Mozilla/5.0' },
    redirect: 'manual', ...init,
  }), env, ctx);
  return { status: resp.status, headers: resp.headers, text: await resp.text() };
}

const broker = await call('/wotu/broker/');
check('/wotu/broker/ HTTP 200', broker.status === 200, `HTTP ${broker.status}`);
check('broker title 唯一', broker.text.includes('<title>买卖经纪人 30 天实训 · 沃土计划 · 风声聚匠星云</title>'), 'title 命中');
check('broker canonical 绝对地址', broker.text.includes('<link rel="canonical" href="https://fengsheng.tech/wotu/broker/">'), 'canonical 命中');
check('broker 固定 data-job', broker.text.includes('data-job="broker"'), 'data-job=broker');
check('broker 不再跳 ?job=', !broker.headers.get('location'), `location=${broker.headers.get('location')}`);

const brokerBare = await call('/wotu/broker');
check('/wotu/broker HTTP 200', brokerBare.status === 200 && brokerBare.text.includes('data-job="broker"'), `HTTP ${brokerBare.status}`);

const lease = await call('/wotu/lease/');
check('/wotu/lease/ HTTP 200', lease.status === 200, `HTTP ${lease.status}`);
check('lease title 唯一', lease.text.includes('<title>租赁管家 30 天实训 · 沃土计划 · 风声聚匠星云</title>'), 'title 命中');
check('lease canonical 绝对地址', lease.text.includes('<link rel="canonical" href="https://fengsheng.tech/wotu/lease/">'), 'canonical 命中');

const leaseBare = await call('/wotu/lease');
check('/wotu/lease HTTP 200', leaseBare.status === 200 && leaseBare.text.includes('data-job="lease"'), `HTTP ${leaseBare.status}`);

for (const p of ['/wotu/PRE-BROKER', '/wotu/PRE-BROKER/']) {
  const r = await call(p);
  check(`${p} HTTP 200`, r.status === 200, `HTTP ${r.status}`);
  check(`${p} PRE-BROKER title`, r.text.includes('<title>风声聚匠星云 · 预备经纪人 7 天训练</title>'), 'title 命中');
  check(`${p} PRE-BROKER canonical`, r.text.includes('<link rel="canonical" href="https://fengsheng.tech/wotu/PRE-BROKER/">'), 'canonical 命中');
}

for (const p of ['/wotu/new_home', '/wotu/new_home/']) {
  const r = await call(p);
  check(`${p} 301 → /wotu/`, r.status === 301 && r.headers.get('location') === 'https://fengsheng.tech/wotu/', `HTTP ${r.status} location=${r.headers.get('location')}`);
}

const landing = await call('/wotu/');
check('/wotu/ 落地页 200', landing.status === 200 && landing.text.includes('<title>风声聚匠星云 · 沃土实训营</title>'), `HTTP ${landing.status}`);
check('/wotu/ 含学习成长中心入口', landing.text.includes('href="/academy/"') && landing.text.includes('进入学习成长中心'), '命中');

const academy = await call('/academy/');
check('/academy/ HTTP 200', academy.status === 200 && (academy.headers.get('content-type') || '').includes('text/html'), `HTTP ${academy.status}`);

const jobPageJs = await readFile(path.join(ROOT, 'wotu/job-page.js'), 'utf8');
check('岗位页脚本含学习成长中心入口', jobPageJs.includes('href="/academy/"') && jobPageJs.includes('进入学习成长中心'), '命中');

const wotuHtml = await readFile(path.join(ROOT, 'wotu/index.html'), 'utf8');
check('落地页 academy 入口覆盖两套 hero', (wotuHtml.match(/href="\/academy\/"/g) || []).length === 2, `count=${(wotuHtml.match(/href="\/academy\/"/g) || []).length}`);

for (const job of ['broker', 'lease', 'PRE-BROKER']) {
  const r = await call('/api/wotu/signup', {
    method: 'POST',
    headers: { Host: 'fengsheng.tech', Origin: 'https://fengsheng.tech', 'User-Agent': 'Mozilla/5.0', 'Content-Type': 'application/json' },
    body: JSON.stringify({ job, name: '测试', phone: '13800138000', city: '北京', grad_year: '2026' }),
  });
  let json = null; try { json = JSON.parse(r.text); } catch {}
  check(`POST /api/wotu/signup job=${job}`, r.status === 200 && json && json.ok === true, `HTTP ${r.status} body=${r.text.slice(0, 140)}`);
}

const sitemap = await readFile(path.join(ROOT, 'sitemap.xml'), 'utf8');
for (const u of ['broker', 'lease', 'PRE-BROKER']) {
  check(`sitemap 含 ${u}`, sitemap.includes(`<loc>https://fengsheng.tech/wotu/${u}/</loc>`), '命中');
}

console.log('\n' + (failures.length ? `FAILED ${failures.length}: ${failures.join(', ')}` : 'ALL PASS'));
process.exit(failures.length ? 1 : 0);
