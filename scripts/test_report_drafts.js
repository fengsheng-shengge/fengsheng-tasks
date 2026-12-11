#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ReportDrafts = require('../assets/report-drafts.js');

let passed = 0;
const tests = [];

function test(name, fn) {
  tests.push({ name, fn });
}

function memoryStorage(initialData) {
  const data = new Map(Object.entries(initialData || {}));
  return {
    getItem(key) {
      return data.has(String(key)) ? data.get(String(key)) : null;
    },
    setItem(key, value) {
      data.set(String(key), String(value));
    },
    removeItem(key) {
      data.delete(String(key));
    },
    clear() {
      data.clear();
    },
    dump() {
      return Object.fromEntries(data.entries());
    },
    size() {
      return data.size;
    }
  };
}

function fixedClock(start) {
  let time = start || Date.UTC(2026, 11, 11, 9, 30);
  return {
    now() { return time; },
    tick(milliseconds) { time += milliseconds || 1000; }
  };
}

function makeStore(initialData, options) {
  const clock = fixedClock();
  const storage = memoryStorage(initialData);
  let sequence = 0;
  const store = ReportDrafts.createDraftStore(storage, Object.assign({
    now: clock.now,
    createId() {
      sequence += 1;
      return 'rpt_test_' + String(sequence).padStart(3, '0');
    }
  }, options || {}));
  return { storage, store, clock };
}

test('报告类型仅允许 district / property / showing / generic，非法类型回退 generic', function () {
  assert.deepEqual(ReportDrafts.REPORT_TYPES.map(function (item) { return item.type; }), [
    'district', 'property', 'showing', 'generic'
  ]);
  ['district', 'property', 'showing', 'generic'].forEach(function (type) {
    assert.equal(ReportDrafts.parseReportType('?type=' + type), type);
    assert.equal(ReportDrafts.parseReportType('/reports/?type=' + type + '&x=1'), type);
    assert.equal(ReportDrafts.parseReportType({ get() { return type; } }), type);
    assert.equal(ReportDrafts.getTypeConfig(type).type, type);
  });
  assert.equal(ReportDrafts.parseReportType('?type=market'), 'generic');
  assert.equal(ReportDrafts.parseReportType('?type=<script>'), 'generic');
  assert.equal(ReportDrafts.parseReportType(''), 'generic');
  assert.equal(ReportDrafts.parseReportType(null), 'generic');
});

test('空字段显示待补充或待核验，不生成事实、评分、排名或结论', function () {
  ['district', 'property', 'showing', 'generic'].forEach(function (type) {
    const draft = ReportDrafts.createEmptyDraft(type);
    const html = ReportDrafts.renderReportHTML(draft);
    const model = ReportDrafts.buildReportViewModel(draft);
    const names = ReportDrafts.getFieldNames(type);

    [
      'clientName', 'city', 'storeName', 'serviceScene', 'clientNeeds',
      'facts', 'sources', 'risks', 'nextActions'
    ].forEach(function (name) {
      assert.ok(names.includes(name), type + ' 缺少公共字段 ' + name);
    });
    names.forEach(function (name) {
      const item = model.sections.flatMap(function (section) {
        return section.fields;
      }).find(function (field) { return field.name === name; });
      assert.ok(item, type + ' 缺少模型字段 ' + name);
      assert.equal(item.raw, '', type + '.' + name + ' 不得被自动填值');
      assert.equal(item.pending, true, type + '.' + name + ' 应标记待处理');
      assert.ok(item.value === '待补充' || item.value === '待核验', type + '.' + name + ' 占位符错误');
    });

    assert.ok(html.includes('待补充'));
    assert.ok(html.includes('待核验') || type === 'generic');
    assert.ok(html.includes('内部草稿'));
    assert.ok(html.includes('内部草稿·未经身份核验/独立核验/门店授权发布，不得作为正式客户报告'));
    assert.deepEqual(model.generatedConclusions, []);
    assert.equal(model.formalPublished, false);
    assert.ok(!/综合得分|匹配度\s*[:：]?\s*\d|排名第|建议买入|保证入学|保证升值|必涨/.test(html));
    assert.ok(!/<svg|<canvas/i.test(html), '六维不得渲染雷达图或伪造评分');
  });
});

