import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

const SAMPLE_ID = 'RPT-LEASE-L2-20261216-001';
const JSON_PATH = resolve(root, 'data/v3/report-samples/rpt-lease-l2-20261216-001.json');
const PAGE_PATH = resolve(root, 'reports/sample-l2.html');
const PROFILE_PATH = resolve(root, 'academy/profile/index.html');
const WORKSPACE_PATH = resolve(root, 'workspace/index.html');
const ENTRIES_PATH = resolve(root, 'data/entries.json');
const DOMAINS_DIR = resolve(root, 'data/domains');

const report = JSON.parse(readFileSync(JSON_PATH, 'utf8'));
const pageHtml = readFileSync(PAGE_PATH, 'utf8');
const profileHtml = readFileSync(PROFILE_PATH, 'utf8');
const workspaceHtml = readFileSync(WORKSPACE_PATH, 'utf8');
const workerJs = readFileSync(resolve(root, '_worker.js'), 'utf8');

const PRE = ['RENT-018', 'RENT-009', 'RENT-162', 'RENT-082', 'P1-A4-017'];
const DURING = ['RENT-106', 'RENT-011', 'RENT-022', 'RENT-040', 'RENT-090', 'RENT-095', 'RENT-057'];
const POST = ['RENT-078', 'RENT-023', 'OWN-LND-016', 'OWN-LND-013', 'OWN-LND-014'];

function entryMap() {
  const map = {};
  JSON.parse(readFileSync(ENTRIES_PATH, 'utf8')).forEach((e) => { map[e.id] = e; });
  return map;
}
function shardMap() {
  const map = {};
  readdirSync(DOMAINS_DIR)
    .filter((f) => f.endsWith('.json') && !f.startsWith('_'))
    .forEach((f) => JSON.parse(readFileSync(resolve(DOMAINS_DIR, f), 'utf8')).forEach((e) => { map[e.id] = e; }));
  return map;
}
function allItemSlots() {
  const out = [];
  report.sections.forEach((s) => (s.items || []).forEach((i) => (i.field || []).forEach((f) => out.push(f))));
  return out;
}
function allDimSlots() {
  const out = [];
  report.sections.forEach((s) => (s.dimensions || []).forEach((d) => (d.field || []).forEach((f) => out.push(f))));
  return out;
}

test('17 条判断口径在 entries.json 与分片双命中，名称/authority/核验日逐字一致', () => {
  const entries = entryMap();
  const shards = shardMap();
  const all = [...PRE, ...DURING, ...POST];
  assert.equal(all.length, 17);
  assert.equal(new Set(all).size, 17);
  assert.deepEqual(report.evidence.map((e) => e.id), all, '证据顺序按段落');
  report.evidence.forEach((item) => {
    assert.ok(entries[item.id], `${item.id} 不在 entries.json`);
    assert.ok(shards[item.id], `${item.id} 不在 domains 分片`);
    assert.equal(entries[item.id].name, item.name, `${item.id} 名称必须与词条逐字一致`);
    assert.equal(shards[item.id].name, item.name, `${item.id} 分片名称必须一致`);
    assert.equal(entries[item.id].authority, item.authority, `${item.id} authority 必须取自库内`);
    assert.equal(entries[item.id].lastVerified, item.lastVerified, `${item.id} 核验日必须取自库内`);
    assert.equal(item.derived, item.authority === 'derived', `${item.id} derived 标记须与 authority 对齐`);
    assert.equal(item.source_url, `/entry/${item.id}`);
    assert.match(item.lastVerified, /^\d{4}-\d{2}-\d{2}$/);
  });
  // 租赁词条确实落在 租住 / 房东出租 两个分片，没有「租赁.json」可写
  const domains = new Set(report.evidence.map((e) => e.domain));
  assert.deepEqual([...domains].sort(), ['房东出租', '租住']);
});

