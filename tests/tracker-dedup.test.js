/**
 * B 组埋点去重回归
 * 运行: node --test tests/tracker-dedup.test.js
 *
 * 覆盖三件事：
 *   1. 同一页面加载只发 1 条 pageview / 1 次 POST（历史缺陷：init 的 queue 与 flushPending 各发一次）
 *   2. 发送失败（重试耗尽）后事件保留在 pending，online 补发恰好 1 条，不重复补发
 *   3. 同 uid|ts|type 指纹重复入队只保留 1 条
 * 另含静态断言：/knowledge/ 已接入 /tracker.js。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const TRACKER_SRC = fs.readFileSync(path.join(ROOT, 'tracker.js'), 'utf8');

function makeStorage() {
  const data = new Map();
  return {
    getItem(key) {
      return data.has(String(key)) ? data.get(String(key)) : null;
    },
    setItem(key, value) {
      data.set(String(key), String(value));
    },
    removeItem(key) {
      data.delete(String(key));
    }
  };
}

// 在隔离上下文里加载 tracker.js：假 DOM / 假存储 / 可控时钟 / 可控 XHR
function bootTracker(options) {
  const opts = options || {};
  const requests = [];
  const timers = [];
  const listeners = Object.create(null);
  const localStorage = makeStorage();
  const sessionStorage = makeStorage();
  let clock = 1700000000000;

  function setTimeoutStub(fn, ms) {
    const id = timers.length + 1;
    timers.push({ id: id, fn: fn, at: clock + (ms || 0) });
    return id;
  }

  function runTimers() {
    let guard = 0;
    while (timers.length && guard < 200) {
      guard += 1;
      timers.sort(function (a, b) { return a.at - b.at; });
      const timer = timers.shift();
      clock = timer.at;
      timer.fn();
    }
  }

  function XMLHttpRequestStub() {
    this.status = 0;
    this.timeout = 0;
    this._headers = {};
  }
  XMLHttpRequestStub.prototype.open = function () {};
  XMLHttpRequestStub.prototype.setRequestHeader = function () {};
  XMLHttpRequestStub.prototype.getResponseHeader = function (name) {
    var key = String(name || '').toLowerCase();
    for (var k in this._headers) {
      if (String(k).toLowerCase() === key) return this._headers[k];
    }
    return null;
  };
  XMLHttpRequestStub.prototype.send = function (body) {
    const payload = JSON.parse(body);
    const result = (opts.respond || function () { return { status: 204 }; })(requests.length + 1, payload) || {};
    const ok = !result.error && result.status >= 200 && result.status < 300;
    requests.push({ body: payload, at: clock, ok: ok });
    if (result.error) {
      if (this.onerror) this.onerror();
      return;
    }
    this.status = result.status || 204;
    this._headers = result.headers || {};
    if (this.onload) this.onload();
  };

  const documentStub = {
    readyState: 'complete',
    title: '知识底座 | 风声聚匠星云',
    referrer: '',
    body: { scrollHeight: 4000, offsetHeight: 4000, clientHeight: 900 },
    documentElement: { scrollHeight: 4000, offsetHeight: 4000, clientHeight: 900 },
    addEventListener: function (type, fn) {
      (listeners['document:' + type] = listeners['document:' + type] || []).push(fn);
    },
    getElementById: function () { return null; }
  };

  const windowStub = {
    location: { pathname: '/knowledge/', href: 'https://example.test/knowledge/', search: '' },
    screen: { width: 1440, height: 900 },
    innerWidth: 1440,
    innerHeight: 900,
    scrollY: 0,
    pageYOffset: 0,
    crypto: { getRandomValues: function (arr) { for (let i = 0; i < arr.length; i += 1) arr[i] = i + 1; } },
    addEventListener: function (type, fn) {
      (listeners['window:' + type] = listeners['window:' + type] || []).push(fn);
    }
  };

  const context = vm.createContext({
    window: windowStub,
    document: documentStub,
    navigator: { onLine: true, userAgent: 'node-test', language: 'zh-CN' },
    localStorage: localStorage,
    sessionStorage: sessionStorage,
    XMLHttpRequest: XMLHttpRequestStub,
    URLSearchParams: URLSearchParams,
    Uint8Array: Uint8Array,
    Blob: function () {},
    console: console,
    JSON: JSON,
    Math: Math,
    Date: { now: function () { return clock; } },
    setTimeout: setTimeoutStub,
    // 2026-12-20：tracker 的聚合窗口会用 clearTimeout 取消已排的批量发送，
    // 假 DOM 之前没提供这个全局，补齐（不放宽任何断言）。
    clearTimeout: function (id) {
      const index = timers.findIndex(function (t) { return t.id === id; });
      if (index >= 0) timers.splice(index, 1);
    }
  });
  vm.runInContext(TRACKER_SRC, context, { filename: 'tracker.js' });

  return {
    window: windowStub,
    requests: requests,
    timers: timers,
    pending: function () {
      const raw = localStorage.getItem('fs_pending_events');
      return raw ? JSON.parse(raw) : [];
    },
    runTimers: runTimers,
    runNextTimer: function () {
      if (!timers.length) return null;
      timers.sort(function (a, b) { return a.at - b.at; });
      const timer = timers.shift();
      clock = timer.at;
      timer.fn();
      return timer.at;
    },
    clock: function () { return clock; },
    storageGet: function (key) { return localStorage.getItem(key); },
    fire: function (event) {
      const key = 'window:' + event;
      (listeners[key] || []).forEach(function (fn) { fn(); });
    },
    setClock: function (value) { clock = value; }
  };
}

// 只有 2xx 请求里的才算投递成功；失败请求（500 / onerror）只算尝试
function delivered(requests, type) {
  const out = [];
  requests.forEach(function (req) {
    if (!req.ok) return;
    req.body.forEach(function (evt) {
      if (!type || evt.type === type) out.push(evt);
    });
  });
  return out;
}

function eventKey(evt) {
  return (evt.uid || '') + '|' + (evt.ts || '') + '|' + (evt.type || '') + '|' + JSON.stringify(evt.data || {});
}

test('同一页面加载只发 1 条 pageview / 1 次 POST（init 不再双发）', function () {
  const tracker = bootTracker();
  tracker.runTimers();

  assert.equal(tracker.requests.length, 1, '同页加载应只 POST 一次，实际 ' + tracker.requests.length + ' 次');
  assert.equal(tracker.requests[0].body.length, 1, '单次 POST 只带本次 pageview');
  const pageviews = delivered(tracker.requests, 'pageview');
  assert.equal(pageviews.length, 1, 'pageview 应只投递 1 条');
  assert.equal(new Set(pageviews.map(eventKey)).size, 1);
  assert.equal(tracker.pending().length, 0, '成功后 pending 应清空');
});

test('发送失败重试耗尽后保留 pending，online 补发恰好 1 条且不重复', function () {
  // 前 4 次（首投 + 3 次重试）全部 500，之后恢复 204
  const tracker = bootTracker({
    respond: function (index) { return index <= 4 ? { status: 500 } : { status: 204 }; }
  });
  tracker.runTimers();

  assert.equal(tracker.requests.length, 4, '首投 + 3 次重试 = 4 次失败请求');
  assert.equal(delivered(tracker.requests, 'pageview').length, 0, '失败请求不算投递成功');
  assert.equal(tracker.pending().length, 1, '失败事件必须保留在 pending 等待补发');

  tracker.fire('online');
  assert.equal(tracker.requests.length, 5, 'online 后应补发 1 次请求');
  assert.equal(tracker.requests[4].body.length, 1);
  assert.equal(delivered(tracker.requests, 'pageview').length, 1, '补发应恰好投递 1 条');

  tracker.fire('online');
  tracker.fire('online');
  assert.equal(tracker.requests.length, 5, '已补发的事件不得再次补发');
  assert.equal(tracker.pending().length, 0);
});

test('同 uid|ts|type|data 指纹重复入队只保留 1 条', function () {
  const tracker = bootTracker();
  tracker.runTimers();
  assert.equal(tracker.requests.length, 1);

  // 同一毫秒内重复上报两次：ts/uid/type/data 完全相同
  tracker.setClock(1700000005000);
  tracker.window.fsTrack('pageview', { phase: 'dup' });
  tracker.window.fsTrack('pageview', { phase: 'dup' });
  tracker.runTimers();

  assert.equal(tracker.requests.length, 2, '重复指纹只应新增 1 次发送，实际 ' + tracker.requests.length);
  assert.equal(tracker.requests[1].body.length, 1, '重复指纹只保留 1 条');
  const pageviews = delivered(tracker.requests, 'pageview');
  assert.equal(pageviews.length, 2, '首屏 1 条 + 重复组 1 条');
  assert.equal(new Set(pageviews.map(eventKey)).size, 2);
});

test('同毫秒内多档 scroll_depth 全部保留（data 参与指纹，不被吞成 1 条）', function () {
  const tracker = bootTracker();
  tracker.runTimers();
  assert.equal(tracker.requests.length, 1, '首屏只发 1 次请求');

  // 同一毫秒内一次滚动触底：25/50/75/100 四档同时入队，ts 完全相同
  tracker.setClock(1700000005000);
  tracker.window.scrollY = 3100;
  tracker.fire('scroll');
  tracker.runTimers();

  const depths = delivered(tracker.requests, 'scroll_depth').map(function (evt) { return evt.data.depth; });
  assert.deepEqual(depths, [25, 50, 75, 100], '四档深度必须各发 1 条，实际 ' + JSON.stringify(depths));
  assert.equal(tracker.requests.length, 2, '四档深度应在 1 次 POST 内批量发出');
  assert.equal(tracker.requests[1].body.length, 4);
  assert.equal(tracker.pending().length, 0);
});

test('429 尊重 Retry-After：只发 1 次、按头等待后再补发，不丢 pending', function () {
  const tracker = bootTracker({
    respond: function (index) {
      if (index === 1) return { status: 429, headers: { 'Retry-After': '60' } };
      return { status: 204 };
    }
  });
  // init 的 flushPending 会同步打出首投：429 后不得紧跟 3 次线性重试
  assert.equal(tracker.requests.length, 1, '429 后不得紧跟重试，实际 ' + tracker.requests.length + ' 次');
  assert.equal(tracker.pending().length, 1, '429 不丢事件，pending 应保留 1 条');

  const backoffUntil = parseInt(tracker.storageGet('fs_event_backoff_until') || '0', 10);
  assert.equal(backoffUntil, tracker.clock() + 60000, '应按 Retry-After: 60 等待 60s');
  assert.equal(tracker.storageGet('fs_event_backoff_kind'), 'rate', '429 退避应标记为 rate');
  const futureTimers = tracker.timers.filter(function (t) { return t.at > tracker.clock(); });
  assert.ok(futureTimers.length >= 1, '应挂退避补发定时器');
  futureTimers.forEach(function (t) {
    assert.equal(t.at, tracker.clock() + 60000, '退避定时器应落在 Retry-After 之后');
  });

  // 退避结束后补发 1 次并成功
  tracker.runTimers();
  assert.equal(tracker.requests.length, 2, '429 只应总共 2 次请求（首投 + 退避后补发），不是通用 4 次');
  assert.equal(delivered(tracker.requests, 'pageview').length, 1);
  assert.equal(tracker.pending().length, 0);
});

test('/knowledge/ 已接入 tracker.js 且不改变既有脚本顺序约束', function () {
  const html = fs.readFileSync(path.join(ROOT, 'knowledge', 'index.html'), 'utf8');
  const trackerTags = html.match(/<script src="\/tracker\.js" defer><\/script>/g) || [];
  assert.equal(trackerTags.length, 1, '知识页应有且仅有一个 /tracker.js 引用');
  const homeIndex = html.indexOf('<script src="/assets/knowledge-home.js" defer></script>');
  const trackerIndex = html.indexOf('<script src="/tracker.js" defer></script>');
  assert.ok(homeIndex > -1 && trackerIndex > homeIndex, 'tracker.js 应在 knowledge-home.js 之后加载');
});
