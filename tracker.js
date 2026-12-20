(function () {
  'use strict';

  var STORAGE_UID = 'fs_uid';
  var STORAGE_SOURCE = 'fs_source';
  var STORAGE_PENDING = 'fs_pending_events';
  var ENDPOINT = '/api/event';
  var MAX_PENDING = 100;

  function genUid() {
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
    var arr = new Uint8Array(8);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(arr);
    } else {
      for (var i = 0; i < 8; i++) arr[i] = Math.floor(Math.random() * 256);
    }
    var s = '';
    for (var j = 0; j < 8; j++) s += chars.charAt(arr[j] % chars.length);
    return s;
  }

  function getUid() {
    try {
      var uid = localStorage.getItem(STORAGE_UID);
      if (!uid) {
        uid = genUid();
        localStorage.setItem(STORAGE_UID, uid);
      }
      return uid;
    } catch (e) {
      return 'anon-' + genUid();
    }
  }

  function readSource() {
    try {
      var existing = sessionStorage.getItem(STORAGE_SOURCE);
      if (existing) return JSON.parse(existing);
    } catch (e) {}

    var source = {
      utm_source: null,
      utm_medium: null,
      utm_campaign: null,
      ref: null,
      source: null,
      raw: null
    };

    try {
      var params = new URLSearchParams(window.location.search);
      source.utm_source = params.get('utm_source');
      source.utm_medium = params.get('utm_medium');
      source.utm_campaign = params.get('utm_campaign');
      source.ref = params.get('ref');
      source.source = params.get('source');

      if (!source.ref && document.referrer) {
        try {
          var host = new URL(document.referrer).hostname;
          if (host && host.indexOf(window.location.hostname) === -1) {
            source.ref = host;
          }
        } catch (e) {}
      }
      source.raw = window.location.search || null;

      if (source.utm_source || source.utm_medium || source.utm_campaign || source.ref || source.source) {
        try { sessionStorage.setItem(STORAGE_SOURCE, JSON.stringify(source)); } catch (e) {}
      }
    } catch (e) {}

    return source;
  }

  function getSource() {
    try {
      var s = sessionStorage.getItem(STORAGE_SOURCE);
      if (s) return JSON.parse(s);
    } catch (e) {}
    return readSource();
  }

  function getPending() {
    try {
      var raw = localStorage.getItem(STORAGE_PENDING);
      return raw ? JSON.parse(raw) : [];
    } catch (e) {
      return [];
    }
  }

  function setPending(list) {
    try {
      if (list.length > MAX_PENDING) list = list.slice(list.length - MAX_PENDING);
      localStorage.setItem(STORAGE_PENDING, JSON.stringify(list));
    } catch (e) {}
  }

  function buildPayload(type, data) {
    var source = getSource();
    var path = window.location.pathname || '/';
    return {
      type: type,
      url: window.location.href,
      page: path,
      product: (path.charAt(0) === '/' ? path.slice(1) : path).replace(/\//g, '-') || 'home',
      title: document.title,
      referrer: document.referrer,
      uid: getUid(),
      source: source,
      ts: Date.now(),
      ua: navigator.userAgent,
      screen: (window.screen ? window.screen.width + 'x' + window.screen.height : null),
      vp: (window.innerWidth + 'x' + window.innerHeight),
      locale: (navigator.language || null),
      data: data || {}
    };
  }

  var RETRY_MAX = 3;
  var RETRY_BACKOFF = 1000;
  // 2026-12-17：/api/event 返回 503（D1 额度/过载）时不再紧跟重试 3 次。
  // 503 是「服务端整体不可用」，紧跟重试只会把同一事件重复写 3–4 次并放大 D1 读。
  // 改成：短退避（优先听 Retry-After）+ pending 收敛到 1 条，退避结束再补发 1 次。
  var BUSY_BACKOFF = 15000;
  var BUSY_MAX_BACKOFF = 300000;
  // 2026-12-17：429 是「限流」（全局 120 次/分钟/IP），不是服务端过载。
  // 旧实现把 429 落进通用分支：忽略 Retry-After，按 1s/2s/3s 线性重试 3 次，
  // 在限流窗口里连续打 4 次。现在按 Retry-After 等待（缺省 60s = 服务端窗口），只等不重试。
  var RATE_LIMIT_BACKOFF = 60000;
  var STORAGE_BACKOFF = 'fs_event_backoff_until';
  var STORAGE_BACKOFF_KIND = 'fs_event_backoff_kind';

  // 2026-12-20 P0-1（埋点聚合）：原来「一个事件一个 POST」，一个页面 5 个事件 = 5 次请求，
  // 服务端每次都要跑一批物化层增量写（5~7 行），写放大 ≈ 5 倍。
  // 改为 1.2s 窗口内聚合成 1 个数组 POST：同一批事件只维护一次物化层。
  // 首屏 pageview 不受影响 —— init 里仍同步 flushPending()；窗口只影响后续点击/滚动。
  var BATCH_WINDOW_MS = 1200;
  var BATCH_MAX_EVENTS = 20;
  var batchTimer = 0;

  // 事件指纹 = uid + ts + type + data。入队判重与 flush 补发都用它，
  // 保证同一条事件只发一次（历史缺陷：init 里 queue 与 flush 各发一次，同 ts/uid 的 pageview 双发）。
  // data 必须参与指纹：同一毫秒内的 scroll_depth 只是 data.depth 不同，
  // 若只按 uid|ts|type 判重，同毫秒的四档深度会被吞成一条。
  var inflight = Object.create(null);
  var backoffUntil = 0;
  // 退避类型：'busy' = 503（积压收敛到 1 条）；'rate' = 429（只等待，不丢积压）
  var backoffKind = 'busy';

  function readBackoffUntil() {
    try {
      return parseInt(localStorage.getItem(STORAGE_BACKOFF) || '0', 10) || 0;
    } catch (e) {
      return 0;
    }
  }

  // 退避截止时间落 localStorage：跨页面加载也生效，避免「失败事件跨页补发」时立刻重打。
  function setBackoffUntil(ts, kind) {
    backoffUntil = ts;
    backoffKind = kind || 'busy';
    try {
      if (ts > 0) {
        localStorage.setItem(STORAGE_BACKOFF, String(ts));
        localStorage.setItem(STORAGE_BACKOFF_KIND, backoffKind);
      } else {
        localStorage.removeItem(STORAGE_BACKOFF);
        localStorage.removeItem(STORAGE_BACKOFF_KIND);
      }
    } catch (e) {}
  }

  backoffUntil = readBackoffUntil();
  try {
    if (localStorage.getItem(STORAGE_BACKOFF_KIND) === 'rate') backoffKind = 'rate';
  } catch (e) {}

  function eventKey(evt) {
    if (!evt) return '';
    var data = '';
    try {
      data = JSON.stringify(evt.data || {});
    } catch (e) {
      data = '';
    }
    return (evt.uid || '') + '|' + (evt.ts || '') + '|' + (evt.type || '') + '|' + data;
  }

  function hasEvent(list, key) {
    for (var i = 0; i < list.length; i++) {
      if (eventKey(list[i]) === key) return true;
    }
    return false;
  }

  function markInflight(list, flag) {
    for (var i = 0; i < list.length; i++) {
      var k = eventKey(list[i]);
      if (flag) inflight[k] = true;
      else delete inflight[k];
    }
  }

  // 取待发事件：跳过正在发送中的同一条，flush / online 不会重复补发
  function takeSendable() {
    var list = getPending();
    var out = [];
    for (var i = 0; i < list.length; i++) {
      if (!inflight[eventKey(list[i])]) out.push(list[i]);
    }
    return out;
  }

  // 503 后把 pending 收敛到 1 条（保留最新的一条）。
  // 目的：服务端整体不可用期间，积压队列越大，恢复瞬间的放大越猛。
  // 不静默：被收敛掉的条数会打 console.warn，保留的 1 条继续等退避后补发。
  function keepSinglePending(fallbackList) {
    var current = getPending();
    var list = current.length ? current : (fallbackList || []);
    if (list.length > 1) {
      console.warn('[tracker] /api/event 503，pending 由 ' + list.length + ' 条收敛为 1 条');
      list = list.slice(list.length - 1);
    }
    setPending(list);
  }

  function trySend(list, retryCount) {
    if (!list || !list.length) return;
    if (!navigator.onLine) return;
    // 退避窗口内不发（跨页 flush / online 事件也走这里）
    if (Date.now() < backoffUntil) return;
    retryCount = retryCount || 0;
    var snapshot = list.slice();
    markInflight(snapshot, true);
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('POST', ENDPOINT, true);
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.timeout = 5000;
      var body = JSON.stringify(snapshot);

      xhr.onload = function () {
        if (xhr.status >= 200 && xhr.status < 300) {
          var current = getPending();
          var sentKeys = {};
          for (var si = 0; si < snapshot.length; si++) {
            sentKeys[eventKey(snapshot[si])] = true;
          }
          var remaining = [];
          for (var i = 0; i < current.length; i++) {
            if (!sentKeys[eventKey(current[i])]) remaining.push(current[i]);
          }
          setPending(remaining);
          markInflight(snapshot, false);
        } else if (xhr.status === 503) {
          // 服务端过载 / D1 额度：不紧跟重试。短退避 + pending 收敛到 1 条。
          markInflight(snapshot, false);
          var wait = BUSY_BACKOFF;
          try {
            var ra = xhr.getResponseHeader ? parseInt(xhr.getResponseHeader('Retry-After'), 10) : NaN;
            if (ra > 0) wait = Math.min(ra * 1000, BUSY_MAX_BACKOFF);
          } catch (e) {}
          setBackoffUntil(Date.now() + wait, 'busy');
          keepSinglePending(snapshot);
          console.warn('[tracker] /api/event 503：进入 ' + Math.round(wait / 1000) + 's 退避，退避结束后补发 pending');
          setTimeout(function () {
            setBackoffUntil(0);
            flushPending();
          }, wait);
        } else if (xhr.status === 429) {
          // 限流：尊重 Retry-After（秒），只等待、不做 3 次线性重试，也不丢积压。
          markInflight(snapshot, false);
          var waitRate = RATE_LIMIT_BACKOFF;
          try {
            var raRate = xhr.getResponseHeader ? parseInt(xhr.getResponseHeader('Retry-After'), 10) : NaN;
            if (raRate > 0) waitRate = Math.min(raRate * 1000, BUSY_MAX_BACKOFF);
          } catch (e) {}
          setBackoffUntil(Date.now() + waitRate, 'rate');
          console.warn('[tracker] /api/event 429：按 Retry-After 等待 ' + Math.round(waitRate / 1000) + 's，pending 原样保留');
          setTimeout(function () {
            setBackoffUntil(0);
            flushPending();
          }, waitRate);
        } else if (retryCount < RETRY_MAX) {
          setTimeout(function () {
            trySend(snapshot, retryCount + 1);
          }, RETRY_BACKOFF * (retryCount + 1));
        } else {
          markInflight(snapshot, false);
        }
      };
      xhr.onerror = function () {
        if (retryCount < RETRY_MAX) {
          setTimeout(function () {
            trySend(snapshot, retryCount + 1);
          }, RETRY_BACKOFF * (retryCount + 1));
        } else {
          markInflight(snapshot, false);
        }
      };
      // 超时不重试，但要解掉 inflight：事件仍留在 pending，等下次 flush/online 补发
      xhr.ontimeout = function () {
        markInflight(snapshot, false);
      };
      xhr.send(body);
    } catch (e) {
      if (retryCount < RETRY_MAX) {
        setTimeout(function () {
          trySend(snapshot, retryCount + 1);
        }, RETRY_BACKOFF * (retryCount + 1));
      } else {
        markInflight(snapshot, false);
      }
    }
  }

  function queue(event) {
    var key = eventKey(event);
    var list = getPending();
    // 入队即判重：pending 里已有同 uid/ts/type，或同一条正在发送中 → 丢弃，不重复入队
    if (hasEvent(list, key) || inflight[key]) return;
    list.push(event);
    // 503 退避期间只保留最新 1 条，避免退避结束后把积压一次性打出去。
    // 429 退避（'rate'）不收敛：限流窗口过去后积压仍然有效，不该丢。
    if (Date.now() < backoffUntil && backoffKind === 'busy' && list.length > 1) {
      list = list.slice(list.length - 1);
    }
    setPending(list);
    // 达到上限就立刻发，避免长停留页面把数组攒得过大（服务端单批语句数有上限）
    if (list.length >= BATCH_MAX_EVENTS) {
      flushPending();
      return;
    }
    if (Date.now() >= backoffUntil) scheduleBatchFlush();
  }

  // 聚合窗口：窗口内的所有事件合成 1 个数组 POST
  function scheduleBatchFlush() {
    if (batchTimer) return;
    batchTimer = setTimeout(function () {
      batchTimer = 0;
      flushPending();
    }, BATCH_WINDOW_MS);
  }

  function clearBatchFlush() {
    if (!batchTimer) return;
    try { clearTimeout(batchTimer); } catch (e) {}
    batchTimer = 0;
  }

  function flushPending() {
    if (!navigator.onLine) return;
    clearBatchFlush();
    if (Date.now() < backoffUntil) return;
    trySend(takeSendable());
  }

  window.fsTrack = function fsTrack(name, data) {
    try {
      queue(buildPayload(name || 'event', data || {}));
    } catch (e) {}
  };

  function trackClick(el) {
    if (!el) return;
    var label = el.getAttribute('aria-label') || el.getAttribute('data-track') || el.textContent || el.name || '';
    label = (label || '').toString().trim().slice(0, 100);
    var role = el.getAttribute('data-role') || el.tagName.toLowerCase();
    var href = el.getAttribute('href') || '';
    queue(buildPayload('click', {
      label: label,
      role: role,
      href: href ? href.slice(0, 200) : null
    }));
  }

  function setupAutoClick() {
    document.addEventListener('click', function (e) {
      var el = e.target;
      while (el && el !== document) {
        if (el.tagName === 'A' || el.tagName === 'BUTTON' || el.getAttribute('data-track') || el.hasAttribute('role')) {
          trackClick(el);
          return;
        }
        el = el.parentElement;
      }
    }, true);
  }

  function setupCozeBot() {
    try {
      var chatFab = document.getElementById('chatFab');
      if (chatFab) {
        chatFab.addEventListener('click', function () {
          queue(buildPayload('coze_chat_open', {
            source: window.location.pathname,
            page_title: document.title
          }));
        });
      }
    } catch (e) {}
  }

  function setupReplyForm() {
    try {
      var form = document.getElementById('reply-form');
      if (!form) return;
      form.addEventListener('submit', function () {
        var feedback = '';
        try { feedback = (form.querySelector('[name="feedback"]') || {}).value || ''; } catch (e) {}
        queue(buildPayload('reply_submit', {
          length: feedback.length,
          has_content: !!feedback.trim()
        }));
      });
    } catch (e) {}
  }

  function setupSendBeacon() {
    try {
      window.addEventListener('beforeunload', function () {
        var pending = takeSendable();
        if (!pending.length || !navigator.sendBeacon) return;
        // 2026-12-20 P0-1：原来只发最新 1 条，其余靠下一页补发（多一次请求、多一批物化写）。
        // 现在把窗口内积压（最多 BATCH_MAX_EVENTS 条）合成 1 个数组 beacon 一次带走。
        // beacon 返回 true 只代表「已交给浏览器发送」，因此只移除已交给 beacon 的那几条。
        var batch = pending.slice(-BATCH_MAX_EVENTS);
        var blob = new Blob([JSON.stringify(batch)], { type: 'application/json' });
        if (navigator.sendBeacon(ENDPOINT, blob)) {
          var sentKeys = Object.create(null);
          for (var i = 0; i < batch.length; i++) sentKeys[eventKey(batch[i])] = true;
          var remaining = [];
          var current = getPending();
          for (var j = 0; j < current.length; j++) {
            if (!sentKeys[eventKey(current[j])]) remaining.push(current[j]);
          }
          setPending(remaining);
        }
      });
    } catch (e) {}
  }

  function setupScrollDepth() {
    try {
      var depths = [25, 50, 75, 100];
      var reported = {};
      var scrollHandler = function () {
        var scrollTop = window.scrollY || window.pageYOffset || 0;
        var docHeight = Math.max(
          document.body.scrollHeight, document.documentElement.scrollHeight,
          document.body.offsetHeight, document.documentElement.offsetHeight,
          document.body.clientHeight, document.documentElement.clientHeight
        );
        var winHeight = window.innerHeight || document.documentElement.clientHeight || 0;
        if (docHeight <= winHeight) return;
        var pct = Math.round((scrollTop + winHeight) / docHeight * 100);
        for (var i = 0; i < depths.length; i++) {
          var d = depths[i];
          if (pct >= d && !reported[d]) {
            reported[d] = true;
            queue(buildPayload('scroll_depth', { depth: d }));
          }
        }
      };
      window.addEventListener('scroll', throttle(scrollHandler, 500));
    } catch (e) {}
  }

  function throttle(fn, wait) {
    var last = 0;
    return function () {
      var now = Date.now();
      if (now - last >= wait) {
        last = now;
        fn();
      }
    };
  }

  function init() {
    readSource();
    queue(buildPayload('pageview', {}));
    setupAutoClick();
    setupCozeBot();
    setupReplyForm();
    setupSendBeacon();
    setupScrollDepth();
    flushPending();
    // 上一页留下 503 退避：本页不立刻重打，但要把退避结束后的补发排上，
    // 否则事件会一直躺在 pending 里等下一条事件或 online。
    if (backoffUntil > Date.now()) {
      setTimeout(function () {
        setBackoffUntil(0);
        flushPending();
      }, backoffUntil - Date.now());
    }
    window.addEventListener('online', flushPending);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();