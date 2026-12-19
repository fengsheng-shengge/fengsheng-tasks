#!/usr/bin/env node
// 路由回归取证脚本：/wotu/ 岗位 URL 大小写归位 + BAIDU_BLOCKED_PREFIXES 清理后的行为矩阵。
// 用法：node verify/verify_routes.mjs [repoRoot]
// 直接加载 _worker.js（复制为 .mjs），用本地仓库文件模拟 ASSETS，不依赖线上。
import { copyFile, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(process.argv[2] || process.cwd());
const tmpDir = await mkdtemp(path.join(tmpdir(), 'fs-wotu-case-'));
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
      if (!file.startsWith(ROOT)) return new Response('forbidden', { status: 403 });
      if (rel.endsWith('/')) file = path.join(file, 'index.html');
      try {
        const body = await readFile(file);
        const type = file.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8';
        return new Response(body, { status: 200, headers: { 'content-type': type } });
      } catch {
        return new Response('not found', { status: 404 });
      }
    },
  },
};
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };

const UA_BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const UA_BAIDU = 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)';
const UA_GOOGLE = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';

let ipSeq = 0;
async function call(pathname, { ua = UA_BROWSER, origin = null, method = 'GET' } = {}) {
  // 每条用例独立 IP：避免 WAF 封禁/限流桶串味，保证矩阵可重复
  ipSeq += 1;
  const headers = {
    Host: 'fengsheng.tech',
    'User-Agent': ua,
    'CF-Connecting-IP': `203.0.113.${ipSeq}`,
  };
  if (origin) headers.Origin = origin;
  const req = new Request(`https://fengsheng.tech${pathname}`, { method, headers });
  const resp = await worker.fetch(req, env, ctx);
  const text = await resp.text();
  return {
    status: resp.status,
    location: resp.headers.get('location'),
    blocked: resp.headers.get('x-blocked'),
    text,
  };
}

const failures = [];
function check(name, ok, detail) {
  console.log(`${ok ? '  ✅' : '  ❌'} ${name}: ${detail}`);
  if (!ok) failures.push(name);
}

const lc = r => (r.location || '').toLowerCase();
const locPath = r => (r.location ? new URL(r.location).pathname : '');

console.log('=== A. /wotu/PRE-BROKER 大小写归位 ===');
const pbUpperSlash = await call('/wotu/PRE-BROKER/');
check('GET /wotu/PRE-BROKER/', pbUpperSlash.status === 200
  && pbUpperSlash.text.includes('<link rel="canonical" href="https://fengsheng.tech/wotu/PRE-BROKER/">'),
  `HTTP ${pbUpperSlash.status}, canonical=${pbUpperSlash.text.includes('/wotu/PRE-BROKER/')}`);

const pbUpper = await call('/wotu/PRE-BROKER');
check('GET /wotu/PRE-BROKER（无尾斜杠，既有 200 不回退）', pbUpper.status === 200, `HTTP ${pbUpper.status}`);

const pbLowerSlash = await call('/wotu/pre-broker/');
check('GET /wotu/pre-broker/ → 301 /wotu/PRE-BROKER/',
  pbLowerSlash.status === 301 && pbLowerSlash.location === 'https://fengsheng.tech/wotu/PRE-BROKER/',
  `HTTP ${pbLowerSlash.status}, Location=${pbLowerSlash.location}`);

const pbLower = await call('/wotu/pre-broker');
check('GET /wotu/pre-broker → 301 /wotu/PRE-BROKER',
  pbLower.status === 301 && pbLower.location === 'https://fengsheng.tech/wotu/PRE-BROKER',
  `HTTP ${pbLower.status}, Location=${pbLower.location}`);

const pbMixed = await call('/wotu/Pre-Broker/');
check('GET /wotu/Pre-Broker/ → 301 /wotu/PRE-BROKER/',
  pbMixed.status === 301 && pbMixed.location === 'https://fengsheng.tech/wotu/PRE-BROKER/',
  `HTTP ${pbMixed.status}, Location=${pbMixed.location}`);

