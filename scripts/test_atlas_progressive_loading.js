#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const BASE = path.resolve(__dirname, '..');
const PAGE_PATH = path.join(BASE, 'knowledge', 'atlas', 'index.html');
const TRUTH_PATH = path.join(BASE, 'data', 'truth.json');
const truth = JSON.parse(fs.readFileSync(TRUTH_PATH, 'utf8'));
// 页面徽章/统计由 truth-loader 按 data-truth 渲染，int 格式为 en-US 千分位；
// 断言期望值统一从同一权威源派生，避免数据更新后测试再次红。
const formatCount = value => Number(value).toLocaleString('en-US');
const pageHtml = fs.readFileSync(PAGE_PATH, 'utf8');
const inlineScripts = Array.from(pageHtml.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi))
  .map(match => match[1])
  .filter(source => source.trim());
const atlasScript = inlineScripts.find(source => source.includes('async function loadEntriesData'));

if (!atlasScript) throw new Error('未找到 atlas 主脚本');

const flush = () => new Promise(resolve => setImmediate(resolve));

function jsonResponse(body, status) {
  return {
    ok: status == null || status >= 200 && status < 300,
    status: status || 200,
    async json() { return body; }
  };
}

function makeStats() {
  return {
    total_entries: truth.summary.entries_total,
    total_domains: truth.summary.domains_count,
    domains: Object.entries(truth.summary.domain_counts).map(([domain, count], index) => ({
      domain,
      count,
      samples: [`示例-${domain}`],
      sample_ids: [`SAMPLE-${index}`],
      sub_scenes: [{ name: `子场景-${domain}`, count: Math.min(1, count) }]
    }))
  };
}

function extractElementById(html, id) {
  const start = html.indexOf(`id="${id}"`);
  if (start < 0) throw new Error(`未找到 #${id}`);
  const openStart = html.lastIndexOf('<div', start);
  const tagPattern = /<\/?div\b[^>]*>/gi;
  tagPattern.lastIndexOf = openStart;
  tagPattern.lastIndex = openStart;
  let depth = 0;
  let match;
  while ((match = tagPattern.exec(html))) {
    if (match[0].startsWith('</')) depth -= 1;
    else if (!match[0].endsWith('/>')) depth += 1;
    if (depth === 0) return html.slice(openStart, tagPattern.lastIndex);
  }
  throw new Error(`#${id} HTML 未闭合`);
}