test('district 包含 A/B 的通勤、配套、教育、限制与成本字段', function () {
  const names = ReportDrafts.getFieldNames('district');
  ['districtA', 'districtB', 'commuteA', 'commuteB', 'amenitiesA', 'amenitiesB',
    'educationA', 'educationB', 'restrictionsA', 'restrictionsB', 'costsA', 'costsB'
  ].forEach(function (name) {
    assert.ok(names.includes(name), '缺少商圈字段 ' + name);
  });
  const config = ReportDrafts.getTypeConfig('district');
  const labels = config.groups[0].fields.map(function (field) { return field.label; }).join('\n');
  assert.ok(!/排名|推荐指数|市场结论|涨跌预测/.test(labels));
});

test('property 恰好 3 个候选，每个均有匹配、成本与核查字段，且无排序分值', function () {
  const names = ReportDrafts.getFieldNames('property');
  for (let index = 1; index <= 3; index += 1) {
    ['Name', 'Match', 'Cost', 'Check'].forEach(function (suffix) {
      assert.ok(names.includes('property' + index + suffix), '缺少楼盘字段 property' + index + suffix);
    });
  }
  assert.ok(!names.includes('property4Name'));
  assert.equal(ReportDrafts.getTypeConfig('property').groups.length, 3);
  const html = ReportDrafts.renderReportHTML(ReportDrafts.createEmptyDraft('property'));
  assert.ok(html.includes('候选 1'));
  assert.ok(html.includes('候选 2'));
  assert.ok(html.includes('候选 3'));
  assert.ok(!html.includes('候选 4'));
});

test('showing 复用安全、健康、整洁、温暖、美观、惬意六维，仅文本观察', function () {
  const config = ReportDrafts.getTypeConfig('showing');
  const dimensions = config.groups.find(function (group) {
    return group.id === 'sixDimensions';
  });
  assert.ok(dimensions);
  assert.deepEqual(dimensions.fields.map(function (field) {
    return field.label.split(' · ')[0];
  }), ['安全', '健康', '整洁', '温暖', '美观', '惬意']);
  dimensions.fields.forEach(function (field) {
    assert.equal(field.kind, 'textarea');
    assert.ok(!/score|rating/i.test(field.name));
  });
  const names = ReportDrafts.getFieldNames('showing');
  assert.ok(!names.some(function (name) { return /score|rank|rating/i.test(name); }));
});

