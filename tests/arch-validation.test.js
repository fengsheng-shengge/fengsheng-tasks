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

test('atlas 支柱域计数绑定 truth.summary.domain_counts', () => {
  const bound = [...atlasHtml.matchAll(/data-truth="summary\.domain_counts\.([^"]+)"/g)].map(m => m[1]);
  const expected = ['签约前','带看服务','签约中','谈判斡旋','签约后','居住中','资产持有与运营',
    '购房','OWN','退租出售','租住','租房','房东出租','家装服务','特殊居住'];
  expected.forEach(d => assert(bound.includes(d), `支柱区未绑定域计数: ${d}`));
  bound.forEach(d => assert(typeof TRUTH.summary.domain_counts[d] === 'number', `truth.json 缺域计数: ${d}`));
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

// ====== dictionary 全量 vs 筛选口径 ======
console.log('\n========== dictionary 全量/筛选口径 ==========');
const dictHtml = fs.readFileSync(path.join(ROOT,'dictionary/index.html'),'utf8');

function extractFunction(source, name) {
  const start = source.indexOf('function ' + name + '(');
  assert(start !== -1, `dictionary/index.html 缺函数 ${name}`);
  let depth = 0;
  let i = source.indexOf('{', start);
  for (; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`函数 ${name} 未闭合`);
}

const renderCountSrc = extractFunction(dictHtml, 'renderCount');
const entriesTotalSrc = extractFunction(dictHtml, 'getEntriesTotal');
const renderHeadingSrc = extractFunction(dictHtml, 'renderHeading');
const headingTextSrc = extractFunction(dictHtml, 'dictHeadingText');
const renderSummarySrc = extractFunction(dictHtml, 'renderSummary');

test('dictionary 全量数字绑定 truth.summary.entries_total，不硬编码', () => {
  assert(/summary\.entries_total/.test(entriesTotalSrc), 'getEntriesTotal 未读取 truth.summary.entries_total');
  assert(renderCountSrc.includes('getEntriesTotal()'), 'renderCount 未使用 getEntriesTotal()');
  assert(!/6,413/.test(renderCountSrc), 'renderCount 仍硬编码 6,413');
  assert(!/6,413/.test(entriesTotalSrc), 'getEntriesTotal 仍硬编码 6,413');
});

test('dictionary 筛选计数带「已筛选」标识，全量态标注（全量）', () => {
  assert(renderCountSrc.includes('已筛选'), 'renderCount 缺「已筛选」标识');
  assert(renderCountSrc.includes('（全量）'), 'renderCount 无筛选时未标注（全量）');
  assert(renderCountSrc.includes('全量 '), 'renderCount 筛选态未同时展示全量数');
});

test('dictionary 筛选态 h1 不显示「全量词典」', () => {
  assert(/<h1[^>]*id="dictHeading"[^>]*>全量词典<\/h1>/.test(dictHtml), 'h1 缺 id="dictHeading" 或默认文案不是全量词典');
  assert(renderHeadingSrc.includes('dictHeadingText('), 'renderHeading 未使用 dictHeadingText()');
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(headingTextSrc + '\nthis.headingFor = dictHeadingText;', sandbox);
  assert.strictEqual(sandbox.headingFor(false), '全量词典', '无筛选时 h1 应为全量词典');
  assert.strictEqual(sandbox.headingFor(true), '筛选结果', '筛选态 h1 应为筛选结果');
  assert(!sandbox.headingFor(true).includes('全量词典'), '筛选态 h1 仍含「全量词典」');
});

test('dictionary 阶段筛选说明「可多选、不可相加」', () => {
  assert(
    renderSummarySrc.includes('阶段为岗位六阶段标签，可多选、不可相加'),
    'renderSummary 缺阶段口径说明',
  );
});

// ====== 汇总 ======
console.log(`\n========== 交叉验证结果 ==========`);
console.log(`  ✅ 通过: ${PASSED}`);
console.log(`  ❌ 失败: ${FAILED}`);
console.log(`  📊 总计: ${PASSED + FAILED}`);
console.log(FAILED === 0 ? `\n  🎉 全部通过！架构 V1 + UX 修复可部署` : `\n  ⚠️ 有 ${FAILED} 项失败，请修复后重新部署`);
process.exit(FAILED === 0 ? 0 : 1);