function createHarness(options) {
  const requests = [];
  const pendingEntries = [];
  const pendingEntryDetails = [];
  const stats = makeStats();
  const fullEntries = options && options.fullEntries || [
    { id: 'OWN-DISPUTE-013', name: '自行清场驱逐租客有什么法律风险', domain: '业主', sceneDomain: '购房', authority: 'derived', severity: 'hard', priority: 'P0', source_raw: '法律条文' },
    { id: 'BUY-001', name: '购房示例词条', domain: '购房', authority: 'official', source_raw: '民法典' }
  ];
  const entryModalHtml = extractElementById(pageHtml, 'entryModal');
  const dom = new JSDOM('<!doctype html><html><body>' +
    '<div id="domainsList"></div>' +
    extractElementById(pageHtml, 'dictVerifyBadge') +
    '<div id="dictSectionSub"></div>' +
    '<div id="heroEntryCount"></div><div id="heroDomainCount"></div>' +
    '<div id="dictStatNum"></div><div id="dictDomainStatNum"></div>' +
    '<div id="kbMetricEntries"></div><div id="kbTrustSub"></div>' +
    '<div id="kbStructuralBreadth"></div><div id="guideDesc"></div>' +
    '<div id="guideEntryCount"></div><div id="guideDomainCount"></div>' +
    '<div id="kbV2L1Count"></div><div id="kbV2L2Count"></div>' +
    '<div id="kbV2L3Count"></div><div id="kbV2L4Count"></div>' +
    '<div id="kbV2L5Count"></div>' +
    '<div id="consumer-buy-list"></div><div id="consumer-rent-list"></div>' +
    '<div id="consumer-decor-list"></div><div id="consumer-elder-list"></div>' +
    '<input id="searchInput">' +
    '<span class="tip-chip" onclick="doSearch(\'产权\')">产权</span>' +
    '<span class="kb-v2-layer-chip" onclick="kbJumpLayer(1)">L1 法律强制</span>' +
    '<button id="outsideControl" type="button">外部控件</button>' +
    entryModalHtml +
    '</body></html>', {
      runScripts: 'outside-only',
      url: 'https://example.test/knowledge/atlas/'
    });
  const { window } = dom;

  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.scrollTo = () => {};
  window.HTMLElement.prototype.scrollIntoView = function () {};
  window.requestAnimationFrame = callback => setTimeout(callback, 0);
  window.cancelAnimationFrame = id => clearTimeout(id);
  window.toast = () => {};

  function fullEntriesResponse() {
    if (options && options.failFullOnce) {
      options.failFullOnce = false;
      return Promise.reject(new Error('temporary network failure'));
    }
    return Promise.resolve(jsonResponse({ total: fullEntries.length, entries: fullEntries }));
  }

  window.fetch = async function (input, init) {
    const url = String(input);
    const pathname = url.split('?')[0];
    requests.push({ pathname, url, init });

    if (pathname.endsWith('/data/truth.json')) return jsonResponse(truth);
    if (pathname.endsWith('/api/knowledge-stats')) {
      if (options && options.failStats) return Promise.reject(new Error('stats unavailable'));
      if (options && options.deferStats) {
        return new Promise(resolve => { pendingEntries.push(() => resolve(jsonResponse(stats))); });
      }
      return jsonResponse(stats);
    }
    if (pathname.endsWith('/api/entries.json')) return jsonResponse([], 403);
    if (pathname.endsWith('/api/entries')) {
      const params = new URL(url, window.location.href).searchParams;
      if (params.get('limit') === '10000') return fullEntriesResponse();
      const domain = params.get('domain');
      return jsonResponse({
        total: domain === '业主' ? 344 : 1,
        entries: [{ id: 'DOMAIN-PAGE-1', name: '域分页词条', domain: domain || '业主' }],
        subscenes: [{ name: '纠纷', count: 73 }, { name: '租赁管理', count: 82 }]
      });
    }
    if (pathname.endsWith('/api/search/v2')) {
      return jsonResponse({ total: 1, results: [{ id: 'SEARCH-1', name: '搜索词条', entryType: 'TERM' }] });
    }
    if (pathname.endsWith('/api/entry')) {
      const id = new URL(url, window.location.href).searchParams.get('id');
      const response = { id: id || 'DOMAIN-PAGE-1', name: '接口详情', domain: '业主', ola: id === 'SEARCH-1' ? '搜索详情答案' : '详情答案' };
      if (options && options.deferEntryDetail) {
        return new Promise(resolve => pendingEntryDetails.push(() => resolve(jsonResponse(response))));
      }
      return jsonResponse(response);
    }
    if (pathname.endsWith('/api/stats/evidence')) return jsonResponse({ total: 6413 });
    return jsonResponse({});
  };

  // 只执行到 Init 之前，避免题库、证据统计、深链等无关初始化；
  // 追加的导出与被测函数处于同一 eval 作用域，可访问 let/const 状态。
  const initMarker = '/* ===== Init ===== */';
  const scriptBeforeInit = atlasScript.includes(initMarker)
    ? atlasScript.slice(0, atlasScript.indexOf(initMarker))
    : atlasScript;
  window.eval(scriptBeforeInit + `
    globalThis.__atlasTest = {
      loadEntriesData: (...args) => loadEntriesData(...args),
      showDomainModal: (...args) => showDomainModal(...args),
      openEntry: (...args) => openEntry(...args),
      get businessDomains() { return businessDomains; },
      get allEntriesMap() { return allEntriesMap; },
      ensureFullEntries: typeof ensureFullEntries === 'function' ? (...args) => ensureFullEntries(...args) : undefined,
      loadHeavyMetadata: (...args) => loadHeavyMetadata(...args),
      kbApplyFilter: (...args) => kbApplyFilter(...args),
      closeEntry: (...args) => closeEntry(...args),
      doSearch: (...args) => doSearch(...args),
      filterSubScene: (...args) => filterSubScene(...args),
      changePage: (...args) => changePage(...args)
    };
  `);
  // 徽章由页面内联 truth-loader 按 data-truth 渲染千分位，必须一并执行才能验证真实展示值
  window.eval(inlineScripts.find(source => source.includes('function applyTruthToDOM')));

  return {
    window,
    api: window.__atlasTest,
    document: window.document,
    requests,
    pendingStats: pendingEntries,
    pendingEntryDetails,
    async close() { window.close(); },
    fullEntryRequests() {
      return requests.filter(request => request.pathname.endsWith('/api/entries') &&
        new URL(request.url, window.location.href).searchParams.get('limit') === '10000');
    }
  };
}

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test('truth 到达后立即渲染全部域，不等待全量词条接口', async () => {
  const harness = createHarness({ deferStats: true });
  try {
    await harness.api.loadEntriesData();
    await flush();
    assert.equal(harness.document.querySelectorAll('#domainsList .di-domain').length, truth.summary.domains_count);
    assert.equal(harness.document.querySelector('.di-domain[data-entry="DOMAIN-业主"] .di-domain-count').textContent,
      formatCount(truth.summary.domain_counts['业主']));
    assert.equal(harness.document.querySelector('.di-domain[data-entry="DOMAIN-业主"] .di-words'), null,
      `示例词未返回时不得显示误导性的 +${truth.summary.domain_counts['业主']}`);
    assert.equal(harness.fullEntryRequests().length, 0, '首屏不得请求 limit=10000 全量词条');
    assert.equal(harness.requests.some(r => r.pathname.endsWith('/data/entries.json')), false);
    assert.ok(harness.document.querySelector('#dictVerifyBadge').textContent.includes(formatCount(truth.summary.entries_total)),
      `徽章词条数应与 truth.json summary.entries_total 一致（${formatCount(truth.summary.entries_total)}）`);
  } finally {
    await harness.close();
  }
});

