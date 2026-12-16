/**
 * 家装五岗位 · 真页面级 E2E
 * 用本地静态服务 + 无头 Chromium（CDP）跑真实页面：真实 DOM、真实 localStorage、真实刷新。
 * 不用 new Function 抽函数，也不用 JSON 序列化往返模拟刷新。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect } from 'node:net';
import { randomBytes, createHash } from 'node:crypto';
import { PRACTICE_SCENE_CATALOG } from '../academy/practice/practice-scene-catalog.mjs';
import { DECOR_STAGES } from '../academy/decor-stage-loop.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

// 词条详情页靠 /api/entry 取数；E2E 用主库同源数据兜底，保证「深链落到真实词条」是真断言。
let entryIndexPromise = null;
function entryIndex() {
  if (!entryIndexPromise) {
    entryIndexPromise = readFile(join(ROOT, 'data/entries.json'), 'utf8').then((raw) => {
      const map = new Map();
      JSON.parse(raw).forEach((entry) => map.set(entry.id, entry));
      return map;
    });
  }
  return entryIndexPromise;
}

function startServer() {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/api/entry') {
        const id = url.searchParams.get('id') || '';
        const entry = (await entryIndex()).get(id);
        if (!entry) {
          res.writeHead(404, { 'Content-Type': MIME['.json'] });
          res.end(JSON.stringify({ error: 'not found', id }));
          return;
        }
        res.writeHead(200, { 'Content-Type': MIME['.json'] });
        res.end(JSON.stringify(entry));
        return;
      }
      if (url.pathname === '/api/entry/related') {
        res.writeHead(200, { 'Content-Type': MIME['.json'] });
        res.end('[]');
        return;
      }
      let filePath = join(ROOT, decodeURIComponent(url.pathname));
      if (!existsSync(filePath) || filePath.endsWith('/')) filePath = join(filePath, 'index.html');
      if (!existsSync(filePath)) { res.writeHead(404); res.end('not found'); return; }
      const body = await readFile(filePath);
      res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] || 'application/octet-stream' });
      res.end(body);
    } catch (e) {
      res.writeHead(500); res.end('error');
    }
  });
  // listen 失败（EADDRINUSE/EACCES 等）必须 reject，否则 Promise 永不结算、测试挂到外部超时
  // 端口默认随机；FS_E2E_LISTEN_PORT 仅供失败注入复现（监听已占用端口）
  const listenPort = Number(process.env.FS_E2E_LISTEN_PORT || 0);
  return new Promise((ok, bad) => {
    const onListening = () => {
      server.removeListener('error', onError);
      ok(server);
    };
    const onError = (err) => {
      server.removeListener('listening', onListening);
      server.removeListener('error', onError);
      // 先把 server 关掉，保证 reject 前不残留监听句柄
      try { server.close(() => {}); } catch (e) { /* 未进入监听态 */ }
      bad(err);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(listenPort, '127.0.0.1');
  });
}

function findChrome() {
  const candidates = [process.env.CHROME_PATH, '/opt/google/chrome/chrome', '/usr/local/bin/chromium',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].filter(Boolean);
  return candidates.find((p) => existsSync(p)) || '';
}

const CHROME_ARGS = [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
  '--remote-debugging-port=0',
  '--no-first-run', '--no-default-browser-check', '--window-size=1280,900', 'about:blank',
];
const CHROME_READY_TIMEOUT_MS = 10000;   // 单次等待调试端口的上限
const CHROME_LAUNCH_ATTEMPTS = 2;        // 启动失败重试次数（总尝试次数）

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 等子进程真正退出，超时返回 false；计时器 unref，避免自身挂住事件循环
function waitExit(proc, timeout) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    let timer = null;
    const onExit = () => { clearTimeout(timer); resolve(true); };
    timer = setTimeout(() => { proc.removeListener('exit', onExit); resolve(false); }, timeout);
    timer.unref();
    proc.once('exit', onExit);
  });
}

// 优先按进程组发信号，把 renderer/zygote 一并带走；无进程组时退回单进程
function signalChrome(proc, signal) {
  if (process.platform !== 'win32') {
    try { process.kill(-proc.pid, signal); return; } catch (e) { /* 进程组已不存在 */ }
  }
  try { proc.kill(signal); } catch (e) { /* 已退出 */ }
}

// 先 SIGTERM 再 SIGKILL 兜底，最后 unref，保证不残留子进程句柄
async function stopChrome(proc) {
  if (!proc) return;
  if (proc.exitCode === null && proc.signalCode === null) {
    signalChrome(proc, 'SIGTERM');
    if (!(await waitExit(proc, 3000))) {
      signalChrome(proc, 'SIGKILL');
      await waitExit(proc, 3000);
    }
  }
  try { proc.unref(); } catch (e) { /* ignore */ }
}

