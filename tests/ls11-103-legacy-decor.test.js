/**
 * LS11-103 · 家装旧维度课标记 + 旧题停止回写画像/掌握分
 * 运行: node tests/ls11-103-legacy-decor.test.js
 *
 * 覆盖：
 *  1. 7 张硬技能卡（DIM-1~7）在 DECOR 下加「旧维度课·待重写」，其他域不出现
 *  2. 详情页 id=1~7 同步标记，且只在 DECOR 生效
 *  3. EXAM_DB_DECOR 仅 7 个硬技能维标 legacy，TRANSACTION 题库不受影响
 *  4. saveResults 对旧维度题零写入（成绩/台账/历史），非旧题照常写入
 *  5. Person.submitExam 对旧维度题零写入（画像/掌握分/台账），非旧题照常写入
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
let PASSED = 0, FAILED = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
    PASSED++;
  } catch (e) {
    console.log(`  ❌ ${name}`);
    console.log(`     ${e.message}`);
    FAILED++;
  }
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

// 取对象字面量（从 marker 后第一个 { 到配对的 }），跳过字符串内的括号
function extractObject(src, marker) {
  const at = src.indexOf(marker);
  assert(at >= 0, `未找到 ${marker}`);
  const start = src.indexOf('{', at);
  let depth = 0, quote = null, esc = false;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`对象未闭合: ${marker}`);
}

function extractFunction(src, signature) {
  return extractBlock(src, signature);
}

// 取 if 块（从 marker 到配对右括号），用于抽取 saveRolePaperResult 守卫片段
function extractIfBlock(src, marker) {
  return extractBlock(src, marker);
}

function extractBlock(src, signature) {
  const at = src.indexOf(signature);
  assert(at >= 0, `未找到 ${signature}`);
  const start = src.indexOf('{', at);
  let depth = 0, quote = null, esc = false;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(at, i + 1);
    }
  }
  throw new Error(`函数未闭合: ${signature}`);
}

// ===== 极简 DOM（只够跑 applyDomainCourseContent） =====
function createFakeDom() {
  function createElement(tag) {
    const node = {
      tagName: tag,
      className: '',
      textContent: '',
      attrs: {},
      children: [],
      parentNode: null,
      classList: {
        _set: new Set(),
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); },
        contains(c) { return this._set.has(c); },
      },
      setAttribute(k, v) { this.attrs[k] = v; },
      getAttribute(k) { return this.attrs[k]; },
      appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
      removeChild(child) {
        const i = this.children.indexOf(child);
        if (i >= 0) this.children.splice(i, 1);
        child.parentNode = null;
      },
      insertAdjacentElement(position, sibling) {
        if (position === 'afterend' && this.parentNode) {
          const list = this.parentNode.children;
          const i = list.indexOf(this);
          if (i >= 0) { list.splice(i + 1, 0, sibling); sibling.parentNode = this.parentNode; }
        }
        return sibling;
      },
      querySelector(sel) {
        const cls = sel.replace(/^\./, '');
        return this.children.find((c) => (' ' + c.className + ' ').indexOf(' ' + cls + ' ') !== -1) || null;
      },
    };
    return node;
  }
  return { createElement };
}

// ===== 题材：课程列表页 =====
const COURSES_HTML = read('academy/core-courses/index.html');
const LEARN_HTML = read('academy/core-courses/learn/index.html');
const EXAM_HTML = read('academy/exam/index.html');
const PERSON_JS = read('js/person.js');

const DECOR_NAMES = ['户型诊断', '方案呈现', '透明报价', '合同解读', '施工管理', '验收标准', '数字化工具'];
const LEGACY_LABEL = '旧维度课 · 待重写';
const LEGACY_EXAM_LABEL = '旧维度题，暂不计入画像';

function buildCourseFixture() {
  const dom = createFakeDom();
  const hardCards = [];
  const originalCourseContent = new Map();
  for (let i = 1; i <= 7; i++) {
    const dim = 'DIM-' + i;
    const card = dom.createElement('a');
    card.className = 'card';
    const dimEl = dom.createElement('span');
    dimEl.className = 'c-dim';
    dimEl.textContent = dim + ' 交易旧名' + i;
    const nameEl = dom.createElement('div');
    nameEl.className = 'c-name';
    nameEl.textContent = '交易旧名' + i;
    const descEl = dom.createElement('div');
    descEl.className = 'c-desc';
    descEl.textContent = '交易旧简介';
    card.appendChild(dimEl);
    card.appendChild(nameEl);
    card.appendChild(descEl);
    originalCourseContent.set(card, {
      dimText: dim + ' 交易旧名' + i,
      name: '交易旧名' + i,
      desc: '交易旧简介',
    });
    hardCards.push({ card, dim });
  }
  const fnSource = extractFunction(COURSES_HTML, 'function applyDomainCourseContent()');
  const sandbox = {
    document: dom,
    hardCards,
    originalCourseContent,
    decorNames: DECOR_NAMES,
    decorDescs: new Array(7).fill('家装新简介'),
    domain: 'DECOR',
  };
  vm.createContext(sandbox);
  vm.runInContext(fnSource + '\nthis.applyDomainCourseContent = applyDomainCourseContent;', sandbox);
  return { dom, hardCards, sandbox };
}

console.log('\n========== LS11-103 · 家装旧维度课标记 ==========');

test('列表页静态有 7 张 DIM 硬技能卡（与清单 7 张一致）', () => {
  const matches = COURSES_HTML.match(/<span class="c-dim">DIM-[1-7]\b/g) || [];
  assert.strictEqual(matches.length, 7, `应 7 张硬技能卡，实际 ${matches.length}`);
});

test('标记文案无数字，页面不新增无依据数字', () => {
  assert(!/\d/.test(LEGACY_LABEL), '课程标记不应含数字');
  assert(!/\d/.test(LEGACY_EXAM_LABEL), '考核标记不应含数字');
});

test('DECOR 分支给 7 张硬技能卡加 card-legacy + c-legacy-flag', () => {
  const { hardCards, sandbox } = buildCourseFixture();
  sandbox.domain = 'DECOR';
  sandbox.applyDomainCourseContent();
  let flags = 0;
  hardCards.forEach(({ card }) => {
    assert(card.classList.contains('card-legacy'), `${card.querySelector('.c-dim').textContent} 缺 card-legacy`);
    const flag = card.querySelector('.c-legacy-flag');
    assert(flag, '缺 c-legacy-flag');
    assert.strictEqual(flag.textContent, LEGACY_LABEL, '标记文案不符');
    assert.strictEqual(flag.attrs.role, 'note', '标记缺 role=note（读屏）');
    assert(flag.attrs['aria-label'] && flag.attrs['aria-label'].indexOf('旧维度课') === 0, '标记缺 aria-label');
    flags++;
  });
  assert.strictEqual(flags, 7, `标记数量应为 7，实际 ${flags}`);
});

test('切换到 TRANSACTION / ASSET 后标记全部清除（不误伤其他域）', () => {
  const { hardCards, sandbox } = buildCourseFixture();
  sandbox.domain = 'DECOR';
  sandbox.applyDomainCourseContent();
  sandbox.domain = 'TRANSACTION';
  sandbox.applyDomainCourseContent();
  hardCards.forEach(({ card }) => {
    assert(!card.classList.contains('card-legacy'), 'TRANSACTION 仍有 card-legacy');
    assert(!card.querySelector('.c-legacy-flag'), 'TRANSACTION 仍有标记节点');
  });
  sandbox.domain = 'ASSET';
  sandbox.applyDomainCourseContent();
  hardCards.forEach(({ card }) => {
    assert(!card.classList.contains('card-legacy'), 'ASSET 仍有 card-legacy');
    assert(!card.querySelector('.c-legacy-flag'), 'ASSET 仍有标记节点');
  });
});

test('列表页标记只写在 DECOR 分支（非 DECOR 提前 return）', () => {
  const fn = extractFunction(COURSES_HTML, 'function applyDomainCourseContent()');
  const nonDecorReturn = fn.indexOf("if (domain !== 'DECOR')");
  const marker = fn.indexOf("card.classList.add('card-legacy')");
  assert(nonDecorReturn >= 0 && marker > nonDecorReturn, '标记必须位于 DECOR 分支之后');
});

test('详情页 id=1~7 在 DECOR 下带 legacy + 可见标记', () => {
  const at = LEARN_HTML.indexOf("_ctxDomain === 'DECOR' && id >= 1 && id <= 7");
  assert(at >= 0, '未找到详情页 DECOR id=1~7 覆盖块');
  const block = LEARN_HTML.slice(at, at + 1200);
  assert(block.includes('legacy: true'), '详情页覆盖块缺 legacy: true');
  assert(LEARN_HTML.includes('旧维度课 · 待重写'), '详情页缺可见标记文案');
  assert(/class="legacy-flag"[^>]*role="note"/.test(LEARN_HTML), '详情页标记缺 role=note（读屏）');
});

// ===== 题库与写入闸门 =====
const decorDb = vm.runInNewContext('(' + extractObject(EXAM_HTML, 'var EXAM_DB_DECOR =') + ')');
const txDb = vm.runInNewContext('(' + extractObject(EXAM_HTML, 'var EXAM_DB =') + ')');

console.log('\n========== LS11-103 · 旧题停止回写 ==========');

test('EXAM_DB_DECOR 恰好 7 个硬技能维 legacy=true', () => {
  const flagged = Object.keys(decorDb).filter((k) => decorDb[k].legacy === true);
  assert.deepStrictEqual(flagged.sort(), ['DIM-1', 'DIM-2', 'DIM-3', 'DIM-4', 'DIM-5', 'DIM-6', 'DIM-7']);
  ['SOFT-1', 'SOFT-2', 'SOFT-3', 'SOFT-4', 'SOFT-5'].forEach((k) => {
    assert.strictEqual(decorDb[k].legacy, undefined, `${k} 不应标 legacy`);
  });
});

test('TRANSACTION 题库无任何 legacy 标记（非旧题不误伤）', () => {
  Object.keys(txDb).forEach((k) => {
    assert.strictEqual(txDb[k].legacy, undefined, `${k} 不应标 legacy`);
  });
});

const LEGACY_HELPER_FNS = [
  'function legacyExamDims(domain)',
  'function isLegacyExamDim(dim, domain)',
  'function isLegacyExamAttempt(exam)',
].map((sig) => extractFunction(EXAM_HTML, sig)).join('\n\n');

const LEGACY_FNS = LEGACY_HELPER_FNS + '\n\n' +
  extractFunction(EXAM_HTML, 'function saveResults(dim, score, total, answers, meta, options)');

// 家装旧维度岗位卷守卫片段（102 head 已删 saveRolePaperResult，片段内自带 typeof 判断）
const LEGACY_WRAP_SRC = extractIfBlock(EXAM_HTML, 'if (typeof saveRolePaperResult ===');

function makeExamSandbox(currentDomain) {
  const writes = [];
  const ledgerRecords = [];
  const examDb = JSON.parse(JSON.stringify(currentDomain === 'DECOR' ? decorDb : txDb));
  const sandbox = {
    console,
    JSON,
    Date,
    Math,
    Object,
    Array,
    String,
    Number,
    CURRENT_DOMAIN: currentDomain,
    EXAM_DB: examDb,
    EXAM_DB_DECOR: JSON.parse(JSON.stringify(decorDb)),
    DIM_ORDER: ['DIM-1', 'DIM-2', 'DIM-3', 'DIM-4', 'DIM-5', 'DIM-6', 'DIM-7'],
    localStorage: {
      _m: {},
      getItem(k) { return Object.prototype.hasOwnProperty.call(this._m, k) ? this._m[k] : null; },
      setItem(k, v) { this._m[k] = v; writes.push(k); },
    },
    window: {
      ExamResultsStore: null,
      AcademyLedger: { record(x) { ledgerRecords.push(x); } },
    },
    loadResults() { return {}; },
    loadDomainResults() { return {}; },
    loadHistory() { return []; },
  };
  vm.createContext(sandbox);
  vm.runInContext(
    LEGACY_FNS + '\nthis.saveResults = saveResults; this.isLegacyExamDim = isLegacyExamDim; this.isLegacyExamAttempt = isLegacyExamAttempt;',
    sandbox
  );
  return { sandbox, writes, ledgerRecords };
}

test('saveResults：家装旧维度题零写入（成绩/台账/历史）', () => {
  const { sandbox, writes, ledgerRecords } = makeExamSandbox('DECOR');
  sandbox.saveResults('DIM-1', 4, 5, [1, 1, 1, 0, 1], { mode: 'dim_exam', domain: 'DECOR' }, { ledgerId: 'a' });
  assert.deepStrictEqual(writes, [], '旧维度题不应写任何 localStorage 成绩键');
  assert.deepStrictEqual(ledgerRecords, [], '旧维度题不应写台账');
  assert.strictEqual(sandbox.localStorage.getItem('fs_exam_results'), null);
  assert.strictEqual(sandbox.localStorage.getItem('fs_exam_history'), null);
});

test('saveResults：家装旧维度岗位卷整卷零写入', () => {
  const { sandbox, writes } = makeExamSandbox('DECOR');
  sandbox.saveResults('ROLE_PAPER', 12, 20, [], { mode: 'role_paper', domain: 'DECOR' }, { ledgerId: 'b' });
  assert.deepStrictEqual(writes, [], '旧维度岗位卷整卷不应写入');
});

test('saveResults：非旧题照常写入（软技能 / TRANSACTION / 通识）', () => {
  const decor = makeExamSandbox('DECOR');
  decor.sandbox.saveResults('SOFT-1', 4, 5, [1, 1, 1, 0, 1], { mode: 'dim_exam', domain: 'DECOR' }, { ledgerId: 'c' });
  assert(decor.writes.includes('fs_exam_results'), 'DECOR 软技能应照常写成绩');
  assert(decor.writes.includes('fs_exam_history'), 'DECOR 软技能应照常写历史');
  assert.strictEqual(decor.ledgerRecords.length, 1, 'DECOR 软技能应写台账');

  const tx = makeExamSandbox('TRANSACTION');
  tx.sandbox.saveResults('DIM-1', 4, 5, [1, 1, 1, 0, 1], { mode: 'dim_exam', domain: 'TRANSACTION' }, { ledgerId: 'd' });
  assert(tx.writes.includes('fs_exam_results'), 'TRANSACTION DIM-1 应照常写成绩');
  assert.strictEqual(tx.ledgerRecords.length, 1, 'TRANSACTION DIM-1 应写台账');
});

test('saveResults：未传 domain 时按当前域判定，不跨域误伤', () => {
  const decor = makeExamSandbox('DECOR');
  decor.sandbox.saveResults('DIM-2', 3, 5, [1, 1, 1, 0, 1], { mode: 'dim_exam' }, { ledgerId: 'e' });
  assert.deepStrictEqual(decor.writes, [], 'DECOR 下未传 domain 也应拦截');

  const tx = makeExamSandbox('TRANSACTION');
  tx.sandbox.saveResults('DIM-2', 3, 5, [1, 1, 1, 0, 1], { mode: 'dim_exam' }, { ledgerId: 'f' });
  assert(tx.writes.includes('fs_exam_results'), 'TRANSACTION 下未传 domain 应照常写入');
});

// ===== Person 画像/掌握分写入口 =====
function makePersonSandbox() {
  const writes = [];
  const ledgerRecords = [];
  const sandbox = {
    console,
    JSON,
    Date,
    Math,
    Object,
    Array,
    String,
    Number,
    isFinite,
    localStorage: {
      _m: {},
      getItem(k) { return Object.prototype.hasOwnProperty.call(this._m, k) ? this._m[k] : null; },
      setItem(k, v) { this._m[k] = v; writes.push(k); },
    },
    DOMAIN_CONFIG: { getDims() { return []; }, ETHICS: [], getCurrentDomain() { return 'TRANSACTION'; } },
    AcademyLedger: {
      load() { return {}; },
      selectDomainExams() { return {}; },
      record(x) { ledgerRecords.push(x); },
    },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(PERSON_JS, sandbox);
  sandbox.__FS_LEGACY_EXAM_DIMS = (domain) => (domain === 'DECOR' ? ['DIM-1', 'DIM-2', 'DIM-3', 'DIM-4', 'DIM-5', 'DIM-6', 'DIM-7'] : []);
  return { sandbox, writes, ledgerRecords };
}

test('Person.submitExam：旧维度题不写画像/掌握分/台账', () => {
  const { sandbox, writes, ledgerRecords } = makePersonSandbox();
  const person = new sandbox.Person();
  person.submitExam('DIM-1', 92, { domain: 'DECOR', mode: 'dim_exam' });
  assert(!writes.includes('fs_person_v2'), '旧维度题不应写 fs_person_v2');
  assert.deepStrictEqual(ledgerRecords, [], '旧维度题不应写台账');
  assert.strictEqual(Object.keys(person.data.exams.DECOR || {}).length, 0, '内存画像不应记录旧维度成绩');
});

test('Person.submitExam：非旧题照常写画像与台账', () => {
  const { sandbox, writes, ledgerRecords } = makePersonSandbox();
  const person = new sandbox.Person();
  person.submitExam('DIM-1', 88, { domain: 'TRANSACTION', mode: 'dim_exam' });
  assert(writes.includes('fs_person_v2'), 'TRANSACTION 应照常写画像');
  assert.strictEqual(ledgerRecords.length, 1, 'TRANSACTION 应写台账');

  const decor = makePersonSandbox();
  const p2 = new decor.sandbox.Person();
  p2.submitExam('SOFT-1', 76, { domain: 'DECOR', mode: 'dim_exam' });
  assert(decor.writes.includes('fs_person_v2'), 'DECOR 软技能应照常写画像');
  assert.strictEqual(decor.ledgerRecords.length, 1, 'DECOR 软技能应写台账');
});

test('考核页有卡片提示与结果页文案纠偏，无「已保存」误导', () => {
  assert(EXAM_HTML.includes(LEGACY_EXAM_LABEL), '缺「旧维度题，暂不计入画像」标记');
  assert(EXAM_HTML.includes('id="em-legacy-note"'), '缺作答期提示条');
  assert(EXAM_HTML.includes('未写入成绩、台账与能力画像'), '缺结果页不计分文案');
});

// ===== 岗位卷成绩写入口 =====
function makeRolePaperSandbox(currentExam) {
  const saved = [];
  const sandbox = {
    console,
    JSON,
    Object,
    Array,
    String,
    Number,
    EXAM_DB_DECOR: JSON.parse(JSON.stringify(decorDb)),
    CURRENT_DOMAIN: 'DECOR',
    DIM_ORDER: ['DIM-1', 'DIM-2', 'DIM-3', 'DIM-4', 'DIM-5', 'DIM-6', 'DIM-7'],
    currentExam,
    saveRolePaperResult(result) { saved.push(result); },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(
    LEGACY_HELPER_FNS + '\nwindow.__FS_LEGACY_EXAM_DIMS = legacyExamDims;\n' + LEGACY_WRAP_SRC,
    sandbox
  );
  return { sandbox, saved };
}

test('saveRolePaperResult 守卫：家装旧维度岗位卷不写整卷成绩', () => {
  const decor = makeRolePaperSandbox({ _isRolePaper: true, _domain: 'DECOR' });
  decor.sandbox.saveRolePaperResult({ domain: 'DECOR', score: 12, total: 20 });
  assert.deepStrictEqual(decor.saved, [], '家装旧维度岗位卷不应落 role paper 成绩');

  const tx = makeRolePaperSandbox({ _isRolePaper: true, _domain: 'TRANSACTION' });
  tx.sandbox.saveRolePaperResult({ domain: 'TRANSACTION', score: 12, total: 20 });
  assert.strictEqual(tx.saved.length, 1, '非旧维度岗位卷应照常保存');
});

test('102 head 无 saveRolePaperResult 时守卫片段不报错（双基线兼容）', () => {
  const sandbox = {
    console,
    JSON,
    Object,
    Array,
    String,
    Number,
    EXAM_DB_DECOR: JSON.parse(JSON.stringify(decorDb)),
    CURRENT_DOMAIN: 'DECOR',
    DIM_ORDER: ['DIM-1', 'DIM-2', 'DIM-3', 'DIM-4', 'DIM-5', 'DIM-6', 'DIM-7'],
    currentExam: null,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  assert.doesNotThrow(() => vm.runInContext(LEGACY_HELPER_FNS + '\n' + LEGACY_WRAP_SRC, sandbox));
});

console.log(`\n========== LS11-103 结果 ==========`);
console.log(`  ✅ 通过: ${PASSED}`);
console.log(`  ❌ 失败: ${FAILED}`);
console.log(`  📊 总计: ${PASSED + FAILED}`);
process.exit(FAILED === 0 ? 0 : 1);
