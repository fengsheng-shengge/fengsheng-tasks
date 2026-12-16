import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

const SAMPLE_ID = 'RPT-DECOR-D5-20261216-001';
const JSON_PATH = resolve(root, 'data/v3/report-samples/rpt-decor-d5-20261216-001.json');
const PAGE_PATH = resolve(root, 'reports/sample-decor.html');
const PROFILE_PATH = resolve(root, 'academy/profile/index.html');
const WORKSPACE_PATH = resolve(root, 'workspace/index.html');
const ENTRIES_PATH = resolve(root, 'data/entries.json');
const DOMAINS_DIR = resolve(root, 'data/domains');

const report = JSON.parse(readFileSync(JSON_PATH, 'utf8'));
const pageHtml = readFileSync(PAGE_PATH, 'utf8');
const profileHtml = readFileSync(PROFILE_PATH, 'utf8');
const workspaceHtml = readFileSync(WORKSPACE_PATH, 'utf8');
const workerJs = readFileSync(resolve(root, '_worker.js'), 'utf8');

const PRE = ['JZ-STD-ACC-005', 'JZ-P4-002', 'JZ-D4-001', 'LIV-DEC-039', 'LIV-DEC-011'];
const DURING = ['JZ-STD-HYD-001', 'JZ-STD-ACC-016', 'JZ-STD-ACC-015', 'LIV-DEC-007', 'JZ-D4-002', 'JZ-STD-HYD-003', 'JZ-STD-ACC-009', 'JZ-STD-ACC-006'];
const POST = ['LIV-DEC-023', 'LIV-DEC-CASE-088', 'JZ-RULE-002', 'JZ-POST-002'];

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

test('17 个判断口径 ID 在 entries 与家装分片双命中，名称逐字一致', () => {
  const entries = entryMap();
  const shards = shardMap();
  const all = [...PRE, ...DURING, ...POST];
  assert.equal(all.length, 17);
  assert.equal(new Set(all).size, 17);
  assert.deepEqual(report.evidence.map((e) => e.id), all, '证据顺序按段落');
  report.evidence.forEach((item) => {
    assert.ok(entries[item.id], `${item.id} 不在 entries.json`);
    assert.ok(shards[item.id], `${item.id} 不在家装分片`);
    assert.equal(entries[item.id].name, item.name, `${item.id} 名称必须与词条逐字一致`);
    assert.equal(shards[item.id].name, item.name);
    assert.equal(item.source_url, `/entry/${item.id}`);
    assert.match(item.lastVerified, /^\d{4}-\d{2}-\d{2}$/);
  });
});

test('结构：三段条数 / 六维 / 3 项待补 / 口径 provisional', () => {
  assert.equal(report.id, SAMPLE_ID);
  assert.equal(report.domain, 'DECOR');
  assert.equal(report.position, 'PM_DECOR');
  assert.equal(report.scene, 'd5');
  assert.match(report.meta.resolutionNote, /provisional/);

  const [pre, during, post] = report.sections;
  assert.equal(pre.items.length, 4, '验收前 3 条 + 1 待补');
  assert.equal(during.items.length, 5, '验收中 4 条 + 1 待补');
  assert.equal(post.items.length, 4, '验收后 3 条 + 1 待补');
  assert.deepEqual([pre.id, during.id, post.id], ['pre', 'during', 'post']);

  const dims = during.dimensions;
  assert.deepEqual(dims.map((d) => d.name), ['安全', '健康', '功能', '工艺', '材料', '交付']);

  let pending = 0;
  report.sections.forEach((s) => s.items.forEach((i) => {
    if (!(i.basis || []).length && !(i.field || []).length) {
      pending += 1;
      assert.ok(i.pendingReason, '待补必须写原因');
    }
  }));
  assert.equal(pending, 3, '待补 3 项');
  assert.match(report.conclusion, /3 项/);
});