test('结构：三段 5/7/6、六维齐全、3 项待补', () => {
  assert.equal(report.id, SAMPLE_ID);
  assert.equal(report.schema, 'fs.report.sample.v2');
  assert.equal(report.domain, 'TRANSACTION');
  assert.equal(report.position, 'LEASE');
  assert.equal(report.scene, 'l2');
  assert.equal(report.sceneName, '租赁带看');
  assert.match(report.meta.resolutionNote, /provisional/);

  const [pre, during, post] = report.sections;
  assert.deepEqual([pre.id, during.id, post.id], ['pre', 'during', 'post']);
  assert.deepEqual([pre.items.length, during.items.length, post.items.length], [5, 7, 6]);

  const dims = during.dimensions;
  assert.deepEqual(dims.map((d) => d.name), ['安全', '健康', '费用', '权属', '设施']);
  assert.deepEqual(post.dimensions.map((d) => d.name), ['合约']);
  assert.equal(pre.dimensions, undefined, '看房前不出六维');

  // 3 项待补：汇总表 3 条，且看房后段有 3 条显式「待补｜」条目
  assert.equal(report.pending.length, 3);
  assert.deepEqual(report.pending.map((p) => p.id), ['P-01', 'P-02', 'P-03']);
  const pendingItems = post.items.filter((i) => String(i.text).startsWith('待补｜'));
  assert.equal(pendingItems.length, 3);
  assert.match(pendingItems[0].text, /产权核验/);
  assert.match(pendingItems[1].text, /物业欠费/);
  assert.match(pendingItems[2].text, /燃气过户/);
  assert.ok(pendingItems[0].pendingReason, '产权核验待补必须写原因');
  assert.deepEqual(pendingItems[0].basis, []);
  assert.deepEqual(pendingItems[0].field, []);
  report.sections.forEach((s) => s.items.forEach((i) => {
    if (!i.basis.length && !i.field.length) assert.ok(i.pendingReason, '待补条目必须写原因');
  }));
  assert.match(report.conclusion, /三项待补/);
});

test('六维：按 spec 6 个凭证槽位、凭证只给槽位不填数值', () => {
  const dims = [...report.sections[1].dimensions, ...report.sections[2].dimensions];
  assert.equal(dims.length, 6);
  const used = new Set();
  dims.forEach((d) => {
    assert.equal(d.field.length, 1, `${d.name} 只保留 spec 的 1 个凭证槽位`);
    assert.ok(d.basis.length >= 1, `${d.name} 判断口径缺失`);
    assert.ok(d.observation, `${d.name} 缺现场观察`);
    assert.equal(d.basis_detail.length, d.basis.length, `${d.name} basis_detail 与 basis 必须等长`);
    assert.deepEqual(d.basis_detail.map((b) => b.id), d.basis, `${d.name} basis_detail 顺序须与 basis 一致`);
    d.basis_detail.forEach((b) => {
      const real = entryMap()[b.id];
      assert.equal(b.name, real.name);
      assert.equal(b.authority, real.authority);
      assert.equal(b.lastVerified, real.lastVerified);
      used.add(b.id);
    });
    d.field.forEach((f) => {
      assert.ok(['photo', 'reading', 'record'].includes(f.kind));
      assert.ok(f.ref, '槽位必须编号');
      assert.ok(['sample', 'pending'].includes(f.status), '槽位须标 sample / pending');
      assert.ok(f.note, '槽位必须写说明');
      assert.doesNotMatch(f.note, /\d+(\.\d+)?\s*(dB|m3|m³|lx|mg\/m3|mg\/m³|元|度|㎡)/,
        `凭证不得填数值：${f.ref}`);
    });
  });
  assert.equal(allDimSlots().length, 6, '六维凭证槽位合计 6 个（与 spec 一致，不扩槽）');
  assert.deepEqual(allDimSlots().map((f) => f.ref), ['PH-01', 'RD-02', 'REC-03', 'REC-04', 'PH-05', 'REC-06'],
    '六维槽位编号须与 spec 逐字一致');
  DURING.forEach((id) => assert.ok(used.has(id), `看房中判断口径 ${id} 未被六维引用`));
  // 条目层同样只给槽位
  allItemSlots().forEach((f) => {
    assert.ok(['photo', 'reading', 'record'].includes(f.kind));
    assert.ok(['sample', 'pending'].includes(f.status));
    assert.doesNotMatch(f.note, /\d+(\.\d+)?\s*(dB|m3|m³|lx|mg\/m3|mg\/m³|元|度|㎡)/);
  });
  const titleDim = dims.find((d) => d.key === 'title');
  assert.equal(titleDim.field.filter((f) => f.status === 'pending').length, 1, '权属必须有待补槽位');
  assert.match(titleDim.source, /待补/, '权属来源须标明查档待补');
  assert.match(titleDim.observation, /未取得前，不作/, '权属未核前不得下结论');
});

