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
const LEDGER_PATH = resolve(root, 'js/academy-ledger.js');
const ENTRIES_PATH = resolve(root, 'data/entries.json');
const DOMAINS_DIR = resolve(root, 'data/domains');

const report = JSON.parse(readFileSync(JSON_PATH, 'utf8'));
const pageHtml = readFileSync(PAGE_PATH, 'utf8');
const profileHtml = readFileSync(PROFILE_PATH, 'utf8');
const workspaceHtml = readFileSync(resolve(root, 'workspace/index.html'), 'utf8');
const ledgerSource = readFileSync(LEDGER_PATH, 'utf8');

function loadEntryIds() {
  const ids = new Set();
  JSON.parse(readFileSync(ENTRIES_PATH, 'utf8')).forEach((e) => ids.add(e.id));
  return ids;
}

// /api/entries 实际读的是 data/domains 分片（_worker.js loadDomainEntries）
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
  Object.entries(seed).forEach(([key, value]) => {
    data[key] = typeof value === 'string' ? value : JSON.stringify(value);
  });
  return {
    data,
    getItem(key) { return data[key] == null ? null : data[key]; },
    setItem(key, value) { data[key] = String(value); },
    removeItem(key) { delete data[key]; },
  };
}

test('样例编号 / 六维 / 17 条证据：结构与计数', () => {
  assert.equal(report.id, SAMPLE_ID);
  assert.equal(report.type, 'showing');
  assert.equal(report.badge, '样例');
  assert.equal(report.domain, 'TRANSACTION');
  assert.equal(report.position, 'BROKER');
  assert.equal(report.scene, 'b3');

  assert.equal(report.evidence.length, 17, '证据必须正好 17 条');

  const ids = report.evidence.map((e) => e.id);
  assert.equal(new Set(ids).size, 17, '证据 ID 不得重复');

  const sections = report.sections.map((s) => s.id);
  assert.deepEqual(sections, ['pre', 'during', 'post'], '正文三段顺序：带看前 → 带看中 → 带看后');

  const dims = report.sections.find((s) => s.id === 'during').dimensions;
  assert.equal(dims.length, 6, '六维现场观察');
  assert.deepEqual(
    dims.map((d) => d.key),
    ['safety', 'health', 'tidiness', 'warmth', 'aesthetics', 'comfort']
  );
});

test('所有 evidence id 能在 /api/entries 命中（entries.json 与 domains 分片双校验）', () => {
  const entries = loadEntryIds();
  const shards = loadShardIds();
  assert.ok(entries.size > 6000, '主库条数异常');
  report.evidence.forEach((item) => {
    assert.ok(entries.has(item.id), `${item.id} 不存在于 data/entries.json`);
    assert.ok(shards.has(item.id), `${item.id} 不存在于 data/domains 分片（/api/entries 取数面）`);
  });
});

test('证据链字段：entry id / 一句话定义 / source_url / lastVerified 齐全且可解析', () => {
  const deepLink = /^\/entry\/[A-Za-z0-9._-]+\/?$/; // 与 _worker.js 词条深链放行规则一致
  report.evidence.forEach((item) => {
    assert.match(item.id, /^[A-Za-z0-9._-]+$/, `${item.id} 不是合法词条 ID`);
    assert.ok(item.definition && item.definition.length >= 8, `${item.id} 缺一句话定义`);
    assert.equal(item.source_url, `/entry/${item.id}`, `${item.id} source_url 未指向词条深链`);
    assert.match(item.source_url, deepLink, `${item.id} source_url 不会被 Worker 放行`);
    assert.match(item.lastVerified, /^\d{4}-\d{2}-\d{2}$/, `${item.id} lastVerified 格式`);
  });
});