test('轻量统计返回后补回示例词与子场景，仍不加载全量词条', async () => {
  const harness = createHarness();
  try {
    await harness.api.loadEntriesData();
    await flush();
    const owner = harness.document.querySelector('.di-domain[data-entry="DOMAIN-业主"]');
    assert.ok(owner.textContent.includes('示例-业主'));
    assert.ok(owner.textContent.includes('子场景-业主'));
    assert.equal(harness.fullEntryRequests().length, 0);
  } finally {
    await harness.close();
  }
});

test('轻量统计失败时，全量元数据到达后补回域卡示例词', async () => {
  const harness = createHarness({ failStats: true });
  try {
    await harness.api.loadEntriesData();
    await flush();
    assert.equal(harness.document.querySelector('.di-domain[data-entry="DOMAIN-业主"] .di-words'), null);
    await harness.api.ensureFullEntries();
    assert.ok(harness.document.querySelector('.di-domain[data-entry="DOMAIN-业主"]').textContent.includes('自行清场驱逐租客'));
  } finally {
    await harness.close();
  }
});

test('权威链与消费者面板共享一次全量加载，成功后更新界面', async () => {
  const harness = createHarness();
  try {
    await harness.api.loadEntriesData();
    const first = harness.api.ensureFullEntries();
    const second = harness.api.ensureFullEntries();
    assert.strictEqual(first, second, '并发调用必须复用同一个 Promise');
    await Promise.all([first, second]);
    await flush();
    assert.equal(harness.fullEntryRequests().length, 1);
    assert.equal(harness.api.allEntriesMap['OWN-DISPUTE-013'].name, '自行清场驱逐租客有什么法律风险');
    assert.ok(harness.document.querySelector('#consumer-buy-list').textContent.includes('自行清场驱逐租客'));
    assert.equal(harness.document.querySelector('#kbV2L5Count').textContent, '1');
  } finally {
    await harness.close();
  }
});

test('全量加载失败后可重试，且不会留下无限轮询', async () => {
  const harness = createHarness({ failFullOnce: true });
  try {
    await harness.api.loadEntriesData();
    await assert.rejects(() => harness.api.loadHeavyMetadata(), /temporary network failure/);
    const retryButton = harness.document.querySelector('#consumer-buy-list .kb-metadata-retry');
    assert.ok(retryButton, '失败后面板应提供重试按钮');
    retryButton.dispatchEvent(new harness.window.MouseEvent('click', { bubbles: true }));
    await flush();
    const retry = await harness.api.ensureFullEntries();
    assert.equal(Object.keys(retry).length, 2);
    assert.equal(harness.fullEntryRequests().length, 2);
    await flush();
    assert.ok(harness.document.querySelector('#consumer-buy-list').textContent.includes('自行清场驱逐租客'));
  } finally {
    await harness.close();
  }
});

test('点击非全部权威筛选时才请求全量元数据', async () => {
  const harness = createHarness();
  try {
    await harness.api.loadEntriesData();
    assert.equal(harness.fullEntryRequests().length, 0);
    harness.api.kbApplyFilter('l1');
    await flush();
    assert.equal(harness.fullEntryRequests().length, 1);
    await harness.api.ensureFullEntries();
    assert.equal(harness.fullEntryRequests().length, 1);
  } finally {
    await harness.close();
  }
});

