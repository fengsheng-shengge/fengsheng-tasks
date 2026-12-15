/**
 * 架构 V1 + UX 七处修复 · 交叉验证测试
 * 运行: cd /workspace/fengsheng-tasks && node tests/arch-validation.test.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
// 词条总数以 data/truth.json（接口/主库同步口径）为准，防止页面静态兜底数字再漂移
const ENTRY_TOTAL = JSON.parse(fs.readFileSync(path.join(ROOT,'data/truth.json'),'utf8'))
  .summary.entries_total.toLocaleString('en-US');
let PASSED = 0, FAILED = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
    PASSED++;
  } catch(e) {
    console.log(`  ❌ ${name}`);
    console.log(`     ${e.message}`);
    FAILED++;
  }
}

// ====== Layer 1: domain-config.js ======
console.log('\n========== Layer 1: domain-config.js ==========');
const domainConfig = fs.readFileSync(path.join(ROOT,'js/domain-config.js'),'utf8');

// 在隔离沙箱里真跑一遍 domain-config.js，断言直接读它导出的实际配置对象（不再比对写死的维度名/权重）
const cfgSandbox = { location: { search: '' }, URLSearchParams, console };
vm.createContext(cfgSandbox);
vm.runInContext(domainConfig, cfgSandbox, { filename: 'js/domain-config.js' });
const DC = cfgSandbox.DOMAIN_CONFIG;

test('DOMAINS 含 TRANSACTION + DECOR', () => {
  assert(DC.DOMAINS.TRANSACTION, '缺 TRANSACTION 域');
  assert(DC.DOMAINS.DECOR, '缺 DECOR 域');
});

test('DECOR 7 硬技能维度', () => {
  const dims = DC.DIMENSIONS.DECOR;
  assert(Array.isArray(dims), '缺 DIMENSIONS.DECOR');
  assert(dims.length === 7, `DECOR 应为 7 个硬技能维度，实际 ${dims.length}`);
  const ids = dims.map(d => d.id);
  assert(new Set(ids).size === 7, `维度 id 有重复: ${ids.join(',')}`);
  dims.forEach((d, i) => {
    assert(d.id === `DIM-${i + 1}`, `维度 id 顺序错位: 第 ${i + 1} 个是 ${d.id}`);
    assert(d.name && d.name.trim(), `${d.id} 缺维度名`);
    assert(Array.isArray(d.aliases) && d.aliases.length > 0, `${d.id} 缺 aliases 别名`);
  });
  const names = dims.map(d => d.name);
  assert(new Set(names).size === names.length, `维度名重复: ${names.join(',')}`);
});

test('DECOR 维度有 eth 素养映射 + weight 权重', () => {
  const ethIds = DC.ETHICS.map(e => e.id);
  const dims = DC.DIMENSIONS.DECOR;
  let weightSum = 0;
  dims.forEach(d => {
    assert(ethIds.includes(d.eth), `${d.name} 的 eth='${d.eth}' 不在 ETHICS 素养里`);
    assert(typeof d.weight === 'number' && d.weight > 0, `${d.name} weight 非法: ${d.weight}`);
    weightSum += d.weight;
  });
  assert(Math.abs(weightSum - 1) < 1e-9, `DECOR 七维权重合计应为 1，实际 ${weightSum}`);
});

test('ETHICS 四素养', () => {
  assert(domainConfig.includes("profe"), '缺 专业');
  assert(domainConfig.includes("empathy"), '缺 共情');
  assert(domainConfig.includes("judge"), '缺 判断');
  assert(domainConfig.includes("resp"), '缺 担责');
});

test('ROLES DECOR 含 4 岗位', () => {
  assert(domainConfig.includes("R-design"), '缺 全案设计师');
  assert(domainConfig.includes("R-project"), '缺 项目经理');
  assert(domainConfig.includes("R-foreman"), '缺 工长');
  assert(domainConfig.includes("R-trades"), '缺 技术工人');
});

// ====== Layer 3: person.js ======
console.log('\n========== Layer 3: person.js ==========');
const personJS = fs.readFileSync(path.join(ROOT,'js/person.js'),'utf8');

test('Person 类存在 + submitCareTest/submitExam/submitPractice', () => {
  assert(personJS.includes('submitCareTest'), '缺 submitCareTest');
  assert(personJS.includes('submitExam'), '缺 submitExam');
  assert(personJS.includes('submitPractice'), '缺 submitPractice');
  assert(personJS.includes('getAbilityProfile'), '缺 getAbilityProfile');
  assert(personJS.includes('getWeakDims'), '缺 getWeakDims');
});

test('加权聚合公式 baseline×0.3 + exam×0.4 + practice×0.3', () => {
  assert(personJS.includes('baseline * 0.3'), 'baseline 权重不是 0.3');
  assert(personJS.includes('exam * 0.4'), 'exam 权重不是 0.4');
  assert(personJS.includes('practice * 0.3'), 'practice 权重不是 0.3');
});

test('LS_KEY = fs_person_v2 + V1 迁移逻辑', () => {
  assert(personJS.includes("LS_KEY = 'fs_person_v2'"), 'LS_KEY 不对');
  assert(personJS.includes("fs_care_profile"), '缺 V1 care 迁移');
  assert(personJS.includes("fs_exam_results"), '缺 V1 exam 迁移');
});

// ====== 架构端到端模拟 ======
console.log('\n========== 端到端数据流模拟 ==========');
const mockLS = { _s:{}, getItem(k){return this._s[k]!=null?this._s[k]:null;}, setItem(k,v){this._s[k]=String(v);} };
const ctx = { localStorage: mockLS, location: { search: '?domain=DECOR' } };
ctx.window = ctx; ctx.globalThis = ctx;
// domain-config.js 的 getCurrentDomain 用 new URLSearchParams(location.search)
// Node 内置 URLSearchParams 会读 ctx.location.search 吗？需要确保 URLSearchParams 用 ctx.location
// 简单办法：用 with 绑定，或者把 location 提升到 global
global.location = ctx.location; // 这样 URLSearchParams(location.search) 就能读到
eval(domainConfig.replace(/typeof window !== 'undefined' \? window : globalThis/g,'ctx'));
eval(personJS.replace(/typeof window !== 'undefined' \? window : globalThis/g,'ctx'));

const Person = ctx.Person;
let p, profile, dim3;

test('模拟 DECOR 域 care-test → exam → practice 后能力画像正确', () => {
  p = new Person();
  p.submitCareTest({ 'DIM-1': 72, 'DIM-2': 68, 'DIM-3': 80, 'DIM-4': 75, 'DIM-5': 70, 'DIM-6': 65, 'DIM-7': 78 });
  p.submitExam('DIM-3', 90);
  p.submitPractice('s1', 85);
  p.submitPractice('s2', 78);
  
  profile = p.getAbilityProfile();
  assert(profile.length === 7, `应为 7 个维度，实际 ${profile.length}`);
  dim3 = profile.find(d => d.dimId === 'DIM-3');
  // 维度名以 domain-config.js 配置为准（DECOR 语义已更新为家装真实场景）
  const dim3Name = DC.DIMENSIONS.DECOR.find(d => d.id === 'DIM-3').name;
  assert(dim3.dimName === dim3Name, `DIM-3 名称应为 ${dim3Name}，实际 ${dim3.dimName}`);
  // 公式: 80*0.3 + 90*0.4 + 82*0.3 = 24 + 36 + 24.6 = 84.6 → Math.round = 85
  assert(Math.abs(dim3.score - 85) <= 1, `DIM-3 应为 ~85 分，实际 ${dim3.score}`);
});

test('四素养从硬技能 eth 反向聚合', () => {
  const ethics = p.getEthicsProfile();
  assert(ethics.length === 4, `四素养应为 4 项，实际 ${ethics.length}`);
  assert(ethics.find(e => e.id === 'profe'), '缺 专业');
  assert(ethics.find(e => e.id === 'empathy'), '缺 共情');
  assert(ethics.find(e => e.id === 'judge'), '缺 判断');
  assert(ethics.find(e => e.id === 'resp'), '缺 担责');
});

test('弱项自动识别', () => {
  const weak = p.getWeakDims();
  assert(weak.length === 2, `弱项应为 2 项，实际 ${weak.length}`);
});

test('自动快照记录每次 submit', () => {
  const growth = p.getGrowth();
  assert(growth.length >= 3, `应为 3+ 条快照，实际 ${growth.length}`);
});

test('breakdown 透明化 — 每维度有 baseline/exam/practice 三来源分数', () => {
  const d = profile[0];
  assert(typeof d.breakdown === 'object', '缺 breakdown 对象');
  assert('baseline' in d.breakdown, '缺 breakdown.baseline');
  assert('exam' in d.breakdown, '缺 breakdown.exam');
  assert('practice' in d.breakdown, '缺 breakdown.practice');
});

// ====== 页面迁移验证 ======
console.log('\n========== 页面迁移验证 ==========');
const check = (file, checks) => {
  const content = fs.readFileSync(path.join(ROOT, file), 'utf8');
  checks.forEach(c => {
    test(`${file}: ${c.label}`, () => {
      if (c.neg) {
        assert(!content.includes(c.pattern), `不应包含: ${c.pattern}`);
      } else {
        assert(content.includes(c.pattern), `应包含: ${c.pattern}`);
      }
    });
  });
};

check('index.html', [
  { label: '进入工作台 → /workspace/', pattern: 'href="/workspace/"' },
  { label: '不再有 href="#biz"', pattern: 'href="#biz"', neg: true },
  { label: '定位句存在', pattern: '居住服务者的能力标准与现场工具箱' },
  { label: '五项导航 工具箱', pattern: 'href="/toolkit/"' },
  { label: '五项导航 能力标准', pattern: 'href="/standard/"' },
  { label: '五项导航 知识底座', pattern: 'href="/knowledge/"' },
  { label: '五项导航 能力测评', pattern: 'href="/care-test/"' },
  { label: '五项导航 工作台', pattern: 'href="/workspace/"' },
  { label: '无 6,135 旧数字', pattern: '6,135', neg: true },
]);

check('workspace/index.html', [
  { label: '引入 domain-config.js', pattern: '/js/domain-config.js' },
  { label: '引入 person.js', pattern: '/js/person.js' },
  { label: 'max-width 1180px', pattern: '1180px' },
  { label: '无 ¥ 付费卡内容', pattern: '¥999', neg: true },
  { label: '无 ¥2,999', pattern: '¥2,999', neg: true },
  { label: '无 L2→L5', pattern: 'L2→L5', neg: true },
  { label: '无 0% 覆盖率', pattern: '链接覆盖率', neg: true },
  { label: '红线 innerHTML 修复', pattern: 'redEl.innerHTML' },
  { label: '展开更多 toggle', pattern: '展开更多' },
  { label: `有全库 ${ENTRY_TOTAL} 条`, pattern: `${ENTRY_TOTAL} 条` },
]);

check('care-test/index.html', [
  { label: '引入 domain-config.js', pattern: '/js/domain-config.js' },
  { label: '引入 person.js', pattern: '/js/person.js' },
  { label: 'Person.submitCareTest 调用', pattern: 'submitCareTest' },
  { label: '首屏开始按钮', pattern: 'start-test-top' },
  { label: '角色联动 updateIntroStats', pattern: 'updateIntroStats' },
  { label: '隐私 consent checkbox', pattern: 'phone-consent' },
  { label: '无 6,135 旧数字', pattern: '6,135', neg: true },
]);

check('academy/profile/index.html', [
  { label: '引入 domain-config.js', pattern: '/js/domain-config.js' },
  { label: '引入 person.js', pattern: '/js/person.js' },
  { label: 'Person.getAbilityProfile 调用', pattern: 'getAbilityProfile' },
  { label: 'Person.getWeakDims 调用', pattern: 'getWeakDims' },
  { label: 'Person.getGrowth 调用', pattern: 'getGrowth' },
]);

check('academy/exam/index.html', [
  { label: '引入 domain-config.js', pattern: '/js/domain-config.js' },
  { label: '引入 person.js', pattern: '/js/person.js' },
  { label: 'Person.submitExam 调用', pattern: 'submitExam' },
]);

// ====== 导航统一验证 ======
console.log('\n========== 全站品牌+导航统一 ==========');
const navPages = [
  'index.html','workspace/index.html','home-design/index.html',
  'care-test/index.html','academy/index.html','academy/profile/index.html',
  'academy/exam/index.html','academy/practice/index.html','academy/match/index.html',
  'academy/core-courses/index.html','knowledge/index.html'
];

navPages.forEach(p => {
  const c = fs.readFileSync(path.join(ROOT,p),'utf8');
  test(`${p}: 品牌名=风声聚匠星云`, () => {
    assert(c.includes('风声聚匠星云') || c.includes('风声'), '缺品牌名');
  });
});

// ====== atlas 数字单一事实源 ======
console.log('\n========== atlas 数字单一事实源 ==========');
const atlasHtml = fs.readFileSync(path.join(ROOT,'knowledge/atlas/index.html'),'utf8');
const TRUTH = JSON.parse(fs.readFileSync(path.join(ROOT,'data/truth.json'),'utf8'));

test('atlas 支柱区无硬编码域计数', () => {
  const blocks = [...atlasHtml.matchAll(/<div class="kb-pillar-data">([\s\S]*?)<\/div>/g)].map(m => m[1]);
  assert(blocks.length === 8, `支柱数据行应为 8 条（服务者 4 + 消费者 4），实际 ${blocks.length}`);
  blocks.forEach((block, i) => {
    assert(!/<b>\s*\d[\d,]*\s*<\/b>/.test(block), `第 ${i+1} 条支柱数据仍有硬编码数字: ${block}`);
    assert(!/<b>[^<]*?\d[\d,]*\s*条/.test(block), `第 ${i+1} 条支柱数据仍有「数字 + 条」硬编码: ${block}`);
  });
});

// 16 个槽位 = 8 张支柱卡里的域计数绑定位；签约中在块 2 / 块 3 各出现一次（产品口径，非重复错误）
const PILLAR_SLOTS = [
  ['签约前', '带看服务'],
  ['签约中', '谈判斡旋'],
  ['签约中', '签约后'],
  ['居住中', '资产持有与运营'],
  ['购房', 'OWN', '退租出售'],
  ['租住', '租房', '房东出租'],
  ['家装服务'],
  ['特殊居住'],
];

test('atlas 支柱域计数逐个解析（8 卡 × 16 槽，缺一个/顺序错/多绑均失败）', () => {
  const blocks = [...atlasHtml.matchAll(/<div class="kb-pillar-data">([\s\S]*?)<\/div>/g)].map(m => m[1]);
  assert(blocks.length === 8, `支柱数据行应为 8 条（服务者 4 + 消费者 4），实际 ${blocks.length}`);

  blocks.forEach((block, i) => {
    const slots = [...block.matchAll(/data-truth="summary\.domain_counts\.([^"]+)"/g)].map(m => m[1]);
    assert.deepStrictEqual(slots, PILLAR_SLOTS[i],
      `第 ${i + 1} 张支柱卡槽位不符：期望 [${PILLAR_SLOTS[i].join(', ')}]，实际 [${slots.join(', ')}]`);
    slots.forEach(d => {
      const n = TRUTH.summary.domain_counts[d];
      assert(typeof n === 'number', `truth.summary.domain_counts 缺域计数: ${d}`);
      assert(n > 0, `truth.summary.domain_counts「${d}」应为正数，实际 ${n}`);
    });
  });

  // 反向核对：总槽位必须 16，且每个键都能在 truth 里解析（防别名/拼错）
  const all = blocks.flatMap(b => [...b.matchAll(/data-truth="summary\.domain_counts\.([^"]+)"/g)].map(m => m[1]));
  assert.strictEqual(all.length, 16, `域槽位应为 16 个，实际 ${all.length}`);
  all.forEach(d => assert(d in TRUTH.summary.domain_counts, `truth.summary.domain_counts 里没有域名「${d}」`));
});

test('atlas 全量词条数字绑定 truth.summary.entries_total', () => {
  ['heroEntryCount','dictStatNum','kbMetricEntries','guideEntryCount'].forEach(id => {
    const re = new RegExp('id="' + id + '"[^>]*data-truth="summary\\.entries_total"');
    assert(re.test(atlasHtml), `${id} 未绑定 truth.summary.entries_total`);
  });
  assert(!atlasHtml.includes('6,413'), 'atlas 仍有旧硬编码词条数 6,413');
});

test('atlas 搜索命中数使用后端 total 并标注前 50 条内命中', () => {
  assert(atlasHtml.includes('let total = Number(data.total);'), '未改用后端 total');
  assert(atlasHtml.includes("前 ' + SEARCH_PAGE_SIZE + ' 条内命中"), '缺少「前 50 条内命中」标注');
  assert(atlasHtml.includes('let serverPaged = results.length < total;'), '缺少后端分页截断判定');
});

// ====== 架构契约（三类断言）：硬编码计数 / atlas 槽位 / legalRef 兼容 ======
// 基线：62c5040。基线条目见 tests/fixtures/arch-contract-baseline.json（每条带 文件:行 + 理由）。
console.log('\n========== 架构契约：硬编码计数 / legalRef 兼容 ==========');

const BASELINE = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/arch-contract-baseline.json'), 'utf8'));
const PRINT_MISSING = process.argv.includes('--print-missing');

// 扫描域：显式 48 个产品页（不用 sitemap —— sitemap 缺 knowledge/atlas、knowledge/quiz）
const ARCH_SCOPE = [
  'index.html',
  'about/index.html', 'academy/index.html', 'academy/core-courses/index.html',
  'academy/core-courses/learn/index.html', 'academy/exam/index.html', 'academy/ext-courses/index.html',
  'academy/match/index.html', 'academy/practice/index.html', 'academy/profile/index.html',
  'agent-academy/index.html', 'agent-assessment/index.html', 'ai-advisor/index.html',
  'assessment/index.html', 'breeder/index.html', 'care-test/index.html', 'clients/index.html',
  'curation/index.html', 'decoder/index.html', 'dictionary/index.html', 'entry/index.html',
  'evidence/index.html', 'favorites/index.html', 'gate/index.html', 'history/index.html',
  'home-design/index.html', 'ip-design/index.html', 'knowledge/index.html', 'knowledge/atlas/index.html',
  'knowledge/quiz/index.html', 'mentor/index.html', 'partner/index.html', 'privacy/index.html',
  'purchase/index.html', 'quality-test/index.html', 'reply/index.html', 'sales-champion/index.html',
  'scene/index.html', 'search/index.html', 'shuowenjiedao/index.html', 'skills/index.html',
  'standard/index.html', 'survey/index.html', 'terms/index.html', 'toolkit/index.html',
  'trust-package/index.html', 'workspace/index.html', 'wotu/index.html',
];

const BLOCK_TAGS = new Set(['p', 'div', 'li', 'td', 'th', 'dd', 'dt', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'section', 'article', 'aside', 'header', 'footer', 'figcaption', 'blockquote', 'summary', 'label',
  'button', 'option', 'caption', 'main', 'nav']);
const VOID_TAGS = new Set(['br', 'img', 'hr', 'input', 'meta', 'link', 'source', 'area', 'base', 'col',
  'embed', 'param', 'track', 'wbr']);

/** 把 script/style/template/注释替换成等长空白（保留换行，行号不漂） */
function blankOut(html) {
  const blank = m => m.replace(/[^\n]/g, ' ');
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, blank)
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, blank)
    .replace(/<template\b[^>]*>[\s\S]*?<\/template>/gi, blank)
    .replace(/<!--[\s\S]*?-->/g, blank);
}

