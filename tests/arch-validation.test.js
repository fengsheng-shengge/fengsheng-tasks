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

test('ROLES DECOR 含 5 岗位（工长 / 质检监理已进权威表）', () => {
  // 依据：data/v3/dimensions_multi.json 的 DECOR 自 2026-12-16 起为
  // DESIGNER / PM_DECOR / CRAFTSMAN / FOREMAN / QA_INSPECTOR 五岗；
  // 工长整条补回（R-foreman / posKey=FOREMAN），质检监理同步登记。
  const authority = JSON.parse(fs.readFileSync(path.join(ROOT,'data/v3/dimensions_multi.json'),'utf8'));
  assert.equal(authority.domains.DECOR.positions.length, 5, '权威 DECOR 应为 5 岗');
  assert(domainConfig.includes("R-design"), '缺 全案设计师');
  assert(domainConfig.includes("R-project"), '缺 项目经理');
  assert(domainConfig.includes("R-trades"), '缺 技术工人');
  assert(domainConfig.includes("R-foreman"), '缺工长 R-foreman');
  assert(domainConfig.includes("R-qainspector"), '缺质检监理 R-qainspector');
  assert(domainConfig.includes("posKey:'FOREMAN'"), '工长 posKey 未对齐权威表');
  assert(domainConfig.includes("posKey:'QA_INSPECTOR'"), '质检监理 posKey 未对齐权威表');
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

test('掌握聚合仅使用 baseline/exam，并按已存在来源归一化', () => {
  assert(personJS.includes('value: baseline, weight: 0.3'), 'baseline 权重不是 0.3');
  assert(personJS.includes('value: exam, weight: 0.4'), 'exam 权重不是 0.4');
  assert(!personJS.includes('practice * 0.3'), '练习不应直接参与七维掌握分');
  assert(personJS.includes('weightSum'), '缺少已存在来源权重归一化');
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
  // D6：练习不参与掌握分；(80*0.3 + 90*0.4) / 0.7 = 85.71 → 86
  assert(Math.abs(dim3.score - 86) <= 1, `DIM-3 应为 ~86 分，实际 ${dim3.score}`);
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

test('breakdown 透明化 — 每维度保留 baseline/exam/practice 字段，练习不参与掌握分', () => {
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

// 产品口径：8 张支柱卡 = 15 个域槽位（14 个唯一域，「签约中」在卡 2/卡 3 各出现一次，属预期）。
// 旧断言只查「集合包含」，缺槽/顺序错/重复绑定都能过；这里改为逐卡有序比对。
// #641：代码域 OWN 已收编进「资产持有与运营」，卡 5「买房避坑」不再单列 OWN 槽位，
// 该 174 条已并入卡 4 的「资产持有与运营」计数，故槽位 16→15、唯一域 15→14。
const PILLAR_SLOTS = [
  ['签约前', '带看服务'],
  ['签约中', '谈判斡旋'],
  ['签约中', '签约后'],
  ['居住中', '资产持有与运营'],
  ['购房', '退租出售'],
  ['租住', '租房', '房东出租'],
  ['家装服务'],
  ['特殊居住'],
];

test('atlas 8 张支柱卡 × 15 个域槽位逐个有序比对', () => {
  const blocks = [...atlasHtml.matchAll(/<div class="kb-pillar-data">([\s\S]*?)<\/div>/g)];
  assert.strictEqual(blocks.length, 8, `支柱数据行应为 8，实际 ${blocks.length}`);
  let slotTotal = 0;
  blocks.forEach((m, i) => {
    const blk = m[1];
    const slots = [...blk.matchAll(/data-truth="summary\.domain_counts\.([^"]+)"/g)].map(x => x[1]);
    assert.deepStrictEqual(slots, PILLAR_SLOTS[i],
      `第 ${i + 1} 张支柱卡槽位不符：期望 [${PILLAR_SLOTS[i]}]，实际 [${slots}]`);
    slots.forEach(d => {
      const n = TRUTH.summary.domain_counts[d];
      assert.strictEqual(typeof n, 'number', `truth.summary.domain_counts 缺「${d}」`);
      assert.ok(n > 0, `「${d}」计数非正数：${n}`);
    });
    slotTotal += slots.length;
  });
  assert.strictEqual(slotTotal, 15, `域槽位应为 15 个，实际 ${slotTotal}`);

  // 反向：所有绑定键必须存在于 truth.domain_counts（防英文别名/拼写错误）
  const all = [...atlasHtml.matchAll(/data-truth="summary\.domain_counts\.([^"]+)"/g)].map(m => m[1]);
  all.forEach(d => assert.ok(d in TRUTH.summary.domain_counts, `truth 里没有域名「${d}」`));
  assert.strictEqual(new Set(all).size, 14, `唯一域应为 14 个，实际 ${new Set(all).size}`);
});

test('atlas 全量词条数字绑定 truth.summary.entries_total', () => {
  ['heroEntryCount','dictStatNum','kbMetricEntries','guideEntryCount'].forEach(id => {
    const re = new RegExp('id="' + id + '"[^>]*data-truth="summary\\.entries_total"');
    assert(re.test(atlasHtml), `${id} 未绑定 truth.summary.entries_total`);
  });
  // 注释示例不算展示：HTML 注释全局剥离；块注释只在 <script>/<style> 片段内剥离，
  // 避免正文里可见的 /* 当前条数 */ 被一并吞掉而漏检。
  const atlasVisible = atlasHtml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2\s*>)/gi,
      (m, open, tag, body, close) => open + body.replace(/\/\*[\s\S]*?\*\//g, '') + close);
  // 反断言：可见正文不得出现「当前 truth 条数」的任何格式化写法。
  // 期望值从 truth.json 派生 —— 写死某个历史值（旧版写死 6,413）在 truth 增长后恒为绿，
  // 等于保护失效；这里改成锁定当前条数，写死即红，扩容后旧值也不会被当成合法文案。
  const total = TRUTH.summary.entries_total;
  [String(total), total.toLocaleString('en-US')].forEach(form => {
    const re = new RegExp(`(?<![\\d,.])${form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\d])`);
    assert(!re.test(atlasVisible),
      `atlas 可见正文把当前条数写死为「${form}」，应改用 data-truth="summary.entries_total"`);
  });
});

test('atlas 搜索命中数使用后端 total 并标注前 50 条内命中', () => {
  assert(atlasHtml.includes('let total = Number(data.total);'), '未改用后端 total');
  assert(atlasHtml.includes("前 ' + SEARCH_PAGE_SIZE + ' 条内命中"), '缺少「前 50 条内命中」标注');
  assert(atlasHtml.includes('let serverPaged = results.length < total;'), '缺少后端分页截断判定');
});

// ====== 架构契约（CI 阻断项）：硬编码计数 / atlas 槽位 / legalRef 兼容 ======
// 本段零第三方依赖（CI 不跑 npm ci）；data/ 与 domains/ 只读，不改数据面。
console.log('\n========== 架构契约断言 ==========');
const BASELINE_PATH = path.join(ROOT, 'tests/fixtures/arch-contract-baseline.json');
const BASELINE = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));

// 产品页显式清单（不用 glob：新增页面是显式决策，避免临时目录被扫进来或新页面默默脱管）
const IN_SCOPE_PAGES = [
  'index.html', 'about/index.html',
  'academy/index.html', 'academy/core-courses/index.html', 'academy/core-courses/learn/index.html',
  'academy/exam/index.html', 'academy/ext-courses/index.html', 'academy/match/index.html',
  'academy/practice/index.html', 'academy/profile/index.html', 'academy/role-courses/index.html',
  'agent-academy/index.html', 'agent-assessment/index.html', 'ai-advisor/index.html',
  'assessment/index.html', 'breeder/index.html', 'care-test/index.html', 'clients/index.html',
  'curation/index.html', 'decoder/index.html', 'dictionary/index.html', 'entry/index.html',
  'evidence/index.html', 'favorites/index.html', 'gate/index.html', 'history/index.html',
  'home-design/index.html', 'ip-design/index.html',
  'knowledge/index.html', 'knowledge/atlas/index.html', 'knowledge/quiz/index.html',
  'mentor/index.html', 'partner/index.html', 'privacy/index.html', 'purchase/index.html',
  'quality-test/index.html', 'reply/index.html', 'sales-champion/index.html', 'scene/index.html',
  'search/index.html', 'shuowenjiedao/index.html', 'skills/index.html', 'standard/index.html',
  'survey/index.html', 'terms/index.html', 'toolkit/index.html', 'trust-package/index.html',
  'workspace/index.html', 'wotu/index.html',
];

// ---- 公共骨架：去噪（保留行号）→ 栈式扫描 → 块级文本聚合 → 绑定判定 ----
const INLINE_TAGS = new Set(['span', 'b', 'strong', 'em', 'i', 'u', 'a', 'code', 'small', 'mark', 'sup',
  'sub', 'font', 'label', 'abbr', 'time', 'big', 'tt', 's', 'q', 'cite', 'var', 'kbd', 'samp', 'del', 'ins', 'bdi', 'bdo']);
const VOID_TAGS = new Set(['br', 'img', 'hr', 'input', 'meta', 'link', 'source', 'area', 'base', 'col', 'embed', 'param', 'track', 'wbr']);

// 注释/script/style 替换为等长空白：偏移不变，行号可直接反查
function stripForScan(html) {
  return html.replace(/<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script\s*>|<style\b[\s\S]*?<\/style\s*>/gi,
    m => m.replace(/[^\n]/g, ' '));
}

function makeLineAt(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return pos => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= pos) lo = mid; else hi = mid - 1; }
    return lo + 1;
  };
}

// truth-loader 的 LEGACY_MAP 键：这些 id 的元素会在运行时被 truth 值覆盖
const LEGACY_BOUND_IDS = (() => {
  const src = fs.readFileSync(path.join(ROOT, 'assets/truth-loader.js'), 'utf8');
  const ids = new Set();
  for (const m of src.matchAll(/'([A-Za-z0-9_-]+)'\s*:\s*'summary\./g)) ids.add(m[1]);
  for (const m of src.matchAll(/"([A-Za-z0-9_-]+)"\s*:\s*"summary\./g)) ids.add(m[1]);
  return ids;
})();

// 本页脚本里会被写入的 id（含别名写法与写入助手）也算运行时绑定
function pageBoundIds(html) {
  const ids = new Set();
  const ASSIGN = /\.(?:textContent|innerHTML|innerText|value)\s*\+?=/;
  for (const m of html.matchAll(/getElementById\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    const tail = html.slice(m.index, m.index + 700);
    if (ASSIGN.test(tail) || /truth|self_test|entries_total|domain_counts|quiz_|exam_/.test(tail)) ids.add(m[1]);
  }
  for (const m of html.matchAll(/(?:var|let|const)\s+([\w$]+)\s*=\s*(?:document\.)?getElementById\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    const re = new RegExp('\\b' + m[1].replace(/\$/g, '\\$') + '\\.(?:textContent|innerHTML|innerText|value)\\s*\\+?=');
    if (re.test(html)) ids.add(m[2]);
  }
  for (const m of html.matchAll(/\(\s*['"]([\w-]+)['"]\s*,\s*function\s*\(\s*([\w$]+)\s*\)\s*\{\s*\2\.(?:textContent|innerHTML)/g)) {
    ids.add(m[1]);
  }
  return ids;
}

// 块级文本聚合：把同一容器内的连续 inline 片段 join 起来再匹配。
// 必须 join：atlas 的写法是 <b data-truth="...">—</b> 条 / <span>6,413</span> 条，
// 「数字」与「单位」分属两个 text node，逐节点匹配会漏报。
function scanBlocks(html, boundIds) {
  const text = stripForScan(html);
  const lineAt = makeLineAt(text);
  const blocks = [];
  let cur = { text: '', segs: [] };
  let stack = [];
  const flush = () => { if (cur.text.trim()) blocks.push(cur); cur = { text: '', segs: [] }; };
  const nearestIdBound = () => {
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i].id) return boundIds.has(stack[i].id);
    return false;
  };
  const hasTruth = () => stack.some(s => s.dataTruth);
  const re = /<[^>]*>|[^<]+/g;
  let m;
  while ((m = re.exec(text))) {
    const tok = m[0];
    if (tok[0] === '<') {
      const close = /^<\/\s*([a-zA-Z0-9-]+)/.exec(tok);
      if (close) {
        const name = close[1].toLowerCase();
        if (!INLINE_TAGS.has(name)) flush();
        for (let i = stack.length - 1; i >= 0; i--) if (stack[i].tag === name) { stack = stack.slice(0, i); break; }
      } else {
        const open = /^<([a-zA-Z0-9-]+)/.exec(tok);
        if (!open) continue;
        const name = open[1].toLowerCase();
        if (!INLINE_TAGS.has(name)) flush();
        if (!VOID_TAGS.has(name)) {
          const idm = /\bid\s*=\s*["']([^"']+)["']/.exec(tok);
          stack.push({ tag: name, id: idm ? idm[1] : null, dataTruth: /\bdata-truth\s*=/.test(tok) });
        }
      }
    } else {
      const norm = tok.normalize('NFKC').replace(/[\u00a0\u3000]/g, ' ');
      cur.segs.push({ start: cur.text.length, end: cur.text.length + norm.length, line: lineAt(m.index), bound: hasTruth() || nearestIdBound() });
      cur.text += norm;
    }
  }
  flush();
  return blocks;
}

// ---- 断言一：任意标签的硬编码计数 ----
const COUNT_RE = /(?<![\d.,第vV¥%])(\d{1,3}(?:,\d{3})+|\d+)\s*(条|个|题|域|篇|位|门|套|家|项)/g;
const TRUTH_HEADLINE = {
  entries_total: TRUTH.summary.entries_total,
  domains_count: TRUTH.summary.domains_count,
  self_test_total: TRUTH.summary.self_test_total,
  exam_cap: TRUTH.summary.exam_cap,
  quiz_files_total: TRUTH.summary.quiz_files_total,
  quiz_files_count: TRUTH.summary.quiz_files_count,
  exam_transaction_core_questions: TRUTH.summary.exam_transaction_core_questions,
  exam_decor_questions: TRUTH.summary.exam_decor_questions,
  decor_service_entries: TRUTH.summary.domain_counts['家装服务'],
};
const TRUTH_HEADLINE_VALUES = new Set(Object.values(TRUTH_HEADLINE));

function scanCounts() {
  const findings = [];
  for (const page of IN_SCOPE_PAGES) {
    const filePath = path.join(ROOT, page);
    if (!fs.existsSync(filePath)) continue;   // 缺失页面由下方「扫描清单完整性」断言单独报红
    const html = fs.readFileSync(filePath, 'utf8');
    const lineAt = makeLineAt(html);
    const boundIds = new Set([...LEGACY_BOUND_IDS, ...pageBoundIds(html)]);
    const blocks = scanBlocks(html, boundIds);
    // 值断言覆盖的行不走白名单（care-test 的 215 由 truth 直接断言）
    const valueLines = new Set();
    for (const va of BASELINE.value_assertions.filter(v => v.file === page)) {
      for (const p of va.patterns) {
        for (const m of html.matchAll(new RegExp(p, 'g'))) valueLines.add(lineAt(m.index));
      }
    }
    for (const blk of blocks) {
      COUNT_RE.lastIndex = 0;
      let m;
      while ((m = COUNT_RE.exec(blk.text))) {
        const digitOffset = m.index + m[0].indexOf(m[1]);
        const seg = blk.segs.find(s => digitOffset >= s.start && digitOffset < s.end) || blk.segs[0];
        const line = seg ? seg.line : 1;
        if (valueLines.has(line)) continue;
        const before = blk.text.slice(Math.max(0, m.index - 3), m.index);
        const before12 = blk.text.slice(Math.max(0, m.index - 12), m.index);
        if (/第\s*$/.test(before)) continue;                          // 法条条号：第585条
        if (/\d\s*[-~～]\s*$/.test(before)) continue;                  // 区间：3-5 门
        if (/(?:19|20)\d{2}-\d{1,2}-\s*$/.test(before12)) continue;    // 日期：2026-11-24 家
        const afterUnit = blk.text.slice(m.index + m[0].length, m.index + m[0].length + 4);
        if (/^(分钟|天|小时|年|月|日|px|%|个\/|项\/)/.test(afterUnit)) continue;
        if (/^-\d/.test(afterUnit)) continue;                          // 区间后半段
        const value = Number(m[1].replace(/,/g, ''));
        if (value === 0) continue;                                     // 初始为 0 的运行时占位计数器
        const snippet = blk.text.slice(Math.max(0, m.index - 20), Math.min(blk.text.length, m.index + m[0].length + 12))
          .replace(/\s+/g, ' ').trim();
        findings.push({
          file: page, line, snippet, number: value, unit: m[2],
          bound: !!(seg && seg.bound),
          truth_key: Object.keys(TRUTH_HEADLINE).find(k => TRUTH_HEADLINE[k] === value) || null,
        });
      }
    }
  }
  return findings;
}

// ---- 断言三：Array.isArray(legalRef) 静态扫描 ----
const LEGALREF_FILES = [
  'entry/index.html', 'scene/index.html', 'curation/index.html', 'workspace/index.html',
  'evidence/index.html', 'knowledge/index.html', 'knowledge/atlas/index.html',
  'lib/evidence/data-adapter.js', '_worker.js',
];
function scanLegalRef() {
  // 匹配键 = file + code 指纹（空白归一），line 只作报错提示，不参与判定：
  // 页面只上下挪行、不改代码时不再误红。
  const fp = (file, code) => `${file}|${String(code).replace(/\s+/g, ' ').trim()}`;
  const safe = new Set(BASELINE.legalref_safe.map(x => fp(x.file, x.code)));
  const known = new Set();
  BASELINE.known_baseline.filter(x => x.kind === 'legalref_guard')
    .forEach(x => (x.code || []).forEach(c => known.add(fp(x.file, c))));
  const findings = [];
  for (const file of LEGALREF_FILES) {
    const lines = fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n');
    lines.forEach((code, i) => {
      if (!/[A-Za-z_$][\w$]*\.legalRef\b/.test(code)) return;
      const key = fp(file, code);
      let cls;
      if (/Array\.isArray\(\s*(?:[A-Za-z_$][\w$]*\.)?legalRef\b/.test(code)) cls = 'safe_rule';
      else if (/(asRefList|toRefList|ensureArray|toRefText|normalizeRef|nonEmpty\()/.test(code)) cls = 'safe_rule';
      else if (safe.has(key)) cls = 'safe_baseline';
      else if (known.has(key)) cls = 'known';
      else cls = 'unknown';
      findings.push({ file, line: i + 1, code: code.trim(), cls });
    });
  }
  return findings;
}

const COUNT_FINDINGS = scanCounts();
const LEGALREF_FINDINGS = scanLegalRef();

// 维护用：重生成 count_allowlist / 查看 legalRef 扫描结果
if (process.argv.includes('--print-missing')) {
  console.log(JSON.stringify(COUNT_FINDINGS.filter(f => !f.bound), null, 2));
  process.exit(0);
}
if (process.argv.includes('--print-legalref')) {
  console.log(JSON.stringify(LEGALREF_FINDINGS.filter(f => f.cls === 'unknown'), null, 2));
  process.exit(0);
}

const emitError = (file, line, code, msg) => console.log(`::error file=${file},line=${line}::[${code}] ${msg}`);
const ALLOW = new Map(BASELINE.count_allowlist.map(x => [`${x.file}|${x.snippet}`, x]));

test('扫描清单完整性：49 个产品页必须全部存在', () => {
  assert.strictEqual(IN_SCOPE_PAGES.length, 49, `扫描清单应为 49 个产品页，实际 ${IN_SCOPE_PAGES.length}（新增页面属显式决策，需同步基线）`);
  const missing = IN_SCOPE_PAGES.filter(p => !fs.existsSync(path.join(ROOT, p)));
  missing.forEach(p => emitError(p, 1, 'PAGE_MISSING', '扫描清单中的页面不存在'));
  assert.strictEqual(missing.length, 0, `扫描清单页面缺失：${missing.join(', ')}`);
});

test('硬编码计数：未绑定且未登记的「数字+计数单位」必须为零', () => {
  const violations = [];
  const used = new Set();
  for (const f of COUNT_FINDINGS) {
    if (f.bound) continue;
    const key = `${f.file}|${f.snippet}`;
    if (ALLOW.has(key)) { used.add(key); continue; }
    const code = f.truth_key ? 'HARDCODED_TRUTH_COUNT' : 'UNREGISTERED_COUNT';
    violations.push(`${f.file}:${f.line} [${code}] "${f.snippet}"（${f.number} ${f.unit}）`);
    emitError(f.file, f.line, code, `未绑定且未登记：${f.snippet}`);
  }
  assert.strictEqual(violations.length, 0,
    `发现 ${violations.length} 处未绑定/未登记的硬编码计数（应改 data-truth 绑定，或登记进 tests/fixtures/arch-contract-baseline.json）：\n     ` + violations.join('\n     '));
  // 基线条目失效只提示，不阻断（页面删数字属改进，基线可随后清理）
  BASELINE.count_allowlist.forEach(x => {
    if (!used.has(`${x.file}|${x.snippet}`)) console.log(`     ⚠️ 基线已失效（建议删除）：${x.file}:${x.line} "${x.snippet}"`);
  });
});

test('care-test 自测题库数从 truth.self_test_total 读值断言（不许白名单跳过）', () => {
  const va = BASELINE.value_assertions.find(x => x.id === 'care-test-self-test-total');
  assert.ok(va, '缺 care-test-self-test-total 值断言');
  const expect = TRUTH.summary.self_test_total;
  assert.strictEqual(va.expected, expect, `基线 expected=${va.expected} 与 truth.summary.self_test_total=${expect} 不一致，请同步基线`);
  const html = fs.readFileSync(path.join(ROOT, va.file), 'utf8');
  let hits = 0;
  for (const p of va.patterns) {
    for (const m of html.matchAll(new RegExp(p, 'g'))) {
      hits++;
      assert.strictEqual(Number(m[1]), expect,
        `${va.file} 出现 ${m[1]}，但 truth.summary.self_test_total=${expect}：「${m[0].trim()}」`);
    }
  }
  assert.ok(hits >= 2, `值断言命中 ${hits} 处，至少应为 2 处（正文/脚本常量），文案可能被改动`);
  const whitelisted = BASELINE.count_allowlist.some(x => x.file === va.file && x.number === expect);
  assert.ok(!whitelisted, `${va.file} 的 ${expect} 不得进 count_allowlist 白名单`);
});

test('学习中心：自测题库与考核组卷各带主语（防两对象混读回退）', () => {
  const html = fs.readFileSync(path.join(ROOT, 'academy/index.html'), 'utf8');
  // 同一张卡片里两个口径各带主语：自测题库 X 道 · 考核单次组卷 Y 题，数字只留 — 由 truth 写入
  assert.ok(/自测题库 <span id="academyQuizTotal">—<\/span> 道/.test(html),
    '缺「自测题库 X 道」主语，或题量占位被写死');
  assert.ok(/<span id="academyExamSingle">考核单次组卷 <b id="academyExamSingleNum">—<\/b> 题<\/span>/.test(html),
    '考核组卷题数必须标「考核单次组卷」口径，数字只留 — 由 truth.exam 写入');
  // 全站产品页不得再出现未标口径的裸「单次 X 题」（旧写法：单次 60 题 / 单次 10–120 题）
  const bareRe = /(?<!考核)单次\s*\d{1,3}(?:\s*[–-]\s*\d{1,3})?\s*题/g;
  const hits = [];
  for (const page of IN_SCOPE_PAGES) {
    const pagePath = path.join(ROOT, page);
    if (!fs.existsSync(pagePath)) continue;
    for (const m of fs.readFileSync(pagePath, 'utf8').matchAll(bareRe)) hits.push(`${page} → ${m[0]}`);
  }
  hits.forEach(h => emitError(h.split(' → ')[0], 1, 'QUIZ_COPY_MIXED', `未标口径的「单次 X 题」：${h}`));
  assert.deepStrictEqual(hits, [], `存在未标口径的「单次 X 题」：\n     ${hits.join('\n     ')}`);
  // 组卷题数单点来源：truth.exam.*_per_paper_questions（不是自测题库、也不是备选池 cap）
  const loader = fs.readFileSync(path.join(ROOT, 'assets/truth-loader.js'), 'utf8');
  assert.ok(loader.includes('EXAM_PAPER_KEY_BY_DOMAIN'), 'truth-loader 缺考核组卷按域映射');
  assert.ok(loader.includes('examPaperCountForDomain'), 'truth-loader 缺组卷题数读取函数');
  assert.ok(loader.includes("'decor_per_paper_questions'"), '组卷题数必须读 truth.exam.decor_per_paper_questions');
  assert.ok(loader.includes('academyExamSingleNum'), '组卷题数必须有唯一写入口');
});

test('工作台 compact 模式题量可见（小条承接，不改原 compact 布局）', () => {
  const html = fs.readFileSync(path.join(ROOT, 'workspace/index.html'), 'utf8');
  assert.ok(html.includes('id="ws-quiz-count-compact"'), '缺 compact 模式的题量落点');
  // 默认隐藏（非 compact 不受影响）→ compact 时显示；value-intro 整块仍保持隐藏
  assert.ok(/\.compact-quiz-chip \{ display: none; \}/.test(html),
    'compact 题量小条默认必须隐藏，避免改动非 compact 布局');
  assert.ok(/\.main\.compact > \.compact-quiz-chip \{[\s\S]*?display: inline-flex;/.test(html),
    'compact 模式必须显示题量小条，否则用户看不到题量');
  assert.ok(/\.main\.compact > \.compact-quiz-chip \{[\s\S]*?max-width: 100%;/.test(html),
    'compact 题量小条必须 max-width:100%，防止 375 宽溢出');
  assert.ok(/\.main\.compact > #value-intro[\s\S]{0,300}?display: none !important;/.test(html),
    'compact 模式仍应隐藏 value-intro 整块（只放开题量数字）');
  // 小条是 .main 直接子元素：位于 value-intro 之后、growth-bar 之前，不在被隐藏容器内
  const iChip = html.indexOf('id="compact-quiz-chip"');
  const iIntro = html.indexOf('id="value-intro"');
  const iGrowth = html.indexOf('id="growth-bar"');
  assert.ok(iChip > iIntro && iChip < iGrowth,
    'compact 题量小条应位于 value-intro 之后、growth-bar 之前（.main 直接子元素）');
  // 两处题量必须同源写入，避免只写 value-intro 一处
  assert.ok(/\[['"]ws-quiz-count['"],\s*['"]ws-quiz-count-compact['"]\]/.test(html),
    '题量必须同时写入 ws-quiz-count 与 ws-quiz-count-compact');
});

test('工作台二次访问欢迎条：compact 不得整块隐藏，无测评记录仍不显示（P2-5）', () => {
  const html = fs.readFileSync(path.join(ROOT, 'workspace/index.html'), 'utf8');

  // 1) compact 只隐藏引导性区块。欢迎条若回到 compact 隐藏名单，等于把「有测评记录才显示」
  //    的数据兜底盖掉——compact 在 renderPosition 里恒开，有记录用户也将永远看不到「去做完整自测」。
  const compactRules = [...html.matchAll(/\.main\.compact[^{}]*\{[^}]*\}/g)].map(m => m[0]).join('\n');
  assert.ok(compactRules.length > 0, '未找到 .main.compact 规则，选择器可能被改动');
  assert.ok(!compactRules.includes('#welcome-back-bar'),
    'compact 规则里不得再隐藏 #welcome-back-bar（会盖掉数据兜底，二次访问用户看不到欢迎条）');
  assert.ok(/\.main\.compact > #value-intro,[\s\S]{0,200}?display: none !important;/.test(html),
    'compact 模式仍必须隐藏 value-intro 等引导性区块，不能为了露出欢迎条放弃 compact');

  // 2) 空数据兜底保留：初始 inline display:none，无 fs_care_profile 直接 return
  assert.ok(/id="welcome-back-bar" style="display:none;/.test(html),
    '欢迎条初始必须 display:none（首次访问 / 无测评记录不显示）');
  assert.ok(/localStorage\.getItem\('fs_care_profile'\)/.test(html),
    '欢迎条必须仍以 fs_care_profile 作为显示前提');
  assert.ok(/bar\.style\.display = 'block';/.test(html),
    '有测评记录时必须显式显示欢迎条');

  // 3) 「去做完整自测」必须在欢迎条容器内，且欢迎条是 .main 直接子元素
  assert.ok(/id="welcome-back-bar"[\s\S]{0,900}?去做完整自测 →/.test(html),
    '「去做完整自测 →」必须仍在欢迎条内，防止入口与容器脱钩');
  const iMain = html.indexOf('<div class="main">');
  const iBar = html.indexOf('id="welcome-back-bar"');
  const iEvidence = html.indexOf('id="evidence-section"');
  assert.ok(iMain > -1 && iBar > iMain && iEvidence > iBar,
    '欢迎条应位于 .main 内、循证区之前（.main 直接子元素）');

  // 4) 375 宽兜底不能回退：移动端 padding 收窄 + 首行可换行
  assert.ok(/#welcome-back-bar \{ padding: 14px !important; \}/.test(html),
    '375 宽下欢迎条必须收窄内边距，防止横向溢出');
  assert.ok(/#welcome-back-bar > div:first-child \{ flex-wrap: wrap; gap: 6px; \}/.test(html),
    '375 宽下欢迎条首行必须允许换行（标题 + 去做完整自测不挤压）');
});

test('工作台 compact 偏好持久化：刷新后 =0 仍展开、未设置才默认紧凑', () => {
  const html = fs.readFileSync(path.join(ROOT, 'workspace/index.html'), 'utf8');

  // 1) 静态：偏好读取必须同时识别 "1" / "0"；任何路径都不得再无条件下发 compact
  assert.ok(!/applyCompactMode\(\s*true\s*\)/.test(html),
    '不得再无条件 applyCompactMode(true)，否则刷新会把用户「展开高级区」的选择盖掉');
  assert.ok(/raw === "1"/.test(html) && /raw === "0"/.test(html),
    '偏好读取必须同时处理 "1"（紧凑）与 "0"（展开）');
  assert.ok(/setTimeout\(applyCompactPreference, 0\)/.test(html),
    'init 的偏好恢复必须走 applyCompactPreference，不能只认 =1');
  assert.ok(/applyCompactMode\(readCompactPreference\(\) !== false\)/.test(html),
    '未设置偏好时必须默认紧凑（只有明确 "0" 才展开）');
  assert.ok(/applyCompactMode\(enable\);[\s\S]{0,200}?localStorage\.setItem\("fs_compact_mode", enable \? "1" : "0"\)/.test(html),
    '只有用户点 toggle 才写偏好，渲染路径不得覆盖');

  // 2) 行为：抽出三个函数，用假 document/localStorage 真跑一遍；
  //    「刷新」= 重新按 localStorage 应用一次偏好（renderPosition 与 init 都是这个入口）
  function extractFn(name){
    const start = html.indexOf(`function ${name}(`);
    assert.ok(start > -1, `workspace/index.html 缺 ${name}()`);
    const braceStart = html.indexOf('{', start);
    let depth = 0;
    for (let i = braceStart; i < html.length; i++){
      if (html[i] === '{') depth++;
      else if (html[i] === '}' && --depth === 0) return html.slice(start, i + 1);
    }
    throw new Error(`${name}() 花括号不闭合`);
  }
  function bootWorkspace(store){
    const classes = new Set();
    const classList = {
      add: c => classes.add(c),
      remove: c => classes.delete(c),
      contains: c => classes.has(c)
    };
    const toggle = { textContent: '' };
    const sandbox = {
      console,
      document: {
        querySelector: sel => (sel === '.main' ? { classList } : null),
        getElementById: id => (id === 'jt-toggle-advanced' ? toggle : (id === 'journey-timeline' ? { classList } : null))
      },
      localStorage: {
        getItem: k => Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null,
        setItem: (k, v) => { store[k] = String(v); }
      }
    };
    vm.createContext(sandbox);
    ['readCompactPreference', 'applyCompactPreference', 'applyCompactMode'].forEach(n => {
      vm.runInContext(extractFn(n), sandbox, { filename: `workspace/index.html#${n}` });
    });
    return { sandbox, classes, toggle };
  }

  // 用户点过「展开高级区」→ 刷新仍展开（连刷两次也不回 compact）
  const expanded = bootWorkspace({ fs_compact_mode: '0' });
  vm.runInContext('applyCompactPreference(); applyCompactPreference();', expanded.sandbox);
  assert.ok(!expanded.classes.has('compact'),
    'fs_compact_mode=0 刷新后必须保持展开，不能再被 renderPosition 拉回 compact');
  assert.ok(expanded.toggle.textContent.includes('展开高级区'),
    '展开态按钮文案必须仍是「展开高级区」');

  // 用户选过紧凑 → 刷新仍紧凑
  const compacted = bootWorkspace({ fs_compact_mode: '1' });
  vm.runInContext('applyCompactPreference();', compacted.sandbox);
  assert.ok(compacted.classes.has('compact'), 'fs_compact_mode=1 必须恢复紧凑');
  assert.ok(compacted.toggle.textContent.includes('收起高级区'), '紧凑态按钮文案必须提示「收起高级区」');

  // 首次访问（未设置）→ 默认紧凑，行为与改动前一致
  const fresh = bootWorkspace({});
  assert.strictEqual(vm.runInContext('readCompactPreference()', fresh.sandbox), null,
    '未设置偏好时读取应为 null，由调用方默认紧凑');
  vm.runInContext('applyCompactPreference();', fresh.sandbox);
  assert.ok(fresh.classes.has('compact'), '未设置偏好必须默认紧凑，不能改动首次访问体验');

  // 3) compact 隐藏规则不回归：value-intro 整块仍隐藏，只收紧上内边距（375 宽不受影响）
  assert.ok(/\.main\.compact > #value-intro,[\s\S]{0,160}?display: none !important;/.test(html),
    'compact 必须仍隐藏 #value-intro 等引导区，修偏好不得改隐藏名单');
  assert.ok(/\.main\.compact \{ padding-top: 8px; \}/.test(html),
    'compact 只收紧上内边距，375 宽布局保持原样');
  assert.ok(/\.journey-timeline\.has-position \.jt-toggle-advanced \{ display: inline-block; \}/.test(html),
    '展开态也必须显示「展开/收起高级区」入口，否则用户无法收回紧凑');
});

test('atlas 家装支柱卡子项加总与已知缺陷基线一致（只登记不修业务）', () => {
  const known = BASELINE.known_baseline.find(x => x.kind === 'atlas_subitems');
  assert.ok(known, '缺 atlas-pillar7-subitems 基线');
  const blocks = [...atlasHtml.matchAll(/<div class="kb-pillar-data">([\s\S]*?)<\/div>/g)].map(m => m[1]);
  assert.strictEqual(blocks.length, 8, `支柱数据行应为 8，实际 ${blocks.length}`);
  let checked = 0;
  blocks.forEach((blk, i) => {
    if (/data-truth-partial="1"/.test(blk)) return;                  // 已显式标记不完整 → 放行
    const paren = blk.match(/（([^）]*)）/);
    if (!paren) return;
    const nums = [...paren[1].matchAll(/(\d{1,4})/g)].map(m => Number(m[1]));
    if (nums.length < 2) return;                                     // 不是「a + b + c」结构
    checked++;
    const sum = nums.reduce((a, b) => a + b, 0);
    const slots = [...blk.matchAll(/data-truth="summary\.domain_counts\.([^"]+)"/g)].map(m => m[1]);
    const domainTotal = slots.reduce((a, d) => a + (TRUTH.summary.domain_counts[d] || 0), 0);
    if (sum === domainTotal) return;                                 // 可加总 → 通过
    assert.strictEqual(i + 1, known.block_index,
      `第 ${i + 1} 张支柱卡子项合计 ${sum} ≠ 域总数 ${domainTotal}，且未标 data-truth-partial`);
    assert.deepStrictEqual(nums, known.subitems,
      `第 ${i + 1} 张卡子项已变化（${nums}），与基线 ${known.subitems} 不符，请复核 fix_plan`);
    assert.strictEqual(sum, known.sum, `子项合计 ${sum} 与基线 ${known.sum} 不符`);
    assert.strictEqual(domainTotal, known.domain_total, `域总数 ${domainTotal} 与基线 ${known.domain_total} 不符，truth 口径已变`);
    console.log(`     ⚠️ 已知缺陷（${known.id}）：子项合计 ${sum} ≠ 域总数 ${domainTotal}，见 fix_plan`);
  });
  assert.ok(checked >= 1, '未找到任何「a + b + c」式子项，扫描规则可能失效');
});

test('legalRef 静态扫描：所有读取点必须已归一或已登记', () => {
  const unknown = LEGALREF_FINDINGS.filter(f => f.cls === 'unknown');
  unknown.forEach(f => emitError(f.file, f.line, 'LEGALREF_UNGUARDED', `未归一的 legalRef 读取：${f.code}`));
  assert.strictEqual(unknown.length, 0,
    `发现 ${unknown.length} 处未归一/未登记的 legalRef 读取：\n     ` +
    unknown.map(f => `${f.file}:${f.line} ${f.code}`).join('\n     '));
  // 已登记的待修缺陷若消失，提示更新基线（不阻断：修复是好事）
  BASELINE.known_baseline.filter(x => x.kind === 'legalref_guard' && x.status === 'pending_fix').forEach(x => {
    const still = LEGALREF_FINDINGS.some(f => f.file === x.file && f.cls === 'known');
    if (!still) console.log(`     ⚠️ ${x.id} 疑似已修复，可从 known_baseline 移除`);
  });
});

test('legalRef 运行期四态：string / array / [] / null 不抛错、空值不产证据、数组不丢内容', () => {
  const A = require(path.join(ROOT, 'lib/evidence/data-adapter.js'));
  const cases = [
    ['string', '《民法典》第585条'],
    ['array', ['《民法典》第585条', '《合同法》第52条']],
    ['empty', []],
    ['null', null],
  ];
  cases.forEach(([label, legalRef]) => {
    let out;
    assert.doesNotThrow(() => {
      out = A.adaptEntry({ id: 'T-' + label, name: 'x', entryType: 'PROC', authority: 'official', legalRef });
    }, `${label}: adaptEntry 不应抛异常`);
    const laws = (out.evidence || []).filter(x => x.type === 'law');
    if (label === 'empty' || label === 'null') {
      assert.strictEqual(laws.length, 0, `${label}: 空值不应产出法条证据`);
      return;
    }
    assert.ok(laws.length >= 1, `${label}: 应产出法条证据`);
    const joined = laws.map(x => x.title + '|' + x.source_name).join(' ').replace(/[《》\s；]/g, '');
    [].concat(legalRef).forEach(t => {
      const core = t.replace(/[《》\s]/g, '').slice(0, 4);
      assert.ok(joined.includes(core), `${label}: 输入片段「${t}」在输出中丢失`);
    });
  });
  // 契约面：OpenAPI schema 必须维持 array（消费方按 string 写才是缺陷根因）
  const worker = fs.readFileSync(path.join(ROOT, '_worker.js'), 'utf8');
  assert.ok(/legalRef:\s*\{\s*type:\s*'array'/.test(worker), '_worker.js OpenAPI schema 未声明 legalRef 为 array');
});

test('已知缺陷基线完整：4 处 legalRef + atlas 子项均带 fix_plan', () => {
  const legal = BASELINE.known_baseline.filter(x => x.kind === 'legalref_guard');
  assert.strictEqual(legal.length, 4, `legalRef 已知缺陷应登记 4 处，实际 ${legal.length}`);
  ['scene/index.html', 'entry/index.html', 'curation/index.html', 'workspace/index.html'].forEach(file => {
    const hit = legal.find(x => x.file === file);
    assert.ok(hit, `缺 ${file} 的 legalRef 已知缺陷登记`);
    assert.ok(hit.fix_plan && hit.fix_plan.length > 10, `${file} 缺 fix_plan`);
    assert.ok(['pending_fix', 'resolved_on_main'].includes(hit.status), `${file} status 非法：${hit.status}`);
  });
  const atlasDefect = BASELINE.known_baseline.find(x => x.kind === 'atlas_subitems');
  assert.ok(atlasDefect && atlasDefect.fix_plan, 'atlas 家装子项缺 fix_plan');
});

// ====== dictionary 全量 vs 筛选口径 ======
console.log('\n========== dictionary 全量/筛选口径 ==========');
const DICT_FILE = 'dictionary/index.html';
const dictHtml = fs.readFileSync(path.join(ROOT, DICT_FILE), 'utf8');
const dictLineAt = pos => makeLineAt(dictHtml)(pos);

// 定位键 = file + 函数体代码指纹；line 只在报错时用于定位，页面上下挪行不影响判定
function dictFunctionSource(name) {
  const marker = 'function ' + name + '(';
  const start = dictHtml.indexOf(marker);
  assert.notStrictEqual(start, -1, `${DICT_FILE} 缺函数 ${name}`);
  assert.strictEqual(dictHtml.indexOf(marker, start + 1), -1, `${DICT_FILE} 出现重复函数 ${name}`);
  let depth = 0;
  for (let i = dictHtml.indexOf('{', start); i < dictHtml.length; i++) {
    if (dictHtml[i] === '{') depth++;
    else if (dictHtml[i] === '}') {
      depth--;
      if (depth === 0) return { source: dictHtml.slice(start, i + 1), line: dictLineAt(start) };
    }
  }
  assert.fail(`${DICT_FILE} 函数 ${name} 未闭合`);
}

function dictFail(loc, code, msg) {
  emitError(DICT_FILE, loc.line, code, msg);
  assert.fail(`${DICT_FILE}:${loc.line} [${code}] ${msg}`);
}

test('dictionary 全量数字绑定 truth.summary.entries_total，不硬编码', () => {
  const total = dictFunctionSource('getEntriesTotal');
  const count = dictFunctionSource('renderCount');
  if (!total.source.includes('summary.entries_total')) dictFail(total, 'DICT_TOTAL_UNBOUND', 'getEntriesTotal 未读取 truth.summary.entries_total');
  if (!count.source.includes('getEntriesTotal()')) dictFail(count, 'DICT_TOTAL_UNBOUND', 'renderCount 未使用 getEntriesTotal()');
  if (/6,413/.test(total.source) || /6,413/.test(count.source)) dictFail(count, 'DICT_TOTAL_HARDCODED', 'renderCount/getEntriesTotal 仍硬编码 6,413');
  if (!/data-truth="summary\.entries_total"/.test(dictHtml)) dictFail({ line: 1 }, 'DICT_TOTAL_UNBOUND', 'hero 数字未绑定 data-truth="summary.entries_total"');
});

test('dictionary 筛选计数带「已筛选」标识，阶段 chip 标注不可相加', () => {
  const count = dictFunctionSource('renderCount');
  if (!count.source.includes('已筛选')) dictFail(count, 'DICT_FILTER_UNMARKED', 'renderCount 筛选计数缺「已筛选」标识');
  if (!count.source.includes('（全量）')) dictFail(count, 'DICT_TOTAL_UNMARKED', 'renderCount 无筛选时未标注（全量）');
  const summary = dictFunctionSource('renderSummary');
  if (!summary.source.includes('阶段为岗位六阶段标签，可多选、不可相加')) dictFail(summary, 'DICT_STAGE_NOTE_MISSING', 'renderSummary 缺阶段口径说明');
});

test('dictionary 筛选态 h1 不显示「全量词典」', () => {
  const h1 = dictHtml.match(/<h1[^>]*id="dictHeading"[^>]*>\s*([^<]*?)\s*<\/h1>/);
  if (!h1) dictFail({ line: 1 }, 'DICT_H1_MISSING', 'h1 缺 id="dictHeading"');
  if (h1[1] !== '全量词典') dictFail({ line: 1 }, 'DICT_H1_DEFAULT', `h1 默认文案应为「全量词典」，实际「${h1[1]}」`);
  const heading = dictFunctionSource('renderHeading');
  if (!heading.source.includes('dictHeadingText(')) dictFail(heading, 'DICT_H1_UNBOUND', 'renderHeading 未使用 dictHeadingText()');
  const text = dictFunctionSource('dictHeadingText');
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(text.source + '\nthis.headingFor = dictHeadingText;', sandbox);
  if (sandbox.headingFor(false) !== '全量词典') dictFail(text, 'DICT_H1_DEFAULT', '无筛选时 h1 应为「全量词典」');
  if (sandbox.headingFor(true) !== '筛选结果') dictFail(text, 'DICT_H1_FILTERED', '筛选态 h1 应为「筛选结果」');
  if (sandbox.headingFor(true).includes('全量词典')) dictFail(text, 'DICT_H1_FILTERED', '筛选态 h1 仍含「全量词典」');
});

// ====== 周检 P1/P2 回归（2026-12-29）======
console.log('\n========== 周检 P1/P2 回归 ==========');

const STRIP_VISIBLE = (html) => html
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
  .replace(/<style\b[\s\S]*?<\/style\s*>/gi, '');

test('考核页备选池只有一套口径：交易 20 抽 10 / 家装 10 抽 5', () => {
  const html = fs.readFileSync(path.join(ROOT, 'academy/exam/index.html'), 'utf8');
  assert(html.includes('交易每维备选约 20 道、抽 10 道；家装每维备选 10 道、抽 5 道'),
    '考核页未写成与题库/组卷配置一致的单一备选池口径');
  assert(!html.includes('交易每维 20 道备选；家装每维 10 道备选'), '旧的第二套备选池口径仍残留');
  assert(!html.includes('（交易每维 10 道、家装每维 5 道）'), '旧的「抽题数当备选池」写法仍残留');
  // 组卷配置：默认每维抽 10，家装抽 5；交易/通用域合并池 20、家装池 10。
  assert(/var EXAM_Q_PER_DIM = 10;/.test(html), '默认每维抽题数应为 10');
  assert(/EXAM_Q_PER_DIM = 5;/.test(html), '家装每维抽题数应为 5');
  assert(/getMergedExamDB\(20\)/.test(html), '通用/交易域备选池应为 20');
});

test('维度页版本跟随字典派生，静态 HTML 不再写死 v1.4.2', () => {
  const html = fs.readFileSync(path.join(ROOT, 'academy/dimensions/index.html'), 'utf8');
  assert(!html.includes('v1.4.2'), '维度页仍在静态写死 v1.4.2');
  assert(html.includes('const versionLabel = "v" + dataset.version;'), '版本标签未从字典 version 派生');
  assert(html.includes('document.title = "岗位能力维度 · " + versionLabel'), '标题未跟随字典版本');
  assert(html.includes('metaDesc.setAttribute("content"'), 'meta description 未跟随字典版本');
  assert(html.includes('$("ds-version").textContent = versionLabel;'), '页面版本标签未写回派生值');
  const model = fs.readFileSync(path.join(ROOT, 'academy/dimension-model.mjs'), 'utf8');
  assert(model.includes("DATASET_PATH = '/data/academy-v1.4.3.json'"), '维度页数据源未指向当前字典 v1.4.3');
});

test('首页学习闭环文案无「学补门」错字', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert(!html.includes('学补门'), '首页仍有「学补门」错字');
  assert(html.includes('测短板 · 学补缺 · 练场景 · 考过线 · 评画像'), '首页学习闭环文案未修正为「学补缺」');
});

test('域数不写死 37：静态兜底用占位符，可见正文无 37 个知识域', () => {
  const aboutHtml = fs.readFileSync(path.join(ROOT, 'about/index.html'), 'utf8');
  const m = aboutHtml.match(/<span data-truth="summary\.domains_count">([^<]*)<\/span>/);
  assert(m, 'about 页缺少 data-truth="summary.domains_count" 绑定');
  assert(!/\d/.test(m[1]), `about 页域数兜底仍写死数字：${m[1]}`);
  assert.strictEqual(TRUTH.summary.domains_count, TRUTH.domains.files_count,
    'truth.summary.domains_count 与 domains.files_count 口径不一致');
  assert.strictEqual(TRUTH.summary.domains_count, TRUTH.domains.manifest.domains,
    'truth.summary.domains_count 与 domains.manifest.domains 口径不一致');
  assert.notStrictEqual(TRUTH.summary.domains_count, 37, '域数口径不应再回到旧的 37');
  for (const page of IN_SCOPE_PAGES) {
    const filePath = path.join(ROOT, page);
    if (!fs.existsSync(filePath)) continue;
    const visible = STRIP_VISIBLE(fs.readFileSync(filePath, 'utf8'));
    assert(!/37\s*(?:个)?(?:知识)?域/.test(visible), `${page} 可见正文仍写死「37 域」`);
  }
  const atlasVisible = STRIP_VISIBLE(fs.readFileSync(path.join(ROOT, 'knowledge/atlas/index.html'), 'utf8'));
  assert(!/37\s*业务域/.test(atlasVisible), 'atlas 描述仍写死「37 业务域」');
  const loader = fs.readFileSync(path.join(ROOT, 'assets/truth-loader.js'), 'utf8');
  assert(!loader.includes('summary.domains_count">37</span>'), 'truth-loader 示例仍以 37 作硬编码兜底');
});

test('浏览器包不依赖 node 内置模块（pack-config-validator 顶层无 node: 静态导入）', () => {
  const validator = fs.readFileSync(path.join(ROOT, 'academy/pack-config-validator.mjs'), 'utf8');
  assert(!/^\s*import[^\n]*from\s+['"]node:/m.test(validator),
    'pack-config-validator.mjs 顶层仍静态 import node:*，会被打进浏览器模块图');
  assert(validator.includes("typeof process !== 'undefined'"), 'CLI 分支缺少 Node 运行时守卫');
  assert(/import\('node:fs'\)/.test(validator), 'Node CLI 应改为动态 import node:fs');
  const contentPack = fs.readFileSync(path.join(ROOT, 'academy/content-pack.mjs'), 'utf8');
  assert(!/^\s*import[^\n]*from\s+['"]node:/m.test(contentPack), 'content-pack.mjs 顶层静态引入了 node 内置模块');
});

test('首页覆盖领域文案按实际状态收口，不再宣称三个领域已跑通', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert(!html.includes('三个领域已经跑通'), '首页仍在宣称「三个领域已经跑通」');
  assert(html.includes('交易服务已跑通，家装与特殊居住开放部分能力，资产运营与后市场在规划中'),
    '首页覆盖领域文案未按实际上线状态收口');
  assert(html.includes('>已跑通</span>'), '交易服务状态标签未改为「已跑通」');
  assert.strictEqual((html.match(/>部分开放<\/span>/g) || []).length, 2,
    '家装/特殊居住应各有一个「部分开放」状态标签');
});

// ====== 汇总 ======
console.log(`\n========== 交叉验证结果 ==========`);
console.log(`  ✅ 通过: ${PASSED}`);
console.log(`  ❌ 失败: ${FAILED}`);
console.log(`  📊 总计: ${PASSED + FAILED}`);
console.log(FAILED === 0 ? `\n  🎉 全部通过！架构 V1 + UX 修复可部署` : `\n  ⚠️ 有 ${FAILED} 项失败，请修复后重新部署`);
process.exit(FAILED === 0 ? 0 : 1);
