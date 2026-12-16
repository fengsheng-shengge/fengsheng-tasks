/**
 * 工作台首张场景卡 · 冷缓存用例
 *
 * 背景：首张场景卡在 renderStageBrowse() 里直接带 .open 渲染，
 * 但关联依据原先只在点击 onScToggle 时加载，导致首卡始终停在
 * 「点击展开加载关联词条」。修复后由 initOpenSceneCards() 在渲染后补加载。
 *
 * 本用例用全新浏览器 profile（无 localStorage / HTTP 缓存）打开 /workspace/，
 * 断言首张默认展开卡在冷缓存下也能自动加载出关联词条（≥1 条，正常 6 条）。
 *
 * 运行：node scripts/test_workspace_first_card.mjs
 * 依赖：本机 Chrome/Chromium（默认 /opt/google/chrome/chrome，可用 CHROME_PATH 覆盖）
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.CHROME_PATH || '/opt/google/chrome/chrome';
const WEB_PORT = 7794;
const CDP_PORT = 9344;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitJson(url, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch { /* 等待服务就绪 */ }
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

const server = spawn('node', [path.join(ROOT, 'scripts/serve_static.js'), String(WEB_PORT)], { cwd: ROOT, stdio: 'ignore' });
const profile = mkdtempSync(path.join(tmpdir(), 'fs-first-card-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });

let failed = 1;
try {
  await waitJson(`http://127.0.0.1:${CDP_PORT}/json/version`);
  await waitJson(`http://127.0.0.1:${WEB_PORT}/data/truth.json`);

  const target = await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' }).then((r) => r.json());
  const client = connect(target.webSocketDebuggerUrl);
  await client.ready;
  await client.send('Page.enable');
  await client.send('Runtime.enable');
  await client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });

  const loaded = client.waitEvent('Page.loadEventFired');
  await client.send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}/workspace/` });
  await loaded;

  // 冷缓存：evidence 分片需要现拉，最多等 20s
  let state = null;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    state = await evaluate(client, `
      const card = document.querySelector('.scenario-card.open');
      if (!card) return { cards: document.querySelectorAll('.scenario-card').length, openCards: 0 };
      const kb = card.querySelector('.kb-relations');
      return {
        cards: document.querySelectorAll('.scenario-card').length,
        openCards: document.querySelectorAll('.scenario-card.open').length,
        stage: card.getAttribute('data-stage'),
        items: kb ? kb.querySelectorAll('.kb-item').length : 0,
        hint: kb ? ((kb.querySelector('.kb-relations-hint') || {}).textContent || '') : '',
      };
    `);
    if (state.items > 0) break;
  }
  client.close();

  const ok = state && state.openCards === 1 && state.items >= 1 && !/点击展开/.test(state.hint);
  console.log('首张场景卡冷缓存状态:', JSON.stringify(state));
  if (ok) {
    failed = 0;
    console.log(`✅ PASS：首张卡自动加载 ${state.items} 条关联依据（${state.hint}）`);
  } else {
    console.log('❌ FAIL：首张默认展开卡未自动加载关联依据');
  }
} catch (e) {
  console.error('❌ FAIL:', e.message);
} finally {
  chrome.kill('SIGKILL');
  server.kill('SIGKILL');
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
}
process.exit(failed);
