/**
 * canonical + sitemap 断言（枢纽页逐页 / 词条页运行时 / sitemap 全量解析）
 * ============================================================================
 * A. 枢纽页 canonical：16 个可收录关键页各恰好 1 条、在 <head> 内、值为正式 URL、不带查询串；
 *    可收录页（reports，自 #486 开放索引）断言不带 noindex 且恰好 1 条 canonical。
 * A3. description 不写死条目数 + 正文词条数由 truth 注入：
 *    首页 / 场景导航的 meta description 非空，且不含 6,413、6,427 或「数字 + 条」组合；
 *    首页 description 另有 ≤78 字符上限（中文 SERP 截断线）；
 *    首页正文的可见词条数由 data-truth="summary.entries_total" + truth-loader 渲染，
 *    断言跑的是「读 truth 注入」链路，部署后 truth 回灌即自动变为 6,427，测试不用改。
 * B. 词条页 canonical：静态 HTML 不预置（id 只在运行时可知），由 applyCanonical() 生成：
 *      有 id → https://fengsheng.tech/entry/?id=<id>，重复调用不叠加；
 *      无 id → 不输出该标签，并清掉先前生成的（失败态不给搜索引擎错地址）。
 * C. sitemap：
 *      - 每条 <url> 都有 loc + lastmod；loc 为 https://fengsheng.tech/ 绝对地址且不带查询串；
 *      - lastmod 全为合法日历日期且不晚于今天，整体不再是一个统一日期；
 *      - noindex 页（meta robots / _headers 的 X-Robots-Tag）与 PROTECTED 路径零出现，
 *        PROTECTED 清单直接从 _worker.js 解析，避免测试里再抄一份；
 *      - 301 别名页（assessment/breeder/reply/skills/clients）零出现——收录应指向跳转后的正式页；
 *      - 关键页齐全。
 * 本文件零第三方依赖；不接入 ci.yml（不新增 job / check 名）。
 *
 * 运行：node --test tests/seo-canonical-sitemap.test.js
 * ============================================================================
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// ---------- 公共小工具 ----------
const headOf = (html) => {
  const i = html.toLowerCase().indexOf('</head>');
  return i === -1 ? html : html.slice(0, i);
};
const canonicalTags = (html) => [...html.matchAll(/<link\b[^>]*rel=["']canonical["'][^>]*>/gi)].map((m) => m[0]);
const canonicalHref = (tag) => (tag.match(/href=["']([^"']*)["']/i) || [])[1] || '';

// ---------- A. 枢纽页 canonical ----------
const CANONICAL_PAGES = {
  'index.html': 'https://fengsheng.tech/',
  'workspace/index.html': 'https://fengsheng.tech/workspace/',
  'knowledge/index.html': 'https://fengsheng.tech/knowledge/',
  'dictionary/index.html': 'https://fengsheng.tech/dictionary/',
  'academy/index.html': 'https://fengsheng.tech/academy/',
  'home-design/index.html': 'https://fengsheng.tech/home-design/',
  'care-test/index.html': 'https://fengsheng.tech/care-test/',
  'quality-test/index.html': 'https://fengsheng.tech/quality-test/',
  'decoder/index.html': 'https://fengsheng.tech/decoder/',
  'standard/index.html': 'https://fengsheng.tech/standard/',
  'mentor/index.html': 'https://fengsheng.tech/mentor/',
  'partner/index.html': 'https://fengsheng.tech/partner/',
  'wotu/index.html': 'https://fengsheng.tech/wotu/',
  'curation/index.html': 'https://fengsheng.tech/curation/',
  'knowledge/atlas/index.html': 'https://fengsheng.tech/knowledge/atlas/',
  'knowledge/quiz/index.html': 'https://fengsheng.tech/knowledge/quiz/',
  // LS11-106 余项：sitemap 内 13 个原先缺 canonical 的公开页
  'academy/core-courses/learn/index.html': 'https://fengsheng.tech/academy/core-courses/learn/',
  'academy/match/index.html': 'https://fengsheng.tech/academy/match/',
  'academy/ext-courses/index.html': 'https://fengsheng.tech/academy/ext-courses/',
  'academy/role-courses/index.html': 'https://fengsheng.tech/academy/role-courses/',
  'agent-academy/index.html': 'https://fengsheng.tech/agent-academy/',
  'toolkit/methodology/index.html': 'https://fengsheng.tech/toolkit/methodology/',
  'scene/index.html': 'https://fengsheng.tech/scene/',
  'ai-advisor/index.html': 'https://fengsheng.tech/ai-advisor/',
  'sales-champion/index.html': 'https://fengsheng.tech/sales-champion/',
  'trust-package/index.html': 'https://fengsheng.tech/trust-package/',
  'shuowenjiedao/index.html': 'https://fengsheng.tech/shuowenjiedao/',
  'purchase/index.html': 'https://fengsheng.tech/purchase/',
  'evidence/index.html': 'https://fengsheng.tech/evidence/',
  'ip-design/index.html': 'https://fengsheng.tech/ip-design/',
};

for (const [file, expected] of Object.entries(CANONICAL_PAGES)) {
  test(`${file}: canonical 唯一且在 head 内，值为 ${expected}`, () => {
    const html = read(file);
    const all = canonicalTags(html);
    assert.strictEqual(all.length, 1, `${file} 应恰好 1 条 canonical，实际 ${all.length} 条：${all.join(' | ')}`);
    assert.strictEqual(canonicalTags(headOf(html)).length, 1, `${file} 的 canonical 不在 <head> 内（搜索引擎会忽略）`);
    const href = canonicalHref(all[0]);
    assert.strictEqual(href, expected, `${file} canonical 值应为 ${expected}，实际 ${href}`);
    assert.ok(!href.includes('?'), `${file} canonical 不应带查询串：${href}`);
    assert.ok(!href.includes('#'), `${file} canonical 不应带锚点：${href}`);
  });
}

// ---------- A2. 可收录页：不带 noindex 且保留 canonical ----------
test('reports 自 #486 起开放索引：不带 noindex、有且仅有 1 条 canonical，workspace/decoder 可收录且保留', () => {
  const robotsTags = (html) => [...html.matchAll(/<meta\b[^>]*name=["']robots["'][^>]*>/gi)].map((m) => m[0]);
  const robotsNoindex = (html) => robotsTags(html).some((tag) => /noindex/i.test(tag));
  const headerNoindex = (p) => {
    const lines = read('_headers').split('\n');
    let current = null;
    for (const line of lines) {
      const s = line.trim();
      if (!s || s.startsWith('#')) continue;
      if (!line.startsWith(' ') && !line.startsWith('\t')) { current = s.startsWith('/') ? s : null; continue; }
      if (current && /^X-Robots-Tag:\s*noindex/i.test(s) && p.startsWith(current.replace(/\*$/, ''))) return true;
    }
    return false;
  };

  // PR #486「feat(reports): 提升报告正文专业排版并开放索引」把 /reports/ 从 noindex 改为可收录，
  // 本断言随该口径同步：页面不应再有 noindex，canonical 应保留且指向正式 URL。
  const reports = read('reports/index.html');
  assert.ok(robotsTags(reports).length >= 1, '前置条件：reports/index.html 应有 robots meta');
  assert.ok(!robotsNoindex(reports), 'reports/index.html 自 #486 起开放索引，不应再声明 noindex');
  assert.ok(!headerNoindex('/reports/'), '_headers 不应再对 /reports/ 设 X-Robots-Tag: noindex');
  const reportsCanonical = canonicalTags(reports);
  assert.strictEqual(reportsCanonical.length, 1, `reports 可收录，应有且仅有 1 条 canonical，实际 ${reportsCanonical.length} 条`);
  assert.strictEqual(canonicalTags(headOf(reports)).length, 1, 'reports 的 canonical 不在 <head> 内（搜索引擎会忽略）');
  assert.strictEqual(
    canonicalHref(reportsCanonical[0]),
    'https://fengsheng.tech/reports/',
    `reports canonical 值应为 https://fengsheng.tech/reports/，实际 ${canonicalHref(reportsCanonical[0])}`
  );

  [['workspace/index.html', '/workspace/'], ['decoder/index.html', '/decoder/']]
    .forEach(([file, p]) => {
      const html = read(file);
      assert.ok(!robotsNoindex(html), `${file} 不是 noindex，canonical 应保留`);
      assert.ok(!headerNoindex(p), `_headers 未对 ${p} 设 X-Robots-Tag: noindex，canonical 应保留`);
      assert.strictEqual(canonicalTags(html).length, 1, `${file} 可收录，应有且仅有 1 条 canonical`);
    });
});

// ---------- A3. description 不写死条目数 + 正文词条数由 truth 注入 ----------
const metaDescriptions = (html) => [...headOf(html).matchAll(/<meta\b[^>]*name=["']description["'][^>]*>/gi)]
  .map((m) => (m[0].match(/content=["']([^"']*)["']/i) || [])[1] || '');
// 条目数写死的三种形态：旧口径 6,413 / 新口径 6,427 / 任何「数字 + 条」
const COUNT_LEAK_RES = [/6[.,]?413/, /6[.,]?427/, /\d[\d,，.．]*\s*条/];

for (const [file, label] of [['index.html', '首页'], ['scene/index.html', '场景导航']]) {
  test(`${label} description 非空且不写死条目数（无 6,413 / 6,427 / 数字+条）`, () => {
    const list = metaDescriptions(read(file));
    assert.strictEqual(list.length, 1, `${file} 应恰好 1 条 meta description，实际 ${list.length} 条`);
    const desc = list[0];
    assert.ok(desc.trim().length > 0, `${file} description 为空`);
    COUNT_LEAK_RES.forEach((re) => {
      assert.ok(!re.test(desc), `${file} description 不应出现具体条目数（命中 ${re}）：${desc}`);
    });
  });
}

const TRUTH = JSON.parse(read('data/truth.json'));

test('首页 description ≤78 字符（中文 SERP 截断线，超出会被截尾）', () => {
  const desc = metaDescriptions(read('index.html'))[0] || '';
  const len = [...desc].length;
  assert.ok(len > 0, '首页 description 为空');
  assert.ok(len <= 78, `首页 description ${len} 字符，超过 78 会被搜索结果截尾：${desc}`);
});

test('首页正文词条数由 truth 注入（部署后随 truth 变为 6,427）', () => {
  const html = read('index.html');
  // 注释里的示例标签不参与判定（truth-loader 文档块也写着 data-truth 示例）
  const markup = html.split('\n').filter((l) => !/^\s*(\*|\/\/)/.test(l)).join('\n');
  const bound = [...markup.matchAll(/<[^>]*data-truth=["']summary\.entries_total["'][^>]*>/gi)]
    .map((m) => m[0]);
  assert.ok(bound.length >= 1, '首页正文没有 data-truth="summary.entries_total" 绑定，词条数会退回写死值');
  bound.forEach((tag) => {
    assert.ok(/data-format=["']int["']/i.test(tag), `正文词条数应声明 data-format="int"（千分位）：${tag}`);
  });
  assert.ok(/<script\b[^>]*data-truth-loader-inline="1"/i.test(html), '首页未内联 truth-loader，data-truth 绑定不会生效');

  // 抽出 truth-loader 的取值与格式化函数，用真实 truth.json 跑一遍注入链路
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(
    extractFunction(html, 'getTruthAtPath') + '\n' + extractFunction(html, 'formatValue')
      + '\nthis.pick = getTruthAtPath; this.fmt = formatValue;',
    sandbox
  );
  const raw = sandbox.pick(TRUTH, 'summary.entries_total');
  assert.strictEqual(raw, TRUTH.summary.entries_total, 'truth.json 缺 summary.entries_total 路径');
  assert.ok(Number.isFinite(Number(raw)), `truth 词条数不是数字：${raw}`);
  assert.strictEqual(sandbox.fmt(raw, 'int'), Number(raw).toLocaleString('en-US'),
    `truth 注入值与千分位口径不一致：${sandbox.fmt(raw, 'int')}`);
  // 部署口径：truth.json 回灌后同一链路输出 6,427，本断言不随页面文案改动
  assert.strictEqual(sandbox.fmt(6427, 'int'), '6,427', '千分位格式化异常，部署后正文数字对不上 6,427');
});

// ---------- B. 词条页 canonical（运行时按 id 生成） ----------
const ENTRY = read('entry/index.html');

function extractFunction(source, name) {
  const marker = 'function ' + name + '(';
  const start = source.indexOf(marker);
  assert.notStrictEqual(start, -1, `entry/index.html 缺函数 ${name}`);
  assert.strictEqual(source.indexOf(marker, start + 1), -1, `entry/index.html 出现重复函数 ${name}`);
  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  assert.fail(`entry/index.html 函数 ${name} 未闭合`);
}

// 最小 document 桩：只实现 applyCanonical 用到的 querySelector / createElement / head.appendChild
function makeDocument() {
  const head = {
    children: [],
    appendChild(node) {
      this.children.push(node);
      node.parentNode = this;
      return node;
    },
  };
  const doc = {
    head,
    createElement(tagName) {
      return {
        tagName,
        parentNode: null,
        attrs: {},
        setAttribute(k, v) { this.attrs[k] = String(v); },
        getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
        remove() {
          const i = head.children.indexOf(this);
          if (i >= 0) head.children.splice(i, 1);
          this.parentNode = null;
        },
      };
    },
    querySelector(sel) {
      if (sel !== 'link[rel="canonical"]') return null;
      return head.children.find((n) => n.attrs.rel === 'canonical') || null;
    },
  };
  return doc;
}

function loadApplyCanonical(doc) {
  const sandbox = { document: doc, encodeURIComponent };
  vm.createContext(sandbox);
  vm.runInContext(extractFunction(ENTRY, 'applyCanonical') + '\nthis.applyCanonical = applyCanonical;', sandbox);
  return sandbox.applyCanonical;
}

const canonicalLinks = (doc) => doc.head.children.filter((n) => n.attrs.rel === 'canonical');

test('entry 页静态 HTML 不预置 canonical（id 只在运行时可知）', () => {
  assert.strictEqual(canonicalTags(ENTRY).length, 0, 'entry/index.html 不应预置 canonical');
  assert.ok(ENTRY.includes('applyCanonical(entryId);'), '页面未按解析出的 entryId 调用 applyCanonical');
});

test('entry 有 id：输出 /entry/?id=<id>，重复调用不叠加', () => {
  const doc = makeDocument();
  const applyCanonical = loadApplyCanonical(doc);
  assert.strictEqual(applyCanonical('OWN-DSP-014'), 'https://fengsheng.tech/entry/?id=OWN-DSP-014');
  let links = canonicalLinks(doc);
  assert.strictEqual(links.length, 1, `canonical 应恰好 1 条，实际 ${links.length}`);
  assert.strictEqual(links[0].tagName, 'link', 'canonical 应挂在 <link> 上');
  assert.strictEqual(links[0].attrs.href, 'https://fengsheng.tech/entry/?id=OWN-DSP-014');

  applyCanonical('PRE-CONT-001');
  links = canonicalLinks(doc);
  assert.strictEqual(links.length, 1, `重复调用后仍应 1 条，实际 ${links.length}`);
  assert.strictEqual(links[0].attrs.href, 'https://fengsheng.tech/entry/?id=PRE-CONT-001', 'href 未随 id 更新');
});

test('entry 有 id：特殊字符做 URL 编码', () => {
  const doc = makeDocument();
  loadApplyCanonical(doc)('A B&1/2');
  const links = canonicalLinks(doc);
  assert.strictEqual(links.length, 1, 'canonical 应恰好 1 条');
  assert.strictEqual(links[0].attrs.href, 'https://fengsheng.tech/entry/?id=A%20B%261%2F2', 'canonical 未做 URL 编码');
});

test('entry 无 id：不输出 canonical，并清掉已有 canonical', () => {
  for (const empty of ['', null, undefined]) {
    const doc = makeDocument();
    const applyCanonical = loadApplyCanonical(doc);
    assert.strictEqual(applyCanonical(empty), '', `缺 id（${String(empty)}）时返回值应为空串`);
    assert.strictEqual(canonicalLinks(doc).length, 0, `缺 id（${String(empty)}）时不应输出 canonical`);
  }
  const doc = makeDocument();
  const applyCanonical = loadApplyCanonical(doc);
  applyCanonical('OWN-DSP-014');
  assert.strictEqual(canonicalLinks(doc).length, 1, '前置条件：应先有 1 条 canonical');
  applyCanonical('');
  assert.strictEqual(canonicalLinks(doc).length, 0, '缺 id 时应移除已有 canonical');
});

// ---------- C. sitemap ----------
const SITEMAP = read('sitemap.xml');
const SITE = 'https://fengsheng.tech';
const urlBlocks = [...SITEMAP.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1]);
const locOf = (block) => (block.match(/<loc>([\s\S]*?)<\/loc>/) || [])[1]?.trim();
const lastmodOf = (block) => (block.match(/<lastmod>([\s\S]*?)<\/lastmod>/) || [])[1]?.trim();
const LOCS = urlBlocks.map(locOf);
const toPath = (loc) => loc.slice(SITE.length) || '/';

// 合法日历日期（含闰年回环校验，防 2026-02-30 这类假日期）
function isValidDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return false;
  const [y, m, d] = String(s).split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}
const TODAY = new Date().toISOString().slice(0, 10);

// noindex 判定：meta robots + _headers 的 X-Robots-Tag + _worker.js 的 PROTECTED_*
const NOINDEX_META = new Set();
for (const loc of LOCS) {
  const p = toPath(loc);
  const file = p === '/' ? 'index.html' : path.join(p.replace(/^\//, ''), 'index.html');
  if (!fs.existsSync(path.join(ROOT, file))) continue;
  const html = read(file);
  const robots = [...html.matchAll(/<meta\b[^>]*name=["']robots["'][^>]*>/gi)].map((m) => m[0]);
  if (robots.some((tag) => /noindex/i.test(tag))) NOINDEX_META.add(p);
}

const HEADERS_NOINDEX_PREFIXES = (() => {
  const lines = read('_headers').split('\n');
  const out = [];
  let current = null;
  for (const line of lines) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    if (!line.startsWith(' ') && !line.startsWith('\t')) {
      current = s.startsWith('/') ? s : null;
      continue;
    }
    if (current && /^X-Robots-Tag:\s*noindex/i.test(s)) out.push(current.replace(/\*$/, ''));
  }
  return out;
})();

const WORKER = read('_worker.js');
const protectedFromWorker = (() => {
  const quotedIn = (blockName, re) => {
    const m = WORKER.match(re);
    assert.ok(m, `_worker.js 缺 ${blockName}`);
    const body = m[1]
      .split('\n')
      .filter((l) => !l.trim().startsWith('//'))
      .join('\n');
    return [...body.matchAll(/'([^']+)'/g)].map((x) => x[1]);
  };
  return {
    pages: quotedIn('PROTECTED_PAGES', /const PROTECTED_PAGES = new Set\(\[([\s\S]*?)\]\);/),
    prefixes: quotedIn('PROTECTED_PREFIXES', /const PROTECTED_PREFIXES = \[([^\]]*)\];/),
  };
})();

// 301 别名页（线上实测评估：/assessment/→/care-test/ 等），收录应指向正式页
const REDIRECT_ALIASES = ['/assessment/', '/breeder/', '/reply/', '/skills/', '/clients/'];

// git 记录的真实内容日期就是 2026-11-27 的页面：9bea3f2「fix(v2.2): 全面移动端适配」
// 之后这些页面没有任何提交，lastmod 保留真实值；其余页面一律不得再出现 11-27。
const UNCHANGED_SINCE_1127 = new Set([
  '/toolkit/methodology/', '/standard/', '/purchase/', '/ip-design/', '/privacy/', '/terms/',
]);

const KEY_PAGES = [
  '/', '/workspace/', '/knowledge/', '/knowledge/atlas/', '/knowledge/quiz/',
  '/dictionary/', '/academy/', '/academy/core-courses/', '/academy/core-courses/learn/',
  '/academy/practice/', '/academy/exam/', '/academy/match/', '/academy/profile/', '/academy/ext-courses/',
  '/academy/role-courses/',
  '/care-test/', '/home-design/', '/scene/', '/toolkit/', '/toolkit/methodology/', '/standard/',
  '/partner/', '/wotu/', '/mentor/', '/curation/', '/decoder/',
  '/ai-advisor/', '/sales-champion/', '/trust-package/', '/about/', '/agent-academy/',
  '/purchase/', '/s1-report/', '/evidence/', '/ip-design/', '/privacy/', '/terms/',
];

test('sitemap 结构：每条 url 都有 loc + lastmod，loc 绝对且不带查询串', () => {
  assert.ok(SITEMAP.includes('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"'), '缺 sitemap 命名空间');
  assert.ok(urlBlocks.length >= 30, `URL 数偏少（${urlBlocks.length}），关键页可能漏收录`);
  assert.strictEqual(LOCS.length, urlBlocks.length, '存在缺 <loc> 的 <url>');
  urlBlocks.forEach((b, i) => {
    const loc = locOf(b);
    assert.ok(loc, `第 ${i + 1} 条 url 缺 loc`);
    assert.ok(loc.startsWith(SITE + '/'), `loc 不是本站绝对地址：${loc}`);
    assert.ok(!loc.includes('?'), `loc 不应带查询串：${loc}`);
    assert.ok(isValidDate(lastmodOf(b)), `loc ${loc} 的 lastmod 非法：${lastmodOf(b)}`);
  });
  assert.strictEqual(new Set(LOCS).size, LOCS.length, 'sitemap 存在重复 loc');
});

test('sitemap lastmod：全为合法日期、不晚于今天、且不再是统一一个日期', () => {
  const dates = urlBlocks.map(lastmodOf);
  dates.forEach((d) => {
    assert.ok(isValidDate(d), `lastmod 非法日期：${d}`);
    assert.ok(d <= TODAY, `lastmod 晚于今天（未来日）：${d} > ${TODAY}`);
  });
  assert.ok(new Set(dates).size >= 3, `lastmod 仍像统一拍的日期：${[...new Set(dates)].join(',')}`);
});

test('sitemap lastmod：2026-11-27 只允许出现在 git 证实未改动的页面', () => {
  const offenders = urlBlocks
    .filter((b) => lastmodOf(b) === '2026-11-27')
    .map((b) => toPath(locOf(b)))
    .filter((p) => !UNCHANGED_SINCE_1127.has(p));
  assert.strictEqual(offenders.length, 0, `以下页面 lastmod 仍是旧统一日期 2026-11-27：${offenders.join(', ')}`);
});

test('sitemap 排除 noindex 页（meta robots / X-Robots-Tag）', () => {
  const leaked = LOCS.map(toPath).filter((p) => NOINDEX_META.has(p)
    || HEADERS_NOINDEX_PREFIXES.some((prefix) => p.startsWith(prefix)));
  assert.strictEqual(leaked.length, 0, `sitemap 含 noindex 页：${leaked.join(', ')}`);
});

test('sitemap 排除 PROTECTED 路径（清单取自 _worker.js）', () => {
  assert.ok(protectedFromWorker.pages.length >= 6, '未解析到 PROTECTED_PAGES，测试口径失效');
  const leaked = LOCS.map(toPath).filter((p) => protectedFromWorker.pages.includes(p)
    || protectedFromWorker.pages.includes(p.replace(/\/$/, ''))
    || protectedFromWorker.prefixes.some((prefix) => p.startsWith(prefix)));
  assert.strictEqual(leaked.length, 0, `sitemap 含内部门禁页：${leaked.join(', ')}`);
});

test('sitemap 不含 301 别名页（收录指向跳转后的正式页）', () => {
  const leaked = LOCS.map(toPath).filter((p) => REDIRECT_ALIASES.includes(p));
  assert.strictEqual(leaked.length, 0, `sitemap 含 301 别名页：${leaked.join(', ')}`);
});

test('sitemap 关键页齐全', () => {
  const paths = new Set(LOCS.map(toPath));
  const missing = KEY_PAGES.filter((p) => !paths.has(p));
  assert.strictEqual(missing.length, 0, `sitemap 缺关键页：${missing.join(', ')}`);
  assert.ok(!paths.has('/gate/'), 'sitemap 不应含 /gate/（该页 noindex）');
});

// ---------- 汇总提示（不参与判定） ----------
test('诊断信息', () => {
  console.log(`     sitemap URL 数：${LOCS.length}；lastmod 取值：${[...new Set(urlBlocks.map(lastmodOf))].sort().join(', ')}`);
  console.log(`     noindex meta 页：${[...NOINDEX_META].sort().join(', ') || '（无）'}`);
  console.log(`     _headers noindex 前缀：${HEADERS_NOINDEX_PREFIXES.join(', ') || '（无）'}`);
  assert.ok(true);
});
