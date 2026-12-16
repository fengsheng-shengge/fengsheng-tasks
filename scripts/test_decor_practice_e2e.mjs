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

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

function startServer() {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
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
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

function findChrome() {
  const candidates = [process.env.CHROME_PATH, '/opt/google/chrome/chrome', '/usr/local/bin/chromium',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].filter(Boolean);
  return candidates.find((p) => existsSync(p)) || '';
}

async function launchChrome() {
  const bin = findChrome();
  if (!bin) throw new Error('未找到 Chromium/Chrome，无法执行页面级 E2E（请设置 CHROME_PATH）');
  const profileDir = await mkdtemp(join(tmpdir(), 'fs-e2e-'));
  const proc = spawn(bin, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--remote-debugging-port=0', `--user-data-dir=${profileDir}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1280,900', 'about:blank',
  ], { stdio: 'ignore' });
  const portFile = join(profileDir, 'DevToolsActivePort');
  for (let i = 0; i < 100; i += 1) {
    if (existsSync(portFile)) {
      const raw = await readFile(portFile, 'utf8');
      const port = Number(raw.split('\n')[0]);
      if (port) return { proc, port, profileDir };
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  proc.kill('SIGKILL');
  throw new Error('Chromium 调试端口未就绪');
}

class Session {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); }

  static async open(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((ok, bad) => {
      ws.addEventListener('open', ok, { once: true });
      ws.addEventListener('error', bad, { once: true });
    });
    const s = new Session(ws);
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && s.pending.has(msg.id)) {
        const { ok, bad } = s.pending.get(msg.id);
        s.pending.delete(msg.id);
        if (msg.error) bad(new Error(msg.error.message)); else ok(msg.result);
      }
    });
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
      this.ws.send(JSON.stringify({ id, method, params }));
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

  close() { try { this.ws.close(); } catch (e) { /* ignore */ } }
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
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const { proc, port, profileDir } = await launchChrome();
  const page = await newTab(port);
  try {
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
    assert.match(examProj.hint, /权威表待补/);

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
  } finally {
    page.close();
    proc.kill('SIGKILL');
    await new Promise((r) => server.close(r));
    // Chromium 退出时仍在写 profile，清理失败不影响结论
    await new Promise((r) => setTimeout(r, 300));
    await rm(profileDir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
});
