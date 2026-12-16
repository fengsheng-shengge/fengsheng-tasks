import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

const SAMPLE_ID = 'RPT-SEE-BROKER-B3-20261216-001';
const JSON_PATH = resolve(root, 'data/v3/report-samples/rpt-see-broker-b3-20261216-001.json');
const PAGE_PATH = resolve(root, 'reports/sample-b3.html');
const PROFILE_PATH = resolve(root, 'academy/profile/index.html');
const WORKSPACE_PATH = resolve(root, 'workspace/index.html');
const LEDGER_PATH = resolve(root, 'js/academy-ledger.js');
const ENTRIES_PATH = resolve(root, 'data/entries.json');
const DOMAINS_DIR = resolve(root, 'data/domains');

const report = JSON.parse(readFileSync(JSON_PATH, 'utf8'));
const pageHtml = readFileSync(PAGE_PATH, 'utf8');
const profileHtml = readFileSync(PROFILE_PATH, 'utf8');
const workspaceHtml = readFileSync(WORKSPACE_PATH, 'utf8');
const ledgerSource = readFileSync(LEDGER_PATH, 'utf8');

function loadEntryIds() {
  const ids = new Set();
  JSON.parse(readFileSync(ENTRIES_PATH, 'utf8')).forEach((e) => ids.add(e.id));
  return ids;
}
function loadShardIds() {
  const ids = new Set();
  readdirSync(DOMAINS_DIR)
    .filter((f) => f.endsWith('.json') && !f.startsWith('_'))
    .forEach((f) => {
      JSON.parse(readFileSync(resolve(DOMAINS_DIR, f), 'utf8')).forEach((e) => ids.add(e.id));
    });
  return ids;
}
function createStorage(seed = {}) {
  const data = {};
  Object.entries(seed).forEach(([k, v]) => { data[k] = typeof v === 'string' ? v : JSON.stringify(v); });
  return {
    data,
    getItem(k) { return data[k] == null ? null : data[k]; },
    setItem(k, v) { data[k] = String(v); },
    removeItem(k) { delete data[k]; },
  };
}

test('样例结构：编号 / 三段 / 六维 / 17 条证据', () => {
  assert.equal(report.id, SAMPLE_ID);
  assert.equal(report.type, 'showing');
  assert.equal(report.badge, '样例');
  assert.ok(report.subtitle, 'subtitle 必须有内容且要渲染');
  assert.ok(report.generated_at, '缺 generated_at');
  assert.equal(report.library.total, 6413, '词条库快照总数');
  assert.equal(report.library.domains, 37, '词条库快照域数');

  assert.equal(report.evidence.length, 17);
  assert.equal(new Set(report.evidence.map((e) => e.id)).size, 17);
  assert.deepEqual(report.sections.map((s) => s.id), ['pre', 'during', 'post']);

  const dims = report.sections.find((s) => s.id === 'during').dimensions;
  assert.deepEqual(dims.map((d) => d.key), ['safety', 'health', 'tidiness', 'warmth', 'aesthetics', 'comfort']);
});

test('所有证据与判断口径 ID 都能在 /api/entries 命中', () => {
  const entries = loadEntryIds();
  const shards = loadShardIds();
  assert.ok(entries.size > 6000);
  const used = new Set();
  report.evidence.forEach((e) => used.add(e.id));
  report.sections.forEach((s) => {
    (s.items || []).forEach((i) => (i.basis || []).forEach((id) => used.add(id)));
    (s.dimensions || []).forEach((d) => (d.basis || []).forEach((id) => used.add(id)));
  });
  used.forEach((id) => {
    assert.ok(entries.has(id), `${id} 不在 data/entries.json`);
    assert.ok(shards.has(id), `${id} 不在 data/domains 分片`);
  });
});

