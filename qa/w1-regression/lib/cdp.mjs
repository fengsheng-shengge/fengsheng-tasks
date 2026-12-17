/**
 * 无依赖 Chrome DevTools Protocol 采集器。
 * 只做页面加载与 DOM/网络/控制台观测，不点击、不提交表单。
 */
import { spawn } from 'node:child_process';
import { rm } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CHROME_BIN = process.env.CHROME_BIN || '/opt/google/chrome/chrome';

async function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launchChrome({ proxy, profileDir } = {}) {
  const port = await freePort();
  const dir = profileDir || path.join(tmpdir(), `w1-chrome-${Date.now()}-${port}`);
  const args = [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
    '--mute-audio',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${dir}`,
    'about:blank',
  ];
  if (proxy) {
    args.push(`--proxy-server=${proxy}`, '--proxy-bypass-list=127.0.0.1;localhost');
  }

  const child = spawn(CHROME_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => {
    stderr += d.toString();
    if (stderr.length > 20000) stderr = stderr.slice(-20000);
  });

  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode != null) break;
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) {
        ready = true;
        break;
      }
    } catch {}
    await sleep(150);
  }
  if (!ready) {
    child.kill('SIGKILL');
    throw new Error(`Chrome CDP 启动失败: ${stderr.slice(-800)}`);
  }

  return {
    port,
    async close() {
      child.kill('SIGKILL');
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    },
  };
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const pending = new Map();
    const listeners = new Set();
    let seq = 0;
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      } else if (msg.method) {
        for (const fn of listeners) fn(msg);
      }
    };
    ws.onerror = (e) => reject(new Error(`CDP WebSocket 错误: ${e.message || 'unknown'}`));
    ws.onopen = () => {
      resolve({
        send(method, params = {}) {
          return new Promise((res) => {
            const id = ++seq;
            pending.set(id, res);
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        onEvent(fn) {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
        close() {
          try {
            ws.close();
          } catch {}
        },
      });
    };
  });
}

function textOfArgs(args = []) {
  return args
    .map((a) => a.value ?? a.description ?? a.preview?.description ?? a.type ?? '')
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);
}

export async function probePage(chrome, url, opts = {}) {
  const { settleMs = 2600, timeoutMs = 30000 } = opts;
  const target = await (await fetch(`http://127.0.0.1:${chrome.port}/json/new?about:blank`, { method: 'PUT' })).json();
  const cdp = await connect(target.webSocketDebuggerUrl);

  const responses = [];
  const badResponses = [];
  const failures = [];
  const consoleErrors = [];
  const logErrors = [];
  const console503 = [];
  const eventRequests = [];
  const eventRequestStarts = [];

  cdp.onEvent((msg) => {
    if (msg.method === 'Network.requestWillBeSent') {
      try {
        const p = new URL(msg.params.request.url).pathname;
        if (p === '/api/event' || p === '/api/events') {
          eventRequestStarts.push({ method: msg.params.request.method, url: msg.params.request.url });
        }
      } catch {}
    } else if (msg.method === 'Network.responseReceived') {
      const r = msg.params.response;
      responses.push({ status: r.status, url: r.url, type: msg.params.type, mime: r.mimeType });
      if (r.status >= 400) {
        try {
          badResponses.push({ status: r.status, path: new URL(r.url).pathname, type: msg.params.type });
        } catch {}
      }
      try {
        const p = new URL(r.url).pathname;
        if (p === '/api/event' || p === '/api/events') {
          eventRequests.push({ status: r.status, url: r.url });
        }
      } catch {}
    } else if (msg.method === 'Network.loadingFailed') {
      failures.push({ error: msg.params.errorText, type: msg.params.type });
    } else if (msg.method === 'Runtime.consoleAPICalled') {
      const text = textOfArgs(msg.params.args);
      if (msg.params.type === 'error') consoleErrors.push(text);
      if (/\b503\b/.test(text)) console503.push(`${msg.params.type}: ${text}`);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails || {};
      consoleErrors.push((d.exception?.description || d.text || 'uncaught exception').slice(0, 600));
    } else if (msg.method === 'Log.entryAdded') {
      const e = msg.params.entry || {};
      if (e.level === 'error') logErrors.push(`${e.source || 'log'}: ${e.text || ''}`.slice(0, 600));
    }
  });

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Log.enable');
  await cdp.send('Page.bringToFront');

  // 每个页面用独立的本地存储/会话存储，避免上一页 503 写入的 30s 退避
  // 让后续页面根本不发 /api/event，导致「每页是否 503」失真。
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'try{localStorage.clear();sessionStorage.clear();}catch(e){}',
  });
  let storageCleared = false;
  try {
    const origin = new URL(url).origin;
    const cleared = await cdp.send('Storage.clearDataForOrigin', {
      origin,
      storageTypes: 'local_storage,session_storage',
    });
    storageCleared = !cleared.error;
  } catch {}

  let loadResolve;
  const loaded = new Promise((r) => (loadResolve = r));
  const off = cdp.onEvent((msg) => {
    if (msg.method === 'Page.loadEventFired') loadResolve(true);
  });

  const nav = await cdp.send('Page.navigate', { url });
  const navError = nav.errorText || null;
  await Promise.race([loaded, sleep(timeoutMs)]);
  off();
  await sleep(settleMs);

  const evaluated = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      const canonical = document.querySelector('link[rel="canonical"]');
      const desc = document.querySelector('meta[name="description"]');
      const truthEls = Array.from(document.querySelectorAll('[data-truth="summary.entries_total"]'));
      const fsEls = Array.from(document.querySelectorAll('[data-fs-count]'));
      const ids = ['tcSceneCount','academyQuizCount2','academyQuizBig','academyQuizTotal','academyQuizCount','pcSceneCount'];
      const idText = {};
      ids.forEach((id) => { const el = document.getElementById(id); if (el) idText[id] = el.textContent.trim(); });
      const navEntry = performance.getEntriesByType('navigation')[0] || {};
      return JSON.stringify({
        finalUrl: location.href,
        title: document.title,
        canonical: canonical ? (canonical.href || canonical.getAttribute('href')) : null,
        description: desc ? (desc.content || desc.getAttribute('content') || '') : null,
        truthValues: truthEls.map((e) => e.textContent.trim()),
        fsCounts: fsEls.map((e) => [e.getAttribute('data-fs-count'), e.textContent.trim()]),
        idText,
        nav: {
          ttfb: Math.round(navEntry.responseStart || 0),
          dcl: Math.round(navEntry.domContentLoadedEventEnd || 0),
          load: Math.round(navEntry.loadEventEnd || 0)
        }
      });
    })()`,
    returnByValue: true,
  });

  let dom = {};
  try {
    dom = JSON.parse(evaluated.result?.result?.value || '{}');
  } catch {}

  cdp.close();
  await fetch(`http://127.0.0.1:${chrome.port}/json/close/${target.id}`).catch(() => {});

  const docResponses = responses.filter((r) => r.type === 'Document');
  const mainDoc = docResponses[docResponses.length - 1] || null;

  const uniq = (arr) => [...new Set(arr)];

  return {
    url,
    finalUrl: dom.finalUrl || url,
    status: mainDoc ? mainDoc.status : 0,
    title: dom.title || '',
    canonical: dom.canonical || null,
    description: dom.description || null,
    truthValues: dom.truthValues || [],
    fsCounts: dom.fsCounts || [],
    idText: dom.idText || {},
    nav: dom.nav || {},
    eventStatuses: eventRequests.map((e) => e.status),
    eventRequests,
    eventSent: eventRequests.length > 0,
    eventRequested: eventRequestStarts.length,
    eventRequestStarts,
    consoleErrors: uniq(consoleErrors),
    logErrors: uniq(logErrors),
    console503: uniq(console503),
    errors: uniq([...consoleErrors, ...logErrors]),
    requestFailures: failures,
    badResponses,
    navError,
    storageCleared,
  };
}