test('正文引用与证据清单互相对齐，缺证据一律标注待补', () => {
  const known = new Set(report.evidence.map((e) => e.id));
  const cited = new Set();
  let pendingItems = 0;

  report.sections.forEach((section) => {
    assert.ok(section.conclusion && section.conclusion.length > 10, `${section.id} 缺结论`);
    (section.items || []).forEach((item) => {
      assert.ok(item.text, `${section.id} 有空白条目`);
      assert.ok(Array.isArray(item.evidence), `${section.id} 条目 evidence 必须是数组`);
      if (!item.evidence.length) {
        pendingItems += 1;
        assert.ok(item.pendingReason, `${section.id} 空证据条目必须写 pendingReason`);
      }
      item.evidence.forEach((id) => {
        assert.ok(known.has(id), `${section.id} 引用了不在证据清单里的 ${id}`);
        cited.add(id);
      });
    });
    (section.dimensions || []).forEach((dim) => {
      assert.ok(dim.observation, `${dim.key} 缺现场观察`);
      assert.ok(dim.source, `${dim.key} 缺来源标注`);
      if (!dim.evidence.length) {
        assert.ok(dim.pendingReason, `${dim.key} 空证据必须写 pendingReason`);
      }
      dim.evidence.forEach((id) => {
        assert.ok(known.has(id), `${dim.key} 引用了不在证据清单里的 ${id}`);
        cited.add(id);
      });
    });
  });

  assert.ok(pendingItems >= 1, '样例需保留至少一处真实待补，演示「待补」文案');
  assert.ok(cited.size >= 14, `正文实际引用证据过少：${cited.size}`);
});

test('台账自评块只读、口径与统一台账一致', () => {
  const ledger = report.ledger;
  assert.equal(ledger.key, 'fs_academy_ledger_v1');
  assert.equal(ledger.mode, 'read_only');
  assert.equal(ledger.domain, 'TRANSACTION');
  assert.ok(Array.isArray(ledger.dims) && ledger.dims.length >= 2);
  ledger.dims.forEach((dim) => {
    assert.match(dim.code, /^DIM-[1-7]$/);
    assert.equal(typeof dim.best, 'number');
    assert.equal(dim.weak, dim.best < 70, '弱项口径必须与台账 WEAK_THRESHOLD=70 一致');
  });
  assert.match(ledger.note, /不评分|只读/);
});

function renderPage(search) {
  return new Promise((resolvePromise, reject) => {
    const dom = new JSDOM(pageHtml, {
      url: 'https://fengsheng.tech/reports/sample-b3.html' + (search || ''),
      runScripts: 'dangerously',
      beforeParse(window) {
        window.fetch = () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(report) });
      },
    });
    const done = dom.window.__reportSampleReady;
    if (!done || typeof done.then !== 'function') {
      reject(new Error('样例页未暴露 __reportSampleReady'));
      dom.window.close();
      return;
    }
    done.then(() => resolvePromise(dom), (err) => { dom.window.close(); reject(err); });
  });
}