test('证据链字段与两类证据拆分（判断口径 / 现场证据）', () => {
  const deepLink = /^\/entry\/[A-Za-z0-9._-]+\/?$/;
  const known = new Set(report.evidence.map((e) => e.id));

  report.evidence.forEach((item) => {
    assert.equal(item.source_url, `/entry/${item.id}`);
    assert.match(item.source_url, deepLink);
    assert.ok(item.definition && item.definition.length >= 8);
    assert.match(item.lastVerified, /^\d{4}-\d{2}-\d{2}$/);
  });

  let pending = 0;
  const checkNode = (node, where) => {
    assert.ok(Array.isArray(node.basis), `${where} 缺少 basis 数组`);
    assert.ok(Array.isArray(node.field), `${where} 缺少 field 数组`);
    node.basis.forEach((id) => assert.ok(known.has(id), `${where} 引用了未登记词条 ${id}`));
    node.field.forEach((f) => {
      assert.ok(['photo', 'reading', 'record'].includes(f.kind), `${where} 现场证据类型非法`);
      assert.ok(f.ref, `${where} 现场证据缺编号`);
    });
    if (!node.basis.length && !node.field.length) {
      pending += 1;
      assert.ok(node.pendingReason, `${where} 空证据必须写 pendingReason`);
    }
  };
  report.sections.forEach((s) => {
    (s.items || []).forEach((i, n) => checkNode(i, `${s.id}#${n + 1}`));
    (s.dimensions || []).forEach((d) => checkNode(d, `${s.id}.${d.key}`));
  });
  assert.equal(pending, 2, '全文只保留 2 项待补（物业报修 / 网签材料）');

  const withField = report.evidence.length && report.sections[1].dimensions.filter((d) => (d.field || []).length).length;
  assert.equal(withField, 5, '六维中 5 个维度有现场证据');
});

test('数字与正文一致：5 条硬条件 / 5 个维度有依据 / 2 项待补', () => {
  const pre = report.sections.find((s) => s.id === 'pre');
  const during = report.sections.find((s) => s.id === 'during');
  const post = report.sections.find((s) => s.id === 'post');

  assert.match(pre.conclusion, /5 条硬条件/);
  assert.equal(pre.items.length, 5, '01 正文必须正好 5 条');
  assert.doesNotMatch(pre.conclusion, /软偏好/, '01 不再写软偏好');

  const dimsWithBasis = during.dimensions.filter((d) => (d.basis || []).length);
  assert.equal(dimsWithBasis.length, 5);
  assert.match(during.conclusion, /5 个维度均有依据/);
  assert.match(during.conclusion, /安全、健康、整洁、美观、惬意/);
  assert.doesNotMatch(during.conclusion, /4 项可当场确认/);

  assert.match(report.conclusion, /2 项待补/);
  assert.match(report.conclusion, /物业报修/);
  assert.match(report.conclusion, /网签材料/);
  assert.doesNotMatch(report.conclusion, /夜间噪音|学区划片/);
  assert.ok(post.items.some((i) => /网签/.test(i.text)));
});

test('口径统一：北京房源 / 买卖侧能力词条 / subtitle 可渲染', () => {
  assert.equal(report.property.city, '北京');
  assert.match(report.property.code, /^FS-BJ-/);
  assert.equal(report.property.area, '90㎡');
  assert.equal(report.visit.date, '近 7 日内');
  assert.match(report.property.name, /望京板块/);
  assert.equal(report.evidence.filter((e) => e.id === 'ABIL-ZL-001').length, 0, '不得再用租赁能力词条');
  const used = new Set();
  report.sections.forEach((s) => (s.items || []).forEach((i) => (i.basis || []).forEach((id) => used.add(id))));
  assert.ok(used.has('BUY-011'), '换成买卖侧词条');
});

test('台账自评：只读、不带内部键名、弱项不展示分数', () => {
  assert.equal(report.ledger.mode, 'read_only');
  report.ledger.dims.forEach((d) => {
    assert.equal(d.weak, d.best < 70);
  });
  assert.ok(report.ledger.dims.some((d) => d.weak), '样例保留弱项以验证内部展示');
});

function visibleText(doc) {
  const clone = doc.body.cloneNode(true);
  clone.querySelectorAll('script,style').forEach((n) => n.remove());
  return clone.textContent;
}

function renderPage(search, data) {
  return new Promise((resolvePromise, reject) => {
    const dom = new JSDOM(pageHtml, {
      url: 'https://fengsheng.tech/reports/sample-b3.html' + (search || ''),
      runScripts: 'dangerously',
      beforeParse(window) {
        window.fetch = () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(data || report) });
      },
    });
    const ready = dom.window.__reportSampleReady;
    if (!ready || typeof ready.then !== 'function') { dom.window.close(); reject(new Error('未暴露 __reportSampleReady')); return; }
    ready.then(() => resolvePromise(dom), (e) => { dom.window.close(); reject(e); });
  });
}