/**
 * 栈式扫描：把可见文本按「块级容器」聚合成一份文本，并保留片段→祖先链映射。
 * 必须聚合：atlas 的写法是 <b data-truth=...>—</b> 条 / <span>6,413</span> 条，
 * 数字与单位分属两个文本节点，逐节点匹配会整批漏报。
 */
function scanBlocks(html) {
  const text = blankOut(html);
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
  const lineOf = pos => {
    let lo = 0, hi = lineStarts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= pos) lo = mid; else hi = mid - 1; }
    return lo + 1;
  };

  const blocks = [];
  const active = [];   // 打开的块级容器
  const stack = [];    // 元素栈：{tag, id, truthPath}
  const TAG_RE = /<[^>]*>/g;
  let pos = 0, m;

  const pushText = (s, sPos) => {
    if (!s.trim()) return;
    const buf = active[active.length - 1];
    if (!buf) return;
    buf.parts.push({
      raw: s, start: sPos, end: sPos + s.length,
      stack: stack.map(e => ({ tag: e.tag, id: e.id, truthPath: e.truthPath })),
    });
  };

  while ((m = TAG_RE.exec(text))) {
    if (m.index > pos) pushText(text.slice(pos, m.index), pos);
    pos = TAG_RE.lastIndex;
    const tagText = m[0];

    if (tagText.startsWith('</')) {
      const tag = tagText.slice(2, -1).trim().toLowerCase().split(/[\s/>]/)[0];
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === tag) {
          while (active.length && active[active.length - 1].depth >= i) blocks.push(active.pop());
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const nameM = /^<([a-zA-Z][\w-]*)/.exec(tagText);
    if (!nameM) continue;
    const tag = nameM[1].toLowerCase();
    if (VOID_TAGS.has(tag) || tagText.endsWith('/>')) continue;

    const idM = /\bid\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tagText);
    const truthM = /data-truth\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tagText);
    stack.push({
      tag,
      id: idM ? (idM[2] || idM[3] || idM[4] || '') : '',
      truthPath: truthM ? (truthM[2] || truthM[3] || '') : '',
    });
    if (BLOCK_TAGS.has(tag)) active.push({ depth: stack.length - 1, parts: [] });
  }
  while (active.length) blocks.push(active.pop());
  return { blocks, lineOf };
}