test('样例页静态渲染：首屏 / 三段 / 六维 / 17 条证据 / 台账 / 页脚', async () => {
  const dom = await renderPage('?domain=TRANSACTION&position=BROKER&scene=b3');
  const doc = dom.window.document;
  try {
    assert.equal(doc.querySelectorAll('.sample-flag').length, 1, '首屏必须有常驻样例徽标');
    assert.match(doc.querySelector('.sample-flag').textContent, /样例/);
    assert.equal(doc.querySelector('.doc-title').textContent, report.title);
    assert.equal(doc.querySelector('.doc-idline code').textContent, SAMPLE_ID, '首屏必须显示报告编号');
    assert.match(doc.querySelector('.conclusion p').textContent, /首看完成/, '首屏一句话结论来自 JSON');
    assert.match(doc.querySelector('.meta-grid').textContent, /陈先生/, '客户已脱敏展示');
    assert.match(doc.querySelector('.meta-grid').textContent, /FS-HZ-XXXX/, '房源编号已脱敏展示');

    const sections = [...doc.querySelectorAll('#report-body .section')];
    assert.equal(sections.length, 3);
    assert.deepEqual(
      sections.map((s) => s.getAttribute('data-section')),
      ['pre', 'during', 'post']
    );
    sections.forEach((s) => {
      assert.ok(s.querySelector('.section-concl'), '每段先给结论');
      assert.match(s.querySelector('.section-concl').textContent, /结论/);
    });

    const dimRows = [...doc.querySelectorAll('.dim-table tbody tr')];
    assert.equal(dimRows.length, 6, '六维逐行渲染');
    assert.deepEqual(
      dimRows.map((r) => r.getAttribute('data-dim')),
      ['safety', 'health', 'tidiness', 'warmth', 'aesthetics', 'comfort']
    );
    const warmRow = dimRows.find((r) => r.getAttribute('data-dim') === 'warmth');
    assert.match(warmRow.textContent, /待补/, '缺证据的维度渲染「待补」而不是隐藏');

    const evRows = [...doc.querySelectorAll('.ev-table tbody tr')];
    assert.equal(evRows.length, 17, '证据链逐条渲染 17 行');
    const hrefs = evRows.map((r) => r.querySelector('a').getAttribute('href'));
    report.evidence.forEach((item, i) => {
      assert.equal(hrefs[i], `/entry/${item.id}`, '证据可回跳 /entry/<id>');
    });

    const ledgerCards = [...doc.querySelectorAll('.ledger-card')];
    assert.equal(ledgerCards.length, report.ledger.dims.length);
    assert.match(doc.querySelector('#ledger-block').textContent, /只读/);
    assert.ok(doc.querySelector('.lc-score.weak'), '弱项台账分数有区分样式');

    const refs = doc.querySelectorAll('.ref-list li');
    assert.equal(refs.length, 17, '页脚引用清单覆盖全部证据');
    assert.equal(doc.querySelector('#load-error').hidden, true, '样例数据加载成功时不显示错误文案');
    assert.match(doc.querySelector('.entry-params').textContent, /domain=TRANSACTION/);
  } finally {
    dom.window.close();
  }
});