test('六维：判断口径 8 条全引用、现场证据只给槽位且不填数值', () => {
  const dims = report.sections[1].dimensions;
  const basisUsed = new Set();
  let slots = 0;
  let sampleSlots = 0;
  let pendingSlots = 0;
  dims.forEach((d) => {
    assert.ok(d.basis.length >= 2, `${d.name} 判断口径不足`);
    assert.ok(d.field.length >= 2, `${d.name} 现场证据槽位不足`);
    d.basis.forEach((id) => basisUsed.add(id));
    d.field.forEach((f) => {
      slots += 1;
      assert.ok(['photo', 'reading', 'record'].includes(f.kind));
      assert.ok(f.ref, '槽位必须编号');
      assert.ok(['sample', 'pending'].includes(f.status), '槽位须标样例或待补');
      if (f.status === 'sample') sampleSlots += 1; else pendingSlots += 1;
      if (f.kind === 'reading') {
        assert.match(f.note, /槽位/, '读数只留槽位');
        assert.doesNotMatch(f.note, /\d{2,}/, `读数槽位不得填数值：${f.ref}`);
      }
    });
  });
  DURING.forEach((id) => assert.ok(basisUsed.has(id), `during 判断口径 ${id} 未被六维或条目引用`));
  assert.equal(slots, 12, '六维现场证据槽位共 12 个');
  assert.equal(sampleSlots, 8);
  assert.equal(pendingSlots, 4);

  const texts = report.sections.map((s) => s.conclusion).join('') + report.conclusion;
  assert.doesNotMatch(texts, /验收合格|判定合格|合格通过/, '结论不得写合格');
});

test('页面渲染：标题/口径/3 个待补徽标/12 个证据槽位', async () => {
  const dom = new JSDOM(pageHtml, {
    url: 'https://fengsheng.tech/reports/sample-decor.html?domain=DECOR&position=PM_DECOR&scene=d5',
    runScripts: 'dangerously',
    beforeParse(window) { window.fetch = () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(report) }); },
  });
  await dom.window.__reportSampleReady;
  const doc = dom.window.document;
  try {
    assert.equal(doc.querySelector('.doc-title').textContent, report.title);
    assert.equal(doc.querySelector('.doc-sub').textContent, report.subtitle);
    assert.match(doc.querySelector('#doc-head').textContent, /provisional/);

    assert.equal(doc.querySelectorAll('#report-body .pending').length, 3, '页面待补徽标 3 个');
    assert.equal(doc.querySelectorAll('.dim-table tbody tr').length, 6);
    assert.equal(doc.querySelectorAll('.dim-table .field-chip').length, 12, '六维现场证据槽位 12 个');
    assert.equal(doc.querySelectorAll('.dim-table .field-chip.slot-pending').length, 4, '其中 4 个待补槽位');
    assert.equal(doc.querySelectorAll('.dim-table .field-chip .fc-status').length, 12, '每个槽位都有样例/待补标记');
    assert.equal(doc.querySelectorAll('.evidence-block .ev-group').length, 3);
    assert.equal(doc.querySelectorAll('.appendix .ev-table tbody tr').length, 17);
    assert.equal(doc.querySelectorAll('.ref-list li').length, 17);
    assert.equal(doc.querySelectorAll('.stale-notice').length, 1);

    const clone = doc.body.cloneNode(true);
    clone.querySelectorAll('script,style').forEach((n) => n.remove());
    const visible = clone.textContent;
    assert.doesNotMatch(visible, /domain=/, '不出现内部参数');
    assert.doesNotMatch(visible, /fs_academy_ledger_v1/, '不出现台账键名');
    assert.match(visible, /待提升项（内部）/);

    const css = doc.getElementById('print-page-footer').textContent;
    assert.match(css, /counter\(page\)/);
    assert.match(css, /counter\(pages\)/);
    assert.match(css, new RegExp(SAMPLE_ID));
  } finally {
    dom.window.close();
  }
});