test('域分页与单条详情在全量数据未加载时仍走独立接口', async () => {
  const harness = createHarness();
  try {
    await harness.api.loadEntriesData();
    harness.api.showDomainModal(harness.api.businessDomains.find(domain => domain.code === '业主'));
    await flush();
    assert.ok(harness.document.querySelector('#modalId').textContent.includes('共 344 条'));
    assert.ok(harness.document.querySelector('#modalDef').textContent.includes('域分页词条'));
    assert.equal(harness.fullEntryRequests().length, 0);

    await harness.api.openEntry('DIRECT-ENTRY');
    await flush();
    assert.equal(harness.document.querySelector('#modalTitle').textContent, '接口详情');
    assert.equal(harness.document.querySelector('#modalDef').textContent, '详情答案');

    await harness.api.doSearch('产权');
    await flush();
    assert.equal(harness.document.querySelector('#modalTitle').textContent, '搜索词条');
    assert.equal(harness.document.querySelector('#modalDef').textContent, '搜索详情答案');
    assert.equal(harness.requests.filter(r => r.pathname.endsWith('/api/search/v2')).length, 1);
    assert.equal(harness.fullEntryRequests().length, 0);
  } finally {
    await harness.close();
  }
});

function press(window, element, key) {
  const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  element.dispatchEvent(event);
  return event;
}

test('首屏背景图使用真实存在的站内图片资源', () => {
  const css = pageHtml.match(/\.hero\{([^}]*)\}/)?.[1] || '';
  const match = css.match(/url\(["']?([^"')]+knowledge-hero\.jpg)["']?\)/);
  assert.ok(match, 'hero 应引用 knowledge-hero.jpg');
  const assetPath = new URL(match[1], 'https://example.test/knowledge/atlas/').pathname;
  assert.equal(assetPath, '/assets/knowledge-hero.jpg');
  const file = path.join(BASE, assetPath);
  assert.ok(fs.existsSync(file), `背景图不存在: ${file}`);
  const signature = fs.readFileSync(file).subarray(0, 3).toString('hex');
  assert.equal(signature, 'ffd8ff', '背景图必须是 JPEG，而不是 SPA 兜底 HTML');
});

test('首屏和域浏览器的关键业务控件支持键盘与可访问名称', async () => {
  const harness = createHarness();
  try {
    await harness.api.loadEntriesData();
    await flush();
    const owner = harness.document.querySelector('.di-domain[data-entry="DOMAIN-业主"]');
    assert.equal(owner.getAttribute('role'), 'button');
    assert.equal(owner.tabIndex, 0);
    assert.ok(owner.getAttribute('aria-label').includes('业主'));

    let clicked = 0;
    owner.addEventListener('click', () => { clicked += 1; });
    press(harness.window, owner, 'Enter');
    const spaceDown = press(harness.window, owner, ' ');
    assert.equal(spaceDown.defaultPrevented, true);
    owner.dispatchEvent(new harness.window.KeyboardEvent('keyup', { key: ' ', bubbles: true }));
    assert.equal(clicked, 2, 'Enter 和 Space 都应触发域卡');
    assert.equal(harness.fullEntryRequests().length, 0);

    const layer = harness.document.querySelector('.kb-v2-layer-chip[onclick*="kbJumpLayer"]');
    assert.equal(layer.getAttribute('role'), 'button');
    assert.equal(layer.tabIndex, 0);
    assert.ok((layer.getAttribute('aria-label') || layer.textContent).trim());

    const tip = harness.document.querySelector('.tip-chip[onclick*="doSearch"]');
    assert.equal(tip.getAttribute('role'), 'button');
    assert.equal(tip.tabIndex, 0);

    await harness.api.showDomainModal(harness.api.businessDomains.find(domain => domain.code === '业主'));
    await flush();
    const subscene = harness.document.querySelector('.subscene-chip[onclick*="filterSubScene"]');
    assert.equal(subscene.getAttribute('role'), 'button');
    assert.equal(subscene.tabIndex, 0);
    const entryRow = harness.document.querySelector('.domain-entry-item[onclick*="openEntry"]');
    assert.equal(entryRow.getAttribute('role'), 'button');
    assert.equal(entryRow.tabIndex, 0);
    assert.ok(entryRow.getAttribute('aria-label'));
    subscene.focus();
    await harness.api.filterSubScene('纠纷');
    await flush();
    assert.equal(harness.document.activeElement.getAttribute('aria-pressed'), 'true',
      '子场景重绘后焦点应留在对应筛选，而不是跳回关闭按钮');
    assert.ok(harness.document.activeElement.textContent.includes('纠纷'));
    const pageButton = Array.from(harness.document.querySelectorAll('.domain-page-btn')).find(button => button.textContent.includes('下一页'));
    assert.ok(pageButton);
    assert.equal(pageButton.tagName, 'BUTTON');
  } finally {
    await harness.close();
  }
});