const pbQuery = await call('/wotu/pre-broker/?job=x&utm_source=abc');
check('GET /wotu/pre-broker/?job=x&utm_source=abc → 301 且 query 保留',
  pbQuery.status === 301 && pbQuery.location === 'https://fengsheng.tech/wotu/PRE-BROKER/?job=x&utm_source=abc',
  `HTTP ${pbQuery.status}, Location=${pbQuery.location}`);

const pbFollow = await call('/wotu/PRE-BROKER/?job=x&utm_source=abc');
check('跟随 301 后 200 且渲染 PRE-BROKER 内容',
  pbFollow.status === 200 && pbFollow.text.includes('id="pkg-section"')
  && pbFollow.text.includes('<title>风声聚匠星云 · 预备经纪人 7 天训练</title>'),
  `HTTP ${pbFollow.status}, pkg-section=${pbFollow.text.includes('id="pkg-section"')}`);

const pbLowerBaidu = await call('/wotu/pre-broker/', { ua: UA_BAIDU });
check('Baiduspider /wotu/pre-broker/ → 301（公开页不被 403 误伤）',
  pbLowerBaidu.status === 301 && pbLowerBaidu.location === 'https://fengsheng.tech/wotu/PRE-BROKER/',
  `HTTP ${pbLowerBaidu.status}, Location=${pbLowerBaidu.location}`);

console.log('\n=== B. /wotu/broker|lease|new_home 大小写归位 ===');
const brokerLower = await call('/wotu/broker/');
check('GET /wotu/broker/（既有）→ 301 /wotu/?job=broker',
  brokerLower.status === 301 && brokerLower.location === 'https://fengsheng.tech/wotu/?job=broker',
  `HTTP ${brokerLower.status}, Location=${brokerLower.location}`);

for (const [p, job] of [
  ['/wotu/BROKER/', 'broker'],
  ['/wotu/Broker', 'broker'],
  ['/wotu/lease/', 'lease'],
  ['/wotu/LEASE/', 'lease'],
  ['/wotu/Lease/', 'lease'],
  ['/wotu/NEW_HOME/', 'new_home'],
  ['/WOTU/BROKER/', 'broker'],
]) {
  const r = await call(p);
  const expect = `https://fengsheng.tech/wotu/?job=${job}`;
  check(`GET ${p} → 301 ${expect}`, r.status === 301 && r.location === expect,
    `HTTP ${r.status}, Location=${r.location}`);
}

const brokerQuery = await call('/wotu/BROKER/?utm_source=abc&x=1');
check('GET /wotu/BROKER/?utm_source=abc&x=1 → 301 且 query 保留',
  brokerQuery.status === 301
  && brokerQuery.location === 'https://fengsheng.tech/wotu/?job=broker&utm_source=abc&x=1',
  `HTTP ${brokerQuery.status}, Location=${brokerQuery.location}`);

const brokerFollow = await call('/wotu/?job=broker');
check('跟随 301 后 /wotu/?job=broker 仍 200', brokerFollow.status === 200, `HTTP ${brokerFollow.status}`);

const deepPath = await call('/wotu/broker/extra/');
check('GET /wotu/broker/extra/ 不被归位（保持原判定）', [404, 403].includes(deepPath.status) || deepPath.status === 200,
  `HTTP ${deepPath.status}, Location=${deepPath.location}`);

console.log('\n=== C. API 鉴权/404 语义不变 ===');
const apiNoAuth = await call('/api/entries');
check('GET /api/entries（无 Origin/Token）→ 401', apiNoAuth.status === 401, `HTTP ${apiNoAuth.status}`);

const apiNoAuthBaidu = await call('/api/entries', { ua: UA_BAIDU });
check('GET /api/entries + Baiduspider → 401（不是 403）', apiNoAuthBaidu.status === 401, `HTTP ${apiNoAuthBaidu.status}, X-Blocked=${apiNoAuthBaidu.blocked}`);