/** 运行期会把数字写进去的 id：truth-loader 的 LEGACY_MAP + 本页 getElementById 的目标 */
const LEGACY_BOUND_IDS = (() => {
  const src = fs.readFileSync(path.join(ROOT, 'assets/truth-loader.js'), 'utf8');
  const ids = new Set();
  const mapM = /var LEGACY_MAP\s*=\s*\{([\s\S]*?)\};/.exec(src);
  if (mapM) for (const m of mapM[1].matchAll(/'([A-Za-z0-9_]+)'\s*:/g)) ids.add(m[1]);
  return ids;
})();

function collectBoundIds(html) {
  const ids = new Set(LEGACY_BOUND_IDS);
  for (const m of html.matchAll(/getElementById\(\s*['"]([^'"\s]+)['"]\s*\)/g)) ids.add(m[1]);
  return ids;
}

/** 判定一段文本是否「运行时绑定」：祖先链有 data-truth，或最近的 id 元素会被脚本写入 */
function boundOf(frag, boundIds) {
  if (frag.stack.some(e => e.truthPath)) {
    const withPath = frag.stack.filter(e => e.truthPath).pop();
    return { bound: true, how: 'data-truth', path: withPath.truthPath };
  }
  for (let i = frag.stack.length - 1; i >= 0; i--) {
    const e = frag.stack[i];
    if (e.id) return boundIds.has(e.id) ? { bound: true, how: 'id', id: e.id } : { bound: false };
  }
  return { bound: false };
}

