/**
 * /wotu/ 顶栏 ≤480px 塌陷回归（P1-2）
 * ============================================================================
 * 背景（2026-12-18 线上实测）：`#__fs_mobile_patch` 里的
 *   .top-nav, .topbar, ..., [class*="topbar"], [class*="fixed-top"] { width:100%!important }
 * 是属性子串选择器，连带命中 .topbar-brand / .topbar-back 两个子元素：
 *   品牌文字宽 0px（不可见）、返回按钮被拉成 362×172.7px 白块、Hero 被推到 y≈271；500px 视口正常。
 *
 * 本用例用真 Chrome（无头 + CDP 真实布局）在 360/390/480/500 四档视口实测：
 *   A. 品牌文字可见（.topbar-brand 宽度 > 0 且非空文本，不被压成 0px）；
 *   B. 返回按钮尺寸正常（宽高落在按钮量级，不再是整块白条）；
 *   C. Hero 顶部紧接顶栏下方，不被推到页面中部；
 *   D. 无横向溢出（scrollWidth ≤ innerWidth）。
 *
 * 运行：node --test tests/wotu-topbar-viewport.test.mjs
 * 复现修复前缺陷：git show <base>:wotu/index.html > .tmp_wotu_baseline.html
 *                 WOTU_PAGE=/.tmp_wotu_baseline.html node --test tests/wotu-topbar-viewport.test.mjs
 * 依赖：本机 Chrome/Chromium（默认自动探测，可用 CHROME_PATH 覆盖）；零第三方依赖。
 * ============================================================================
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WOTU_PAGE = process.env.WOTU_PAGE || '/wotu/?job=lease';
const WEB_PORT = Number(process.env.WOTU_TEST_PORT || 7795);
const CDP_PORT = Number(process.env.WOTU_CDP_PORT || 9345);

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/opt/google/chrome/chrome',
  '/usr/bin/google-chrome',
  '/usr/local/bin/google-chrome',
  '/usr/local/bin/chromium',
  '/usr/bin/chromium',
].filter(Boolean);
const CHROME = CHROME_CANDIDATES.find((p) => existsSync(p));
// CDP 直连依赖内置 WebSocket：Node >= 22 内建；Node 20 需带 --experimental-websocket 运行
const CAN_RUN = Boolean(CHROME) && typeof WebSocket === 'function';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitJson(url, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch { /* 等服务就绪 */ }
    await sleep(250);
  }
  throw new Error('等待超时: ' + url);
}

// 最小 CDP 客户端（Node 22 内置 WebSocket）
function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const waiters = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
    } else if (msg.method) {
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].method === msg.method) waiters.splice(i, 1)[0].resolve(msg.params);
      }
    }
  };
  const ready = new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  return {
    ready,
    send(method, params = {}) {
      const mid = ++id;
      ws.send(JSON.stringify({ id: mid, method, params }));
      return new Promise((resolve, reject) => pending.set(mid, { resolve, reject }));
    },
    waitEvent(method, timeout = 30000) {
      return new Promise((resolve, reject) => {
        const w = { method, resolve };
        waiters.push(w);
        setTimeout(() => {
          const i = waiters.indexOf(w);
          if (i >= 0) { waiters.splice(i, 1); reject(new Error('事件超时: ' + method)); }
        }, timeout);
      });
    },
    close() { ws.close(); },
  };
}