test('页面渲染：三段/六维 6 行/6 槽位/3 段证据组/17 条附录', async () => {
  const dom = new JSDOM(pageHtml, {
    url: 'https://fengsheng.tech/reports/sample-l2.html?domain=TRANSACTION&position=LEASE&scene=l2',
    runScripts: 'dangerously',
    beforeParse(window) { window.fetch = () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(report) }); },
  });
  await dom.window.__reportSampleReady;
  const doc = dom.window.document;
  try {
    assert.equal(doc.querySelector('.doc-title').textContent, report.title);
    assert.equal(doc.querySelector('.doc-sub').textContent, report.subtitle);
    assert.match(doc.querySelector('#doc-head').textContent, /provisional/);
    assert.equal(doc.querySelector('#entry-mismatch').hidden, true, '入口参数与样例一致时不提示不一致');

    assert.equal(doc.querySelectorAll('#report-body .section').length, 3);
    assert.equal(doc.querySelectorAll('.dim-table tbody tr').length, 6);
    assert.equal(doc.querySelectorAll('.dim-block').length, 2, '看房中五维 + 看房后合约一维');

    const itemSlots = allItemSlots();
    const dimSlots = allDimSlots();
    assert.equal(doc.querySelectorAll('.dim-table .field-chip').length, 6, '六维每维 1 个凭证槽位，共 6 个');
    assert.equal(doc.querySelectorAll('#report-body .field-chip').length, itemSlots.length + dimSlots.length);
    assert.equal(doc.querySelectorAll('.field-chip.slot-pending').length,
      itemSlots.filter((f) => f.status === 'pending').length + dimSlots.filter((f) => f.status === 'pending').length);
    assert.equal(doc.querySelectorAll('.ev-row .pending').length, 1, '产权核验待补只出一个待补徽标');

    assert.equal(doc.querySelectorAll('.evidence-block .ev-group').length, 3);
    assert.equal(doc.querySelectorAll('.appendix .ev-table tbody tr').length, 17);
    assert.equal(doc.querySelectorAll('.ref-list li').length, 17);

    const clone = doc.body.cloneNode(true);
    clone.querySelectorAll('script,style').forEach((n) => n.remove());
    const visible = clone.textContent;
    assert.doesNotMatch(visible, /domain=/, '对客页不出现内部参数');
    assert.doesNotMatch(visible, /fs_academy_ledger_v1|ledger/, '对客页不出现台账键名');
    assert.doesNotMatch(visible, /DIM-/, '对客页不出现 DIM- 编码');
    assert.doesNotMatch(visible, /position=LEASE/, '不出现入口参数原文');

    const css = doc.getElementById('print-page-footer').textContent;
    assert.match(css, /counter\(page\)/);
    assert.match(css, /counter\(pages\)/);
    assert.match(css, new RegExp(SAMPLE_ID));
    assert.match(css, /样例 · 已脱敏 · 非客户正式报告/);
  } finally {
    dom.window.close();
  }
});

test('90 天提示按 17 条实际计算', async () => {
  const base = new Date(report.library.snapshot_date + 'T00:00:00Z').getTime();
  const stale = report.evidence.filter((e) => (base - new Date(e.lastVerified + 'T00:00:00Z').getTime()) / 86400000 > 90);
  const latest = stale.map((e) => e.lastVerified).sort().pop();
  const dom = new JSDOM(pageHtml, {
    url: 'https://fengsheng.tech/reports/sample-l2.html',
    runScripts: 'dangerously',
    beforeParse(window) { window.fetch = () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(report) }); },
  });
  await dom.window.__reportSampleReady;
  try {
    const text = dom.window.document.querySelector('.stale-notice').textContent;
    assert.equal(text, `词条最近核验 ${latest}，17 条中 ${stale.length} 条已超 90 天，建议交付前复核。`);
    assert.equal(dom.window.document.querySelectorAll('.stale-mark').length, stale.length);
  } finally {
    dom.window.close();
  }
});