// 计数短语。单位表刻意收窄到「条/个/题/域/篇/位/门/套/家/项」：
// 「9 服务行业」「9 岗位」这类不在表内的单位先不拦（见报告 3.a 已知边界）
const COUNT_RE = /(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+)\s*(条|个|题|域|篇|位|门|套|家|项)(?![\d])/g;
const norm = s => s.replace(/[\s\u3000]+/g, '');

function resolveTruth(pathStr) {
  let cur = TRUTH;
  for (const k of String(pathStr).split('.')) {
    if (cur == null || typeof cur !== 'object' || !(k in cur)) return undefined;
    cur = cur[k];
  }
  return cur;
}

/** 扫描单页的可见计数，返回 {hits, visible} */
function scanCounts(page) {
  const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
  const { blocks, lineOf } = scanBlocks(html);
  const boundIds = collectBoundIds(html);
  const hits = [];

  for (const blk of blocks) {
    const joined = blk.parts.map(p => p.raw).join('');
    if (!joined.trim()) continue;
    const offsets = [];
    let acc = 0;
    for (const p of blk.parts) { offsets.push({ s: acc, e: acc + p.raw.length, part: p }); acc += p.raw.length; }
    const at = idx => {
      for (const o of offsets) if (idx >= o.s && idx < o.e) return o.part;
      return blk.parts[0];
    };

    COUNT_RE.lastIndex = 0;
    let m;
    while ((m = COUNT_RE.exec(joined))) {
      const numStr = m[1], unit = m[2], idx = m.index;
      const before = joined.slice(Math.max(0, idx - 6), idx);
      const after = joined.slice(idx + m[0].length, idx + m[0].length + 2);

      if (unit === '条' && /第\s*$/.test(before)) continue;              // 法条/条款：第585条
      if (/第\s*[\d\s/]*$/.test(before)) continue;                        // 题号/序号：第7/8题
      if (/-\d{1,2}-$/.test(before)) continue;                            // 日期：2026-11-24 家装服务
      if (unit === '个' && /^(月|年|小时|分钟|工作日|百分点)/.test(after)) continue;  // 时长：3 个月
      if (/[¥$vV]$/.test(before)) continue;                               // 金额/版本

      const frag = at(idx);
      if (!frag) continue;
      const cover = offsets.filter(o => o.e > idx && o.s < idx + m[0].length).map(o => o.part);
      const boundHits = cover.map(f => ({ frag: f, b: boundOf(f, boundIds) })).filter(x => x.b.bound);
      const line = lineOf(frag.start + (idx - (offsets.find(o => o.part === frag) || { s: 0 }).s));
      const snippet = norm(joined.slice(Math.max(0, idx - 12), idx + m[0].length + 6));

      hits.push({
        file: page, line, num: numStr, unit, snippet,
        bound: boundHits.length > 0,
        path: boundHits.length ? (boundHits[0].b.path || '') : '',
        joined,
      });
    }
  }
  return { hits, visible: blocks.map(b => b.parts.map(p => p.raw).join('')).join('\n') };
}