// 关服务：先断开所有 keep-alive 连接，close 回调最多等 5s，杜绝收尾阶段挂住
async function closeServer(server) {
  if (!server) return;
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 5000);
    timer.unref();
    server.close(() => { clearTimeout(timer); resolve(); });
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  });
}

async function launchChromeOnce() {
  const bin = findChrome();
  if (!bin) throw new Error('未找到 Chromium/Chrome，无法执行页面级 E2E（请设置 CHROME_PATH）');
  const profileDir = await mkdtemp(join(tmpdir(), 'fs-e2e-'));
  // detached 让 Chrome 独占一个进程组，收尾时可按组 kill，避免 renderer 残留
  const proc = spawn(bin, [...CHROME_ARGS, `--user-data-dir=${profileDir}`], { stdio: 'ignore', detached: true });
  // spawn 失败（ENOENT/EACCES）以 error 事件抛出，先接住避免未处理异常打断清理
  let spawnError = null;
  proc.once('error', (err) => { spawnError = err; });
  try {
    const portFile = join(profileDir, 'DevToolsActivePort');
    for (let i = 0; i < CHROME_READY_TIMEOUT_MS / 100; i += 1) {
      if (spawnError) throw spawnError;
      if (proc.exitCode !== null || proc.signalCode !== null) {
        throw new Error(`Chromium 启动即退出（exitCode=${proc.exitCode} signal=${proc.signalCode}）`);
      }
      if (existsSync(portFile)) {
        const raw = await readFile(portFile, 'utf8');
        const port = Number(raw.split('\n')[0]);
        if (port) return { proc, port, profileDir };
      }
      await sleep(100);
    }
    throw new Error(`Chromium 调试端口未就绪（${CHROME_READY_TIMEOUT_MS}ms 内未生成 DevToolsActivePort）`);
  } catch (err) {
    // 失败路径：先杀子进程再清理 profile，确保不残留句柄后立刻 reject
    await stopChrome(proc);
    await rm(profileDir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    throw err;
  }
}

async function launchChrome() {
  let lastError = null;
  for (let attempt = 1; attempt <= CHROME_LAUNCH_ATTEMPTS; attempt += 1) {
    try {
      return await launchChromeOnce();
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(`Chromium 启动失败（已尝试 ${CHROME_LAUNCH_ATTEMPTS} 次）：${lastError && lastError.message}`);
}

// 自带最小 WebSocket 客户端（RFC6455 文本帧）：CI 的 Node 20 没有全局 WebSocket，
// 不引第三方依赖也不要求 --experimental-websocket，Node 20/22 行为一致。
class CdpSocket {
  constructor(socket) {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.fragments = [];
    this.onmessage = null;
    this.onclose = null;
    socket.on('data', (chunk) => this.#feed(chunk));
    socket.on('close', () => { if (this.onclose) this.onclose(); });
    socket.on('error', () => {});
  }

  static connect(wsUrl) {
    return new Promise((ok, bad) => {
      const url = new URL(wsUrl);
      const key = randomBytes(16).toString('base64');
      const socket = connect({ host: url.hostname, port: Number(url.port || 80) });
      const fail = (err) => { socket.destroy(); bad(err); };
      socket.setTimeout(15000, () => fail(new Error('CDP WebSocket 连接超时')));
      socket.once('error', fail);
      socket.once('connect', () => {
        socket.write(
          `GET ${url.pathname}${url.search} HTTP/1.1\r\nHost: ${url.host}\r\n` +
          'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
          `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
        );
      });
      // 握手响应可能分片到达：先缓冲到头部完整再切帧。
      let pending = Buffer.alloc(0);
      const waitHead = (chunk) => {
        pending = Buffer.concat([pending, chunk]);
        const end = pending.indexOf('\r\n\r\n');
        if (end < 0) return;
        socket.removeListener('data', waitHead);
        const head = pending.subarray(0, end + 4).toString('latin1');
        if (!/^HTTP\/1\.1 101/.test(head)) { fail(new Error('CDP WebSocket 握手失败：' + head.split('\r\n')[0])); return; }
        const expected = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
        if (!head.toLowerCase().includes('sec-websocket-accept: ' + expected.toLowerCase())) {
          fail(new Error('CDP WebSocket 握手校验失败')); return;
        }
        socket.setTimeout(0);
        socket.removeListener('error', fail);
        const client = new CdpSocket(socket);
        const rest = pending.subarray(end + 4);
        if (rest.length) client.onData(rest);
        ok(client);
      };
      socket.on('data', waitHead);
    });
  }

  onData(chunk) { this.#feed(chunk); }

  #feed(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      if (this.buffer.length < 2) return;
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (this.buffer.length < 4) return;
        len = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (this.buffer.length < 10) return;
        len = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }
      let maskKey = null;
      if (masked) {
        if (this.buffer.length < offset + 4) return;
        maskKey = this.buffer.subarray(offset, offset + 4);
        offset += 4;
      }
      if (this.buffer.length < offset + len) return;
      const payload = Buffer.from(this.buffer.subarray(offset, offset + len));
      this.buffer = this.buffer.subarray(offset + len);
      if (maskKey) for (let i = 0; i < payload.length; i += 1) payload[i] ^= maskKey[i % 4];
      if (opcode === 0x8) { this.socket.destroy(); if (this.onclose) this.onclose(); return; }
      if (opcode === 0x9) { this.#sendFrame(0xa, payload); continue; }
      if (opcode === 0xa) continue;
      if (opcode === 0x1) this.fragments = [];
      if (opcode === 0x1 || opcode === 0x0) {
        this.fragments.push(payload);
        if (!fin) continue;
        const message = Buffer.concat(this.fragments).toString('utf8');
        this.fragments = [];
        if (this.onmessage) this.onmessage(message);
      }
    }
  }

  #sendFrame(opcode, payload) {
    const mask = randomBytes(4);
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.from([0x80 | opcode, 0x80 | len]);
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    const masked = Buffer.alloc(len);
    for (let i = 0; i < len; i += 1) masked[i] = payload[i] ^ mask[i % 4];
    this.socket.write(Buffer.concat([header, mask, masked]));
  }

  send(text) { this.#sendFrame(0x1, Buffer.from(text, 'utf8')); }

  close() { try { this.socket.destroy(); } catch (e) { /* ignore */ } }
}

class Session {
  constructor(socket) { this.socket = socket; this.id = 0; this.pending = new Map(); }

  static async open(wsUrl) {
    const socket = await CdpSocket.connect(wsUrl);
    const s = new Session(socket);
    socket.onmessage = (text) => {
      const msg = JSON.parse(text);
      if (msg.id && s.pending.has(msg.id)) {
        const { ok, bad } = s.pending.get(msg.id);
        s.pending.delete(msg.id);
        if (msg.error) bad(new Error(msg.error.message)); else ok(msg.result);
      }
    };
    socket.onclose = () => {
      s.pending.forEach(({ bad }) => bad(new Error('CDP WebSocket 已关闭')));
      s.pending.clear();
    };
    return s;
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((ok, bad) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) bad(new Error(`CDP 超时：${method}`));
      }, 60000);
      const done = (fn) => (value) => { clearTimeout(timer); fn(value); };
      this.pending.set(id, { ok: done(ok), bad: done(bad) });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true, userGesture: true,
    });
    if (res.exceptionDetails) {
      throw new Error('页面执行异常：' + (res.exceptionDetails.exception?.description || res.exceptionDetails.text));
    }
    return res.result.value;
  }

  async goto(url) {
    await this.send('Page.navigate', { url });
    await this.waitFor('document.readyState === "complete"', 30000, '页面加载');
  }

  async waitFor(expression, timeout = 15000, label = expression) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      try {
        if (await this.eval(expression)) return true;
      } catch (e) { /* 导航中上下文销毁，继续轮询 */ }
      await new Promise((r) => setTimeout(r, 120));
    }
    let snapshot = '';
    try {
      snapshot = await this.eval('JSON.stringify({url: location.href, text: document.body.innerText.slice(0, 200)})');
    } catch (e) { snapshot = '(无法读取页面状态)'; }
    throw new Error(`等待超时：${label} → ${snapshot}`);
  }

  close() { try { this.socket.close(); } catch (e) { /* ignore */ } }
}

async function newTab(port) {
  const res = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
  const target = await res.json();
  const session = await Session.open(target.webSocketDebuggerUrl);
  await session.send('Page.enable');
  await session.send('Runtime.enable');
  return session;
}

test('真页面级 E2E：工作台 → 练习页 → 练一次 → 刷新 → 考/测落地', { timeout: 180000 }, async () => {
  // server/chrome/page 全在 try 外声明：任何一步失败（含 listen 失败）都由 finally 收尾
  let server = null;
  let chrome = null;
  let page = null;
  let base = '';
  try {
    server = await startServer();
    base = `http://127.0.0.1:${server.address().port}`;
    chrome = await launchChrome();
    page = await newTab(chrome.port);
    // 1) 工作台：选工长 p3，读出练习入口（真实点击阶段块）
    await page.goto(`${base}/home-design/?role=PROJ`);
    await page.waitFor('!!document.querySelector(\'#lc-practice-tasks a\')', 30000, '工作台阶段练习入口');
    await page.eval('document.querySelector(\'[data-stage="p3"]\').click()');
    const projHref = await page.eval('document.querySelector(\'#lc-practice-tasks a\').href');
    const projUrl = new URL(projHref);
    assert.equal(projUrl.searchParams.get('position'), 'FOREMAN', '工作台 p3 链接岗位必须归一为 FOREMAN');
    assert.equal(projUrl.searchParams.get('stage'), 'p3');

    // 2) 进入练习页（真实导航）：工作台链接直开场景，阶段上下文随 URL 落地
    await page.goto(projUrl.href);
    await page.waitFor('/达标徽章|完成记录/.test(document.body.innerText) || document.querySelectorAll(\'button[onclick^="chooseOption"]\').length > 0', 30000, '练习场景');

    // 等练习台账模块加载完成（页面异步 import），避免降级写到旧标记
    await page.waitFor(`performance.getEntriesByType('resource').some((r) => r.name.includes('practice-journal.mjs'))`, 30000, 'journal 模块');
    await new Promise((r) => setTimeout(r, 400));

    // 3) 真实点击选项直到结算
    let settle = 'timeout';
    const settleStart = Date.now();
    while (Date.now() - settleStart < 60000) {
      const step = await page.eval(`(() => {
        const visible = (sel) => [...document.querySelectorAll(sel)].filter((b) => !b.disabled);
        // 反馈态优先「继续/看结局」，否则再选答案（选项按钮在反馈态仍留在 DOM 里）
        const nexts = visible('button[onclick^="nextTurn"]');
        if (nexts.length) { nexts[0].click(); return 'next'; }
        const choices = visible('button[onclick^="chooseOption"]');
        if (choices.length) { choices[0].click(); return 'choice'; }
        return /达标徽章|完成记录/.test(document.body.innerText) ? 'settled' : 'waiting';
      })()`);
      if (step === 'settled') { settle = 'settled'; break; }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(settle, 'settled', '练习必须走到结算态');

    // 3.5) 返回列表：岗位栏出现且工长 active（真实点击「选下一个」）
    await page.eval('[...document.querySelectorAll("button")].find((b) => /选下一个/.test(b.textContent)).click()');
    await page.waitFor('document.querySelectorAll(\'.practice-position-btn\').length > 0', 15000, '练习页岗位栏');
    const projActive = await page.eval(`(() => {
      const btn = document.querySelector('[data-practice-position="FOREMAN"]');
      return btn ? { active: btn.classList.contains('active'), pressed: btn.getAttribute('aria-pressed') } : null;
    })()`);
    assert.ok(projActive, '练习页必须有工长按钮');
    assert.equal(projActive.active, true, '工长按钮必须 active');
    assert.equal(projActive.pressed, 'true');

    // journal 键取自 academy/practice/practice-journal.mjs（模块为 ESM，不挂 window）
    // 结构为 { version, domains: { DECOR: { sceneId: { attempts, bestScore, contexts: { 'FOREMAN__p3': {...} } } } } }
    const journalKey = 'fs_practice_journal_v1';
    const journal = await page.eval(`JSON.parse(localStorage.getItem(${JSON.stringify(journalKey)}) || '{}')`);
    const decorScenes = (journal.domains || {}).DECOR || {};
    const practicedScenes = Object.keys(decorScenes).filter((id) => {
      const contexts = (decorScenes[id] || {}).contexts || {};
      return Object.keys(contexts).includes('FOREMAN__p3');
    });
    assert.ok(practicedScenes.length > 0, 'localStorage 必须写入 FOREMAN__p3 的 contexts');
    const practicedScene = decorScenes[practicedScenes[0]];
    assert.ok(Number.isInteger(practicedScene.attempts) && practicedScene.attempts >= 1, '场景尝试次数必须落库');
    assert.ok(Number.isInteger(practicedScene.bestScore), '场景最佳分必须落库');
    assert.equal(practicedScene.contexts.FOREMAN__p3.attempts, 1, '阶段上下文必须记录一次练习');

    // 4) 真实刷新：先回列表页（真实导航），再 location.reload()，记录仍在且卡片已完成
    await page.goto(`${base}/academy/practice/?domain=DECOR&position=FOREMAN&stage=p3&from=home-design`);
    await page.waitFor('document.querySelectorAll(\'.practice-position-btn\').length > 0', 20000, '列表页岗位栏');
    await page.eval('location.reload()');
    await page.waitFor('document.readyState === "complete"', 30000, '刷新后加载');
    await page.waitFor('document.querySelectorAll(\'.practice-position-btn\').length > 0', 30000, '刷新后岗位栏');
    const afterReload = await page.eval(`(() => {
      const data = JSON.parse(localStorage.getItem(${JSON.stringify(journalKey)}) || '{}');
      const decor = (data.domains || {}).DECOR || {};
      const scenes = Object.keys(decor);
      const contexts = scenes.flatMap((id) => Object.keys((decor[id] || {}).contexts || {}));
      return {
        scenes: scenes.length,
        contexts: contexts.length,
        stageMention: contexts.includes('FOREMAN__p3'),
        activeCards: document.querySelectorAll('.p-card.active').length,
      };
    })()`);
    assert.equal(afterReload.scenes > 0, true, '刷新后练习场景记录必须仍在');
    assert.equal(afterReload.stageMention, true, '刷新后 FOREMAN__p3 阶段上下文必须仍在');
    assert.ok(afterReload.activeCards > 0, '刷新后页面必须显示已完成场景');

    // 5) 质检监理 q1 同链路：按钮 active（换岗位不丢上下文）
    await page.goto(`${base}/academy/practice/?domain=DECOR&position=QA_INSPECTOR&stage=q1&from=home-design`);
    await page.waitFor('document.querySelectorAll(\'.practice-position-btn\').length > 0', 30000, 'QA 岗位栏');
    const qaActive = await page.eval(`(() => {
      const btn = document.querySelector('[data-practice-position="QA_INSPECTOR"]');
      return btn ? btn.classList.contains('active') : false;
    })()`);
    assert.equal(qaActive, true, '质检监理按钮必须 active');

    // 6) 考/测落地页：PROJ / QA 别名都要落到规范岗位并 active
    await page.goto(`${base}/academy/exam/?domain=DECOR&position=PROJ`);
    await page.waitFor('!!document.querySelector(\'[data-exam-position]\')', 30000, '考试页岗位');
    const examProj = await page.eval(`(() => {
      const chip = document.querySelector('[data-exam-position="FOREMAN"]');
      return {
        exists: !!chip,
        active: chip ? chip.classList.contains('active') : false,
        hint: (document.getElementById('position-exam-hint') || {}).textContent || '',
      };
    })()`);
    assert.equal(examProj.exists, true, '?position=PROJ 必须识别为工长');
    assert.equal(examProj.active, true, '?position=PROJ 落地后工长按钮必须 active');
    assert.doesNotMatch(examProj.hint, /权威表待补/, '权威表已补齐，不再出现待补标注');
    assert.match(examProj.hint, /权重 TOP3/);

    await page.goto(`${base}/academy/exam/?domain=DECOR&position=QA`);
    await page.waitFor('!!document.querySelector(\'[data-exam-position]\')', 30000, '考试页岗位（QA）');
    const examQa = await page.eval(`(() => {
      const chip = document.querySelector('[data-exam-position="QA_INSPECTOR"]');
      return { exists: !!chip, active: chip ? chip.classList.contains('active') : false };
    })()`);
    assert.equal(examQa.exists, true, '?position=QA 必须识别为质检监理');
    assert.equal(examQa.active, true, '?position=QA 落地后质检监理按钮必须 active');

    await page.goto(`${base}/care-test/?domain=DECOR&position=QA`);
    await page.waitFor('!!document.querySelector(\'[data-position]\')', 30000, '测评页岗位');
    const careQa = await page.eval(`(() => {
      const btn = document.querySelector('[data-position="QA_INSPECTOR"]');
      return { exists: !!btn, active: btn ? btn.classList.contains('active') : false };
    })()`);
    assert.equal(careQa.exists, true, '测评页必须渲染质检监理');
    assert.equal(careQa.active, true, '?position=QA 测评页质检监理必须 active');

    // 7) PROJ 身份：?role=PROJ&stage=p3 首屏岗位名必须是工长交付，不得串成技术工人
    await page.goto(`${base}/home-design/?role=PROJ&stage=p3`);
    await page.waitFor('!!document.getElementById("rb-name") && document.getElementById("rb-name").textContent.trim().length > 0', 30000, '工作台岗位身份');
    const rbName = await page.eval('document.getElementById("rb-name").textContent.trim()');
    assert.equal(rbName, '工长交付', '?role=PROJ 首屏岗位名必须是工长交付');
    assert.notEqual(rbName, '技术工人', '?role=PROJ 不得显示技术工人');

    // 8) 学入口：工作台的任务课链接带 course 参数，真实点进去能定位课程、不报课程不存在
    await page.waitFor('!!document.querySelector("#lc-learn a[data-stage-course]")', 30000, '本阶段任务课入口');
    const learnHref = await page.eval('document.querySelector("#lc-learn a[data-stage-course]").href');
    const learnUrl = new URL(learnHref);
    assert.equal(learnUrl.searchParams.get('course'), 'decor-foreman-schedule', '任务课链接必须带 course=<工长 p3 课程>');
    await page.goto(learnUrl.href);
    await page.waitFor('!!document.querySelector("#course-root h1")', 30000, '任务课详情页');
    const learnPage = await page.eval(`(() => ({
      title: (document.querySelector('#course-root h1') || {}).textContent || '',
      text: document.body.innerText,
    }))()`);
    assert.doesNotMatch(learnPage.text, /课程不存在/, '学习页不得再报课程不存在');
    assert.match(learnPage.title, /工期节点与现场安全/, '学习页必须定位到工长 p3 任务课');

    // 9) 技术工人五个工种子入口都有工种选择器，切换后课程入口跟着换
    await page.goto(`${base}/home-design/?role=TRADES&stage=t2`);
    await page.waitFor('!!document.getElementById("stage-learn-trade")', 30000, '工种选择器');
    const tradeBefore = await page.eval(`(() => {
      const select = document.getElementById('stage-learn-trade');
      return { count: select.options.length, values: [...select.options].map((option) => option.value), course: document.querySelector('#lc-learn a[data-stage-course]').href };
    })()`);
    assert.equal(tradeBefore.count, 5, '工种选择器必须列出五个工种');
    ['ELECTRICIAN', 'TILER', 'CARPENTER', 'PAINTER', 'WATERPROOF'].forEach((id) => {
      assert.ok(tradeBefore.values.includes(id), '缺少工种 ' + id);
    });
    const tradeAfter = await page.eval(`(() => {
      const select = document.getElementById('stage-learn-trade');
      select.value = 'WATERPROOF';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return { stored: localStorage.getItem('fs_decor_selected_trade'), course: document.querySelector('#lc-learn a[data-stage-course]').href };
    })()`);
    assert.equal(tradeAfter.stored, 'WATERPROOF', '切换工种必须落库');
    assert.notEqual(tradeAfter.course, tradeBefore.course, '切换工种后课程入口必须变化');
    assert.match(tradeAfter.course, /waterproof/, '切换后必须指向防水工任务课');

    // 10) 画像读 journal：新练习（journal）必须驱动场景结果与逐题回顾
    await page.goto(`${base}/academy/profile/?domain=DECOR&position=FOREMAN`);
    await page.waitFor('document.querySelectorAll("#decor-scene-results section").length > 0', 30000, '画像场景结果');
    const profile = await page.eval(`(() => {
      const sections = [...document.querySelectorAll('#decor-scene-results section')];
      const target = sections.find((section) => section.textContent.includes('水电隐蔽与施工组织'));
      return {
        sections: sections.length,
        found: !!target,
        hasReview: !!target && /逐题回顾/.test(target.textContent),
        hasEmpty: !!target && /尚无结构化练习/.test(target.textContent),
        text: target ? target.textContent.replace(/\\s+/g, ' ').slice(0, 200) : '',
      };
    })()`);
    assert.equal(profile.found, true, '画像必须渲染已练习的场景');
    assert.equal(profile.hasReview, true, 'journal 练习必须驱动逐题回顾');
    assert.equal(profile.hasEmpty, false, '画像不得再显示「尚无结构化练习」');

    // 11) /academy/ 的 12 门 / 58 章在 role-entry 重绘之后仍可见
    await page.goto(`${base}/academy/`);
    await page.waitFor(`(() => { const el = document.getElementById('academy-course-counts'); return !!el && /58/.test(el.textContent); })()`, 30000, '课程章节计数');
    const counts = await page.eval(`(() => {
      const el = document.getElementById('academy-course-counts');
      const style = getComputedStyle(el);
      return {
        text: el.textContent.replace(/\\s+/g, ' ').trim(),
        visible: style.display !== 'none' && style.visibility !== 'hidden' && el.getBoundingClientRect().height > 0,
        cards: document.querySelectorAll('#academy-recommendation-grid .learning-card').length,
      };
    })()`);
    assert.match(counts.text, /12 门/, '12 门通用核心课必须可见');
    assert.match(counts.text, /58 章/, '58 章必须可见');
    assert.equal(counts.visible, true, '章节计数行必须真实可见');
    assert.ok(counts.cards >= 3, 'role-entry.mjs 必须已重绘推荐卡（计数行仍存活）');

    // 12) catalog 场景与练习页实际清单一致：19 个家装场景逐一对应
    await page.goto(`${base}/academy/practice/?domain=DECOR&position=DESIGNER&stage=d3&from=home-design`);
    await page.waitFor('document.querySelectorAll(".p-card").length > 0', 30000, '练习场景清单');
    const sceneList = await page.eval(`(() => {
      const cards = [...document.querySelectorAll('.p-card')];
      const ids = cards.map((card) => {
        const match = (card.getAttribute('onclick') || '').match(/enterScene\\('([^']+)'\\)/);
        return match ? match[1] : '';
      }).filter(Boolean);
      return { ids, hasBudget: cards.some((card) => /预算超了 8 万/.test(card.textContent)) };
    })()`);
    const expectedScenes = PRACTICE_SCENE_CATALOG.DECOR.map(([id]) => id).sort();
    assert.deepEqual(sceneList.ids.sort(), expectedScenes, '练习页场景清单必须与 catalog 逐一一致（19 个）');
    assert.equal(sceneList.hasBudget, true, 'decor-empathy-budget 必须出现在练习清单');

    // 13) 反馈区 evidence：词条引用可点、data-entry-id 正确、深链落到 /entry/ 对应词条
    const d3Stage = DECOR_STAGES.find((stage) => (stage.sceneIds || []).includes('decor-quote-expensive'));
    assert.ok(d3Stage && d3Stage.entryIds.length, '场景必须登记在阶段词条依据里');
    await page.goto(`${base}/academy/practice/?domain=DECOR&position=DESIGNER&stage=d3&from=home-design&scene=decor-quote-expensive`);
    await page.waitFor('document.querySelectorAll(\'button[onclick^="chooseOption"]\').length > 0', 30000, '练习选项');
    await page.eval('document.querySelector(\'button[onclick^="chooseOption"]\').click()');
    await page.waitFor('!!document.querySelector(\'.feedback .fback-evidence\')', 20000, '反馈区 evidence');
    const feedbackEvidence = await page.eval(`(() => {
      const box = document.querySelector('.feedback .fback-evidence');
      const links = [...box.querySelectorAll('a[data-entry-id]')];
      return {
        ids: links.map((a) => a.getAttribute('data-entry-id')),
        hrefs: links.map((a) => a.getAttribute('href')),
        text: box.textContent.trim(),
      };
    })()`);
    assert.deepEqual(feedbackEvidence.ids, d3Stage.entryIds, '反馈区词条必须与阶段依据逐一一致');
    feedbackEvidence.hrefs.forEach((href, index) => {
      assert.equal(href, '/entry/?id=' + feedbackEvidence.ids[index], '词条引用必须是指向 /entry/ 的深链');
    });
    assert.ok(feedbackEvidence.text.length > feedbackEvidence.ids.join('').length, 'evidence 必须有内容而不是空壳');
    assert.equal(await page.eval('document.querySelectorAll(\'.feedback .fback-evidence a[data-entry-id]\').length'),
      d3Stage.entryIds.length, '反馈区每个词条引用都必须可点');

    // 13.1) 真实点开词条深链：落到对应词条详情页，不是 404
    const entriesRaw = JSON.parse(await readFile(join(ROOT, 'data/entries.json'), 'utf8'));
    const firstEntryId = feedbackEvidence.ids[0];
    const expectedEntryName = (entriesRaw.find((entry) => entry.id === firstEntryId) || {}).name || '';
    assert.ok(expectedEntryName, '阶段依据词条必须在主库里存在：' + firstEntryId);
    await page.goto(`${base}${feedbackEvidence.hrefs[0]}`);
    await page.waitFor('!!document.querySelector(\'h1.entry-name\')', 30000, '词条详情页');
    const entryPage = await page.eval(`(() => ({
      name: (document.querySelector('h1.entry-name') || {}).textContent || '',
      text: document.body.innerText,
    }))()`);
    assert.equal(entryPage.name.trim(), expectedEntryName, '深链必须落到对应词条（名称一致）');
    assert.doesNotMatch(entryPage.text, /未找到(该)?词条|加载失败/, '词条深链不得 404 或加载失败');

    // 13.2) 结算复盘：逐选项都要带 evidence，且与阶段依据一致
    await page.goto(`${base}/academy/practice/?domain=DECOR&position=DESIGNER&stage=d3&from=home-design&scene=decor-quote-expensive`);
    await page.waitFor('document.querySelectorAll(\'button[onclick^="chooseOption"]\').length > 0', 30000, '练习选项（复盘）');
    let reviewSettle = 'timeout';
    const reviewStart = Date.now();
    while (Date.now() - reviewStart < 60000) {
      const step = await page.eval(`(() => {
        const visible = (sel) => [...document.querySelectorAll(sel)].filter((b) => !b.disabled);
        const nexts = visible('button[onclick^="nextTurn"]');
        if (nexts.length) { nexts[0].click(); return 'next'; }
        const choices = visible('button[onclick^="chooseOption"]');
        if (choices.length) { choices[0].click(); return 'choice'; }
        return document.querySelectorAll('.review-row').length ? 'settled' : 'waiting';
      })()`);
      if (step === 'settled') { reviewSettle = 'settled'; break; }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(reviewSettle, 'settled', '练习必须走到结算复盘');
    const reviewEvidence = await page.eval(`(() => ([...document.querySelectorAll('.review-row')].map((row) => ({
      turn: row.getAttribute('data-review-turn'),
      ids: [...row.querySelectorAll('.review-evidence a[data-entry-id]')].map((a) => a.getAttribute('data-entry-id')),
      hrefs: [...row.querySelectorAll('.review-evidence a[data-entry-id]')].map((a) => a.getAttribute('href')),
    }))))()`);
    assert.ok(reviewEvidence.length > 0, '结算必须有逐选项复盘行');
    reviewEvidence.forEach((row) => {
      assert.deepEqual(row.ids, d3Stage.entryIds, '第 ' + row.turn + ' 轮复盘必须带 evidence');
      row.hrefs.forEach((href, index) => {
        assert.equal(href, '/entry/?id=' + row.ids[index], '复盘词条引用必须是指向 /entry/ 的深链');
      });
    });
    const settledText = await page.eval('document.body.innerText');
    assert.doesNotMatch(settledText, /未记录选项|未保存反馈/, '反馈与复盘不得出现占位文案');

    // 14) 空说话轮不渲染：text 为空/纯空白的说话轮不铺气泡，也不留占位
    await page.goto(`${base}/academy/practice/?domain=DECOR&position=DESIGNER&stage=d3&from=home-design`);
    await page.waitFor('document.querySelectorAll(".p-card").length > 0', 30000, '场景清单（空轮探针）');
    await page.eval(`(() => {
      window.HARD_SCENES_DOMAIN.unshift({
        id: 'decor-empty-turn-probe', icon: '🧪', scene: 'SOFT-1 共情能力', name: '空轮探针场景',
        desc: '空说话轮探针', intro: '用于验证 text 为空的说话轮不渲染',
        turns: [
          { speaker: 'client', text: '' },
          { speaker: 'client', text: '   ' },
          { speaker: 'client', text: '客户正常说话' },
          { choices: [{ text: '正常选项', feedback: 'good', fbText: '✅ 正常反馈' }] },
        ],
        endMsg: '结束',
      });
      window.enterScene('decor-empty-turn-probe');
    })()`);
    await page.waitFor('document.querySelectorAll(\'.chat-body .msg\').length > 0', 20000, '空轮后的正常气泡');
    const bubbles = await page.eval(`(() => {
      const list = [...document.querySelectorAll('.chat-body .msg .bubble')].map((el) => el.textContent);
      return { list, empty: list.filter((text) => !text.trim()).length };
    })()`);
    assert.equal(bubbles.empty, 0, '空说话轮不得渲染成空气泡');
    assert.deepEqual(bubbles.list, ['客户正常说话'], '只渲染 text 非空的说话轮');
    const probeText = await page.eval('document.body.innerText');
    assert.doesNotMatch(probeText, /未记录选项|未保存反馈/, '空轮场景不得出现占位文案');

    // 15) 画像逐题回顾：空文本选项记录不铺空壳，占位文案不再出现
    await page.eval(`(() => {
      const now = new Date().toISOString();
      localStorage.setItem('fs_practice_journal_v1', JSON.stringify({
        version: 1,
        domains: { DECOR: { 'decor-quote-expensive': {
          dim: 'DIM-4', attempts: 1, lastScore: 60, bestScore: 60, lastPracticedAt: now,
          lastAttempt: { timestamp: now, position: 'DESIGNER', stage: 'd3', score: 60,
            choices: [{ idx: 0, text: '', feedback: 'bad', fbText: '' }], entryIds: [] },
        } } },
      }));
    })()`);
    await page.goto(`${base}/academy/profile/?domain=DECOR&position=DESIGNER`);
    await page.waitFor('!!document.getElementById("decor-scene-results")', 30000, '画像场景结果（空文本记录）');
    const profileReview = await page.eval(`(() => ({
      rows: document.querySelectorAll('.profile-review-row').length,
      text: document.body.innerText,
    }))()`);
    assert.equal(profileReview.rows, 0, '空文本记录不得渲染成复盘空壳');
    assert.doesNotMatch(profileReview.text, /未记录选项|未保存反馈/, '画像回顾不得出现占位文案');
  } finally {
    if (page) page.close();
    await stopChrome(chrome && chrome.proc);
    if (server) await closeServer(server);
    // Chromium 退出时仍在写 profile，清理失败不影响结论
    await sleep(300);
    if (chrome) await rm(chrome.profileDir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
});