test('90 天提示按 17 条实际计算', async () => {
  const base = new Date(report.library.snapshot_date + 'T00:00:00Z').getTime();
  const stale = report.evidence.filter((e) => (base - new Date(e.lastVerified + 'T00:00:00Z').getTime()) / 86400000 > 90);
  const latest = stale.map((e) => e.lastVerified).sort().pop();
  const dom = new JSDOM(pageHtml, {
    url: 'https://fengsheng.tech/reports/sample-decor.html',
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

test('多来源 source_url：来源列与页脚拆成独立链接，不拼串', async () => {
  const multi = JSON.parse(JSON.stringify(report));
  const urls = [
    'https://www.sgpjbg.com.cn/searchtag/26727641.html',
    'https://www.gooood.cn/project-detail.htm',
    'https://news.qq.com/rain/a/20260829A08ASR00',
  ];
  multi.evidence[0].source_url = '三皮匠 ' + urls[0] + '；谷德 ' + urls[1] + '；腾讯 ' + urls[2];
  const dom = new JSDOM(pageHtml, {
    url: 'https://fengsheng.tech/reports/sample-decor.html',
    runScripts: 'dangerously',
    beforeParse(window) { window.fetch = () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(multi) }); },
  });
  await dom.window.__reportSampleReady;
  const doc = dom.window.document;
  try {
    const firstRow = doc.querySelector('#appendix-block .ev-table tbody tr');
    const sourceLinks = [...firstRow.querySelectorAll('td.ev-src a')];
    assert.equal(sourceLinks.length, 3, '三个来源渲染成三条独立链接');
    assert.deepEqual(sourceLinks.map((a) => a.getAttribute('href')), urls);
    sourceLinks.forEach((a) => {
      assert.doesNotMatch(a.getAttribute('href'), /；|;/, 'href 不得是分号拼接串');
      assert.equal(a.getAttribute('target'), '_blank');
    });

    const idLink = firstRow.querySelector('td.ev-id a');
    assert.equal(idLink.getAttribute('href'), '/entry/' + multi.evidence[0].id, 'ID 列固定回跳词条详情');

    const footLinks = [...doc.querySelectorAll('.ref-list li')][0].querySelectorAll('a');
    assert.equal(footLinks.length, 4, '页脚短链 + 三条原文链接');
    assert.equal(footLinks[0].getAttribute('href'), '/entry/' + multi.evidence[0].id);
    [...footLinks].slice(1).forEach((a, i) => {
      assert.equal(a.getAttribute('href'), urls[i]);
      assert.doesNotMatch(a.getAttribute('href'), /；|;/);
    });
    assert.equal(doc.querySelectorAll('.ref-list li').length, 17, '条目数不变');
  } finally {
    dom.window.close();
  }
});

test('样例页单文件、无 CDN、A4 打印与移动端规则保留', () => {
  assert.doesNotMatch(pageHtml, /(src|href)=["']https?:\/\//i);
  assert.equal([...pageHtml.matchAll(/<script[^>]*src=/gi)].length, 0);
  assert.match(pageHtml, /@page\{size:A4;margin:16mm 14mm 26mm/);
  assert.match(pageHtml, /grid-template-areas:"id id" "def def" "src ver"/);
  assert.match(pageHtml, /grid-template-areas:"name" "obs" "basis" "field" "src"/);
  assert.doesNotMatch(pageHtml, /font-size:10\.5px/);
});

test('入口：画像与工作台只在 DECOR + PM_DECOR + d5 显示', () => {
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
  assert.match(entry('DECOR', 'PM_DECOR'), /\/reports\/sample-decor\.html\?domain=DECOR&position=PM_DECOR&scene=d5/);
  assert.equal(entry('DECOR', 'DESIGNER'), '');
  assert.equal(entry('DECOR', 'CRAFTSMAN'), '');
  assert.equal(entry('DECOR', ''), '');
  assert.match(entry('TRANSACTION', 'BROKER'), /sample-b3\.html/);
  ['SPECIAL', 'ASSET', 'AFTER'].forEach((d) => assert.equal(entry(d, 'PM_DECOR'), ''));

  // 工作台不挂家装入口（DECOR 会 redirect 到 home-design），确认没有死代码
  assert.doesNotMatch(workspaceHtml, /sample-decor\.html/, 'workspace 不得残留家装入口死代码');
  const wsStart = workspaceHtml.indexOf('// 批次 3：交付物入口仅 BROKER/b3 挂工作台');
  const wsEnd = workspaceHtml.indexOf('var speechBlocks', wsStart);
  assert.ok(wsStart > 0 && wsEnd > wsStart);
  const map = { BROKER: 'TRANSACTION', LEASE: 'TRANSACTION', NEW_HOME: 'TRANSACTION', ELDER: 'SPECIAL', TRAVEL: 'SPECIAL', COMMERCIAL: 'SPECIAL' };
  function wsRow(stage, position) {
    const ctx = { encodeURIComponent, console, currentPosition: position, ROLE_DOMAIN_MAP: map, m: { stage } };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(workspaceHtml.slice(wsStart, wsEnd) + '\n__out = reportSampleRow;', ctx);
    return ctx.__out;
  }
  assert.match(wsRow('b3', 'BROKER'), /sample-b3\.html/);
  assert.equal(wsRow('d5', 'PM_DECOR'), '', '工作台 d5 不再渲染家装入口');
});


test('workspace 实际初始化后生成的落点（带 stage / 不带 stage）', () => {
  const paramsStart = workspaceHtml.indexOf('function getWorkspaceURLParams(){');
  const paramsEnd = workspaceHtml.indexOf('// 🆕 K-02 统一 URL 更新 helper', paramsStart);
  const urlStart = workspaceHtml.indexOf('function decorRedirectUrl(roleKey, stageKey){');
  const urlEnd = workspaceHtml.indexOf('var DECOR_ROLE_KEYS', urlStart);
  const initStart = workspaceHtml.indexOf('var up = getWorkspaceURLParams();');
  const initEnd = workspaceHtml.indexOf('// 3. TRANSACTION / SPECIAL → workspace 内切', initStart);
  assert.ok(paramsStart > 0 && paramsEnd > paramsStart, '缺 getWorkspaceURLParams');
  assert.ok(urlStart > 0 && urlEnd > urlStart, '缺 decorRedirectUrl');
  assert.ok(initStart > 0 && initEnd > initStart, '缺 DECOR 初始化分支');

  // 初始化分支里带 return，用函数包一层；location.href 由 setter 记录
  const source = '(function(){' + workspaceHtml.slice(paramsStart, paramsEnd) + workspaceHtml.slice(urlStart, urlEnd) +
    workspaceHtml.slice(initStart, initEnd) + '})();';

  function landedOn(search) {
    const location = { search, pathname: '/workspace/', href: 'https://fengsheng.tech/workspace/' + search };
    let navigated = null;
    Object.defineProperty(location, 'href', {
      get() { return 'https://fengsheng.tech/workspace/' + search; },
      set(v) { navigated = v; },
      configurable: true,
    });
    const ctx = {
      URLSearchParams, encodeURIComponent, console, location,
      ROLE_DOMAIN_MAP: { BROKER: 'TRANSACTION', LEASE: 'TRANSACTION', NEW_HOME: 'TRANSACTION', ELDER: 'SPECIAL', TRAVEL: 'SPECIAL', COMMERCIAL: 'SPECIAL' },
      MODULE_DEFAULT_ROLE: { TRANSACTION: 'BROKER', SPECIAL: 'ELDER', DECOR: 'DESIGNER' },
      DECOR_ROLE_KEYS: { PM_DECOR: true, DESIGNER: true, CRAFTSMAN: true },
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(source, ctx);
    return navigated;
  }

  assert.equal(landedOn('?m=DECOR&role=PM_DECOR'), '/home-design/?role=PM_DECOR&stage=d5',
    '初始化后落点必须是 stage=d5（不带 stage 的入口）');
  assert.equal(landedOn('?m=DECOR&role=PM_DECOR&s=m4'), '/home-design/?role=PM_DECOR&stage=d5',
    '初始化后落点必须是 stage=d5（已解析出 m4 的入口）');
  assert.equal(landedOn('?m=DECOR&role=DESIGNER'), '/home-design/?role=DESIGNER',
    '其他家装岗位不加 stage');
});

test('DECOR redirect → home-design 落点真实渲染 d5 家装入口', async () => {
  // 1) 取 workspace 里的 redirect 构造函数，按 ?m=DECOR&role=PM_DECOR&s=d5 生成落点
  const fnStart = workspaceHtml.indexOf('function decorRedirectUrl(roleKey, stageKey){');
  const fnEnd = workspaceHtml.indexOf('var DECOR_ROLE_KEYS', fnStart);
  assert.ok(fnStart > 0 && fnEnd > fnStart, 'workspace 必须保留 decorRedirectUrl');
  const fnCtx = { encodeURIComponent };
  fnCtx.window = fnCtx;
  vm.createContext(fnCtx);
  vm.runInContext(workspaceHtml.slice(fnStart, fnEnd) + '\n__out = [' +
    'decorRedirectUrl("PM_DECOR", "d5"), decorRedirectUrl("PM_DECOR", ""), decorRedirectUrl("PM_DECOR", "m4"), ' +
    'decorRedirectUrl("DESIGNER", "d1"), decorRedirectUrl("", "")];', fnCtx);
  const [redirect, redirectDefault, redirectFromM4, designerRedirect, redirectPlain] = fnCtx.__out;
  assert.equal(redirect, '/home-design/?role=PM_DECOR&stage=d5');
  assert.equal(redirectDefault, '/home-design/?role=PM_DECOR&stage=d5', 'PM_DECOR 未带 stage 时默认 d5');
  assert.equal(redirectFromM4, '/home-design/?role=PM_DECOR&stage=d5', 'workspace 内部阶段码 m4 必须归一回 d5');
  assert.equal(designerRedirect, '/home-design/?role=DESIGNER&stage=d1', '其他岗位不被改写');
  assert.equal(redirectPlain, '/home-design/');

  // 2) 真的把 home-design 跑起来（仅剥离外部依赖脚本，页面内联逻辑原样执行）
  const homeHtml = readFileSync(resolve(root, 'home-design/index.html'), 'utf8')
    .replace('<script src="/js/domain-config.js"></script>', '')
    .replace('<script src="/js/person.js"></script>', '')
    .replace('<script src="/tracker.js" defer></script>', '');
  const dom = new JSDOM(homeHtml, {
    url: 'https://fengsheng.tech' + redirect,
    runScripts: 'dangerously',
  });
  await new Promise((r) => setTimeout(r, 50));
  try {
    const doc = dom.window.document;
    assert.match(doc.getElementById('rb-name').textContent, /项目经理/, 'PM_DECOR 归一为 MGR');
    assert.equal(dom.window.currentPosition, 'MGR');
    assert.equal(dom.window.currentStage, 'm4', 'd5 映射到 MGR m4 质量巡检');
    assert.match(dom.window.location.search, /(^|[?&])stage=d5(&|$)/, '地址栏保持验收口径 stage=d5');
    assert.match(doc.getElementById('layered-stage-name').textContent, /质量巡检/);

    const slot = doc.getElementById('report-sample-slot');
    assert.ok(slot && slot.hidden === false, '隐蔽验收阶段必须展示入口槽位');
    const link = slot.querySelector('a.report-sample-link');
    assert.ok(link, '落点必须真实渲染出入口链接');
    assert.equal(link.getAttribute('href'), '/reports/sample-decor.html?domain=DECOR&position=PM_DECOR&scene=d5',
      '入口链接须带 domain/position/scene 三个参数');
    assert.match(link.textContent, /家装隐蔽验收样板/);
    assert.match(slot.textContent, /样例 · 已脱敏/);

    // 切到非隐蔽验收阶段后入口消失
    dom.window.selectStage('m1');
    assert.equal(doc.getElementById('report-sample-slot').hidden, true, '非 m4 阶段不渲染入口');
    assert.equal(doc.querySelectorAll('a[href*="sample-decor"]').length, 0);
    dom.window.selectStage('m4');
    assert.equal(doc.querySelectorAll('a[href*="sample-decor"]').length, 1, '全页只在 m4 出现一次');
  } finally {
    dom.window.close();
  }
});

test('路由：KNOWN_ROUTES 含三条 /reports/sample-decor，页面文件存在', () => {
  assert.ok(existsSync(PAGE_PATH));
  ['/reports/sample-decor', '/reports/sample-decor/', '/reports/sample-decor.html'].forEach((p) => {
    assert.ok(workerJs.includes(`'${p}'`), `KNOWN_ROUTES 缺 ${p}`);
  });
  [
    '/reports/sample-b3', '/reports/sample-b3/', '/reports/sample-b3.html',
    '/reports', '/reports/',
  ].forEach((p) => assert.ok(workerJs.includes(`'${p}'`), `原有路由 ${p} 不得丢失`));
});