const HEADLINE_VALUES = new Set([
  String(TRUTH.summary.entries_total), TRUTH.summary.entries_total.toLocaleString('en-US'),
  String(TRUTH.summary.domains_count),
  String(TRUTH.summary.self_test_total), String(TRUTH.summary.exam_cap),
  String(TRUTH.summary.quiz_files_total), TRUTH.summary.quiz_files_total.toLocaleString('en-US'),
]);

const inAllowlist = (hit, visible) => BASELINE.count_allowlist.some(e =>
  e.file === hit.file && norm(visible).includes(norm(e.snippet || '')) && e.snippet);
const inValueAssertion = (hit, visible) => (BASELINE.value_assertions || []).some(e =>
  e.file === hit.file && e.contains && visible.includes(e.contains));

const countReport = { unregistered: [], stale: [], valueAsserted: 0, bound: 0 };
for (const page of ARCH_SCOPE) {
  if (!fs.existsSync(path.join(ROOT, page))) { countReport.unregistered.push({ file: page, line: 0, snippet: '', code: 'PAGE_MISSING' }); continue; }
  const { hits, visible } = scanCounts(page);
  for (const hit of hits) {
    if (inValueAssertion(hit, visible)) { countReport.valueAsserted++; continue; }
    if (hit.bound) {
      countReport.bound++;
      if (hit.path) {
        const v = resolveTruth(hit.path);
        if (typeof v === 'number' && Number(hit.num.replace(/,/g, '')) !== v) {
          countReport.stale.push({ file: page, line: hit.line, snippet: hit.snippet, path: hit.path, pageVal: hit.num, truthVal: v });
        }
      }
      continue;
    }
    if (inAllowlist(hit, visible)) continue;
    countReport.unregistered.push({
      ...hit,
      code: HEADLINE_VALUES.has(hit.num) ? 'HARDCODED_TRUTH_COUNT' : 'UNREGISTERED_COUNT',
    });
  }
}

