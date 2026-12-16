const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { JSDOM } = require('jsdom');

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://fengsheng.tech/evidence-package/',
});
global.window = dom.window;
global.document = dom.window.document;

const adapter = require('../lib/evidence/data-adapter.js');
window.EvidenceAdapter = adapter;
require('../lib/evidence/evidence-link.js');
const EvidenceLink = window.EvidenceLink;

const TODAY = new Date('2026-12-13T12:00:00Z');

function rawEntry(overrides) {
  return {
    id: 'E-1',
    name: '示例结论',
    entryType: 'POL',
    ola: '示例一句话结论',
    lastVerified: '2026-12-01',
    legalRef: '《中华人民共和国民法典》第五百七十七条',
    source: '公开依据',
    authority: 'official',
    ...overrides,
  };
}

test('export partition excludes soft-expired and L3-blocked entries with reasons', () => {
  const result = adapter.partitionForExport([
    rawEntry({ id: 'fresh' }),
    rawEntry({ id: 'stale', lastVerified: '2026-01-01' }),
    rawEntry({ id: 'blocked', l3_blocked: true }),
  ], { today: TODAY });

  assert.deepEqual(result.entries.map(e => e.entry_id), ['fresh']);
  assert.deepEqual(
    result.excluded.map(e => [e.entry_id, e.reason]).sort(),
    [['blocked', 'hard_blocked'], ['stale', 'soft_expired']],
  );
});

test('export partition requires an evidence anchor and explicit lastVerified', () => {
  const result = adapter.partitionForExport([
    rawEntry({ id: 'no-evidence', legalRef: '', source: '' }),
    rawEntry({ id: 'explicit-no-law', legalRef: '无直接法条', dataSource: [], source: '' }),
    rawEntry({
      id: 'no-law-but-data',
      legalRef: '无直接法条',
      dataSource: [{ name: '北京市人民政府政策通知', url: 'https://example.com/policy' }],
      source: '',
    }),
    rawEntry({ id: 'no-date', lastVerified: '' }),
    rawEntry({
      id: 'structured-source',
      legalRef: '',
      source: '',
      dataSource: [{
        name: '北京市人民政府政策通知',
        site: '北京市人民政府',
        url: 'https://www.beijing.gov.cn/example',
        date: '2026-12-01',
      }],
    }),
  ], { today: TODAY });

  assert.deepEqual(result.entries.map(e => e.entry_id), ['no-law-but-data', 'structured-source']);
  assert.deepEqual(
    result.excluded.map(e => [e.entry_id, e.reason]).sort(),
    [['explicit-no-law', 'no_evidence'], ['no-date', 'missing_date'], ['no-evidence', 'no_evidence']],
  );
});

test('expiry uses entry.lastVerified and rejects an invalid verification date', () => {
  const adapted = adapter.adaptEntry(rawEntry({
    lastVerified: '2026-01-01',
    evidence: undefined,
  }));
  adapted.evidence = [{
    type: 'policy',
    title: '较新的证据日期不能覆盖词条核验日期',
    verified_date: '2026-12-01',
    authority_level: 'A',
  }];

  assert.equal(adapter.assessExpiry(adapted, TODAY).status, 'soft_expired');

  const invalid = adapter.adaptEntry(rawEntry({ lastVerified: 'not-a-date' }));
  const assessment = adapter.assessExpiry(invalid, TODAY);
  assert.equal(assessment.status, 'hard_blocked');
  assert.equal(assessment.reason, 'invalid_last_verified');
});

test('adapter preserves stance, real confirmer fields, and structured dataSource', () => {
  const source = {
    name: '首都之窗',
    site: '北京市人民政府',
    url: 'https://www.beijing.gov.cn/example',
    date: '2026-11-30',
  };
  const adapted = adapter.adaptEntry(rawEntry({
    stance: 'buyer',
    signedBy: '张顾问',
    verifiedBy: '李顾问',
    owner: '王运营',
    dataSource: [source],
  }));

  assert.equal(adapted.stance, 'buyer');
  assert.equal(adapted.signedBy, '张顾问');
  assert.equal(adapted.verifiedBy, '李顾问');
  assert.equal(adapted.owner, '王运营');
  assert.deepEqual(adapted.dataSource, [source]);
  assert.ok(adapted.evidence.some(ev => ev.url === source.url && ev.title === source.name));

  assert.equal(adapter.adaptEntry(rawEntry({ stance: 'neutral' })).stance, 'neutral');
  assert.equal(adapter.adaptEntry(rawEntry({ stance: 'unknown' })).stance, null);
  assert.equal(adapter.adaptEntry(rawEntry({})).stance, null);
});