async function evaluate(client, expression) {
  const r = await client.send('Runtime.evaluate', {
    expression: `JSON.stringify((()=>{${expression}})())`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return JSON.parse(r.result.value);
}

const MEASURE = `
  const rect = (el) => {
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) };
  };
  const bar = document.querySelector('.topbar');
  const brand = document.querySelector('.topbar-brand');
  const back = document.querySelector('.topbar-back');
  const hero = document.getElementById('hero');
  const tabs = document.getElementById('job-tabs');
  const de = document.documentElement;
  return {
    viewport: window.innerWidth,
    bar: rect(bar),
    brand: rect(brand),
    brandText: brand ? brand.textContent.replace(/\\s+/g, ' ').trim() : '',
    back: rect(back),
    hero: rect(hero),
    tabs: rect(tabs),
    scrollWidth: de.scrollWidth,
    bodyScrollWidth: document.body.scrollWidth,
    heroTitle: hero ? (hero.querySelector('h1') || {}).textContent || '' : '',
    job: new URLSearchParams(location.search).get('job'),
  };
`;

let server, chrome, client;
const profile = CHROME ? mkdtempSync(path.join(tmpdir(), 'fs-wotu-topbar-')) : null;

before(async () => {
  if (!CAN_RUN) return;
  server = spawn('node', [path.join(ROOT, 'scripts/serve_static.js'), String(WEB_PORT)], { cwd: ROOT, stdio: 'ignore' });
  chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore' });

  await waitJson(`http://127.0.0.1:${CDP_PORT}/json/version`);
  await waitJson(`http://127.0.0.1:${WEB_PORT}/data/truth.json`);

  const target = await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' }).then((r) => r.json());
  client = connect(target.webSocketDebuggerUrl);
  await client.ready;
  await client.send('Page.enable');
  await client.send('Runtime.enable');
});

after(() => {
  try { client && client.close(); } catch { /* ignore */ }
  try { chrome && chrome.kill('SIGKILL'); } catch { /* ignore */ }
  try { server && server.kill('SIGKILL'); } catch { /* ignore */ }
  try { profile && rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
});

for (const width of [360, 390, 480, 500]) {
  test(`${width}px：品牌可见 / 返回按钮尺寸正常 / Hero 位置正常 / 无横向溢出`, async (t) => {
    if (!CAN_RUN) {
      t.skip('缺少 Chrome 或 Node>=22 内置 WebSocket，跳过真实布局实测（CI 用 actions/setup-node@v4 node=22）');
      return;
    }
    await client.send('Emulation.setDeviceMetricsOverride', {
      width, height: 800, deviceScaleFactor: 1, mobile: true,
    });
    const loaded = client.waitEvent('Page.loadEventFired');
    await client.send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}${WOTU_PAGE}` });
    await loaded;

    // 等 Hero 渲染出岗位标题（packs.json 拉取 + 渲染完成）
    let m = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      m = await evaluate(client, MEASURE);
      if (m.heroTitle && m.hero && m.hero.h > 100) break;
    }
    console.log(`  实测 ${width}px:`, JSON.stringify(m));

    assert.ok(m.brandText.length > 0, '品牌文案不应为空');
    assert.ok(m.brand.w > 0, `品牌文字宽度应 > 0，实际 ${m.brand.w}px（0 = 被压扁不可见）`);
    assert.ok(m.brand.w >= 80, `品牌可读宽度应 ≥ 80px，实际 ${m.brand.w}px`);

    assert.ok(m.back.w >= 60 && m.back.w <= 180, `返回按钮宽度应在 60–180px，实际 ${m.back.w}px`);
    assert.ok(m.back.h >= 24 && m.back.h <= 60, `返回按钮高度应在 24–60px，实际 ${m.back.h}px`);

    // 顶栏自身高度正常（原缺陷被 172.7px 高的子元素撑到 201.7px）
    assert.ok(m.bar.h <= 90, `顶栏高度应 ≤ 90px，实际 ${m.bar.h}px（被塌陷子元素撑高）`);
    // Hero 紧接顶栏与岗位 tab 条之后，不被推到页面中部
    // 顶栏与 Hero 之间只应有岗位 tab 条；#491 起有 3 个岗位 tab，窄屏会换行，
    // 因此基准 = tab 条实测高度 + 40px 余量（不是写死 90px）。
    const gap = +(m.hero.y - (m.bar.y + m.bar.h)).toFixed(1);
    const budget = (m.tabs ? m.tabs.h : 0) + 40;
    assert.ok(gap >= -2 && gap <= budget, `Hero 与顶栏之间应只隔岗位 tab 条（≤${budget}px），实际 ${gap}px`);
    assert.ok(m.hero.y <= 200, `Hero 顶部不应被推到页面中部，实际 y=${m.hero.y}px`);

    assert.ok(
      m.scrollWidth <= m.viewport + 1,
      `不应横向溢出，实际 scrollWidth=${m.scrollWidth} viewport=${m.viewport}`
    );
  });
}

// ===== 2026-12-29 增量：岗位数据资产路径静态断言 =====
// 回归背景：wotu/job-page.js 曾请求 /data/v3/packs.json（线上 404、仓库无此文件），
// 导致 /wotu/broker/、/wotu/lease/ hero 显示「岗位信息加载失败 HTTP 404」、
// 不渲染 .hero-cta-small，arch-validation 打红并阻断部署。
// 本断言不依赖 Chrome：校验脚本内站内资产地址在仓库中真实存在，且指向唯一资产 /wotu/packs.json。
test('job-page.js 岗位数据资产路径必须是仓库内真实文件（防 404 回归）', () => {
  const js = readFileSync(path.join(ROOT, 'wotu/job-page.js'), 'utf8');
  const targets = [...js.matchAll(/fetch\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  const assets = targets.filter((u) => u.startsWith('/') && !u.startsWith('/api/'));

  assert.ok(
    assets.length > 0,
    `job-page.js 未找到站内资产 fetch 地址，实际：${JSON.stringify(targets)}`
  );
  assert.ok(
    assets.includes('/wotu/packs.json'),
    `岗位数据应读取唯一资产 /wotu/packs.json，实际：${JSON.stringify(assets)}（/data/v3/packs.json 线上 404）`
  );
  for (const url of assets) {
    assert.ok(
      existsSync(path.join(ROOT, url)),
      `${url} 在仓库中不存在，线上必然 404（岗位页 hero 会退化为加载失败）`
    );
  }
});

// ===== 2026-12-19 增量：≤480 断点岗位 CTA 触达高度 ≥44px & 四页 360px 无横向溢出 =====
// 四个页面共用两套样式：/wotu/ 与 /wotu/PRE-BROKER/ 用 wotu/index.html 内联 <style>，
// /wotu/broker/、/wotu/lease/ 用 wotu/job-page.css。两处 .hero-cta-small 的 40px 都已提到 44px。
// 注：/wotu/PRE-BROKER/ 在线上由 Worker 重写渲染 wotu/index.html，本机静态服务无该重写，
// 故第四页用等价形态 /wotu/?job=PRE-BROKER 实测（同一份 HTML/CSS，布局一致）。
const PAGES_360 = [
  ['/wotu/broker/', '/wotu/broker/'],
  ['/wotu/lease/', '/wotu/lease/'],
  ['/wotu/', '/wotu/'],
  ['/wotu/PRE-BROKER/', '/wotu/?job=PRE-BROKER'],
];

// evaluate() 会把这段包进函数体，必须以 return 结束
const MEASURE_360 = `
  const de = document.documentElement;
  const ctas = [...document.querySelectorAll('.hero-cta-small')].map(el => {
    const r = el.getBoundingClientRect();
    return { w: +r.width.toFixed(1), h: +r.height.toFixed(1), text: (el.textContent || '').trim().slice(0, 24) };
  });
  return { viewport: window.innerWidth, scrollWidth: de.scrollWidth, bodyScrollWidth: document.body.scrollWidth, ctas };
`;

test('360px：四页岗位 CTA 高度 ≥44px 且无横向溢出', async (t) => {
  if (!CAN_RUN) {
    t.skip('缺少 Chrome 或 Node>=22 内置 WebSocket');
    return;
  }
  await client.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: true });
  for (const [label, path] of PAGES_360) {
    const loaded = client.waitEvent('Page.loadEventFired');
    await client.send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}${path}` });
    await loaded;
    let m = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      m = await evaluate(client, MEASURE_360);
      if (m.ctas.length) break;
    }
    console.log(`  360px ${label}:`, JSON.stringify(m));
    assert.ok(m.ctas.length > 0, `${label} 未渲染出 .hero-cta-small`);
    for (const c of m.ctas) {
      assert.ok(c.h >= 44, `${label} 的 CTA「${c.text}」高度应 ≥44px，实际 ${c.h}px`);
    }
    assert.ok(m.scrollWidth <= m.viewport + 1, `${label} 横向溢出：scrollWidth=${m.scrollWidth} viewport=${m.viewport}`);
    assert.ok(m.bodyScrollWidth <= m.viewport + 1, `${label} body 横向溢出：${m.bodyScrollWidth} > ${m.viewport}`);
  }
});

test('480px 与 500px 的品牌可见性口径一致（断点两侧不跳变）', async (t) => {
  if (!CAN_RUN) {
    t.skip('缺少 Chrome 或 Node>=22 内置 WebSocket');
    return;
  }
  const measureAt = async (width) => {
    await client.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: true });
    const loaded = client.waitEvent('Page.loadEventFired');
    await client.send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}${WOTU_PAGE}` });
    await loaded;
    let m = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      m = await evaluate(client, MEASURE);
      if (m.heroTitle) break;
    }
    return m;
  };
  const at480 = await measureAt(480);
  const at500 = await measureAt(500);
  console.log('  480px:', JSON.stringify({ brand: at480.brand, back: at480.back, hero: at480.hero }));
  console.log('  500px:', JSON.stringify({ brand: at500.brand, back: at500.back, hero: at500.hero }));
  assert.ok(at480.brand.w > 0 && at500.brand.w > 0, '断点两侧品牌都必须可见');
  assert.ok(
    Math.abs(at480.back.h - at500.back.h) <= 20,
    `断点两侧返回按钮高度不应跳变：480=${at480.back.h} 500=${at500.back.h}`
  );
});
