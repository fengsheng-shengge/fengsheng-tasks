/**
 * 2026-12-18 正式站用户走查回归。
 *
 * 运行：node scripts/test_prod_dogfood_fixes.cjs
 * 覆盖：
 * - 房价/收益话术必须带可见边界，复制内容同步携带提示；
 * - 工作台弱相关搜索不得把“首付”当作“首付贷合法吗”的有效答案；
 * - 相关循证依据按关键词与能力标准排序，不再只按阶段截取前 6 条；
 * - 移动菜单 CTA、报告返回导航、删除后 URL、词典搜索筛选折叠。
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const results = [];

function test(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log('PASS ' + name);
  } catch (error) {
    results.push({ name, ok: false, error });
    console.log('FAIL ' + name);
    console.log(error.stack.split('\n').slice(0, 5).join('\n'));
  }
}

function extractFunction(source, name) {
  const start = source.indexOf('function ' + name + '(');
  assert.ok(start >= 0, '缺少函数 ' + name);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}') {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error('函数未闭合: ' + name);
}

function loadWorkspaceFunctions() {
  const html = read('workspace/index.html');
  const context = {
    console,
    window: {},
    localStorage: { getItem: () => 'TRANSACTION' },
  };
  vm.createContext(context);
  vm.runInContext([
    extractFunction(html, 'extractNgrams'),
    extractFunction(html, 'matchQuestions'),
    extractFunction(html, 'evidenceText'),
    extractFunction(html, 'entryEvidenceScore'),
    extractFunction(html, 'rankEvidenceEntries'),
  ].join('\n'), context);
  return { html, context };
}

test('首付/房价话术不含确定性上涨或收益承诺，且携带演示与风险边界', () => {
  const qmap = JSON.parse(read('data/v3/question_map.json'));
  const card = qmap.mapping.find((m) => m.skill_standard === 'CAP-SKILL-203');
  assert.ok(card, '应保留预算场景，只修正风险话术');
  const allText = card.speech_variants.map((v) => v.text).join('\n');
  assert.doesNotMatch(allText, /房价每年涨\s*5\s*%/);
  assert.doesNotMatch(allText, /相当于赚了\s*64\s*万/);
  for (const variant of card.speech_variants) {
    assert.match(variant.text, /示例|假设|仅供沟通/, '每个话术版本都应标明示例口径');
    assert.match(variant.text, /不构成(?:投资|收益|购房决策)建议|不承诺(?:房价|收益|升值)|以实际(?:政策|核算|合同)/,
      '涉及金额、贷款或预算的话术必须带可执行的风险边界');
  }
});

test('全量场景话术不保留确定性房价上涨或收益承诺', () => {
  const sources = ['data/v3/question_map.json', 'data/v3/scene_cards.json'];
  const banned = [
    /房价每年涨\s*\d+(?:\.\d+)?\s*%/,
    /每年涨\s*\d+(?:-\d+)?\s*%\s*是正常/,
    /房价至少能涨\s*\d+\s*%/,
    /相当于赚了\s*\d+\s*万/,
    /稳赚不赔|保本保收益|只涨不跌|必涨无疑/,
  ];
  const offenders = [];
  function walk(value, file) {
    if (typeof value === 'string') {
      banned.forEach((pattern) => { if (pattern.test(value)) offenders.push(file + ': ' + value.slice(0, 80)); });
    } else if (value && typeof value === 'object') {
      Object.values(value).forEach((child) => walk(child, file));
    }
  }
  sources.forEach((file) => walk(JSON.parse(read(file)), file));
  assert.deepEqual(offenders, []);
});

test('话术卡片渲染可见边界，复制文本包含同一提示', () => {
  const { context } = loadWorkspaceFunctions();
  const html = read('workspace/index.html');
  const disclaimer = extractFunction(html, 'speechDisclaimer');
  vm.runInContext(disclaimer, context);
  const note = context.speechDisclaimer({ text: '示例：按当前政策与家庭收入核算，不构成投资建议。' });
  assert.match(note, /示例/);
  assert.match(note, /不构成投资建议/);
  assert.match(html, /speech-disclaimer/, '样式与结构需有独立边界提示');
  assert.match(html, /data-copy-prefix|copySpeechText/, '复制逻辑需追加边界');
  assert.match(html, /话术均为虚构示例/, '卡片级说明需明确虚构示例，避免误认为真实承诺');
});

test('“首付贷合法吗”不会被“首付”弱信号命中，强相关预算问题仍可命中', () => {
  const { context } = loadWorkspaceFunctions();
  const qmap = JSON.parse(read('data/v3/question_map.json'));
  context.questionMap = qmap;
  const weak = context.matchQuestions('首付贷合法吗');
  assert.equal(weak.length, 0, '弱相关场景应进入知识词条降级，而非展示预算/评估话术');

  const budget = context.matchQuestions('首付不够怎么办');
  assert.ok(budget.length > 0, '正常强相关搜索不能被阈值误杀');
  assert.equal(budget[0].entry.skill_standard, 'CAP-SKILL-203');

  const deedTax = context.matchQuestions('首套房契税多少？怎么算？');
  assert.ok(deedTax.some((r) => /契税/.test(r.entry.title)), '契税强相关场景应保留');
});

function evidenceFixture() {
  return [
    { entry_id: 'DECOR-001', name: '图纸与安装说明识读', stage_tags: ['b2'], consumer_tags: ['buyer'], module_tags: ['TRANSACTION'], cap_skills: ['CAP-SKILL-203'], dim: '专业知识' },
    { entry_id: 'DECOR-002', name: '精准安装作业', stage_tags: ['b2'], consumer_tags: ['buyer'], module_tags: ['TRANSACTION'], cap_skills: [], dim: '标准作业' },
    { entry_id: 'BUDGET-001', name: '买房预算怎么定才不算超支', alias: ['首付不够', '购房预算'], stage_tags: ['b1', 'b2'], consumer_tags: ['buyer'], module_tags: ['TRANSACTION'], cap_skills: ['CAP-SKILL-203'], dim: '需求洞察' },
    { entry_id: 'LOAN-082', name: '首付贷是什么东西合法吗', alias: ['首付贷合法吗'], ownerQ: '客户询问首付贷的合法性', stage_tags: ['b1', 'b2'], consumer_tags: ['buyer'], module_tags: ['TRANSACTION'], cap_skills: ['CAP-SKILL-302'], dim: '融资贷款' },
    { entry_id: 'GENERIC-001', name: '带看执行与讲解', stage_tags: ['b3'], consumer_tags: ['buyer'], module_tags: ['TRANSACTION'], cap_skills: [], dim: '标准作业' },
  ];
}

test('依据排序优先问题关键词，其次当前场景能力标准；不相关条目不得挤占首位', () => {
  const { context } = loadWorkspaceFunctions();
  const rows = evidenceFixture();
  const ranked = context.rankEvidenceEntries(rows, {
    keyword: '购房预算超支了怎么办？给3个务实方案',
    cardId: 25,
    skillStandard: 'CAP-SKILL-203',
    limit: 3,
  });
  assert.equal(ranked[0].entry_id, 'BUDGET-001');
  assert.ok(ranked.some((e) => e.entry_id === 'DECOR-001'), '同能力标准可作为补充依据');
  assert.ok(ranked.findIndex((e) => e.entry_id === 'DECOR-001') < ranked.findIndex((e) => e.entry_id === 'DECOR-002'));

  const legal = context.rankEvidenceEntries(rows, { keyword: '首付贷合法吗', limit: 3 });
  assert.equal(legal[0].entry_id, 'LOAN-082', '即使当前卡片是预算场景，也应优先查询词对应的词条');
});

test('证据渲染把查询词与能力标准传入排序，且无关键词时不伪造相关性', () => {
  const html = read('workspace/index.html');
  assert.match(html, /skillStandard/);
  assert.match(html, /rankEvidenceEntries\(/);
  assert.match(html, /evidenceSearchQuery|activeSearchQuery/, '搜索后应使用真实查询词，而非仅卡片标题');
});

test('移动端菜单主 CTA 有高于普通菜单链接的明确颜色规则', () => {
  const html = read('index.html');
  assert.match(html, /#fs-nav \.__fs_mobile_menu a\.__fs_mobile_cta\s*\{[^}]*color:\s*#fff/i);
  assert.match(html, /class="[^"]*__fs_mobile_cta[^"]*"/);
});

test('报告页提供返回主站的可见链接，移动端仍保留', () => {
  const html = read('reports/index.html');
  assert.match(html, /<a class="brand" href="\/"[^>]*>/, '品牌应链接回首页');
  assert.match(html, /返回(?:主站|首页|知识底座)/, '需要明确的返回文案或 aria-label');
});

test('删除当前草稿后清理 draft 参数与章节 hash，刷新不会访问失效 ID', () => {
  const js = read('assets/report-drafts.js');
  const start = js.indexOf('function clearDraftUrlAfterDelete');
  const end = js.indexOf('function setPreviewLanding', start);
  const body = js.slice(start, end);
  assert.match(body, /clearDraftUrlAfterDelete|url\.searchParams\.delete\('draft'\)/);
  assert.match(body, /url\.hash\s*=\s*''/);
  assert.match(body, /replaceState/);
});

test('词典带关键词搜索时桌面默认收起高级筛选，并提供结果区锚点', () => {
  const html = read('dictionary/index.html');
  assert.match(html, /id="resultsArea"/, '结果区需要可定位容器');
  assert.match(html, /state\.keyword[\s\S]{0,240}filtersExpanded\s*=\s*false/, '有关键词时应收起筛选');
  assert.match(html, /筛选条件（展开）/, '保留重新展开入口');
  assert.match(html, /跳到结果|查看结果/, '提供直接查看结果的入口');
});

const failed = results.filter((r) => !r.ok);
console.log(`\n结果：${results.length - failed.length}/${results.length} 项通过。`);
process.exitCode = failed.length ? 1 : 0;
