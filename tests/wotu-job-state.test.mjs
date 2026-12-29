/**
 * /wotu/ 岗位状态回归：popstate 后退重渲染 + 报名表单岗位取值（P2）
 * ============================================================================
 * 缺陷（2026-12-18 线上）：
 *   P2-1 无 popstate 监听 —— 浏览器后退后地址变成 ?job=broker，页面内容仍停在租赁直接；
 *   P2-2 报名表单岗位下拉默认恒为第一个岗位（broker），提交时又用 currentJobId 覆盖用户选择。
 *
 * 本用例用真 Chrome（无头 + CDP）跑真实页面：
 *   A. /wotu/?job=lease 首屏渲染租赁管家；
 *   B. 点 broker 页签 → pushState → 内容切到买卖经纪人；
 *   C. history.back() → popstate → URL 与内容都回到 lease（一致）；
 *   D. 打开报名表单：岗位下拉默认值 = URL 岗位（lease）；
 *   E. 手动把下拉改成 new_home 后提交：落库记录 job=new_home（不被 currentJobId 覆盖）。
 *
 * 运行：node --test tests/wotu-job-state.test.mjs
 * 依赖：本机 Chrome/Chromium（CHROME_PATH 可覆盖）；零第三方依赖。
 * ============================================================================
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WOTU_PAGE = process.env.WOTU_PAGE || '/wotu/?job=lease';
const WEB_PORT = Number(process.env.WOTU_TEST_PORT || 7796);
const CDP_PORT = Number(process.env.WOTU_CDP_PORT || 9346);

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

const STATE = `
  const hero = document.getElementById('hero');
  const h1 = hero ? hero.querySelector('h1') : null;
  const active = document.querySelector('.job-tab.active');
  const notice = document.getElementById('job-notice');
  return {
    path: location.pathname,
    url: location.search,
    job: new URLSearchParams(location.search).get('job'),
    heroTitle: h1 ? h1.textContent.trim() : '',
    activeTab: active ? active.dataset.job : '',
    noticeVisible: notice ? (!notice.hidden && notice.getBoundingClientRect().height > 0) : false,
    noticeText: notice ? notice.textContent.trim() : '',
  };
`;

async function goto(pagePath = WOTU_PAGE) {
  const loaded = client.waitEvent('Page.loadEventFired');
  await client.send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}${pagePath}` });
  await loaded;
  let s = null;
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    s = await evaluate(client, STATE);
    if (s.heroTitle) break;
  }
  return s;
}

let server, chrome, client;
const profile = CHROME ? mkdtempSync(path.join(tmpdir(), 'fs-wotu-job-')) : null;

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
  await client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });

  const loaded = client.waitEvent('Page.loadEventFired');
  await client.send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}${WOTU_PAGE}` });
  await loaded;

  // 等首屏渲染完成（packs.json + renderAll）
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    const s = await evaluate(client, STATE);
    if (s.heroTitle) break;
  }
});

after(() => {
  try { client && client.close(); } catch { /* ignore */ }
  try { chrome && chrome.kill('SIGKILL'); } catch { /* ignore */ }
  try { server && server.kill('SIGKILL'); } catch { /* ignore */ }
  try { profile && rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
});

test('A. 首屏按 URL 渲染租赁管家', async (t) => {
  if (!CAN_RUN) return t.skip('缺少 Chrome 或 Node>=22 内置 WebSocket');
  const s = await evaluate(client, STATE);
  console.log('  首屏:', JSON.stringify(s));
  assert.equal(s.job, 'lease');
  assert.match(s.heroTitle, /租赁管家/, `Hero 标题应为租赁管家，实际「${s.heroTitle}」`);
  assert.equal(s.activeTab, 'lease');
});