test('用户输入在模型中保留原文，在 HTML 中转义且不生成可执行标记或链接', function () {
  const payload = '<img src=x onerror="alert(1)"><script>window.__xss=1<\/script>"\'><a href="javascript:alert(1)">点击</a>';
  const draft = ReportDrafts.createEmptyDraft('generic', {
    clientName: payload,
    city: '<svg/onload=alert(2)>',
    facts: '第一行\n<script>alert(3)<\/script>\n第三行',
    sources: 'https://example.test/?a=1&b=2',
    nextActions: '"><iframe srcdoc="<script>alert(4)<\/script>">'
  });
  const html = ReportDrafts.renderReportHTML(draft);

  assert.equal(draft.data.clientName, payload, '模型不得破坏用户原文');
  assert.ok(!html.includes(payload), '危险原文不得直接进入 HTML');
  assert.ok(!/<script>alert\(/i.test(html));
  assert.ok(!/<img src=x/i.test(html));
  assert.ok(!/<svg\/onload/i.test(html));
  assert.ok(!/<iframe/i.test(html));
  assert.ok(!/href=["']javascript:/i.test(html));
  assert.ok(!/src=["']x/i.test(html));
  assert.ok(html.includes('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('&lt;svg/onload=alert(2)&gt;'));
  assert.ok(html.includes('https://example.test/?a=1&amp;b=2'));
  assert.ok(!/<a\b/i.test(html), '来源文本不应自动链接化');
  assert.ok(html.includes('第一行<br>'));

  const escaped = ReportDrafts.escapeHTML('&<>\'\"');
  assert.equal(escaped, '&amp;&lt;&gt;&#39;&quot;');
  assert.equal(ReportDrafts.escapeHTML(null), '');

  // 在独立上下文确认转义结果只是字符串，不会因 UMD 执行产生页面副作用。
  const windowStub = {};
  const context = vm.createContext({
    window: windowStub,
    globalThis: windowStub,
    module: { exports: {} },
    exports: {},
    console: console,
    URLSearchParams: URLSearchParams,
    Date: Date,
    Math: Math,
    JSON: JSON,
    Object: Object,
    Array: Array,
    String: String,
    Number: Number,
    Boolean: Boolean,
    RegExp: RegExp,
    Error: Error
  });
  vm.runInContext('var parsed = ' + JSON.stringify(html) + ';', context);
  assert.equal(windowStub.__xss, undefined);
});

test('草稿保存、列表、读取、更新与刷新后恢复均使用报告 ID', function () {
  const { store, storage, clock } = makeStore();
  const saved = store.create('district', {
    clientName: '陈先生',
    city: '杭州',
    districtA: 'A 板块',
    commuteA: '早高峰实测待补充'
  });

  assert.equal(saved.id, 'rpt_test_001');
  assert.equal(saved.version, 1);
  assert.equal(saved.status, 'local_draft');
  assert.equal(saved.formalPublished, false);
  assert.equal(saved.createdAt, clock.now());
  assert.equal(saved.updatedAt, clock.now());
  assert.equal(store.get(saved.id).data.clientName, '陈先生');
  assert.equal(store.list().length, 1);
  assert.equal(store.list()[0].data.districtB, '');
  assert.ok(storage.getItem(store.keyFor(saved.id)).includes('陈先生'));

  clock.tick(5000);
  const updated = store.update(saved.id, { facts: '已核对现场门牌', city: '宁波市' });
  assert.equal(updated.id, saved.id);
  assert.equal(updated.createdAt, saved.createdAt);
  assert.equal(updated.updatedAt, saved.updatedAt + 5000);
  assert.equal(updated.data.clientName, '陈先生', '更新不应丢失其他字段');
  assert.equal(updated.data.districtA, 'A 板块');
  assert.equal(updated.data.facts, '已核对现场门牌');
  assert.equal(updated.data.city, '宁波市');

  // 模拟刷新：同一底层存储创建全新 store，不保留任何内存缓存。
  const restored = ReportDrafts.createDraftStore(storage, { now: clock.now });
  assert.equal(restored.list().length, 1);
  assert.deepEqual(restored.get(saved.id).data, updated.data);
  assert.equal(restored.get(saved.id).type, 'district');
  assert.equal(restored.get(saved.id).formalPublished, false);
});

test('多草稿按更新时间排序，删除只影响指定 ID，索引同步清理', function () {
  const { store, clock } = makeStore();
  const first = store.create('generic', { clientName: '第一份' });
  clock.tick(2000);
  const second = store.create('showing', { clientName: '第二份' });
  clock.tick(2000);
  const third = store.create('property', { clientName: '第三份' });

  assert.deepEqual(store.list().map(function (item) { return item.id; }), [third.id, second.id, first.id]);
  clock.tick(2000);
  store.update(second.id, { facts: '后更新' });
  assert.deepEqual(store.list().map(function (item) { return item.id; }), [second.id, third.id, first.id]);

  assert.equal(store.remove(second.id), true);
  assert.equal(store.get(second.id), null);
  assert.deepEqual(store.list().map(function (item) { return item.id; }), [third.id, first.id]);
  assert.deepEqual(store.listIds(), [third.id, first.id]);
  assert.equal(store.remove(second.id), true, '重复删除保持幂等');
  assert.equal(store.remove('../bad/id'), false);
  assert.throws(function () {
    store.update(second.id, { facts: '不存在' });
  }, function (error) { return error.code === 'DRAFT_NOT_FOUND'; });
});

test('损坏索引或单条坏记录不会清空其他有效草稿', function () {
  const first = memoryStorage();
  const setup = ReportDrafts.createDraftStore(first, { createId: () => 'rpt_valid' });
  const valid = setup.create('generic', { clientName: '有效草稿' });
  const raw = first.dump();
  raw[ReportDrafts.INDEX_KEY] = JSON.stringify([valid.id, 'rpt_broken', 'bad/id', valid.id]);
  raw[ReportDrafts.STORAGE_PREFIX + 'rpt_broken'] = '{not-json';
  const storage = memoryStorage(raw);
  const store = ReportDrafts.createDraftStore(storage);

  const list = store.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, valid.id);
  assert.equal(store.get('rpt_broken'), null);
  assert.equal(store.get('bad/id'), null);
  assert.ok(store.getReadErrors().length >= 1);

  const corruptIndexStorage = memoryStorage({ [ReportDrafts.INDEX_KEY]: '{bad-json' });
  const corruptIndexStore = ReportDrafts.createDraftStore(corruptIndexStorage);
  assert.deepEqual(corruptIndexStore.list(), []);
  assert.throws(function () {
    store.save({ id: '../escape', data: {} });
  }, function (error) { return error.code === 'INVALID_DRAFT_ID'; });
});

test('存储不可用或写入失败会明确报错，不伪装保存成功', function () {
  assert.throws(function () { ReportDrafts.createDraftStore(null); });
  const storage = memoryStorage();
  const store = ReportDrafts.createDraftStore(storage);
  const saved = store.create('generic', { facts: '保留内容' });
  const originalSet = storage.setItem;
  storage.setItem = function () { throw new Error('QuotaExceededError'); };
  assert.throws(function () {
    store.update(saved.id, { facts: '新内容' });
  }, /QuotaExceededError/);
  storage.setItem = originalSet;
  assert.equal(store.get(saved.id).data.facts, '保留内容');
});

test('正式发布与正式导出始终禁用，草稿 HTML 的 formal/publish 参数不能绕过', function () {
  assert.equal(ReportDrafts.FORMAL_PUBLISH_ENABLED, false);
  const denied = ReportDrafts.publishDraft({ id: 'rpt_test_001' });
  assert.deepEqual(denied, {
    ok: false,
    enabled: false,
    code: 'FORMAL_PUBLISH_DISABLED',
    message: denied.message
  });
  assert.equal(ReportDrafts.exportFormalReport().ok, false);
  ['formal', 'publish'].forEach(function (key) {
    assert.throws(function () {
      ReportDrafts.renderReportHTML(ReportDrafts.createEmptyDraft('generic'), { [key]: true });
    }, function (error) { return error.code === 'FORMAL_PUBLISH_DISABLED'; });
  });
  assert.throws(function () {
    ReportDrafts.renderReportHTML(ReportDrafts.createEmptyDraft('generic'), { mode: 'formal' });
  }, /正式发布/);
  assert.ok(ReportDrafts.renderReportHTML(ReportDrafts.createEmptyDraft('generic'), {
    unsavedChanges: true
  }).includes('含未保存修改'));
  const draft = ReportDrafts.normalizeDraft({ formalPublished: true, status: 'published' });
  assert.equal(draft.formalPublished, false);
  assert.equal(draft.status, 'local_draft');
});

test('页面与资源满足 CSP 无外部依赖、移动响应式、打印水印和关键控件约束', function () {
  const root = path.resolve(__dirname, '..');
  const htmlPath = path.join(root, 'reports', 'index.html');
  const jsPath = path.join(root, 'assets', 'report-drafts.js');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const js = fs.readFileSync(jsPath, 'utf8');

  assert.match(html, /<meta http-equiv="Content-Security-Policy"[^>]+default-src 'none'/);
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /script-src 'self'/);
  assert.doesNotMatch(html, /<script[^>]*>[\s\S]*?\S[\s\S]*?<\/script>/i, '不应存在内联脚本');
  assert.doesNotMatch(html, /<(?:script|img|link|iframe|audio|video|source)\b[^>]*(?:src|href)=["'](?:https?:)?\/\//i);
  assert.doesNotMatch(html, /@import|url\(\s*["']?https?:/i);
  assert.match(html, /name="viewport"[^>]+width=device-width/);
  assert.match(html, /@media \(max-width: 680px\)/);
  assert.match(html, /@media print/);
  assert.match(html, /\.report-watermark/);
  assert.match(html, /内部草稿/);
  assert.match(html, /id="new-draft"/);
  assert.match(html, /id="save-draft"/);
  assert.match(html, /id="delete-draft"/);
  assert.match(html, /id="print-draft"/);
  assert.match(html, /id="print-draft-preview"/);
  assert.match(html, /id="report-type"/);
  assert.match(html, /value="district"/);
  assert.match(html, /value="property"/);
  assert.match(html, /value="showing"/);
  assert.match(html, /value="generic"/);

  const htmlIds = Array.from(html.matchAll(/\bid="([^"]+)"/g), function (match) { return match[1]; });
  assert.equal(new Set(htmlIds).size, htmlIds.length, 'HTML 元素 ID 不得重复');
  const referencedIds = Array.from(js.matchAll(/getElementById\('([^']+)'\)/g), function (match) { return match[1]; });
  referencedIds.forEach(function (id) {
    assert.ok(htmlIds.includes(id), '脚本引用了不存在的元素 #' + id);
  });
  assert.ok(js.includes('elements.printPreviewButton.addEventListener'));
  assert.ok(js.includes('elements.previewButton.addEventListener'));
  assert.ok(js.includes("doc.createElement('textarea')"));
  assert.ok(js.includes('input.value = current.data[item.name]'));
  assert.ok(!/fetch\s*\(|XMLHttpRequest|navigator\.sendBeacon|WebSocket|window\.open/.test(js));
  assert.ok(!/localStorage\.clear\s*\(/.test(js), '不得提供清空全部存储的操作');
});

test('显式场景类型不会静默恢复其他类型的草稿', function () {
  const js = fs.readFileSync(path.resolve(__dirname, '..', 'assets', 'report-drafts.js'), 'utf8');
  const start = js.indexOf("if (explicitType && current.type !== requestedType) {");
  assert.ok(start > 0, '缺少显式类型隔离分支');
  const branch = js.slice(start, js.indexOf('\n      }', start) + 8);
  assert.match(branch, /store\.list\(\)\.find/);
  assert.match(branch, /draft\.type === requestedType/);
  assert.match(branch, /createEmptyDraft\(requestedType\)/);
  assert.doesNotMatch(branch, /current = active;/);
});

test('UMD 可在独立 CommonJS 上下文加载并导出 Node 测试接口', function () {
  const source = fs.readFileSync(path.resolve(__dirname, '..', 'assets', 'report-drafts.js'), 'utf8');
  const moduleObject = { exports: {} };
  const context = vm.createContext({
    module: moduleObject,
    exports: moduleObject.exports,
    globalThis: {},
    URLSearchParams,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    console
  });
  vm.runInContext(source, context, { filename: 'report-drafts.js' });
  assert.equal(typeof moduleObject.exports.createDraftStore, 'function');
  assert.equal(typeof moduleObject.exports.renderReportHTML, 'function');
  assert.equal(moduleObject.exports.parseReportType('?type=showing'), 'showing');
});

(async function run() {
  for (const item of tests) {
    try {
      await item.fn();
      passed += 1;
      console.log('PASS ' + item.name);
    } catch (error) {
      console.error('\nFAIL ' + item.name);
      console.error(error && error.stack ? error.stack : error);
      process.exitCode = 1;
      break;
    }
  }

  if (process.exitCode) {
    console.error('\n结果：' + passed + ' 项通过，1 项失败（共 ' + tests.length + ' 项）。');
  } else {
    console.log('\n结果：' + passed + '/' + tests.length + ' 项测试全部通过。');
  }
})();