test('EvidenceLink renders only a valid stance and never invents an institution confirmer', () => {
  const confirmed = EvidenceLink.render(rawEntry({ stance: 'seller', signedBy: '张顾问' }));
  assert.match(confirmed, /data-stance="seller"/);
  assert.match(confirmed, /卖方/);
  assert.match(confirmed, /由 张顾问 确认/);
  assert.doesNotMatch(confirmed, /风声信息咨询/);

  const missing = EvidenceLink.render(rawEntry({ stance: undefined }));
  assert.doesNotMatch(missing, /el-stance/);
  assert.match(missing, /顾问确认：待登记/);
  assert.doesNotMatch(missing, /风声信息咨询/);

  const invalid = EvidenceLink.render(rawEntry({ stance: 'unknown' }));
  assert.doesNotMatch(invalid, /el-stance/);

  const ownerOnly = EvidenceLink.render(rawEntry({ owner: '王运营' }));
  assert.doesNotMatch(ownerOnly, /王运营/);
  assert.doesNotMatch(ownerOnly, /由 王运营 确认/);
  assert.match(ownerOnly, /顾问确认：待登记/);
});

test('EvidenceLink escapes evidence text and only links HTTP(S) URLs', () => {
  const html = EvidenceLink.render(rawEntry({
    legalRef: '<img src=x onerror=alert(1)>',
    source: '<script>alert(1)</script>',
    source_url: 'javascript:alert(1)',
  }));

  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.doesNotMatch(html, /href="javascript:/);
  assert.match(html, /&lt;img src=x/);

  const newSchemaHtml = EvidenceLink.render(rawEntry({
    authority: 'derived',
    evidence: [{
      type: 'experience',
      title: '新 schema 证据',
      source_name: '测试来源',
      url: 'https://example.com/source',
      authority_level: 'C',
      evidence_state: '"><img src=x onerror=alert(1)>',
      verified_date: '2026-12-01',
    }],
  }));
  assert.doesNotMatch(newSchemaHtml, /<img src=x/);
  assert.match(newSchemaHtml, /ev-state-traceable/);
});

const pageHTML = fs.readFileSync(path.join(__dirname, '../evidence-package/index.html'), 'utf8');

async function loadExportPage(search, entriesByID) {
  const requests = [];
  const pageDom = new JSDOM(pageHTML, {
    url: `https://fengsheng.tech/evidence-package/${search}`,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const { window: w } = pageDom;
  w.EvidenceAdapter = adapter;
  w.EvidenceLink = EvidenceLink;
  w.fetch = async (url) => {
    requests.push(String(url));
    const parsed = new URL(String(url), 'https://fengsheng.tech');
    let entry = null;
    if (parsed.pathname === '/api/entry') {
      entry = entriesByID[parsed.searchParams.get('id')];
    } else if (parsed.pathname === '/api/search/v2') {
      const id = parsed.searchParams.get('q').replace(/^id:/, '');
      entry = entriesByID[id];
    }
    return {
      ok: !!entry,
      status: entry ? 200 : 404,
      json: async () => entry ? { ...entry } : { results: [] },
    };
  };
  w.print = () => { w.__printCalled = true; };
  w.URL.createObjectURL = (blob) => { w.__lastBlob = blob; return 'blob:evidence-test'; };
  w.URL.revokeObjectURL = () => {};
  w.HTMLAnchorElement.prototype.click = function () {};
  w.Blob = class {
    constructor(parts) { this.parts = parts; }
  };

  const scripts = [...w.document.querySelectorAll('script:not([src])')];
  for (const script of scripts) {
    if (!script.textContent.includes('fetchAndRender')) continue;
    w.eval(script.textContent);
  }
  await new Promise(resolve => setTimeout(resolve, 30));
  return {
    w,
    requests,
    output: () => w.document.getElementById('pkgContent').textContent,
    save: () => w.saveAsHTML(),
    downloadedHTML: () => w.__lastBlob ? w.__lastBlob.parts.join('') : '',
  };
}

test('ID export fetches entry details and saves only eligible rendered entries', async () => {
  const fresh = rawEntry({
    id: 'fresh',
    name: '可外发结论',
    ola: '可外发答案原文',
    dataSource: [{ name: '公开数据源', url: 'https://example.com/source' }],
  });
  const stale = rawEntry({
    id: 'stale',
    name: '过期秘密标题',
    ola: '过期答案不得出现在文件中',
    lastVerified: '2025-01-01',
  });
  const missing = rawEntry({
    id: 'missing',
    name: '无依据标题',
    ola: '无依据答案不得外发',
    legalRef: '',
    source: '',
    dataSource: [],
  });
  const page = await loadExportPage('?ids=fresh,stale,missing', { fresh, stale, missing });

  assert.ok(page.requests.some(url => url.startsWith('/api/entry?id=fresh')));
  assert.match(page.output(), /可外发结论/);
  assert.doesNotMatch(page.output(), /过期秘密标题/);
  assert.doesNotMatch(page.output(), /无依据标题/);
  assert.match(page.output(), /已排除 2 条/);
  assert.equal(page.w.document.querySelectorAll('.pkg-item').length, 1);

  page.save();
  const html = page.downloadedHTML();
  assert.match(html, /可外发答案原文/);
  assert.doesNotMatch(html, /过期秘密标题/);
  assert.doesNotMatch(html, /过期答案不得出现在文件中/);
  assert.doesNotMatch(html, /无依据标题/);
  assert.doesNotMatch(html, /无依据答案不得外发/);
});

test('cap-skill report-only mode rebuilds current totals without rewriting entries', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs245-report-'));
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'data', 'v3'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'tag_cap_skills.js'), path.join(dir, 'scripts/tag_cap_skills.js'));
  const entries = [
    { id: 'A', domain: '购房', cap_skills: ['CAP-SKILL-001'] },
    { id: 'B', domain: '购房', cap_skills: [] },
    { id: 'C', domain: '能力画像', cap_skills: ['CAP-ABIL-1'] },
  ];
  const qmap = {
    mapping: [{ skill_standard: 'CAP-SKILL-001', dim_id: 1, dim_name: '获客触达', title: '测试技能', keywords: [] }],
  };
  const entriesPath = path.join(dir, 'data/entries.json');
  fs.writeFileSync(entriesPath, JSON.stringify(entries));
  fs.writeFileSync(path.join(dir, 'data/v3/question_map.json'), JSON.stringify(qmap));
  const before = fs.readFileSync(entriesPath, 'utf8');

  const result = spawnSync(process.execPath, [path.join(dir, 'scripts/tag_cap_skills.js'), '--report-only'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(fs.readFileSync(entriesPath, 'utf8'), before);
  const report = JSON.parse(fs.readFileSync(path.join(dir, 'data/v3/cap-skill-gap-report.json'), 'utf8'));
  assert.equal(report.total_entries, 3);
  assert.equal(report.tagged, 1);
  assert.equal(report.coverage_pct, '50.0');
  assert.deepEqual(report.gap_skills, []);
});

test('all-ineligible export has empty state and cannot print or save', async () => {  const stale = rawEntry({
    id: 'stale-only',
    name: '仅过期标题',
    ola: '仅过期答案',
    lastVerified: '2025-01-01',
  });
  const page = await loadExportPage('?ids=stale-only', { 'stale-only': stale });

  assert.match(page.output(), /没有可外发的知识条目/);
  const print = page.w.document.getElementById('printPackage');
  const save = page.w.document.getElementById('savePackage');
  assert.equal(print.disabled, true);
  assert.equal(save.disabled, true);
  assert.equal(typeof page.w.saveAsHTML, 'function');
  page.w.saveAsHTML();
  assert.equal(page.downloadedHTML(), '');
  page.w.printPackage();
  assert.notEqual(page.w.__printCalled, true);
});

test('多来源 source_url 不得拼进同一个 href（线上 P0 回归）', () => {
  // 线上真实数据：DATA-BJ-WJ-001 的 source_url 是「来源名 + URL」用中文分号拼成的一整串
  const html = EvidenceLink.render(rawEntry({
    id: 'DATA-BJ-WJ-001',
    source_url: '58同城 https://bj.58.com/fangjia/1203/；搜狐 https://cul.sohu.com/a/1062516446_120848406；腾讯 https://news.qq.com/rain/a/20260701A01',
    authority: 'industry',
  }));

  const hrefs = Array.from(html.matchAll(/href="([^"]+)"/g), (m) => m[1]);

  assert.ok(hrefs.length >= 3, '多来源应渲染成多个独立链接');
  hrefs.forEach((href) => {
    assert.doesNotMatch(href, /；|;/, 'href 里不得出现分号拼接：' + href);
    assert.match(href, /^https?:\/\/[^\s]+$/, 'href 必须是单一合法 URL：' + href);
  });
  assert.equal(hrefs[0], 'https://bj.58.com/fangjia/1203/', '主来源必须排第一');
  assert.ok(hrefs.includes('https://cul.sohu.com/a/1062516446_120848406'), '第二来源要保留');
  assert.ok(hrefs.includes('https://news.qq.com/rain/a/20260701A01'), '第三来源要保留');
  assert.match(html, /查看原文 ↗/);
  assert.match(html, /原文2 ↗/);

  // 单 URL 行为不变
  const single = EvidenceLink.render(rawEntry({
    id: 'E-SINGLE',
    source_url: 'https://www.gov.cn/xinwen/2020-06/01/content_5516649.htm',
  }));
  const singleHrefs = Array.from(single.matchAll(/href="([^"]+)"/g), (m) => m[1]);
  assert.deepEqual(singleHrefs, ['https://www.gov.cn/xinwen/2020-06/01/content_5516649.htm']);
});
