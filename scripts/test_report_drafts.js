#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const ReportDrafts = require('../assets/report-drafts.js');
require('../assets/report-demo-cases.js').forEach(function (item) {
  ReportDrafts.registerDemoCase(item);
});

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

test('报告类型恰好包含原有四类与家装三类，非法类型回退 generic', function () {
  assert.deepEqual(ReportDrafts.REPORT_TYPES.map(function (item) { return item.type; }), [
    'district', 'property', 'showing', 'decor_briefing', 'decor_hidden', 'decor_rectification', 'generic'
  ]);
  ['district', 'property', 'showing', 'decor_briefing', 'decor_hidden', 'decor_rectification', 'generic'].forEach(function (type) {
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
  ['district', 'property', 'showing', 'decor_briefing', 'decor_hidden', 'decor_rectification', 'generic'].forEach(function (type) {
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

test('decor_briefing 覆盖三方、图纸工艺、水电与设备点位、现状影像和变更待核记录', function () {
  const names = ReportDrafts.getFieldNames('decor_briefing');
  [
    'decorProjectName', 'briefingAt', 'briefingParticipants', 'drawingConfirmation',
    'processConfirmation', 'electricalPoints', 'equipmentPoints', 'existingCondition',
    'responsibilities', 'changeRecord'
  ].forEach(function (name) {
    assert.ok(names.includes(name), '缺少交底字段 ' + name);
  });
  const text = ReportDrafts.getTypeConfig('decor_briefing').groups
    .flatMap(function (group) { return group.fields; })
    .map(function (field) { return field.label + field.hint + field.placeholder; })
    .join('\n');
  assert.ok(!/自动判定|评分|合格结论|法律结论|工程结论/.test(text));
});

test('decor_hidden 覆盖隐蔽范围、影像、给水打压、排水、电路、防水与异议，不自动判合格', function () {
  const names = ReportDrafts.getFieldNames('decor_hidden');
  [
    'decorProjectName', 'inspectionAt', 'inspectionScope', 'concealmentEvidence',
    'waterPressureMaterial', 'waterPressureRecord', 'drainageRecord', 'circuitRecord',
    'waterproofRecord', 'installationObservation', 'deviationsAndRetest', 'siteParticipants'
  ].forEach(function (name) {
    assert.ok(names.includes(name), '缺少隐蔽检查字段 ' + name);
  });
  const text = ReportDrafts.getTypeConfig('decor_hidden').groups
    .flatMap(function (group) { return group.fields; })
    .map(function (field) { return field.label + field.hint + field.placeholder; })
    .join('\n');
  assert.ok(!/自动判定合格|自动生成验收结论|综合得分|合格分数/.test(text));
});

test('decor_rectification 覆盖问题清单、责任期限、整改证据、逐项复核与遗留分歧', function () {
  const names = ReportDrafts.getFieldNames('decor_rectification');
  [
    'decorProjectName', 'reviewAt', 'issueSource', 'issueList', 'responsibleParties',
    'rectificationEvidence', 'reinspectionRecords', 'remainingIssues',
    'manualClosureRecord', 'disputeAndFollowup'
  ].forEach(function (name) {
    assert.ok(names.includes(name), '缺少整改复核字段 ' + name);
  });
  const config = ReportDrafts.getTypeConfig('decor_rectification');
  assert.ok(/不自动|人工/.test(config.description + config.groups.map(function (group) {
    return group.description;
  }).join('')));
});

test('14 个虚构案例按 7 类各 2 个唯一 ID 对齐，全部字段完整且保留证据边界', function () {
  const cases = ReportDrafts.getDemoCases();
  assert.equal(cases.length, 14, '目标为 7 类 × 2 个，共 14 个案例');
  assert.equal(new Set(cases.map(function (item) { return item.id; })).size, 14, '案例 ID 不得重复');
  assert.deepEqual(cases.map(function (item) { return item.id; }), [
    'district-commute-life', 'district-night-access',
    'property-commute-layout', 'property-elder-check',
    'showing-rain-evening', 'showing-vacant-prehandover',
    'decor-briefing-kitchen', 'decor-briefing-bath',
    'decor-hidden-pressure', 'decor-hidden-electrical-waterproof',
    'decor-rectification-finish', 'decor-rectification-equipment-drain',
    'generic-stage-handoff', 'generic-followup'
  ]);

  const entries = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'data', 'entries.json'), 'utf8'));
  const entryIds = new Set(entries.map(function (entry) { return entry.id; }));
  const expectedEntries = {
    decor_briefing: ['JZ-D4-001', 'JZ-P2-001', 'JZ-M3-003'],
    decor_hidden: ['JZ-STD-HYD-001', 'JZ-STD-ACC-015', 'JZ-M3-003'],
    decor_rectification: ['JZ-STD-ACC-009', 'JZ-M3-003', 'JZ-STD-ACC-015']
  };

  ReportDrafts.REPORT_TYPES.forEach(function (typeConfig) {
    const type = typeConfig.type;
    const ofType = ReportDrafts.getDemoCases(type);
    assert.equal(ofType.length, 2, type + ' 必须恰好有 2 个案例');
    assert.equal(ReportDrafts.DEMO_DRAFTS[type].type, type);
    assert.equal(ReportDrafts.getDemoDraft(type).type, type);

    ofType.forEach(function (item) {
      assert.ok(item.title.length >= 4, item.id + ' 缺少案例标题');
      assert.ok(item.summary.length >= 10, item.id + ' 缺少案例简介');
      const demo = item.draft;
      assert.equal(demo.type, type);
      assert.equal(demo.isDemo, true);
      assert.equal(demo.status, 'local_draft');
      assert.equal(demo.formalPublished, false);
      assert.equal(demo.id, null, '演示载入前不得占用正式草稿 ID');
      assert.ok(demo.data.clientName.includes('演示（虚构）'), item.id + ' 客户必须明确虚构');
      assert.ok(demo.data.city.includes('虚构'), item.id + ' 城市必须明确虚构');
      if (type.startsWith('decor_')) {
        assert.ok(demo.data.decorProjectName.includes('演示（虚构）'), item.id + ' 项目必须明确虚构');
      }
      assert.ok(demo.data.sources.includes('知识依据不等于现场验收证据') ||
        demo.data.sources.includes('未提供可核验的知识索引'), item.id + ' 必须说明来源边界');
      assert.ok(demo.data.risks.includes('非真实现场') || demo.data.facts.includes('非真实现场') ||
        demo.data.risks.includes('虚构') || demo.data.facts.includes('虚构'), item.id + ' 必须标明虚构');
      ReportDrafts.getFieldNames(type).forEach(function (name) {
        assert.equal(typeof demo.data[name], 'string');
        assert.ok(demo.data[name].trim().length >= 4, item.id + '.' + name + ' 演示内容不能为空或过于空泛');
        assert.ok(!/^待补充$|^待核验$/.test(demo.data[name].trim()), item.id + '.' + name + ' 不得只放占位符');
      });

      const citedIds = demo.data.sources.match(/JZ-[A-Z0-9-]+/g) || [];
      citedIds.forEach(function (id) {
        assert.ok(entryIds.has(id), item.id + ' 引用了不存在的真实词条 ID：' + id);
      });
      const isLegacyFirstCase = item.id === 'decor-briefing-kitchen' ||
        item.id === 'decor-hidden-pressure' || item.id === 'decor-rectification-finish';
      if (isLegacyFirstCase) {
        expectedEntries[type].forEach(function (id) {
          assert.ok(demo.data.sources.includes(id), item.id + ' 应保留原有知识索引 ' + id);
        });
      }

      const model = ReportDrafts.buildReportViewModel(demo);
      assert.equal(model.isDemo, true);
      assert.ok(model.demoNotice.includes('演示样例·虚构项目·非真实现场·非验收结论'));
      assert.deepEqual(model.generatedConclusions, []);
      const html = ReportDrafts.renderReportHTML(demo);
      assert.ok(html.includes('演示样例·虚构项目·非真实现场·非验收结论'));
      assert.ok(html.includes('data-demo="true"'));
      assert.ok(!/综合得分|排名第|自动判定为合格|建议起诉|保证验收通过/.test(html), item.id + ' 不得生成排名、合格或法律结论');
    });
  });

  const specific = ReportDrafts.getDemoCase('district', 'district-night-access');
  assert.equal(specific.type, 'district');
  assert.ok(specific.draft.data.districtB.includes('白鹭'));
  assert.equal(ReportDrafts.getDemoCase('district', 'missing-case'), null);
  assert.ok(ReportDrafts.getDemoDraft('district', 'district-night-access').data.districtB.includes('白鹭'));
});

test('isDemo 仅接受布尔 true，normalize/save/update/list/viewModel/HTML 全链路保留', function () {
  const normalized = ReportDrafts.normalizeDraft({ type: 'decor_hidden', isDemo: true, data: { city: '演示（虚构）' } });
  assert.equal(normalized.isDemo, true);
  assert.equal(ReportDrafts.normalizeDraft({ isDemo: 'true' }).isDemo, false);
  assert.equal(ReportDrafts.normalizeDraft({ isDemo: false }).isDemo, false);

  const { store, clock } = makeStore();
  const saved = store.save(ReportDrafts.getDemoDraft('decor_briefing'));
  assert.equal(saved.isDemo, true);
  assert.equal(store.get(saved.id).isDemo, true);
  assert.equal(store.list()[0].isDemo, true);
  clock.tick(1000);
  const updated = store.update(saved.id, { city: '演示（虚构）城市·修改仍为样例' });
  assert.equal(updated.isDemo, true, '更新不得清除演示标记');
  assert.equal(store.save({ id: saved.id, type: saved.type, data: saved.data, isDemo: false }).isDemo, true, '不得通过保存抹除既有演示标记');

  const ordinary = store.create('generic', { clientName: '普通草稿' });
  assert.equal(ordinary.isDemo, false);
  assert.equal(ReportDrafts.buildReportViewModel(ordinary).isDemo, false);
  assert.ok(!ReportDrafts.renderReportHTML(ordinary).includes('data-demo="true"'));
});

test('parseDraftId 精确解析草稿参数并拒绝非法 ID', function () {
  assert.equal(ReportDrafts.parseDraftId('?draft=rpt_abc-123&type=generic'), 'rpt_abc-123');
  assert.equal(ReportDrafts.parseDraftId({ get(key) { return key === 'draft' ? 'rpt_demo_001' : null; } }), 'rpt_demo_001');
  assert.equal(ReportDrafts.parseDraftId('?draft=../escape'), null);
  assert.equal(ReportDrafts.parseDraftId('?draft=<script>'), null);
  assert.equal(ReportDrafts.parseDraftId('?type=decor_hidden'), null);
  assert.equal(ReportDrafts.parseDraftId(''), null);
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

// 外链闸门：canonical 只是给搜索引擎的声明，浏览器不会发起请求 → 唯一放行项。
// 其余 script/img/link/iframe/audio/video/source 的外链一律继续拦；
// rel 必须精确为 canonical 才放行，rel="stylesheet canonical" 这类多值写法照样拦。
const EXTERNAL_ASSET_RE = /<(?:script|img|link|iframe|audio|video|source)\b[^>]*(?:src|href)=["'](?:https?:)?\/\//i;
function assertNoExternalAssets(html, label) {
  const scanned = html.replace(/<link\b[^>]*\brel=["']canonical["'][^>]*>/gi, '');
  assert.doesNotMatch(scanned, EXTERNAL_ASSET_RE, label || '不得加载外部资源');
}

// Cloudflare Insights 需要放行 beacon 脚本与其上报端点。
// 四张报表页共用同一套规则，但期望集合按页给（index 的 script-src 是 'self'，样张是 'unsafe-inline'）。
const CSP_HOST_SCRIPT = 'https://static.cloudflareinsights.com';
const CSP_HOST_CONNECT = 'https://cloudflareinsights.com';
const REPORT_CSP_EXPECTED = {
  'reports/index.html': {
    'script-src': ["'self'", CSP_HOST_SCRIPT],
    'style-src': ["'unsafe-inline'", "'self'"],
    'connect-src': ["'self'", CSP_HOST_CONNECT]
  },
  'reports/sample-b3.html': {
    'script-src': ["'unsafe-inline'", CSP_HOST_SCRIPT],
    'connect-src': ["'self'", CSP_HOST_CONNECT]
  },
  'reports/sample-decor.html': {
    'script-src': ["'unsafe-inline'", CSP_HOST_SCRIPT],
    'connect-src': ["'self'", CSP_HOST_CONNECT]
  },
  'reports/sample-l2.html': {
    'script-src': ["'unsafe-inline'", CSP_HOST_SCRIPT],
    'connect-src': ["'self'", CSP_HOST_CONNECT]
  }
};

function cspContent(html, label) {
  const match = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  assert.ok(match, label + ' 缺少 meta CSP');
  return match[1];
}

function cspTokens(content, directive, label) {
  const match = content.match(new RegExp('(?:^|;)\\s*' + directive + '\\s+([^;]+)'));
  assert.ok(match, label + ' 缺少 ' + directive);
  return match[1].trim().split(/\s+/);
}

// 精确主机 + 反向断言：通配符、裸协议、后缀/前缀伪装一律不许
function assertCspPolicy(content, expected, label) {
  assert.match(content, /(?:^|;)\s*default-src\s+'none'/, label + " default-src 必须为 'none'");
  Object.keys(expected).forEach(function (directive) {
    const tokens = cspTokens(content, directive, label);
    assert.deepEqual(tokens.slice().sort(), expected[directive].slice().sort(),
      label + ' ' + directive + ' 放行集合不符：' + tokens.join(' '));
    tokens.forEach(function (token) {
      assert.ok(token !== '*', label + ' ' + directive + ' 不得含通配符');
      assert.doesNotMatch(token, /^(?:https?|wss?|data|blob):$/i, label + ' ' + directive + ' 不得放行裸协议 ' + token);
      ['cloudflareinsights.com', 'static.cloudflareinsights.com'].forEach(function (host) {
        const disguise = new RegExp('^https://(?:[^/]+\\.)?' + host.replace(/\./g, '\\.') + '[.:-]', 'i');
        assert.ok(!disguise.test(token), label + ' ' + directive + ' 不得使用 ' + host + ' 的后缀伪装 ' + token);
      });
    });
  });
}

function assertReportCsp(html, pagePath) {
  const expected = REPORT_CSP_EXPECTED[pagePath];
  assert.ok(expected, '未登记 CSP 期望：' + pagePath);
  assertCspPolicy(cspContent(html, pagePath), expected, pagePath);
}

test('页面与资源满足 CSP 无外部依赖、移动响应式、打印水印和关键控件约束', function () {
  const root = path.resolve(__dirname, '..');
  const htmlPath = path.join(root, 'reports', 'index.html');
  const jsPath = path.join(root, 'assets', 'report-drafts.js');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const js = fs.readFileSync(jsPath, 'utf8');

  // 四页（index + 三张样张）各跑一遍，期望集合按页给
  Object.keys(REPORT_CSP_EXPECTED).forEach(function (pagePath) {
    const pageHtml = pagePath === 'reports/index.html' ? html : fs.readFileSync(path.join(root, pagePath), 'utf8');
    assertReportCsp(pageHtml, pagePath);
  });

  // 反向自测：通配、裸协议、后缀伪装必须被同一套断言拦下，防止闸门被写松
  const baseCsp = cspContent(html, 'reports/index.html');
  const expectedIndex = REPORT_CSP_EXPECTED['reports/index.html'];
  [
    ["script-src 通配符", baseCsp.replace("script-src 'self' " + CSP_HOST_SCRIPT, "script-src 'self' *")],
    ["connect-src 裸协议", baseCsp.replace("connect-src 'self' " + CSP_HOST_CONNECT, 'connect-src https:')],
    ["script-src 后缀伪装", baseCsp.replace(CSP_HOST_SCRIPT, CSP_HOST_SCRIPT + '.evil.test')],
    ["connect-src 前缀伪装", baseCsp.replace(CSP_HOST_CONNECT, 'https://evil-cloudflareinsights.com')]
  ].forEach(function (fixture) {
    assert.throws(function () {
      assertCspPolicy(fixture[1], expectedIndex, fixture[0]);
    }, assert.AssertionError, fixture[0] + ' 必须被 CSP 断言拦下');
  });
  const scriptTags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.ok(scriptTags.length > 0);
  scriptTags.forEach(function (match) {
    assert.equal(match[2].trim(), '', '不应存在内联脚本：' + match[1]);
  });
  assertNoExternalAssets(html, '报告页不得加载外部资源（canonical 声明除外）');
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
  ['decor_briefing', 'decor_hidden', 'decor_rectification'].forEach(function (type) {
    assert.match(html, new RegExp('value="' + type + '"'));
  });
  assert.match(html, /value="generic"/);
  assert.match(html, /id="load-demo-draft"/);
  assert.match(html, /id="demo-preview-notice"/);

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

test('外链闸门只放行 canonical：绝对 canonical 通过，外域样式/脚本仍必须失败', function () {
  // ① 绝对 canonical 能通过（双引号 / 单引号 / 协议相对三种常见写法）
  assertNoExternalAssets('<link rel="canonical" href="https://fengsheng.tech/reports/">', '绝对 canonical 不应被当成外部资源');
  assertNoExternalAssets("<link rel='canonical' href='https://fengsheng.tech/reports/'>", '单引号 canonical 应放行');
  assertNoExternalAssets('<link rel="canonical" href="//fengsheng.tech/reports/">', '协议相对 canonical 应放行');
  assertNoExternalAssets('<link rel="stylesheet" href="/assets/report-drafts.css">', '站内相对资源应放行');

  // ② 闸门没松：外域 stylesheet / script / img / iframe 仍必须失败
  [
    ['外域 stylesheet', '<link rel="stylesheet" href="https://cdn.example.com/a.css">'],
    ['外域 stylesheet（协议相对）', '<link rel="stylesheet" href="//cdn.example.com/a.css">'],
    ['外域 script', '<script src="https://cdn.example.com/a.js"></script>'],
    ['外域 script（协议相对）', '<script src="//cdn.example.com/a.js"></script>'],
    ['外域 img', '<img src="https://cdn.example.com/a.png">'],
    ['外域 iframe', '<iframe src="https://cdn.example.com/a.html"></iframe>'],
    ['多值 rel 不得借 canonical 放行', '<link rel="stylesheet canonical" href="https://cdn.example.com/a.css">']
  ].forEach(function (item) {
    assert.throws(function () {
      assertNoExternalAssets(item[1], item[0]);
    }, assert.AssertionError, item[0] + ' 必须被拦下');
  });

  // canonical 与外部脚本同时出现时，仍要拦住脚本（放行只针对 canonical 本身）
  assert.throws(function () {
    assertNoExternalAssets('<link rel="canonical" href="https://fengsheng.tech/reports/"><script src="https://cdn.example.com/a.js"></script>');
  }, assert.AssertionError, '不能因为存在 canonical 就整体放行');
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

function reportDomOptions(url, storage) {
  return {
    url: url || 'https://example.test/reports/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    beforeParse(window) {
      if (storage) {
        Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
      }
      window.scrollTo = function () {};
      window.HTMLElement.prototype.scrollIntoView = function () {};
      window.print = function () {};
    }
  };
}

function bootReportDom(url, storage) {
  const dom = new JSDOM(fs.readFileSync(path.resolve(__dirname, '..', 'reports', 'index.html'), 'utf8')
    .replace(/<script src="\.\.\/assets\/report-drafts\.js" defer><\/script>/, '')
    .replace(/<script src="\.\.\/assets\/report-demo-cases\.js" defer><\/script>/, ''), reportDomOptions(url, storage));
  dom.window.eval(fs.readFileSync(path.resolve(__dirname, '..', 'assets', 'report-drafts.js'), 'utf8'));
  dom.window.eval(fs.readFileSync(path.resolve(__dirname, '..', 'assets', 'report-demo-cases.js'), 'utf8'));
  if (dom.window.document.readyState === 'loading') {
    dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
  }
  return dom;
}

test('方案 A：分组导航跟随真实报告类型重建，主操作位于字段之前', async function () {
  const storage = memoryStorage();
  const dom = bootReportDom('https://example.test/reports/?type=generic', storage);
  const doc = dom.window.document;
  await new Promise(function (resolve) { dom.window.setTimeout(resolve, 20); });

  const nav = doc.getElementById('section-nav-links');
  const formGroups = doc.getElementById('form-groups');
  const actions = doc.getElementById('composer-actions');
  assert.ok(nav, '缺少报告分组导航');
  assert.ok(actions, '缺少顶部编辑操作区');
  assert.ok(formGroups.compareDocumentPosition(actions) & dom.window.Node.DOCUMENT_POSITION_PRECEDING,
    '保存、预览和打印必须位于字段之前，进入表单后立即可见');
  ['save-draft', 'preview-draft', 'print-draft'].forEach(function (id) {
    assert.ok(actions.contains(doc.getElementById(id)), id + ' 必须位于顶部操作区');
  });

  function expectedSectionIds(type) {
    return ReportDrafts.getFormGroups(type).map(function (group) { return 'form-' + group.id; });
  }
  function actualSectionIds() {
    return Array.from(nav.querySelectorAll('a[href^="#form-"]')).map(function (link) {
      return link.getAttribute('href').slice(1);
    });
  }

  assert.deepEqual(actualSectionIds(), expectedSectionIds('generic'));
  actualSectionIds().forEach(function (id) {
    assert.ok(doc.getElementById(id), '分组导航目标不存在：' + id);
  });

  const typeSelect = doc.getElementById('report-type');
  typeSelect.value = 'decor_hidden';
  typeSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.deepEqual(actualSectionIds(), expectedSectionIds('decor_hidden'), '切换报告类型后必须重建分组导航');
  actualSectionIds().forEach(function (id) {
    assert.ok(doc.getElementById(id), '切换类型后的导航目标不存在：' + id);
  });
  assert.equal(doc.getElementById('field-waterPressureRecord').value, '');
  assert.equal(storage.size(), 0, '切换类型和渲染导航不得自动保存草稿');

  const scrollPadding = doc.documentElement.style.scrollPaddingTop;
  assert.ok(scrollPadding, '需要在文档根节点设置锚点滚动留白');
  const paddingValue = Number.parseFloat(scrollPadding);
  assert.ok(Number.isFinite(paddingValue) && paddingValue >= 80,
    '锚点留白必须覆盖移动端两行操作区，实际为 ' + scrollPadding);
  dom.window.close();
});

test('移动端草稿管理按钮展开/收起草稿列表，选择草稿后自动收起', async function () {
  const first = {
    id: 'rpt_mobile_nav', type: 'generic', isDemo: false,
    data: { clientName: '移动端草稿', city: '' }
  };
  const storage = memoryStorage({
    [ReportDrafts.STORAGE_PREFIX + first.id]: JSON.stringify(first),
    [ReportDrafts.INDEX_KEY]: JSON.stringify([first.id])
  });
  const dom = bootReportDom('https://example.test/reports/?type=generic', storage);
  const doc = dom.window.document;
  await new Promise(function (resolve) { dom.window.setTimeout(resolve, 20); });

  const toggle = doc.getElementById('draft-manager-toggle');
  const manager = doc.getElementById('draft-manager');
  assert.ok(toggle, '缺少移动端草稿管理开关');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(toggle.getAttribute('aria-controls'), 'draft-manager-body');
  assert.ok(manager.classList.contains('is-collapsed'), '移动端默认应收起草稿列表');

  toggle.click();
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.ok(manager.classList.contains('is-open'), '点击后应展开草稿列表');
  assert.ok(!manager.classList.contains('is-collapsed'));

  doc.querySelector('[data-open-id="' + first.id + '"]').click();
  assert.equal(doc.getElementById('field-clientName').value, '移动端草稿');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false', '选择草稿后应收起管理区，回到编辑');
  assert.ok(manager.classList.contains('is-collapsed'));
  dom.window.close();
});

test('报告脚本被经典脚本与阶段模块重复加载时，控件只初始化一次', async function () {
  const storage = memoryStorage();
  const dom = bootReportDom('https://example.test/reports/?type=generic', storage);
  const doc = dom.window.document;
  await new Promise(function (resolve) { dom.window.setTimeout(resolve, 20); });

  // decor-stage-report-entry.mjs 会再次 import 同一 UMD 资源；重复执行不得再绑定一套监听。
  dom.window.eval(fs.readFileSync(path.resolve(__dirname, '..', 'assets', 'report-drafts.js'), 'utf8'));
  const toggle = doc.getElementById('draft-manager-toggle');
  toggle.click();
  assert.equal(toggle.getAttribute('aria-expanded'), 'true', '重复初始化会让开关被两个监听器一开一关');
  assert.ok(doc.getElementById('draft-manager').classList.contains('is-open'));

  const nav = doc.getElementById('section-nav-links');
  const firstLink = nav.querySelector('a');
  firstLink.click();
  assert.equal(nav.querySelectorAll('a').length, ReportDrafts.getFormGroups('generic').length,
    '重复初始化不得叠加分组导航');
  dom.window.close();
});

test('demo=1 只显示样例预览和载入按钮，不自动写存储；点击后才保存并进入编辑', async function () {
  const storage = memoryStorage();
  const dom = bootReportDom('https://example.test/reports/?type=decor_hidden&demo=1', storage);
  const doc = dom.window.document;
  await new Promise(function (resolve) { dom.window.setTimeout(resolve, 20); });

  assert.equal(doc.getElementById('preview-view').hidden, false);
  assert.equal(doc.getElementById('editor-view').hidden, true);
  assert.equal(doc.getElementById('draft-manager').hidden, true, '演示落地页应隐藏草稿管理，避免提前切换或新建');
  assert.equal(doc.getElementById('load-demo-draft').hidden, false);
  assert.ok(doc.getElementById('report-preview').innerHTML.includes('演示样例·虚构项目·非真实现场·非验收结论'));
  assert.equal(storage.size(), 0, '样例预览不得自动保存草稿、索引或 active');
  assert.equal(doc.querySelector('[data-field="waterPressureRecord"] .report-value').textContent.length > 10, true);
  dom.window.dispatchEvent(new dom.window.Event('beforeprint'));
  assert.equal(doc.getElementById('draft-manager').hidden, true, '打印前重渲染也必须保持演示落地页隔离');
  assert.equal(doc.getElementById('load-demo-draft').hidden, false);

  doc.getElementById('load-demo-draft').click();
  await new Promise(function (resolve) { dom.window.setTimeout(resolve, 20); });
  assert.equal(storage.size(), 3, '点击后应写入草稿记录、索引与 active 编号；此前不得写入');
  const keys = Object.keys(storage.dump());
  const recordKey = keys.find(function (key) { return key.startsWith(ReportDrafts.STORAGE_PREFIX); });
  assert.ok(recordKey, '未保存演示草稿记录');
  const saved = JSON.parse(storage.getItem(recordKey));
  assert.equal(saved.type, 'decor_hidden');
  assert.equal(saved.isDemo, true);
  assert.equal(doc.getElementById('editor-view').hidden, false);
  assert.equal(doc.getElementById('field-city').value, saved.data.city);
  assert.equal(doc.getElementById('field-waterPressureRecord').value, saved.data.waterPressureRecord);
  assert.ok(doc.getElementById('demo-preview-notice').textContent.includes('演示草稿'));
  assert.ok(doc.getElementById('active-meta').textContent.includes('演示草稿'), '载入保存后的当前草稿元信息仍须标记演示');
  assert.ok(doc.querySelector('#draft-list .draft-demo-badge'), '草稿列表必须明确标记演示');

  const cityInput = doc.getElementById('field-city');
  cityInput.value = '演示（虚构）城市·编辑后仍为样例';
  cityInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  doc.getElementById('save-draft').click();
  const edited = JSON.parse(storage.getItem(recordKey));
  assert.equal(edited.isDemo, true, '载入后的编辑保存不得丢失演示标记');
  assert.equal(edited.data.city, '演示（虚构）城市·编辑后仍为样例');
  doc.getElementById('preview-draft').click();
  assert.ok(doc.getElementById('report-preview').innerHTML.includes('演示样例·虚构项目·非真实现场·非验收结论'));
  dom.window.close();
});

test('案例库展示 7 类 14 个案例，选择和切换只预览，主动使用后才保存', async function () {
  const storage = memoryStorage();
  const dom = bootReportDom('https://example.test/reports/?type=district', storage);
  const doc = dom.window.document;
  await new Promise(function (resolve) { dom.window.setTimeout(resolve, 20); });

  assert.ok(doc.getElementById('open-demo-library'), '编辑页需要案例库入口');
  doc.getElementById('open-demo-library').click();
  assert.equal(doc.getElementById('demo-library').hidden, false);
  assert.equal(doc.querySelectorAll('[data-demo-case]').length, 14);
  ReportDrafts.REPORT_TYPES.forEach(function (config) {
    assert.equal(doc.querySelectorAll('[data-demo-type="' + config.type + '"]').length, 2,
      config.type + ' 案例库应恰好显示 2 张卡');
  });
  assert.equal(storage.size(), 0, '打开案例库不得写入草稿');

  const second = doc.querySelector('[data-demo-case="district-night-access"]');
  second.click();
  await new Promise(function (resolve) { dom.window.setTimeout(resolve, 20); });
  assert.equal(doc.getElementById('demo-library').hidden, true);
  assert.equal(doc.getElementById('preview-view').hidden, false);
  assert.ok(doc.getElementById('report-preview').textContent.includes('白鹭'));
  assert.equal(doc.getElementById('demo-case-title').textContent, '青榆 / 白鹭：夜间通行与现状限制核查');
  assert.equal(storage.size(), 0, '切换到指定案例预览不得保存');
  assert.equal(doc.getElementById('draft-manager').hidden, true);
  doc.getElementById('print-draft-preview').click();
  assert.ok(doc.getElementById('report-preview').innerHTML.includes('data-demo="true"'),
    '案例打印重渲染仍必须保留虚构演示横幅和水印');
  assert.ok(doc.getElementById('report-preview').textContent.includes('白鹭'),
    '打印重渲染不得从隐藏的空白编辑表单收集数据并覆盖案例');

  doc.getElementById('next-demo-case').click();
  assert.ok(doc.getElementById('report-preview').textContent.includes('云川'), '同类型下一个案例应可循环切换');
  doc.getElementById('previous-demo-case').click();
  assert.ok(doc.getElementById('report-preview').textContent.includes('白鹭'));

  doc.getElementById('load-demo-draft').click();
  await new Promise(function (resolve) { dom.window.setTimeout(resolve, 20); });
  assert.equal(storage.size(), 3, '只有使用案例才写入记录、索引和 active');
  assert.equal(doc.getElementById('editor-view').hidden, false);
  assert.equal(doc.getElementById('field-districtB').value.includes('白鹭'), true);
  assert.equal(doc.getElementById('field-city').value.includes('虚构'), true);
  dom.window.close();

  const direct = bootReportDom('https://example.test/reports/?type=property&demo=1&case=property-elder-check', memoryStorage());
  await new Promise(function (resolve) { direct.window.setTimeout(resolve, 20); });
  const directDoc = direct.window.document;
  assert.equal(directDoc.getElementById('preview-view').hidden, false);
  assert.ok(directDoc.getElementById('report-preview').innerHTML.includes('data-demo="true"'),
    '直达案例的首次预览必须带虚构演示标记');
  assert.equal(directDoc.getElementById('demo-case-switcher').hidden, false,
    '直达案例首次预览必须显示案例切换工具');
  assert.ok(directDoc.getElementById('report-preview').textContent.includes('暖阳里'));
  assert.equal(directDoc.getElementById('demo-case-title').textContent, '暖阳里 / 和光庭 / 安澜苑：长辈同住与核查进度');
  direct.window.close();

  const unknown = bootReportDom('https://example.test/reports/?type=district&demo=1&case=unknown', memoryStorage());
  await new Promise(function (resolve) { unknown.window.setTimeout(resolve, 20); });
  assert.ok(unknown.window.document.getElementById('report-preview').textContent.includes('云川'));
  unknown.window.close();
});

test('案例数据晚于主脚本执行但早于 DOMContentLoaded 时，直达 case 仍精确生效', async function () {
  const dom = new JSDOM(fs.readFileSync(path.resolve(__dirname, '..', 'reports', 'index.html'), 'utf8')
    .replace(/<script src="\.\.\/assets\/report-drafts\.js" defer><\/script>/, '')
    .replace(/<script src="\.\.\/assets\/report-demo-cases\.js" defer><\/script>/, ''),
  reportDomOptions('https://example.test/reports/?demo=1&type=decor_hidden&case=decor-hidden-electrical-waterproof', memoryStorage()));
  // 复现阶段模块先初始化、扩展案例数据后到达的竞态：先让应用完成初始化，再注册第二个案例。
  dom.window.eval(fs.readFileSync(path.resolve(__dirname, '..', 'assets', 'report-drafts.js'), 'utf8'));
  dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
  await new Promise(function (resolve) { dom.window.setTimeout(resolve, 20); });
  assert.equal(dom.window.document.getElementById('demo-case-title').textContent,
    '示例家园：给水打压与线管固定复查');
  dom.window.eval(fs.readFileSync(path.resolve(__dirname, '..', 'assets', 'report-demo-cases.js'), 'utf8'));
  await new Promise(function (resolve) { dom.window.setTimeout(resolve, 20); });
  assert.ok(dom.window.__reportDraftLocal, '扩展案例尚未注册时，初始化也不得因 current=null 中断');
  assert.equal(dom.window.document.getElementById('demo-case-title').textContent,
    '栖梧里：电气回路与防水资料补核');
  assert.ok(dom.window.document.getElementById('report-preview').textContent.includes('栖梧里'));
  dom.window.close();
});

test('案例数据先于主脚本执行时也会被消费，新类型 demo 不回落为空白草稿', async function () {
  const dom = new JSDOM(fs.readFileSync(path.resolve(__dirname, '..', 'reports', 'index.html'), 'utf8')
    .replace(/<script src="\.\.\/assets\/report-drafts\.js" defer><\/script>/, '')
    .replace(/<script src="\.\.\/assets\/report-demo-cases\.js" defer><\/script>/, ''),
  reportDomOptions('https://example.test/reports/?demo=1&type=generic&case=generic-followup', memoryStorage()));
  dom.window.eval(fs.readFileSync(path.resolve(__dirname, '..', 'assets', 'report-demo-cases.js'), 'utf8'));
  assert.equal(dom.window.ReportDrafts, undefined);
  dom.window.eval(fs.readFileSync(path.resolve(__dirname, '..', 'assets', 'report-drafts.js'), 'utf8'));
  dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
  await new Promise(function (resolve) { dom.window.setTimeout(resolve, 20); });
  assert.equal(dom.window.ReportDrafts.getDemoCases().length, 14);
  assert.equal(dom.window.document.getElementById('demo-case-title').textContent,
    '客户材料补充与二次沟通跟进');
  assert.ok(dom.window.document.getElementById('report-preview').innerHTML.includes('data-demo="true"'));
  dom.window.close();
});

test('?draft=<id> 优先于 active/type 精确打开草稿；非法或缺失 ID 不静默改成其他草稿', async function () {
  const first = {
    id: 'rpt_exact_first', type: 'generic', isDemo: false,
    data: { clientName: '第一份精确草稿', city: '演示城市' }
  };
  const second = {
    id: 'rpt_exact_second', type: 'decor_briefing', isDemo: true,
    data: { clientName: '第二份演示草稿', city: '演示（虚构）城市' }
  };
  const storage = memoryStorage({
    [ReportDrafts.STORAGE_PREFIX + first.id]: JSON.stringify(first),
    [ReportDrafts.STORAGE_PREFIX + second.id]: JSON.stringify(second),
    [ReportDrafts.INDEX_KEY]: JSON.stringify([first.id, second.id]),
    [ReportDrafts.ACTIVE_KEY]: first.id
  });
  const dom = bootReportDom('https://example.test/reports/?draft=' + second.id + '&type=generic', storage);
  await new Promise(function (resolve) { dom.window.setTimeout(resolve, 20); });
  assert.equal(dom.window.__reportDraftLocal.current.id, second.id);
  assert.equal(dom.window.__reportDraftLocal.current.isDemo, true);
  assert.equal(dom.window.document.getElementById('field-clientName').value, '第二份演示草稿');
  assert.equal(dom.window.document.getElementById('preview-view').hidden, true);
  dom.window.close();

  const missingDom = bootReportDom('https://example.test/reports/?draft=rpt_missing&type=generic', storage);
  await new Promise(function (resolve) { missingDom.window.setTimeout(resolve, 20); });
  assert.equal(missingDom.window.__reportDraftLocal.current.id, null);
  assert.notEqual(missingDom.window.__reportDraftLocal.current.id, first.id);
  assert.match(missingDom.window.document.getElementById('save-status').textContent, /不存在|无法读取/);
  missingDom.window.close();

  const invalidDom = bootReportDom('https://example.test/reports/?draft=../escape&type=generic', storage);
  await new Promise(function (resolve) { invalidDom.window.setTimeout(resolve, 20); });
  assert.equal(invalidDom.window.__reportDraftLocal.current.id, null, '非法 draft 参数也不得回退到 active 草稿');
  assert.equal(invalidDom.window.__reportDraftLocal.current.data.clientName, '');
  assert.match(invalidDom.window.document.getElementById('save-status').textContent, /不存在|无效|无法读取/);
  invalidDom.window.close();
});

test('知识底座 decor d4/d5/d6 同时提供专属演示与空白草稿入口，其他阶段维持 generic', async function () {
  const root = path.resolve(__dirname, '..');
  const scenes = JSON.parse(fs.readFileSync(path.join(root, 'data', 'knowledge-scenes.generated.json'), 'utf8'));
  const decor = scenes.lines.find(function (line) { return line.code === 'decor'; });
  const expected = {
    d4: { type: 'decor_briefing', demo: '/reports/?type=decor_briefing&demo=1' },
    d5: { type: 'decor_hidden', demo: '/reports/?type=decor_hidden&demo=1' },
    d6: { type: 'decor_rectification', demo: '/reports/?type=decor_rectification&demo=1' }
  };
  ['d1', 'd2', 'd3'].forEach(function (code) {
    const stage = decor.stages.find(function (item) { return item.code === code; });
    assert.deepEqual(stage.report_types, ['generic'], code + ' 不应被改为专属报告');
  });

  const knowledgeHtml = fs.readFileSync(path.join(root, 'knowledge', 'index.html'), 'utf8');
  assert.match(knowledgeHtml, /id="report-demo-links"/, '知识页需要专属演示入口容器');
  const js = fs.readFileSync(path.join(root, 'assets', 'knowledge-home.js'), 'utf8');
  assert.ok(js.includes('DECOR_STAGE_REPORTS'), '缺少 decor 阶段映射');
  assert.ok(js.includes('查看演示样例'));
  assert.ok(js.includes('新建空白草稿'));
  assert.ok(js.includes('非验收结论') || js.includes('不代表已验收'));

  const indexHtml = knowledgeHtml.replace(/<script src="\/assets\/knowledge-home\.js" defer><\/script>/, '')
    .replace(/<script data-truth-loader-inline="1">[\s\S]*?<\/script>/, '');
  const index = {
    lines: [{
      code: 'decor', name: '家装服务', mode: 'stages', domains: [],
      stages: decor.stages.map(function (stage) {
        const special = Object.prototype.hasOwnProperty.call(expected, stage.code);
        return { code: stage.code, name: stage.name, count: 1, featured: [], report_types: special ? [] : ['generic'] };
      })
    }],
    report_types: scenes.report_types
  };
  const fetch = async function (url) {
    if (String(url).includes('knowledge-scenes.generated.json')) {
      return { ok: true, json: async function () { return index; } };
    }
    throw new Error('unexpected fetch ' + url);
  };
  const dom = new JSDOM(indexHtml, {
    url: 'https://example.test/knowledge/?line=decor&stage=d4',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    beforeParse(window) { window.fetch = fetch; }
  });
  dom.window.eval(js);
  await new Promise(function (resolve) { dom.window.setTimeout(resolve, 40); });
  const doc = dom.window.document;

  Object.keys(expected).forEach(function (code) {
    const stage = decor.stages.find(function (item) { return item.code === code; });
    doc.querySelector('[data-stage="' + code + '"]').click();
    const links = Array.from(doc.querySelectorAll('#reportList a'));
    const demoLink = links.find(function (link) { return /查看演示样例/.test(link.textContent); });
    const blankLink = links.find(function (link) { return /新建空白草稿/.test(link.textContent); });
    assert.ok(demoLink, code + ' 缺少查看演示样例链接');
    assert.ok(blankLink, code + ' 缺少新建空白草稿链接');
    assert.equal(demoLink.getAttribute('href'), expected[code].demo);
    assert.ok(blankLink.getAttribute('href').startsWith('/reports/?type=' + expected[code].type));
    assert.ok(links.some(function (link) { return /通用交付记录/.test(link.textContent); }), code + ' 必须保留 generic 空白入口');
    assert.ok(!/已验收合格|验收合格保证|保证验收通过|验收结论[:：]\s*(?:合格|通过)/.test(doc.getElementById('reportList').textContent));
    assert.equal(stage.code, code);
  });

  doc.querySelector('[data-stage="d1"]').click();
  const d1Links = Array.from(doc.querySelectorAll('#reportList a'));
  assert.ok(d1Links.some(function (link) { return /通用交付记录/.test(link.textContent); }));
  assert.ok(!d1Links.some(function (link) { return /查看演示样例/.test(link.textContent); }));
  dom.window.close();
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
