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
  if (r.result.value === undefined) throw new Error('evaluate 返回 undefined: ' + expression.slice(0, 60));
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

  // 场景 A：冷缓存 —— evidence 分片需要现拉，最多等 20s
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
  // 390 阶段页签触控高度（与首卡同一 390 视口）
  const stageTabs = await evaluate(client, `
    const hs = Array.prototype.map.call(document.querySelectorAll('.stage-tabs .st-tab'), function(el){
      return +el.getBoundingClientRect().height.toFixed(2);
    });
    return { count: hs.length, min: hs.length ? Math.min.apply(null, hs) : 0, heights: hs };
  `);
  // 首卡 6 条关联必须是可点真实链接：href=/evidence/?id=<entry_id>，不得出现 undefined
  const links = await evaluate(client, `
    const card = document.querySelector('.scenario-card.open');
    const kb = card && card.querySelector('.kb-relations');
    const items = kb ? Array.prototype.slice.call(kb.querySelectorAll('.kb-item')) : [];
    return {
      count: items.length,
      anchors: items.filter(function(el){ return el.tagName === 'A'; }).length,
      hrefs: items.map(function(el){ return el.getAttribute('href') || ''; }),
    };
  `);
  client.close();

  const okCard = !!(state && state.openCards === 1 && state.items >= 1 && !/点击展开/.test(state.hint));
  const okTabs = !!(stageTabs && stageTabs.count >= 1 && stageTabs.min >= 44);
  const linkIds = links.hrefs.map(function(h){
    const m = /^\/evidence\/\?id=([^&]+)$/.exec(h);
    return m ? decodeURIComponent(m[1]) : '';
  });
  const okLinks = links.count === 6 && links.anchors === links.count
    && linkIds.every(function(id){ return !!id && id !== 'undefined' && /^[A-Za-z0-9._-]+$/.test(id); });
  console.log('场景A 首张场景卡冷缓存状态:', JSON.stringify(state));
  console.log('场景A 390 阶段页签高度:', JSON.stringify(stageTabs));
  console.log('场景A 关联依据链接:', JSON.stringify(links));

  // 场景 B：分片失败 → 恢复 → 收起再展开可重试（失败不得写入空数组缓存）
  const targetB = await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' }).then((r) => r.json());
  const clientB = connect(targetB.webSocketDebuggerUrl);
  await clientB.ready;
  await clientB.send('Page.enable');
  await clientB.send('Runtime.enable');
  await clientB.send('Network.enable');
  await clientB.send('Network.setCacheDisabled', { cacheDisabled: true });
  await clientB.send('Network.setBlockedURLs', { urls: ['*/data/v3/split/shards/*'] });
  await clientB.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });

  const loadedB = clientB.waitEvent('Page.loadEventFired');
  await clientB.send('Page.navigate', { url: `http://127.0.0.1:${WEB_PORT}/workspace/` });
  await loadedB;

  // 等首卡进入失败态（分片被阻断，rawEntriesCache 为空）
  let failState = null;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    failState = await evaluate(clientB, `
      const card = document.querySelector('.scenario-card.open');
      if (!card) return { items: 0, hint: '' };
      const kb = card.querySelector('.kb-relations');
      return {
        items: kb ? kb.querySelectorAll('.kb-item').length : 0,
        hint: kb ? ((kb.querySelector('.kb-relations-hint') || {}).textContent || '') : '',
        empty: kb ? /暂未就绪|收起后重试|加载失败/.test(kb.textContent || '') : false,
      };
    `);
    if (failState.empty) break;
  }

  // 恢复网络后，收起再展开应重新拉分片并回填关联依据
  await clientB.send('Network.setBlockedURLs', { urls: [] });
  await evaluate(clientB, `document.querySelectorAll('.scenario-card')[0].querySelector('.scenario-head').click(); return 'collapsed';`);
  await sleep(400);
  await evaluate(clientB, `document.querySelectorAll('.scenario-card')[0].querySelector('.scenario-head').click(); return 'expanded';`);

  let retryState = null;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    retryState = await evaluate(clientB, `
      const card = document.querySelector('.scenario-card.open');
      if (!card) return { items: 0, hint: '' };
      const kb = card.querySelector('.kb-relations');
      return {
        items: kb ? kb.querySelectorAll('.kb-item').length : 0,
        hint: kb ? ((kb.querySelector('.kb-relations-hint') || {}).textContent || '') : '',
      };
    `);
    if (retryState.items > 0) break;
  }
  clientB.close();

  const okB = failState && failState.empty && failState.items === 0 && retryState && retryState.items >= 1;
  console.log('场景B 断网失败态:', JSON.stringify(failState), '恢复重试态:', JSON.stringify(retryState));

  if (okCard && okTabs && okLinks && okB) {
    failed = 0;
    console.log(`✅ PASS：A 冷缓存 ${state.items} 条；390 页签 ${stageTabs.count} 个 ≥44px；6 条关联均为真实 entry_id 链接；B 失败后收起再展开恢复 ${retryState.items} 条`);
  } else {
    if (!okCard) console.log('❌ FAIL：首张默认展开卡未自动加载关联依据');
    if (!okTabs) console.log('❌ FAIL：390 阶段页签未达到 44px');
    if (!okLinks) console.log('❌ FAIL：关联依据链接缺少真实 entry_id（出现 undefined/非链接）');
    if (!okB) console.log('❌ FAIL：分片失败后恢复网络，收起再展开未重试成功');
  }
} catch (e) {
  console.error('❌ FAIL:', e.message);
} finally {
  chrome.kill('SIGKILL');
  server.kill('SIGKILL');
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
}
process.exit(failed);
