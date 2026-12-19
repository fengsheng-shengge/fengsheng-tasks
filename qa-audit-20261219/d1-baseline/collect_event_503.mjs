/**
 * 采 /api/event（tracker）基线 —— 只读观察，不构造任何写请求。
 *
 * 用途：在「升级前 / 升级后」两个时间窗各跑一次，用同结构 JSON 做对比。
 * 只做页面加载与状态码观察：页面自带 tracker 发出什么就记录什么，脚本不调用任何写接口。
 *
 * 用法：
 *   PUPPETEER_PATH=<puppeteer-core 的 esm 入口> node collect_event_503.mjs \
 *     --urls urls.txt --out raw-20261220.json --csv event-503-20261220.csv
 * 参数：
 *   --urls  每行一个绝对 URL；不传则用 sitemap.xml
 *   --out   原始 JSON 输出路径
 *   --csv   汇总 CSV 输出路径
 *   --conc  并发页数，默认 3
 *   --settle 每页静置毫秒，默认 2400（与 12-19 基线一致）
 *
 * 判定（与基线文档一致）：
 *   - 一次 /api/event 请求 = 该页发出的一个 POST https://fengsheng.tech/api/event（按 request 事件计数，重定向不另计）
 *   - 失败 503 = HTTP 状态码 503（附带记录响应体是否含 D1_ERROR 与 Retry-After 头，仅作旁证，不作为判定条件）
 *   - 200 = 状态码 200 且响应体为 {"ok":true...}
 *   - 未发请求 = 该页加载期内没有出现 /api/event 请求（常见于页面无 tracker 注入、或 tracker 前置条件未满足）
 *   - 无响应 = 请求已发出但 requestfailed / 超时（单独归类，不算 503）
 */
import fs from 'node:fs';

const P = process.env.PUPPETEER_PATH || 'puppeteer-core';
const { default: puppeteer } = await import(P);

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const OUT = arg('out', 'raw.json');
const CSV = arg('csv', null);
const CONC = Number(arg('conc', 3));
const SETTLE = Number(arg('settle', 2400));
const BASE = 'https://fengsheng.tech';

let urls;
if (arg('urls')) urls = fs.readFileSync(arg('urls'), 'utf8').split('\n').map(s => s.trim()).filter(Boolean);
else {
  const sm = await (await fetch(BASE + '/sitemap.xml')).text();
  urls = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/opt/google/chrome/chrome',
  headless: 'new',
  defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 1 },
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--lang=zh-CN'],
});
const UA = await browser.userAgent();

async function record(url) {
  const ctx = await browser.createBrowserContext();      // 每页独立上下文：无 Cookie / 无缓存串扰
  const page = await ctx.newPage();
  const t0 = Date.now();
  const events = [];
  const pending = new Set();
  page.on('request', req => {
    if (!req.url().startsWith(BASE + '/api/event')) return;
    const e = {
      url: req.url(), method: req.method(), tRel: Date.now() - t0,
      status: null, retryAfter: null, contentType: null,
      bodySnippet: null, d1Error: null, ok200: null, failed: null,
      reqHeaders: {
        referer: req.headers()['referer'] || null,
        origin: req.headers()['origin'] || null,
        'user-agent': req.headers()['user-agent'] || null,
        'content-type': req.headers()['content-type'] || null,
      },
      postDataLen: (req.postData() || '').length,
    };
    events.push(e);
    pending.add(e);
  });
  page.on('response', async res => {
    if (!res.url().startsWith(BASE + '/api/event')) return;
    const e = [...pending].find(x => x.url === res.url());
    if (!e) return;
    pending.delete(e);
    e.status = res.status();
    e.retryAfter = res.headers()['retry-after'] || null;
    e.contentType = res.headers()['content-type'] || null;
    try {
      const body = await res.text();
      e.bodySnippet = body.slice(0, 200);
      e.d1Error = /D1_ERROR|exceeded D1/i.test(body);
      e.ok200 = res.status() === 200 && /"ok"\s*:\s*true/.test(body);
    } catch { /* 响应体不可读时保留状态码 */ }
  });
  page.on('requestfailed', req => {
    if (!req.url().startsWith(BASE + '/api/event')) return;
    const e = [...pending].find(x => x.url === req.url());
    if (e) { pending.delete(e); e.failed = req.failure()?.errorText || 'requestfailed'; }
  });

  let navStatus = null, navErr = null;
  try {
    const r = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    navStatus = r ? r.status() : null;
  } catch (e) { navErr = String(e).slice(0, 160); }
  await sleep(SETTLE);

  const rec = {
    url, navStatus, navError: navErr,
    viewport: '1440x900', ua: UA, settleMs: SETTLE,
    collectedAt: new Date().toISOString(),
    counts: { total: events.length, s200: 0, s503: 0, other: 0, noResponse: 0, notSent: events.length === 0 },
    events,
  };
  for (const e of events) {
    if (e.failed) rec.counts.noResponse++;
    else if (e.status === 200 && e.ok200) rec.counts.s200++;
    else if (e.status === 503) rec.counts.s503++;
    else rec.counts.other++;
  }
  await ctx.close();
  return rec;
}