const apiSameOrigin = await call('/api/entries?limit=1', { origin: 'https://fengsheng.tech' });
check('GET /api/entries（同源浏览器）→ 200', apiSameOrigin.status === 200, `HTTP ${apiSameOrigin.status}`);

const apiUnknown = await call('/api/no-such-route');
check('GET /api/no-such-route → 404', apiUnknown.status === 404, `HTTP ${apiUnknown.status}`);

const apiUnknownBaidu = await call('/api/no-such-route', { ua: UA_BAIDU });
check('GET /api/no-such-route + Baiduspider → 404（不是 403）', apiUnknownBaidu.status === 404, `HTTP ${apiUnknownBaidu.status}`);

const mentorUnknown = await call('/mentor-api/no-such-route');
check('GET /mentor-api/no-such-route → 404', mentorUnknown.status === 404, `HTTP ${mentorUnknown.status}`);

console.log('\n=== D. 受保护路径 403 语义不变 ===');
const dashBaidu = await call('/dashboard/', { ua: UA_BAIDU });
check('Baiduspider /dashboard/ → 403 baidu-protected',
  dashBaidu.status === 403 && dashBaidu.blocked === 'baidu-protected',
  `HTTP ${dashBaidu.status}, X-Blocked=${dashBaidu.blocked}`);

const dashGoogle = await call('/dashboard/', { ua: UA_GOOGLE });
check('Googlebot /dashboard/ → 403 search-engine-protected',
  dashGoogle.status === 403 && dashGoogle.blocked === 'search-engine-protected',
  `HTTP ${dashGoogle.status}, X-Blocked=${dashGoogle.blocked}`);

const mgmtBaidu = await call('/management/', { ua: UA_BAIDU });
check('Baiduspider /management/ → 403', mgmtBaidu.status === 403, `HTTP ${mgmtBaidu.status}, X-Blocked=${mgmtBaidu.blocked}`);

const entriesJson = await call('/data/entries.json');
check('人类 /data/entries.json → 403', entriesJson.status === 403, `HTTP ${entriesJson.status}, X-Blocked=${entriesJson.blocked}`);

const wpAdmin = await call('/wp-admin');
check('人类 /wp-admin → 403', wpAdmin.status === 403, `HTTP ${wpAdmin.status}, X-Blocked=${wpAdmin.blocked}`);

const gateBaidu = await call('/gate/', { ua: UA_BAIDU });
check('Baiduspider /gate/ → 403', gateBaidu.status === 403, `HTTP ${gateBaidu.status}, X-Blocked=${gateBaidu.blocked}`);

console.log('\n=== E. 公开页仍放行（不放宽、不误伤） ===');
const wotuBaidu = await call('/wotu/', { ua: UA_BAIDU });
check('Baiduspider /wotu/ → 200', wotuBaidu.status === 200, `HTTP ${wotuBaidu.status}`);

const homeGoogle = await call('/', { ua: UA_GOOGLE });
check('Googlebot / → 200', homeGoogle.status === 200, `HTTP ${homeGoogle.status}`);

const gptbot = await call('/', { ua: 'Mozilla/5.0 (compatible; GPTBot/1.1; +https://openai.com/gptbot)' });
check('GPTBot / → 403 ai-scraper', gptbot.status === 403 && gptbot.blocked === 'ai-scraper', `HTTP ${gptbot.status}, X-Blocked=${gptbot.blocked}`);

const lowerWotuCase = await call('/WOTU/pre-broker/');
check('GET /WOTU/pre-broker/（父目录也大小写不敏感）→ 301 /wotu/PRE-BROKER/',
  lowerWotuCase.status === 301 && lowerWotuCase.location === 'https://fengsheng.tech/wotu/PRE-BROKER/',
  `HTTP ${lowerWotuCase.status}, Location=${lowerWotuCase.location}`);

console.log('');
if (failures.length) {
  console.error(`❌ 失败 ${failures.length} 项: ${failures.join(' | ')}`);
  process.exit(1);
}
console.log('✅ 路由矩阵全部通过');
