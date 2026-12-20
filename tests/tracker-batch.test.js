/**
 * 埋点聚合窗口回归（2026-12-20 P0-1）
 * 运行: node --test tests/tracker-batch.test.mjs
 *
 * 背景：服务端写放大的源头是「一个事件一个 POST」。tracker 现在把 1.2s 窗口内的事件
 * 合成 1 个数组 POST，服务端一轮批量落库 + 一轮物化层增量写。
 * 本用例锁定三件事：
 *   1. 窗口内的多次点击/滚动 → 1 次 POST（不是每次都发）
 *   2. 跨窗口的事件 → 各自成批，不会无限攒着不发
 *   3. 离开页面时 beacon 一次带走多条积压（不是只发最新 1 条）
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
    getItem: (k) => (data.has(String(k)) ? data.get(String(k)) : null),
    setItem: (k, v) => { data.set(String(k), String(v)); },
    removeItem: (k) => { data.delete(String(k)); },
  };
}

function bootTracker() {
  const requests = [];
  const beacons = [];
  const timers = [];
  const listeners = Object.create(null);
  const localStorage = makeStorage();
  const sessionStorage = makeStorage();
  let clock = 1700000000000;
  let timerId = 0;

  function setTimeoutStub(fn, ms) {
    timerId += 1;
    timers.push({ id: timerId, fn, at: clock + (ms || 0) });
    return timerId;
  }
  function clearTimeoutStub(id) {
    const i = timers.findIndex((t) => t.id === id);
    if (i >= 0) timers.splice(i, 1);
  }
  function runDue() {
    let guard = 0;
    while (timers.length && guard < 500) {
      guard += 1;
      timers.sort((a, b) => a.at - b.at);
      if (timers[0].at > clock) return;
      const t = timers.shift();
      t.fn();
    }
  }
  function advance(ms) {
    clock += ms;
    runDue();
  }

  function XMLHttpRequestStub() { this.status = 0; this.timeout = 0; }
  XMLHttpRequestStub.prototype.open = function () {};
  XMLHttpRequestStub.prototype.setRequestHeader = function () {};
  XMLHttpRequestStub.prototype.getResponseHeader = function () { return null; };
  XMLHttpRequestStub.prototype.send = function (body) {
    const payload = JSON.parse(body);
    requests.push({ body: payload, at: clock, ok: true });
    this.status = 204;
    if (this.onload) this.onload();
  };

  const documentStub = {
    readyState: 'complete',
    title: '知识底座 | 风声聚匠星云',
    referrer: '',
    body: { scrollHeight: 4000, offsetHeight: 4000, clientHeight: 900 },
    documentElement: { scrollHeight: 4000, offsetHeight: 4000, clientHeight: 900 },
    addEventListener(type, fn) { (listeners['document:' + type] = listeners['document:' + type] || []).push(fn); },
    getElementById() { return null; },
  };
  const windowStub = {
    location: { pathname: '/knowledge/', href: 'https://example.test/knowledge/', search: '' },
    screen: { width: 1440, height: 900 },
    innerWidth: 1440,
    innerHeight: 900,
    scrollY: 0,
    pageYOffset: 0,
    crypto: { getRandomValues(arr) { for (let i = 0; i < arr.length; i += 1) arr[i] = i + 1; } },
    addEventListener(type, fn) { (listeners['window:' + type] = listeners['window:' + type] || []).push(fn); },
  };

  const context = vm.createContext({
    window: windowStub,
    document: documentStub,
    navigator: {
      onLine: true,
      userAgent: 'node-test',
      language: 'zh-CN',
      sendBeacon(url, blob) {
        beacons.push({ url, payload: JSON.parse(blob._text || '[]') });
        return true;
      },
    },
    localStorage,
    sessionStorage,
    XMLHttpRequest: XMLHttpRequestStub,
    URLSearchParams,
    Uint8Array,
    Blob: function (parts) { this._text = parts && parts[0]; },
    console,
    JSON,
    Math,
    Date: { now: () => clock },
    setTimeout: setTimeoutStub,
    clearTimeout: clearTimeoutStub,
  });
  vm.runInContext(TRACKER_SRC, context, { filename: 'tracker.js' });

  return {
    window: windowStub,
    requests,
    beacons,
    advance,
    pending() {
      const raw = localStorage.getItem('fs_pending_events');
      return raw ? JSON.parse(raw) : [];
    },
    fire(event) {
      (listeners['window:' + event] || []).forEach((fn) => fn());
    },
  };
}

test('窗口内的多次点击合成 1 次 POST（首屏 pageview 仍同步发出）', () => {
  const tracker = bootTracker();
  // init 是同步的：首屏 pageview 立刻发出，不受聚合窗口影响
  assert.equal(tracker.requests.length, 1, '首屏 pageview 应同步发出');
  assert.equal(tracker.requests[0].body[0].type, 'pageview');

  tracker.advance(300);
  tracker.window.fsTrack('click', { i: 1 });
  tracker.advance(300);
  tracker.window.fsTrack('click', { i: 2 });
  tracker.advance(300);
  tracker.window.fsTrack('click', { i: 3 });

  // 窗口未到点：三个事件还在攒，一次请求都没多发
  assert.equal(tracker.requests.length, 1, '聚合窗口内不应逐条发请求');

  tracker.advance(1300);
  assert.equal(tracker.requests.length, 2, '窗口到点只应发 1 次请求');
  assert.equal(tracker.requests[1].body.length, 3, '3 个点击应合成 1 个数组 POST');
  assert.deepEqual(tracker.requests[1].body.map((e) => e.data.i), [1, 2, 3]);
  assert.equal(tracker.pending().length, 0, '发送成功后 pending 应清空');
});

test('跨窗口的事件各自成批，不会被无限攒着', () => {
  const tracker = bootTracker();
  tracker.advance(300);
  tracker.window.fsTrack('click', { i: 1 });
  tracker.advance(2000);
  assert.equal(tracker.requests.length, 2, '第一个窗口到点应发 1 次');

  tracker.advance(300);
  tracker.window.fsTrack('click', { i: 2 });
  tracker.advance(2000);
  assert.equal(tracker.requests.length, 3, '第二个窗口到点应再发 1 次');
  assert.equal(tracker.requests[2].body.length, 1);
});

test('离开页面时 beacon 一次带走多条积压（不是只发最新 1 条）', () => {
  const tracker = bootTracker();
  tracker.advance(300);
  tracker.window.fsTrack('click', { i: 1 });
  tracker.window.fsTrack('click', { i: 2 });
  tracker.window.fsTrack('click', { i: 3 });
  assert.equal(tracker.requests.length, 1, '窗口未到点时还没发');

  tracker.fire('beforeunload');
  assert.equal(tracker.beacons.length, 1, '离开页面应发 1 次 beacon');
  assert.equal(tracker.beacons[0].payload.length, 3, 'beacon 应一次带走 3 条积压');
  assert.equal(tracker.pending().length, 0, '已交给 beacon 的事件应从 pending 移除');
});