// D1 旁证：采集前后各取一次 /api/stats/summary 的 error 字段（走 curl，避免 node fetch 在代理环境下失败）
async function d1Probe() {
  try {
    const { execSync } = await import('node:child_process');
    const out = execSync(
      `curl -sS --max-time 15 -H 'Origin: ${BASE}' '${BASE}/api/stats/summary'`,
      { encoding: 'utf8' }
    );
    const j = JSON.parse(out);
    return { http: 200, error: j.error || null, updated: j.updated || null, note: j.note || null };
  } catch (e) { return { http: null, error: String(e).slice(0, 160) }; }
}
const probeStart = await d1Probe();
const startedAt = new Date().toISOString();

const results = [];
let i = 0;
async function worker() {
  while (i < urls.length) {
    const u = urls[i++];
    try { results.push(await record(u)); } catch (e) { results.push({ url: u, error: String(e).slice(0, 160), counts: { total: 0, s503: 0 } }); }
    process.stderr.write(`[${results.length}/${urls.length}] ${u}\n`);
  }
}
await Promise.all(Array.from({ length: CONC }, worker));
await browser.close();
const probeEnd = await d1Probe();

const doc = {
  meta: {
    purpose: '升级前 /api/event tracker 503 基线', site: BASE,
    startedAt, finishedAt: new Date().toISOString(),
    chrome: await (async () => { try { return (await import('node:child_process')).execSync((process.env.CHROME_PATH || '/opt/google/chrome/chrome') + ' --version').toString().trim(); } catch { return null; } })(),
    userAgent: UA, viewport: '1440x900', settleMs: SETTLE, concurrency: CONC,
    freshContextPerPage: true, waitUntil: 'domcontentloaded',
    d1ProbeStart: probeStart, d1ProbeEnd: probeEnd,
    judge: {
      request: 'POST https://fengsheng.tech/api/event，按 request 事件计数',
      s503: 'HTTP 503（响应体 D1_ERROR 与 Retry-After 仅作旁证）',
      s200: 'HTTP 200 且 body 含 "ok":true',
      notSent: '加载期内无 /api/event 请求',
      noResponse: 'requestfailed 或未拿到响应',
    },
  },
  summary: results.reduce((a, r) => ({ total: a.total + (r.counts?.total || 0), s503: a.s503 + (r.counts?.s503 || 0), s200: a.s200 + (r.counts?.s200 || 0), pages: a.pages + 1 }), { total: 0, s503: 0, s200: 0, pages: 0 }),
  pages: results.sort((a, b) => (b.counts?.s503 || 0) - (a.counts?.s503 || 0)),
};
fs.writeFileSync(OUT, JSON.stringify(doc, null, 1));

if (CSV) {
  const q = s => '"' + String(s ?? '').replace(/"/g, '""') + '"';
  const lines = ['URL,nav_status,event_请求数,503次数,200次数,其它状态,无响应,是否发请求,首个状态码,Retry-After,响应体含D1_ERROR,响应体片段'];
  for (const r of doc.pages) {
    const first = r.events?.[0];
    lines.push([r.url, r.navStatus, r.counts.total, r.counts.s503, r.counts.s200, r.counts.other, r.counts.noResponse,
      r.counts.notSent ? '未发' : '已发', first?.status ?? '', first?.retryAfter ?? '',
      first?.d1Error ?? '', (first?.bodySnippet || '').replace(/[\r\n]/g, ' ').slice(0, 80)].map(q).join(','));
  }
  fs.writeFileSync(CSV, lines.join('\n'));
}
console.log(JSON.stringify(doc.summary));