test('页面渲染：首屏 / 三段 / 分组引用 / 附录 17 条 / 页脚', async () => {
  const dom = await renderPage('?domain=TRANSACTION&position=BROKER&scene=b3');
  const doc = dom.window.document;
  try {
    assert.equal(doc.querySelectorAll('.sample-flag').length, 1);
    assert.equal(doc.querySelector('.doc-title').textContent, report.title);
    assert.equal(doc.querySelector('.doc-sub').textContent, report.subtitle, 'subtitle 必须渲染');
    assert.equal(doc.querySelector('.doc-idline code').textContent, SAMPLE_ID);
    assert.match(doc.querySelector('.meta-stamp').textContent, /6413/);
    const maskNodes = [...doc.querySelectorAll('#doc-head *')].filter((n) => (n.textContent || '').includes('脱敏') && n.children.length === 0);
    assert.equal(new Set(maskNodes.map((n) => n.className)).size, 1, '脱敏说明只出现一处');
    assert.ok(maskNodes.every((n) => n.className === 'meta-note'));
    assert.match(doc.querySelector('.meta-stamp').textContent, /37 域/);

    assert.equal(doc.querySelectorAll('#report-body .section').length, 3);
    assert.equal(doc.querySelectorAll('.dim-table tbody tr').length, 6);
    assert.equal(doc.querySelectorAll('.evidence-block .ev-group').length, 3, '引用按 01/02/03 分组');
    assert.equal(doc.querySelectorAll('.appendix .ev-table tbody tr').length, 17, '附录保留完整 17 条');
    assert.equal(doc.querySelectorAll('.ref-list li').length, 17);
    assert.match(doc.querySelector('.ref-list').textContent, /\/entry\/ABIL-BJ-001/, '页脚短链文本');

    const ledgerText = doc.querySelector('#ledger-block').textContent;
    assert.match(ledgerText, /待提升项（内部）/);
    assert.doesNotMatch(ledgerText, /\b68\b/, '弱项分数不对客展示');
    assert.doesNotMatch(visibleText(doc), /fs_academy_ledger_v1/, '不出现台账键名');
    assert.doesNotMatch(visibleText(doc), /domain=/, '不出现内部参数');
    assert.doesNotMatch(visibleText(doc), /DIM-3|DIM-4/, '不出现内部维度码');

    assert.equal(doc.querySelector('#entry-mismatch').hidden, true);
    const base = new Date(report.library.snapshot_date + 'T00:00:00Z').getTime();
    const staleItems = report.evidence.filter((e) => (base - new Date(e.lastVerified + 'T00:00:00Z').getTime()) / 86400000 > 90);
    const latestOverdue = staleItems.map((e) => e.lastVerified).sort().pop();

    const notices = doc.querySelectorAll('.stale-notice');
    assert.equal(notices.length, 1, '报告级提示只出现一次');
    assert.equal(
      notices[0].textContent,
      `词条最近核验 ${latestOverdue}，${report.evidence.length} 条中 ${staleItems.length} 条已超 90 天，建议交付前复核。`
    );
    assert.match(notices[0].textContent, /^词条最近核验 \d{4}-\d{2}-\d{2}，17 条中 16 条已超 90 天，建议交付前复核。$/);

    assert.equal(doc.querySelectorAll('#appendix-block .stale-mark').length, staleItems.length, '超期小标记数量');
    assert.equal(doc.querySelectorAll('#appendix-block .stale-mark').length, 16);
    assert.doesNotMatch(visibleText(doc), /待复核/, '不再逐条铺「待复核」文字');
    const verCells = [...doc.querySelectorAll('#appendix-block .ev-verified')];
    assert.equal(verCells.length, 17, '附录 17 条');
    verCells.forEach((td) => assert.match(td.textContent.trim(), /^\d{4}-\d{2}-\d{2}/, '每条都保留核验日期'));

    assert.equal(doc.querySelectorAll('.foot-note').length >= 2, true);
    assert.match(doc.querySelector('.issuer').textContent, /执业证号已脱敏/);
    assert.match(doc.querySelector('.issuer').textContent, /有效期 30 天/);
  } finally {
    dom.window.close();
  }
});