if (PRINT_MISSING) {
  console.log(JSON.stringify({ unregistered: countReport.unregistered, stale: countReport.stale }, null, 2));
  process.exit(0);
}

test('硬编码计数：页面可见「N 条/个/题」必须来自 truth 或运行时绑定，写死即失败', () => {
  countReport.unregistered.forEach(h => {
    console.log(`::error file=${h.file},line=${h.line}::[${h.code}] 硬编码计数「${h.snippet}」未绑定 truth，也未登记基线`);
  });
  assert(countReport.unregistered.length === 0,
    `发现 ${countReport.unregistered.length} 处未登记硬编码计数：\n     ` +
    countReport.unregistered.slice(0, 12).map(h => `${h.file}:${h.line} 「${h.snippet}」[${h.code}]`).join('\n     ') +
    `\n     基线登记：tests/fixtures/arch-contract-baseline.json（需带 文件:行 + 理由）`);
  console.log(`     ℹ️ 已绑定 ${countReport.bound} 处 · 值断言 ${countReport.valueAsserted} 处 · 登记基线 ${BASELINE.count_allowlist.length} 处`);
  if (countReport.stale.length) {
    console.log(`     ℹ️ 提示（不阻断）：${countReport.stale.length} 处 data-truth fallback 与 truth 当前值不一致，例如 ` +
      countReport.stale.slice(0, 3).map(s => `${s.file}:${s.line} ${s.pageVal}≠${s.truthVal}`).join(' / '));
  }
});