test('B/C. 切换岗位后 history.back() 内容跟随 URL 回退（popstate）', async (t) => {
  if (!CAN_RUN) return t.skip('缺少 Chrome 或 Node>=22 内置 WebSocket');

  // 点 broker 页签
  const clicked = await evaluate(client, `
    const btn = Array.prototype.find.call(document.querySelectorAll('.job-tab'), function(b){ return b.dataset.job === 'broker'; });
    if (!btn) return { ok: false };
    btn.click();
    return { ok: true };
  `);
  assert.equal(clicked.ok, true, '应存在 broker 页签');
  await sleep(600);
  const afterSwitch = await evaluate(client, STATE);
  console.log('  切到 broker:', JSON.stringify(afterSwitch));
  assert.equal(afterSwitch.job, 'broker');
  assert.match(afterSwitch.heroTitle, /买卖经纪人/, `Hero 应切到买卖经纪人，实际「${afterSwitch.heroTitle}」`);

  // 后退：地址回 lease，内容也必须回 lease（原缺陷：内容停在 broker）
  await evaluate(client, `history.back(); return 'ok';`);
  await sleep(900);
  const afterBack = await evaluate(client, STATE);
  console.log('  后退后:', JSON.stringify(afterBack));
  assert.equal(afterBack.job, 'lease', `后退后 URL 应回 lease，实际 ${afterBack.job}`);
  assert.match(afterBack.heroTitle, /租赁管家/, `后退后内容应回租赁管家，实际「${afterBack.heroTitle}」`);
  assert.equal(afterBack.activeTab, 'lease');
});

test('D. 报名表单岗位下拉默认值 = URL 岗位（lease）', async (t) => {
  if (!CAN_RUN) return t.skip('缺少 Chrome 或 Node>=22 内置 WebSocket');
  const s = await evaluate(client, `
    document.querySelectorAll('.job-tab')[0];
    const btn = document.getElementById('signup-toggle');
    const wrap = document.getElementById('signup-form-wrap');
    // 报名弹窗以 .open 类控制显隐（不是内联 display），按类判断是否需展开
    if (!wrap.classList.contains('open')) btn.click();
    const sel = document.querySelector('#signup-form select[name="job"]');
    return {
      hasForm: !!document.getElementById('signup-form'),
      selectValue: sel ? sel.value : null,
      options: sel ? Array.prototype.map.call(sel.options, function(o){ return o.value; }) : [],
    };
  `);
  console.log('  表单:', JSON.stringify(s));
  assert.equal(s.hasForm, true, '报名表单应已展开');
  assert.equal(s.selectValue, 'lease', `下拉默认值应为 lease（URL 岗位），实际 ${s.selectValue}`);
  // packs.json 当前只有 broker / lease 两个岗位
  assert.deepEqual(s.options, ['broker', 'lease', 'PRE-BROKER'], `下拉选项应与 packs.json 一致（#491 增 PRE-BROKER），实际 ${JSON.stringify(s.options)}`);
});

test('E. 手选 broker 后提交：落库 job=broker（不被 currentJobId 覆盖）', async (t) => {
  if (!CAN_RUN) return t.skip('缺少 Chrome 或 Node>=22 内置 WebSocket');
  // 重新进页面，保证 currentJobId 回到 URL 岗位（lease），与手选的 broker 不同 → 覆盖缺陷才暴露
  await goto();
  const s = await evaluate(client, `
    const btn = document.getElementById('signup-toggle');
    const wrap = document.getElementById('signup-form-wrap');
    // 同上：弹窗以 .open 类判定是否已展开
    if (!wrap.classList.contains('open')) btn.click();
    const form = document.getElementById('signup-form');
    form.querySelector('[name="name"]').value = '回归测试';
    form.querySelector('[name="phone"]').value = '13800001111';
    form.querySelector('[name="city"]').value = '北京';
    form.querySelector('[name="grad_year"]').value = '2026';
    const sel = form.querySelector('[name="job"]');
    sel.value = 'broker';
    // 静态服务下 /api/wotu/signup 会返回非 JSON → 页面走本地 mock 分支写入 localStorage
    form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    return { selected: sel.value, urlJob: new URLSearchParams(location.search).get('job') };
  `);
  console.log('  提交前状态:', JSON.stringify(s));
  assert.equal(s.urlJob, 'lease', '当前 URL 岗位应仍是 lease');
  assert.equal(s.selected, 'broker', '下拉应已手选 broker');

  let saved = null;
  for (let i = 0; i < 20; i++) {
    await sleep(250);
    saved = await evaluate(client, `
      let list = [];
      try { list = JSON.parse(localStorage.getItem('wotu_signups') || '[]'); } catch(e) {}
      return { count: list.length, last: list.length ? list[list.length - 1] : null };
    `);
    if (saved.count > 0) break;
  }
  console.log('  本地落库:', JSON.stringify(saved));
  assert.ok(saved.count > 0, '提交后应写入本地记录');
  assert.equal(saved.last.job, 'broker', `落库岗位应为用户手选的 broker，实际 ${saved.last.job}`);
});