test('样例页无第三方 CDN、单文件内联、打印友好', () => {
  assert.doesNotMatch(pageHtml, /(src|href)=["']https?:\/\//i, '页面不得引用外部脚本/样式');
  assert.doesNotMatch(pageHtml, /cdn\.|unpkg|jsdelivr/i, '页面不得引第三方 CDN');
  assert.match(pageHtml, /@media print/, '需要打印样式');
  assert.match(pageHtml, /@page\{size:A4/, '需要 A4 打印尺寸');
  assert.match(pageHtml, /break-inside:avoid/, '打印时条目不得跨页断裂');
  const externalScripts = [...pageHtml.matchAll(/<script[^>]*src=/gi)];
  assert.equal(externalScripts.length, 0, '样例页为单文件，不加载外部脚本');
});

test('入口参数与样例不一致时给出提示，不隐藏样例', async () => {
  const dom = await renderPage('?domain=DECOR&position=DESIGNER&scene=d3');
  try {
    const text = dom.window.document.querySelector('.entry-params').textContent;
    assert.match(text, /domain=DECOR/);
    assert.match(text, /不一致/);
    assert.equal(dom.window.document.querySelectorAll('.ev-table tbody tr').length, 17, '直链仍渲染完整样例');
  } finally {
    dom.window.close();
  }
});

// ===== profile 接台账：直接跑画像页里的接入代码块 =====
function runProfileBlock(seed) {
  const start = profileHtml.indexOf('// ===== 统一台账接入（批次 3）=====');
  const end = profileHtml.indexOf('// ===== 统一台账接入结束 =====');
  assert.ok(start > 0 && end > start, 'profile 必须保留统一台账接入块标记');
  const block = profileHtml.slice(start, end);

  const localStorage = createStorage(seed);
  const legacyShaped = { 'DIM-1': { pct: 61 } }; // 旧键拼装结果，应被台账覆盖/补全
  const context = {
    console, Date, Math, Object, JSON, Array, Number, String, isFinite,
    localStorage, URL, URLSearchParams,
    location: { search: '' },
    examResults: legacyShaped,
    CURRENT_DOMAIN: 'TRANSACTION',
  };
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(ledgerSource, context);
  vm.runInContext(block, context);
  return { context, localStorage, ledger: context.AcademyLedger };
}

test('profile loadAllData 用台账快照覆盖 examResults（含旧键迁移与台账独有成绩）', () => {
  const seed = {
    // 旧键：只有 DIM-1，且是通用历史成绩
    fs_exam_results: {
      'DIM-1': { pct: 61, timestamp: '2026-12-01T00:00:00.000Z' },
    },
    // 台账：只有页面考核写进去的 DIM-4
    fs_academy_ledger_v1: {
      version: 1,
      updatedAt: '2026-12-15T01:35:00.000Z',
      exams: {
        TRANSACTION: {
          'DIM-4': {
            domain: 'TRANSACTION',
            dim: 'DIM-4',
            best: 83,
            last: 83,
            lastTs: '2026-12-15T01:35:00.000Z',
            attempts: [{ id: 'exam-1', ts: '2026-12-15T01:35:00.000Z', pct: 83 }],
            count: 1,
            weak: false,
          },
        },
      },
      progress: { courses: { count: 2, dims: ['a', 'b'] }, practice: {} },
      migrations: {},
    },
  };
  const { context } = runProfileBlock(seed);
  const exam = context.examResults;

  assert.equal(exam['DIM-4'].pct, 83, '画像读到台账里 Page 写入的 DIM-4');
  assert.equal(exam['DIM-1'].pct, 61, '旧 fs_exam_results 仍经台账迁移后可见，历史不丢');
  assert.equal(exam['DIM-4'].best, 83);
  assert.equal(typeof exam['DIM-4'].count, 'number', '台账口径字段（次数）可供画像展示');
  assert.equal(context.AcademyLedger.snapshot({ domain: 'TRANSACTION' }).exams['DIM-1'].pct, 61);
});

test('profile 台账接入幂等：连续两次 loadAllData 不新增维度、不重复计次', () => {
  const seed = {
    fs_exam_results: { 'DIM-2': { pct: 74, timestamp: '2026-12-02T00:00:00.000Z' } },
  };
  const first = runProfileBlock(seed);
  const count1 = first.context.AcademyLedger.snapshot({ domain: 'TRANSACTION' }).exams['DIM-2'].count;
  const rawAfterFirst = first.localStorage.getItem('fs_academy_ledger_v1');

  const second = runProfileBlock({ ...seed, fs_academy_ledger_v1: rawAfterFirst });
  const snap2 = second.context.AcademyLedger.snapshot({ domain: 'TRANSACTION' });
  assert.equal(snap2.exams['DIM-2'].count, count1, '重复接入不重复计次');
  assert.equal(second.context.examResults['DIM-2'].pct, 74);
});

test('profile 页脚本顺序与交付物入口', () => {
  const ledgerIdx = profileHtml.indexOf('<script src="/js/academy-ledger.js"></script>');
  const personIdx = profileHtml.indexOf('<script src="/js/person.js"></script>');
  assert.ok(ledgerIdx > 0, 'profile 必须加载统一台账');
  assert.ok(personIdx > ledgerIdx, 'academy-ledger.js 必须插在 person.js 之前');
  assert.ok(profileHtml.includes("window.AcademyLedger.snapshot({ domain: CURRENT_DOMAIN })"), 'loadAllData 用台账快照覆盖');

  assert.match(profileHtml, /deliverableEntryHTML\(\)/, '头部操作区用条件渲染的交付物入口');
  assert.match(profileHtml, /交付物 · 带看样板/, '入口文案含交付物');
  assert.match(profileHtml, /academy\/practice\/practice-progress\.mjs/, '保留 #402 的练习口径，不回退');
});

// 直接跑画像页里的入口条件函数，验证按领域/岗位收敛
function runDeliverableEntry(domain, position) {
  const start = profileHtml.indexOf('function deliverableEntryHTML(){');
  const end = profileHtml.indexOf('// ===== 交付物入口结束 =====', start);
  assert.ok(start > 0 && end > start, 'profile 必须保留 deliverableEntryHTML 标记块');
  const source = profileHtml.slice(start, end);
  const context = { encodeURIComponent, Number, String, Array, Object, JSON, Math, isFinite };
  context.CURRENT_DOMAIN = domain;
  context.CURRENT_POSITION = position;
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(source + '\n__out = deliverableEntryHTML();', context);
  return context.__out;
}

test('交付物入口：TRANSACTION+BROKER 显示，DECOR / SPECIAL / 其他岗位不渲染', () => {
  const broker = runDeliverableEntry('TRANSACTION', 'BROKER');
  assert.match(broker, /^<a class="ph-btn" href="\/reports\/sample-b3\.html\?domain=TRANSACTION&position=BROKER&scene=b3"/);
  assert.match(broker, /交付物 · 带看样板/);

  const noPosition = runDeliverableEntry('TRANSACTION', '');
  assert.match(noPosition, /position=BROKER/, '未指定岗位时默认买卖经纪人');

  ['DECOR', 'SPECIAL', 'ASSET', 'AFTER'].forEach((domain) => {
    assert.equal(runDeliverableEntry(domain, 'BROKER'), '', `${domain} 不得渲染交付物入口`);
    assert.equal(runDeliverableEntry(domain, ''), '', `${domain}（无岗位）不得渲染交付物入口`);
  });
  assert.equal(runDeliverableEntry('TRANSACTION', 'LEASE'), '', '交易域租赁岗无 b3 卡，不渲染');
  assert.equal(runDeliverableEntry('TRANSACTION', 'NEW_HOME'), '', '交易域新房岗无 b3 卡，不渲染');
});

// 直接跑工作台场景卡里的入口条件片段，验证只在该卡上下文出现
function runWorkspaceSampleRow(stage, position, domainMap) {
  const start = workspaceHtml.indexOf('// 批次 3：仅 BROKER 的 b3 带看卡挂交付物入口');
  const end = workspaceHtml.indexOf('var speechBlocks', start);
  assert.ok(start > 0 && end > start, 'workspace 必须保留 b3 场景卡入口片段');
  const snippet = workspaceHtml.slice(start, end);
  const context = {
    encodeURIComponent, console,
    currentPosition: position,
    ROLE_DOMAIN_MAP: domainMap,
    m: { stage: stage },
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(snippet + '\n__out = reportSampleRow;', context);
  return context.__out;
}

test('workspace b3 卡入口：只在 BROKER/TRANSACTION 的 b3 卡出现，不扩散到其他域或阶段', () => {
  const map = { BROKER: 'TRANSACTION', LEASE: 'TRANSACTION', NEW_HOME: 'TRANSACTION', ELDER: 'SPECIAL', TRAVEL: 'SPECIAL', COMMERCIAL: 'SPECIAL' };

  const ok = runWorkspaceSampleRow('b3', 'BROKER', map);
  assert.match(ok, /report-sample-row/);
  assert.match(ok, /domain=TRANSACTION&position=BROKER&scene=b3/);

  assert.equal(runWorkspaceSampleRow('b1', 'BROKER', map), '', '非 b3 阶段不出现');
  assert.equal(runWorkspaceSampleRow('b4', 'BROKER', map), '', '非 b3 阶段不出现');
  assert.equal(runWorkspaceSampleRow('e3', 'ELDER', map), '', '特殊居住 e3 卡不出现');
  assert.equal(runWorkspaceSampleRow('t3', 'TRAVEL', map), '', '旅居 t3 卡不出现');
  assert.equal(runWorkspaceSampleRow('c3', 'COMMERCIAL', map), '', '商业 c3 卡不出现');
  assert.equal(runWorkspaceSampleRow('l3', 'LEASE', map), '', '租赁 l3 卡不出现');
  assert.equal(runWorkspaceSampleRow('n3', 'NEW_HOME', map), '', '新房 n3 卡不出现');
  assert.equal(runWorkspaceSampleRow('b3', 'ELDER', map), '', '即使阶段名撞成 b3，非 BROKER 也不出现');
});

test('直链误入仍提示参数不一致', async () => {
  const dom = await renderPage('?domain=SPECIAL&position=ELDER&scene=e3');
  try {
    const text = dom.window.document.querySelector('.entry-params').textContent;
    assert.match(text, /domain=SPECIAL/);
    assert.match(text, /不一致/);
    assert.equal(dom.window.document.querySelectorAll('.ev-table tbody tr').length, 17, '直链仍渲染完整样例');
  } finally {
    dom.window.close();
  }
});