test('样例页单文件、无 CDN、打印 A4 与 390px 移动端按 rev3 口径', () => {
  assert.match(pageHtml, /rpt-lease-l2-20261216-001\.json/);
  assert.doesNotMatch(pageHtml, /(src|href)=["']https?:\/\//i);
  assert.equal([...pageHtml.matchAll(/<script[^>]*src=/gi)].length, 0);
  // 打印
  assert.match(pageHtml, /@page\{size:A4;margin:16mm 14mm 26mm/);
  assert.match(pageHtml, /@media print\{/);
  assert.match(pageHtml, /\.sample-flag\{display:none\}/);
  assert.match(pageHtml, /page-break-inside:avoid/);
  // 移动端：390px 落在 ≤720px 断点，六维表与证据表转卡片流
  assert.match(pageHtml, /@media\(max-width:720px\)/);
  assert.match(pageHtml, /grid-template-areas:"name" "obs" "basis" "field" "src"/);
  assert.match(pageHtml, /grid-template-areas:"id id" "def def" "src ver"/);
  assert.match(pageHtml, /min-height:32px/);
  assert.match(pageHtml, /\.ev-table td\.ev-id\{grid-area:id;width:auto/);
});

test('入口 gating：画像 TRANSACTION+LEASE 与工作台 LEASE/l2', () => {
  const start = profileHtml.indexOf('function deliverableEntryHTML(){');
  const end = profileHtml.indexOf('// ===== 交付物入口结束 =====', start);
  assert.ok(start > 0 && end > start);
  function entry(domain, position) {
    const ctx = { encodeURIComponent, Number, String, Array, Object, JSON, Math, isFinite };
    ctx.CURRENT_DOMAIN = domain; ctx.CURRENT_POSITION = position; ctx.window = ctx; ctx.globalThis = ctx;
    vm.createContext(ctx);
    vm.runInContext(profileHtml.slice(start, end) + '\n__out = deliverableEntryHTML();', ctx);
    return ctx.__out;
  }
  const lease = entry('TRANSACTION', 'LEASE');
  assert.match(lease, /\/reports\/sample-l2\.html\?domain=TRANSACTION&position=LEASE&scene=l2/,
    '入口参数必须固定');
  assert.match(lease, /交付物 · 租赁带看样板/);
  assert.match(entry('TRANSACTION', 'BROKER'), /sample-b3\.html/, 'BROKER 仍走 b3');
  assert.match(entry('DECOR', 'PM_DECOR'), /sample-decor\.html/, '家装仍走 d5');
  ['NEW_HOME', 'DESIGNER', 'ELDER'].forEach((p) => assert.equal(entry('TRANSACTION', p), '', `TRANSACTION+${p} 不得出租赁入口`));
  assert.match(entry('TRANSACTION', ''), /sample-b3\.html/, '未选岗位时仍走既有 b3 默认入口');
  assert.equal(entry('SPECIAL', 'LEASE'), '', '租赁入口只在 TRANSACTION 域');

  assert.doesNotMatch(workspaceHtml, /m\.stage === "l2"/, '守卫不得再拿不存在的 l2 直接比对 m.stage');
  assert.doesNotMatch(workspaceHtml, /sample-l2\.html[^\n]*domain=' \+/, '租赁入口不拼接动态参数');

  // 六阶段整批对齐字典：名称逐条取 data/dictionaries/service_stages.v1.json
  const dict = JSON.parse(readFileSync(resolve(root, 'data/dictionaries/service_stages.v1.json'), 'utf8'));
  const dictLease = dict.values.filter((v) => v.business_line === 'LEASE').sort((a, b) => a.code.localeCompare(b.code));
  assert.equal(dictLease.length, 6);

  const stageStart = workspaceHtml.indexOf('var LEASE_STAGES = [');
  const stageEnd = workspaceHtml.indexOf('var LEASE_DIMS', stageStart);
  assert.ok(stageStart > 0 && stageEnd > stageStart);
  const stageCtx = {};
  stageCtx.window = stageCtx;
  vm.createContext(stageCtx);
  vm.runInContext(workspaceHtml.slice(stageStart, stageEnd) + '\n__out = LEASE_STAGES;', stageCtx);
  const stages = JSON.parse(JSON.stringify(stageCtx.__out));
  assert.deepEqual(stages.map((x) => x.key), ['l1', 'l2', 'l3', 'l4', 'l5', 'l6']);
  stages.forEach((st, i) => {
    assert.equal(st.name, dictLease[i].name, `${st.key} 名称必须与字典逐字一致`);
    assert.ok(st.desc && st.desc.length >= 8, `${st.key} desc 不能为空`);
  });
  assert.equal(stages[0].name, '租赁获客与需求匹配');
  assert.equal(stages[1].name, '租赁带看');
  assert.equal(stages[2].name, '租赁条件磋商');
  assert.equal(stages[3].name, '租赁合同签署');
  assert.equal(stages[4].name, '入住交接与租期服务');
  assert.equal(stages[5].name, '退租/续租/出售');
  assert.match(stages[0].desc, /获客.*匹配|匹配.*获客/);
  assert.match(stages[1].desc, /带看/);

  // 三层拆解内容整体随阶段后移：旧 l2 的需求匹配 → 新 l1，旧 l3 的带看 → 新 l2，依此类推
  const layerStart = workspaceHtml.indexOf('var LEASE_LAYER = {');
  const layerEnd = workspaceHtml.indexOf('};', layerStart) + 2;
  const layerCtx = {};
  layerCtx.window = layerCtx;
  vm.createContext(layerCtx);
  vm.runInContext(workspaceHtml.slice(layerStart, layerEnd) + '\n__out = LEASE_LAYER;', layerCtx);
  const layer = JSON.parse(JSON.stringify(layerCtx.__out));
  assert.deepEqual(Object.keys(layer), ['l1', 'l2', 'l3', 'l4', 'l5', 'l6']);
  Object.values(layer).forEach((v) => {
    assert.ok(v.actions.length >= 3, `${'每阶段至少三项动作'}`);
    ['confusion', 'why', 'practiceScene', 'red'].forEach((k) => assert.ok(v[k] && v[k].length > 6, `${k} 不能为空`));
    assert.ok(Array.isArray(v.refs) && v.refs.length > 0);
  });
  assert.match(layer.l1.actions.join(''), /回访老业主|房源/, 'l1 保留获客动作');
  assert.match(layer.l1.actions.join('') + layer.l1.confusion, /预算|需求/, 'l1 并入需求匹配');
  assert.match(layer.l2.actions.join(''), /带看/, 'l2 是带看内容');
  assert.match(layer.l2.practiceScene, /看完|看房|带看/);
  assert.match(layer.l3.practiceScene, /押一付一|租金/, 'l3 是条件磋商（旧 l4 内容）');
  assert.match(layer.l4.practiceScene, /合同|押金/, 'l4 是合同签署（旧 l5 内容）');
  assert.match(layer.l5.actions.join(''), /租金到期|收租/, 'l5 是租期服务（旧 l6 内容）');
  assert.match(layer.l6.actions.join(''), /续租|退租|出售/, 'l6 是退租/续租/出售');
  assert.match(layer.l2.red, /门牌号|截客/, '带看红线随内容迁移，不留在 l1');

  // 别名：l1 合并旧 l1+l2，需要同时命中 prepare 与 market
  const aliasStart = workspaceHtml.indexOf('var STAGE_KEY_ALIAS = {');
  const aliasEnd = workspaceHtml.indexOf('};', aliasStart) + 2;
  const aliasCtx = {};
  aliasCtx.window = aliasCtx;
  vm.createContext(aliasCtx);
  vm.runInContext(workspaceHtml.slice(aliasStart, aliasEnd) + '\n__out = STAGE_KEY_ALIAS;', aliasCtx);
  const alias = JSON.parse(JSON.stringify(aliasCtx.__out));
  assert.deepEqual(alias.l1, ['prepare', 'market']);
  assert.equal(alias.l2, 'invite');
  assert.equal(alias.l3, 'negotiate');
  assert.equal(alias.l4, 'transaction');
  assert.equal(alias.l5, 'closing');

  // 样板入口文案：l2=带看，文案不变
  assert.match(workspaceHtml, /查看租赁带看交付报告样板/, 'l2 样板入口文案保持「带看」');
});

function tick(ms) { return new Promise((r) => setTimeout(r, ms)); }

function bootWorkspace(search) {
  const dom = new JSDOM(workspaceHtml, {
    url: 'https://fengsheng.tech/workspace/' + search,
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = (u) => {
        const p = String(u).split('?')[0];
        try {
          const body = readFileSync(root + p, 'utf8');
          return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(JSON.parse(body)), text: () => Promise.resolve(body) });
        } catch (e) {
          return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve(null), text: () => Promise.resolve('') });
        }
      };
    },
  });
  return tick(600).then(async () => {
    for (let i = 0; i < 30; i += 1) {
      if (dom.window.document.querySelector('#stage-tabs .st-tab')) break;
      await tick(200);
    }
    return dom;
  });
}

test('阶段 → DIM/课程映射与 DIM_BY_STAGE 租赁行按语义定死', () => {
  const mapStart = workspaceHtml.indexOf('var _dimMap = {');
  const mapEnd = workspaceHtml.indexOf('// 只按 stage key 精确查表', mapStart);
  assert.ok(mapStart > 0 && mapEnd > mapStart);
  const ctx = {};
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(workspaceHtml.slice(mapStart, mapEnd) + '\n__out = _dimMap;', ctx);
  const dimMap = JSON.parse(JSON.stringify(ctx.__out));

  const expected = {
    l1: { dim: 'DIM-1', course: '租赁获客与业主维护', alt: { dim: 'DIM-2', course: '租客需求澄清与匹配' } },
    l2: { dim: 'DIM-3', course: '看房带看与沟通' },
    l3: { dim: 'DIM-4', course: '租金谈判与条件交换' },
    l4: { dim: 'DIM-5', course: '签约入住与合同备案' },
    l5: { dim: 'DIM-6', course: '租期服务与收租维护' },
    l6: { dim: 'DIM-6', course: '退租续租与租期出售' },
  };
  Object.keys(expected).forEach((k) => {
    assert.equal(dimMap[k].domain, 'LEASE', `${k} domain`);
    assert.equal(dimMap[k].dim, expected[k].dim, `${k} 主 DIM 映射`);
    assert.equal(dimMap[k].course, expected[k].course, `${k} 课程标题`);
  });
  assert.deepEqual(dimMap.l1.alt, expected.l1.alt, 'l1 双挂需求匹配（DIM-2）');

  // 每阶段课程标题必须与阶段语义对应，杜绝再次错位
  const semantic = { l1: /获客|业主/, l2: /带看|看房/, l3: /租金谈判|条件交换/, l4: /签约入住|合同/, l5: /租期服务|收租/, l6: /退租|续租/ };
  Object.keys(semantic).forEach((k) => {
    assert.match(dimMap[k].course, semantic[k], `${k} 课程标题必须与阶段语义一致`);
  });
  assert.notEqual(dimMap.l2.course, '租客需求匹配', 'l2 不得再挂需求匹配');

  // DIM_BY_STAGE 租赁行同步
  const dbStart = workspaceHtml.indexOf('var DIM_BY_STAGE = {');
  const dbEnd = workspaceHtml.indexOf('};', dbStart) + 2;
  const ctx2 = {};
  ctx2.window = ctx2;
  vm.createContext(ctx2);
  vm.runInContext(workspaceHtml.slice(dbStart, dbEnd) + '\n__out = DIM_BY_STAGE;', ctx2);
  const dimByStage = JSON.parse(JSON.stringify(ctx2.__out));
  assert.deepEqual(dimByStage.l1, { id: 1, name: '获客与需求匹配' });
  assert.deepEqual(dimByStage.l2, { id: 3, name: '看房带看' });
  assert.deepEqual(dimByStage.l3, { id: 4, name: '租金谈判' });
  assert.deepEqual(dimByStage.l4, { id: 5, name: '签约入住' });
  assert.deepEqual(dimByStage.l5, { id: 6, name: '租期服务' });
  assert.deepEqual(dimByStage.l6, { id: 6, name: '退租/续租/出售' });

  // 标题不再写死数字；l6 红线用「配合」
  assert.doesNotMatch(workspaceHtml, /按顺序做这 4 件事/, '标题不得写死 4 件事');
  assert.match(workspaceHtml, /你现在按顺序做这几件事/);
  assert.match(workspaceHtml, /取得租客配合/);
  assert.doesNotMatch(workspaceHtml, /取得租客同意/);
});

test('真实点击 l2：学一学课程标题为「看房带看与沟通」', async () => {
  const dom = await bootWorkspace('?role=LEASE');
  const doc = dom.window.document;
  try {
    doc.querySelector('#stage-tabs .st-tab[data-stage="l2"]').click();
    await tick(400);
    const items = [...doc.querySelectorAll('#lc-learn .bp-learn-item')];
    assert.ok(items.length >= 1, '必须渲染学一学入口');
    assert.match(items[0].textContent, /看房带看与沟通/, 'l2 学一学标题必须与阶段语义一致');
    assert.equal(items[0].getAttribute('href'), '/academy/core-courses/learn/?dim=DIM-3');

    doc.querySelector('#stage-tabs .st-tab[data-stage="l1"]').click();
    await tick(400);
    const l1Items = [...doc.querySelectorAll('#lc-learn .bp-learn-item')];
    assert.match(l1Items[0].textContent, /租赁获客与业主维护/);
    assert.equal(l1Items[0].getAttribute('href'), '/academy/core-courses/learn/?dim=DIM-1');
    const alts = [...doc.querySelectorAll('#lc-learn .bp-learn-alt')];
    assert.equal(alts.length, 1, 'l1 双挂一门副课');
    assert.match(alts[0].textContent, /租客需求澄清与匹配/);
    assert.equal(alts[0].getAttribute('href'), '/academy/core-courses/learn/?dim=DIM-2');
  } finally {
    dom.window.close();
  }
});

test('真实点击：LEASE 点 l2 后入口可见（真实 DOM，不构造 m）', async () => {
  const dom = await bootWorkspace('?role=LEASE');
  const doc = dom.window.document;
  try {
    const l2 = doc.querySelector('#stage-tabs .st-tab[data-stage="l2"]');
    assert.ok(l2, '必须存在 l2 阶段标签');
    l2.click();
    await tick(300);

    // 真实卡片 data-stage 是场景源 key（b2），因此入口不能挂在卡片的 m.stage 上
    const cards = [...doc.querySelectorAll('.scenario-card')];
    assert.ok(cards.length > 0, 'l2 阶段必须有场景卡');
    // 真实卡片 data-stage 是场景源 key（l2 现映射 invite → b3），入口不能挂在卡片的 m.stage 上
    assert.ok(cards.every((c) => c.getAttribute('data-stage') === 'b3'));

    const slot = doc.getElementById('report-sample-slot');
    assert.ok(slot, '交付物槽位必须存在');
    assert.equal(slot.hidden, false, 'l2 阶段槽位必须可见');
    const link = slot.querySelector('a.report-sample-link');
    assert.ok(link, '必须渲染出入口链接');
    assert.equal(link.getAttribute('href'), '/reports/sample-l2.html?domain=TRANSACTION&position=LEASE&scene=l2');
    assert.match(link.textContent, /查看租赁带看交付报告样板/);
    assert.match(slot.textContent, /样例 · 已脱敏/);

    doc.querySelector('#stage-tabs .st-tab[data-stage="l3"]').click();
    await tick(300);
    assert.equal(doc.getElementById('report-sample-slot').hidden, true, '非 l2 阶段隐藏入口');

    l2.click();
    await tick(300);
    assert.equal(doc.getElementById('report-sample-slot').hidden, false, '切回 l2 入口恢复');
    assert.equal(doc.querySelectorAll('a[href*="sample-l2"]').length, 1, '全页只一个 l2 入口');
  } finally {
    dom.window.close();
  }
});

test('真实点击：BROKER 点 b3 走常显槽位出 b3 入口（不回归）', async () => {
  const dom = await bootWorkspace('?role=BROKER');
  const doc = dom.window.document;
  try {
    doc.querySelector('#stage-tabs .st-tab[data-stage="b3"]').click();
    await tick(300);
    const slot = doc.getElementById('report-sample-slot');
    assert.equal(slot.hidden, false, 'b3 槽位可见');
    const link = slot.querySelector('a.report-sample-link');
    assert.equal(link.getAttribute('href'), '/reports/sample-b3.html?domain=TRANSACTION&position=BROKER&scene=b3');
    assert.equal(doc.querySelectorAll('a[href*="sample-l2"]').length, 0, 'b3 阶段不出租赁入口');
    assert.equal(doc.querySelectorAll('.scenario-card a[href*="sample-b3"]').length, 0, '卡片内不再挂入口');
  } finally {
    dom.window.close();
  }
});

test('路由：KNOWN_ROUTES 含三条 /reports/sample-l2，页面文件存在', () => {
  assert.ok(existsSync(PAGE_PATH));
  assert.ok(existsSync(JSON_PATH));
  ['/reports/sample-l2', '/reports/sample-l2/', '/reports/sample-l2.html'].forEach((p) => {
    assert.ok(workerJs.includes(`'${p}'`), `KNOWN_ROUTES 缺 ${p}`);
  });
  [
    '/reports/sample-b3', '/reports/sample-b3/', '/reports/sample-b3.html',
    '/reports/sample-decor', '/reports/sample-decor/', '/reports/sample-decor.html',
    '/reports', '/reports/',
  ].forEach((p) => assert.ok(workerJs.includes(`'${p}'`), `原有路由 ${p} 不得丢失`));
});