test('F. 大小写归一：?job=LEASE / ?job=Lease 都归一到小写 canonical lease', async (t) => {
  if (!CAN_RUN) return t.skip('缺少 Chrome 或 Node>=22 内置 WebSocket');
  for (const raw of ['LEASE', 'Lease', ' lease ']) {
    const s = await goto(`/wotu/?job=${encodeURIComponent(raw)}`);
    console.log(`  输入 job=${JSON.stringify(raw)} →`, JSON.stringify(s));
    assert.equal(s.job, 'lease', `URL 应收敛为小写 lease，实际 ${s.job}`);
    assert.equal(s.url, '?job=lease', `replaceState 后 search 应为 ?job=lease，实际 ${s.url}`);
    assert.match(s.heroTitle, /租赁管家/, `应渲染租赁管家，实际「${s.heroTitle}」`);
    assert.equal(s.activeTab, 'lease');
    assert.equal(s.noticeVisible, false, '合法岗位不应出现未找到提示');
  }
});

test('G. 非法值：保留原 job 参数不改写 URL，默认经纪人视图 + 一行提示', async (t) => {
  if (!CAN_RUN) return t.skip('缺少 Chrome 或 Node>=22 内置 WebSocket');
  const s = await goto('/wotu/?job=decor');
  console.log('  输入 job=decor →', JSON.stringify(s));
  assert.equal(s.job, 'decor', `URL 必须保留原 job 参数，实际 ${s.job}`);
  assert.equal(s.url, '?job=decor', `URL 不得被改写，实际 ${s.url}`);
  assert.match(s.heroTitle, /买卖经纪人/, `应展示默认经纪人视图，实际「${s.heroTitle}」`);
  assert.equal(s.activeTab, 'broker');
  assert.equal(s.noticeVisible, true, '非法值必须给可见提示，不得静默回落');
  assert.equal(s.noticeText, '未找到该岗位，已显示经纪人视图');
});

test('H. 非法值提示在切到合法岗位后消失，URL 走 canonical', async (t) => {
  if (!CAN_RUN) return t.skip('缺少 Chrome 或 Node>=22 内置 WebSocket');
  await goto('/wotu/?job=decor');
  await evaluate(client, `
    const btn = Array.prototype.find.call(document.querySelectorAll('.job-tab'), function(b){ return b.dataset.job === 'lease'; });
    if (btn) btn.click();
    return 'ok';
  `);
  await sleep(600);
  const s = await evaluate(client, STATE);
  console.log('  decor → 点 lease:', JSON.stringify(s));
  assert.equal(s.job, 'lease', `切岗位后 URL 应为 ?job=lease，实际 ${s.job}`);
  assert.equal(s.noticeVisible, false, '切到合法岗位后提示应消失');
  assert.match(s.heroTitle, /租赁管家/);
});

test('I. #491 PRE-BROKER：?job=pre-broker / ?job=PRE-BROKER 归一到独立路径且不被判非法', async (t) => {
  if (!CAN_RUN) return t.skip('缺少 Chrome 或 Node>=22 内置 WebSocket');
  for (const raw of ['pre-broker', 'PRE-BROKER']) {
    const s = await goto(`/wotu/?job=${raw}`);
    console.log(`  输入 job=${raw} →`, JSON.stringify(s));
    assert.equal(s.path, '/wotu/PRE-BROKER/', `应收敛到独立路径，实际 ${s.path}${s.url}`);
    assert.equal(s.activeTab, 'PRE-BROKER');
    assert.match(s.heroTitle, /预备经纪人|PRE-BROKER/, `应渲染预备经纪人，实际「${s.heroTitle}」`);
    assert.equal(s.noticeVisible, false, 'PRE-BROKER 是合法岗位，不得出现未找到提示');
  }
});