test('消费者红线词条支持键盘激活与可访问名称', async () => {
  const harness = createHarness();
  try {
    await harness.api.loadEntriesData();
    await harness.api.ensureFullEntries();
    await flush();
    const row = harness.document.querySelector('.consumer-entry-row[onclick*="openEntry"]');
    assert.ok(row);
    assert.equal(row.getAttribute('role'), 'button');
    assert.equal(row.tabIndex, 0);
    assert.ok(row.getAttribute('aria-label').includes('自行清场驱逐租客'));
    let clicked = 0;
    row.addEventListener('click', () => { clicked += 1; });
    press(harness.window, row, 'Enter');
    assert.equal(clicked, 1);
  } finally {
    await harness.close();
  }
});

test('词条弹窗具备对话框语义、初始焦点、Escape 关闭和焦点恢复', async () => {
  const harness = createHarness();
  try {
    await harness.api.loadEntriesData();
    const trigger = harness.document.querySelector('.di-domain[data-entry="DOMAIN-业主"]');
    trigger.focus();
    await harness.api.openEntry('DIRECT-ENTRY');
    await flush();
    const modal = harness.document.querySelector('#entryModal');
    assert.equal(modal.getAttribute('role'), 'dialog');
    assert.equal(modal.getAttribute('aria-modal'), 'true');
    assert.equal(modal.getAttribute('aria-labelledby'), 'modalTitle');
    assert.equal(harness.document.activeElement.id, 'modalClose', '打开后焦点应在关闭按钮');

    press(harness.window, harness.document.activeElement, 'Escape');
    assert.equal(modal.classList.contains('active'), false);
    assert.equal(harness.document.activeElement.getAttribute('data-entry'), 'DOMAIN-业主',
      '关闭后焦点应回到当前业主域卡；统计刷新替换旧节点时按稳定标识恢复');
  } finally {
    await harness.close();
  }
});

test('关闭正在加载的详情后，迟到响应不会重新打开弹窗或抢回焦点', async () => {
  const harness = createHarness({ deferEntryDetail: true });
  try {
    await harness.api.loadEntriesData();
    const trigger = harness.document.querySelector('.di-domain[data-entry="DOMAIN-业主"]');
    trigger.focus();
    const opening = harness.api.openEntry('SLOW-ENTRY');
    await flush();
    assert.equal(harness.pendingEntryDetails.length, 1);
    harness.api.closeEntry();
    assert.equal(harness.document.querySelector('#entryModal').classList.contains('active'), false);
    harness.pendingEntryDetails[0]();
    await opening;
    await flush();
    assert.equal(harness.document.querySelector('#entryModal').classList.contains('active'), false);
    assert.equal(harness.document.activeElement.getAttribute('data-entry'), 'DOMAIN-业主');
  } finally {
    harness.pendingEntryDetails.forEach(resolve => resolve());
    await harness.close();
  }
});

test('弹窗内 Tab 焦点循环，不落到背景业务控件', async () => {
  const harness = createHarness();
  try {
    await harness.api.loadEntriesData();
    await harness.api.openEntry('DIRECT-ENTRY');
    await flush();
    const modal = harness.document.querySelector('#entryModal');
    const focusable = Array.from(modal.querySelectorAll('button:not([disabled]), [href], [tabindex="0"]'))
      .filter(element => {
        if (element.getAttribute('aria-hidden') === 'true' || element.style.display === 'none') return false;
        return !element.closest('[style*="display: none"], [style*="display:none"]');
      });
    assert.ok(focusable.length >= 2);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    last.focus();
    const tabEvent = press(harness.window, last, 'Tab');
    assert.equal(tabEvent.defaultPrevented, true);
    assert.equal(harness.document.activeElement, first);
    first.focus();
    const shiftEvent = new harness.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    first.dispatchEvent(shiftEvent);
    assert.equal(shiftEvent.defaultPrevented, true);
    assert.equal(harness.document.activeElement, last);
  } finally {
    await harness.close();
  }
});

(async () => {
  let passed = 0;
  let failed = 0;
  for (const item of tests) {
    try {
      await item.fn();
      passed += 1;
      console.log(`PASS ${item.name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL ${item.name}`);
      console.error(error.stack || error);
    }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
})();