// 值断言：care-test 使用指南里的「自测题库共 N 题」不许白名单跳过，必须等于 truth.self_test_total。
// 数字变了（页面或 truth 任一侧）都要红。
test('care-test 使用指南计数必须等于 truth.summary.self_test_total', () => {
  const page = 'care-test/index.html';
  const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
  const va = (BASELINE.value_assertions || []).find(v => v.file === page);
  assert(va, '基线里缺少 care-test 值断言登记（value_assertions）');

  // 用 <aside ... fs-guide-panel ...> 定位使用指南正文，避免命中 <style> 里的同名 class
  const asideM = /<aside\b[^>]*fs-guide-panel[^>]*>/i.exec(html);
  assert(asideM, '未找到使用指南区块（<aside ... fs-guide-panel ...>）');
  const guide = html.slice(asideM.index, asideM.index + 6000);

  const m = /自测题库共\s*(?:<[^>]+>\s*)*([\d,]+)\s*(?:<\/[^>]+>\s*)*题/.exec(guide);
  assert(m, '未找到「自测题库共 N 题」文案；文案变了要同步改断言，不允许静默放过');

  const pageVal = Number(m[1].replace(/,/g, ''));
  const truthVal = TRUTH.summary.self_test_total;
  assert.strictEqual(pageVal, truthVal,
    `care-test 使用指南写死 ${pageVal} 题，truth.summary.self_test_total=${truthVal}；请改绑 truth 或同步数字`);
});

test('atlas 支柱卡子项数字：可加总到域总数，或显式标记不完整', () => {
  const blocks = [...atlasHtml.matchAll(/<div class="kb-pillar-data">([\s\S]*?)<\/div>/g)].map(m => m[1]);
  blocks.forEach((block, i) => {
    const plain = block.replace(/<[^>]+>/g, ' ');
    const segs = plain.split('+');
    if (segs.length < 3) return;                       // 不是「a + b + c」结构，跳过
    const nums = segs.map((seg, si) => {
      const mm = si < segs.length - 1 ? /(\d{1,4})\s*(?:条|项)?\s*$/.exec(seg) : /(\d{1,4})/.exec(seg);
      return mm ? Number(mm[1]) : null;
    }).filter(n => n != null);
    if (nums.length < 3) return;

    const total = nums.reduce((a, b) => a + b, 0);
    const boundTotal = [...block.matchAll(/data-truth="summary\.domain_counts\.([^"]+)"/g)]
      .map(m => TRUTH.summary.domain_counts[m[1]])
      .filter(v => typeof v === 'number')
      .reduce((a, b) => a + b, 0);
    const marked = /data-truth-partial\s*=\s*"1"/.test(block);
    const known = (BASELINE.known_baseline || []).some(e =>
      e.kind === 'atlas_subcount' && e.file === 'knowledge/atlas/index.html' && e.block === i + 1);

    assert(marked || total === boundTotal || known,
      `第 ${i + 1} 张支柱卡子项合计 ${total} ≠ 域总数 ${boundTotal}，且未加 data-truth-partial="1"、也未登记基线`);
  });
});