test('对客脱敏：判断口径与现场证据分开渲染，来源列是词条名链接', async () => {  const dom = await renderPage('?domain=TRANSACTION&position=BROKER&scene=b3');
  const doc = dom.window.document;
  try {
    assert.ok(doc.querySelectorAll('.ev-label').length > 0);
    assert.match(visibleText(doc), /判断口径/);
    assert.match(visibleText(doc), /现场证据/);
    assert.ok(doc.querySelectorAll('.field-chip').length >= 6, '现场证据用照片/读数/记录编号');

    const srcLinks = [...doc.querySelectorAll('.appendix .ev-table tbody tr td:nth-child(3) a')];
    assert.equal(srcLinks.length, 17);
    assert.equal(srcLinks[0].textContent, report.evidence[0].name, '来源列显示词条名');
    assert.equal(srcLinks[0].getAttribute('href'), '/entry/ABIL-BJ-001');
    assert.doesNotMatch(doc.querySelector('.appendix .ev-table').textContent, /\/entry\//, '来源列不再显示原始路径');
    assert.equal(doc.querySelectorAll('.appendix .ev-table tbody tr td:nth-child(1) .ev-nm-inline').length, 17, '移动端词条名随 ID 同行');
  } finally {
    dom.window.close();
  }
});

test('多来源 source_url：来源列与页脚拆成独立链接，不拼串', async () => {
  const multi = JSON.parse(JSON.stringify(report));
  const urls = [
    'https://bj.58.com/fangjia/1203/',
    'https://cul.sohu.com/a/1062516446_120848406',
    'https://news.qq.com/rain/a/20260708A0405G00',
  ];
  multi.evidence[0].source_url = '58同城 ' + urls[0] + '；搜狐 ' + urls[1] + '；腾讯 ' + urls[2];
  const dom = await renderPage('?domain=TRANSACTION&position=BROKER&scene=b3', multi);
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

test('待补徽标：温暖 1 个、网签 1 个、全页 2 个且与顶部文案一致', async () => {
  const dom = await renderPage('');
  const doc = dom.window.document;
  try {
    const pending = [...doc.querySelectorAll('#report-body .pending')];
    assert.equal(pending.length, 2, '全页待补徽标只应有 2 个');
    const warm = doc.querySelector('.dim-table tr[data-dim="warmth"]');
    const warmPending = [...warm.querySelectorAll('.pending')];
    assert.equal(warmPending.length, 1, '温暖维度只渲染 1 个徽标');
    assert.equal(warmPending[0].textContent, '待补（判断口径与现场证据）');
    assert.equal(warm.querySelectorAll('.dim-field').length, 0, '两项都空时合并单元格，不保留空列');
    const post = doc.querySelector('[data-section="post"]');
    assert.equal(post.querySelectorAll('.pending').length, 1, '网签待补 1 个');
    assert.match(report.conclusion, /2 项待补/);
    assert.equal(pending.length, (report.conclusion.match(/2 项待补/) ? 2 : -1), '徽标数与顶部文案一致');
  } finally {
    dom.window.close();
  }
});

test('移动端卡片流与 chip 点击区', () => {
  const mobile = pageHtml.slice(pageHtml.indexOf('@media(max-width:720px)'), pageHtml.indexOf('@media print'));
  assert.match(mobile, /\.ev-table thead\{display:none\}/, '移动端证据表转卡片流');
  assert.match(mobile, /grid-template-areas:"id id" "def def" "src ver"/, 'ID+词条名一行 / 定义全宽 / 来源+核验一行');
  assert.match(mobile, /\.dim-table tr\{display:grid;grid-template-columns:1fr;grid-template-areas:"name" "obs" "basis" "field" "src"/, '六维来源放最后一行');
  assert.match(mobile, /\.dim-table td\.dim-src::before\{content:"来源："/);
  assert.match(mobile, /\.chip,\.field-chip,\.tag,\.pending\{[^}]*padding:8px 12px/, 'chip 点击区 ≥8×12');
  assert.match(mobile, /\.ev-nm-inline\{display:inline/, '移动端显示词条名');
  assert.match(pageHtml, /\.ev-nm-inline\{display:none\}/, '桌面端不重复词条名');
  assert.match(pageHtml, /width:140px/, '六维来源列 140px');
});

test('字号与对比度（S1）', () => {
  assert.match(pageHtml, /--faint:#6b766e/, 'faint 改为 #6b766e');
  assert.doesNotMatch(pageHtml, /font-size:10\.5px/, '正文最小 12px');
  assert.match(pageHtml, /\.foot-note\{font-size:11\.5px/, '页脚说明 11.5px');
  const sizes = [...pageHtml.matchAll(/font-size:([\d.]+)px/g)].map((m) => Number(m[1]));
  assert.ok(Math.min(...sizes) >= 11.5, '最小字号不低于 11.5px');
});

test('打印页脚：每页重复 + 第 X / 共 Y 页 + 预留页脚空间', async () => {
  const dom = await renderPage('');
  try {
    const css = dom.window.document.getElementById('print-page-footer').textContent;
    assert.match(css, /@page\{size:A4;margin:16mm 14mm 26mm/, '@page 底部预留页脚空间');
    assert.match(css, /@bottom-center\{content:/);
    assert.match(css, /counter\(page\)/);
    assert.match(css, /counter\(pages\)/);
    assert.match(css, /样例 · 已脱敏 · 非客户正式报告/);
    assert.match(css, new RegExp(SAMPLE_ID));
    assert.match(pageHtml, /@media print\{[\s\S]*\.sample-flag\{display:none/, '打印态由页脚接管样例徽标');
  } finally {
    dom.window.close();
  }
});

test('样例页无第三方 CDN、单文件内联', () => {
  assert.doesNotMatch(pageHtml, /(src|href)=["']https?:\/\//i);
  assert.doesNotMatch(pageHtml, /cdn\.|unpkg|jsdelivr/i);
  assert.equal([...pageHtml.matchAll(/<script[^>]*src=/gi)].length, 0);
  assert.match(pageHtml, /<meta name="robots" content="noindex/);
});

test('直链误入：给出提示但不暴露内部参数', async () => {
  const dom = await renderPage('?domain=DECOR&position=DESIGNER&scene=d3');
  try {
    const box = dom.window.document.getElementById('entry-mismatch');
    assert.equal(box.hidden, false);
    assert.match(box.textContent, /不一致/);
    assert.doesNotMatch(box.textContent, /domain=|DESIGNER|d3/);
    assert.equal(dom.window.document.querySelectorAll('.appendix .ev-table tbody tr').length, 17);
  } finally {
    dom.window.close();
  }
});

// ===== profile 接台账 =====
function runProfileBlock(seed) {
  const start = profileHtml.indexOf('// ===== 统一台账接入（批次 3）=====');
  const end = profileHtml.indexOf('// ===== 统一台账接入结束 =====');
  assert.ok(start > 0 && end > start, 'profile 必须保留统一台账接入块标记');
  const block = profileHtml.slice(start, end);
  const localStorage = createStorage(seed);
  const context = {
    console, Date, Math, Object, JSON, Array, Number, String, isFinite,
    localStorage, URL, URLSearchParams, location: { search: '' },
    examResults: { 'DIM-1': { pct: 61 } },
    CURRENT_DOMAIN: 'TRANSACTION',
  };
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(ledgerSource, context);
  vm.runInContext(block, context);
  return { context, localStorage };
}

test('profile loadAllData 用台账快照覆盖 examResults（含迁移与台账独有成绩）', () => {
  const seed = {
    fs_exam_results: { 'DIM-1': { pct: 61, timestamp: '2026-12-01T00:00:00.000Z' } },
    fs_academy_ledger_v1: {
      version: 1,
      updatedAt: '2026-12-15T01:35:00.000Z',
      exams: {
        TRANSACTION: {
          'DIM-4': {
            domain: 'TRANSACTION', dim: 'DIM-4', best: 83, last: 83,
            lastTs: '2026-12-15T01:35:00.000Z',
            attempts: [{ id: 'exam-1', ts: '2026-12-15T01:35:00.000Z', pct: 83 }],
            count: 1, weak: false,
          },
        },
      },
      progress: { courses: { count: 2, dims: ['a', 'b'] }, practice: {} },
      migrations: {},
    },
  };
  const { context } = runProfileBlock(seed);
  assert.equal(context.examResults['DIM-4'].pct, 83);
  assert.equal(context.examResults['DIM-1'].pct, 61);
});

test('profile 台账接入幂等', () => {
  const seed = { fs_exam_results: { 'DIM-2': { pct: 74, timestamp: '2026-12-02T00:00:00.000Z' } } };
  const first = runProfileBlock(seed);
  const c1 = first.context.AcademyLedger.snapshot({ domain: 'TRANSACTION' }).exams['DIM-2'].count;
  const raw = first.localStorage.getItem('fs_academy_ledger_v1');
  const second = runProfileBlock({ ...seed, fs_academy_ledger_v1: raw });
  assert.equal(second.context.AcademyLedger.snapshot({ domain: 'TRANSACTION' }).exams['DIM-2'].count, c1);
});

// ===== 入口收敛 =====
function runDeliverableEntry(domain, position) {
  const start = profileHtml.indexOf('function deliverableEntryHTML(){');
  const end = profileHtml.indexOf('// ===== 交付物入口结束 =====', start);
  assert.ok(start > 0 && end > start);
  const context = { encodeURIComponent, Number, String, Array, Object, JSON, Math, isFinite };
  context.CURRENT_DOMAIN = domain;
  context.CURRENT_POSITION = position;
  context.window = context; context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(profileHtml.slice(start, end) + '\n__out = deliverableEntryHTML();', context);
  return context.__out;
}

test('交付物入口：仅 TRANSACTION + BROKER 渲染', () => {
  assert.match(runDeliverableEntry('TRANSACTION', 'BROKER'), /reports\/sample-b3\.html\?domain=TRANSACTION&position=BROKER&scene=b3/);
  assert.match(runDeliverableEntry('TRANSACTION', ''), /position=BROKER/);
  ['DECOR', 'SPECIAL', 'ASSET', 'AFTER'].forEach((d) => assert.equal(runDeliverableEntry(d, 'BROKER'), '', `${d} 不渲染`));
  // 2026-12-16 起 LEASE 有独立的 l2 租赁带看样板入口，不再回落到 b3
  assert.match(runDeliverableEntry('TRANSACTION', 'LEASE'), /reports\/sample-l2\.html\?domain=TRANSACTION&position=LEASE&scene=l2/);
  assert.equal(runDeliverableEntry('TRANSACTION', 'NEW_HOME'), '');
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

test('真实点击：BROKER 点 b3 常显槽位出现，切 b4 隐藏，切回恢复', async () => {
  const dom = await bootWorkspace('?role=BROKER');
  const doc = dom.window.document;
  try {
    const slot = doc.getElementById('report-sample-slot');
    assert.ok(slot, '交付物槽位必须存在');

    doc.querySelector('#stage-tabs .st-tab[data-stage="b3"]').click();
    await tick(300);
    assert.equal(slot.hidden, false, 'b3 阶段槽位必须可见');
    const link = slot.querySelector('a.report-sample-link');
    assert.ok(link, 'b3 必须渲染入口链接');
    assert.equal(link.getAttribute('href'), '/reports/sample-b3.html?domain=TRANSACTION&position=BROKER&scene=b3');
    assert.match(link.textContent, /查看带看交付报告样板/);
    assert.match(slot.textContent, /样例 · 已脱敏/);

    doc.querySelector('#stage-tabs .st-tab[data-stage="b4"]').click();
    await tick(300);
    assert.equal(slot.hidden, true, '非 b3 阶段必须隐藏');
    assert.equal(doc.querySelectorAll('a[href*="sample-b3"]').length, 0);

    doc.querySelector('#stage-tabs .st-tab[data-stage="b3"]').click();
    await tick(300);
    assert.equal(slot.hidden, false, '切回 b3 恢复');
    assert.equal(doc.querySelectorAll('a[href*="sample-b3"]').length, 1, '全页只一个 b3 入口');

    // 场景卡内不再挂入口（紧凑布局下卡片面板 display:none，卡片入口本来就看不见）
    assert.equal(doc.querySelectorAll('.scenario-card a[href*="sample-b3"]').length, 0, '卡片内不得再有 b3 入口');
    assert.doesNotMatch(workspaceHtml, /reportSampleRow/, 'workspace 不得保留卡片入口残留');
  } finally {
    dom.window.close();
  }
});

test('profile 页脚本顺序与练习口径保留', () => {
  const ledgerIdx = profileHtml.indexOf('<script src="/js/academy-ledger.js"></script>');
  const personIdx = profileHtml.indexOf('<script src="/js/person.js"></script>');
  assert.ok(ledgerIdx > 0 && personIdx > ledgerIdx);
  assert.ok(profileHtml.includes('window.AcademyLedger.snapshot({ domain: CURRENT_DOMAIN })'));
  assert.match(profileHtml, /academy\/practice\/practice-progress\.mjs/);
});