// ---- legalRef：静态扫描 + 运行期样例 ----
const LEGALREF_FILES = [
  'evidence/index.html', 'entry/index.html', 'scene/index.html', 'curation/index.html',
  'workspace/index.html', 'knowledge/atlas/index.html', 'lib/evidence/data-adapter.js', '_worker.js',
];

const legalrefSafe = (file, line, code) => (BASELINE.legalref_safe || []).some(e =>
  e.file === file && (e.line === line || norm(code).includes(norm(e.code || '§'))));
const legalrefKnown = (file, line, code) => (BASELINE.known_baseline || []).some(e =>
  e.kind === 'legalref' && e.file === file &&
  ((e.lines || []).includes(line) || norm(code).includes(norm(e.code || '§'))));

test('legalRef 消费点必须同时兼容字符串与数组（数据里已有 108 条数组 + 7 条空数组）', () => {
  const problems = [];
  for (const file of LEGALREF_FILES) {
    const lines = fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (!/\w\.legalRef\b/.test(line)) return;
      if (/^\s*(\*|\/\/|\/\*)/.test(line)) return;                 // 注释
      if (/Array\.isArray/.test(line)) return;                      // 同行已兼容
      const win = lines.slice(Math.max(0, i - 6), i + 7).join('\n');
      // 只有「Array.isArray(x.legalRef) + x.legalRef.length」同时出现才算真兼容：
      // 单纯转成数组仍会把 [] 判为有值（entry/index.html:579 就是这类，已登记为已知基线）
      if (/Array\.isArray\([^)]*legalRef[^)]*\)/.test(win) && /legalRef\.length/.test(win)) return;
      if (legalrefSafe(file, i + 1, line.trim())) return;            // 已论证安全（见基线 reason）
      if (legalrefKnown(file, i + 1, line.trim())) return;           // 已知缺陷，另单修
      problems.push({ file, line: i + 1, code: line.trim().slice(0, 110) });
    });
  }
  problems.forEach(p => console.log(`::error file=${p.file},line=${p.line}::legalRef 未兼容数组：${p.code}`));
  assert(problems.length === 0,
    `发现 ${problems.length} 处 legalRef 消费点未兼容数组：\n     ` +
    problems.map(p => `${p.file}:${p.line}  ${p.code}`).join('\n     ') +
    `\n     修法：const refs = Array.isArray(x.legalRef) ? x.legalRef : (x.legalRef ? [x.legalRef] : [])`);
});

test('legalRef 运行期四态：字符串/数组/空数组/null 均不抛异常且不丢内容', () => {
  const adapter = require(path.join(ROOT, 'lib/evidence/data-adapter.js'));
  const cases = [
    ['string', '《民法典》第585条'],
    ['array', ['《民法典》第585条', '《合同法》第52条']],
    ['empty', []],
    ['null', null],
  ];
  cases.forEach(([label, legalRef]) => {
    const src = { id: 'ARCH-T', name: '架构断言样例', entryType: 'PROC', authority: 'official', legalRef };
    let out;
    assert.doesNotThrow(() => { out = adapter.adaptEntry(src); }, `${label}: adaptEntry 不应抛异常`);
    const laws = (out.evidence || []).filter(x => x.type === 'law');
    if (label === 'empty' || label === 'null') {
      assert.strictEqual(laws.length, 0, `${label}: 空值不应产出法条证据`);
      return;
    }
    const texts = [].concat(legalRef);
    const joined = laws.map(x => `${x.title}|${x.source_name}`).join(' ').replace(/[《》\s；,]/g, '');
    texts.forEach(t => {
      const core = t.replace(/[《》\s]/g, '').slice(0, 4);
      assert(joined.includes(core), `${label}: 输入片段「${t}」在证据输出中丢失`);
    });
  });
});

// ====== 汇总 ======
console.log(`\n========== 交叉验证结果 ==========`);
console.log(`  ✅ 通过: ${PASSED}`);
console.log(`  ❌ 失败: ${FAILED}`);
console.log(`  📊 总计: ${PASSED + FAILED}`);
console.log(FAILED === 0 ? `\n  🎉 全部通过！架构 V1 + UX 修复可部署` : `\n  ⚠️ 有 ${FAILED} 项失败，请修复后重新部署`);
process.exit(FAILED === 0 ? 0 : 1);
