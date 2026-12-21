import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const examHtml = readFileSync(resolve(root, 'academy/exam/index.html'), 'utf8');
const workspaceHtml = readFileSync(resolve(root, 'workspace/index.html'), 'utf8');
const ledgerSource = readFileSync(resolve(root, 'js/academy-ledger.js'), 'utf8');
const personSource = readFileSync(resolve(root, 'js/person.js'), 'utf8');
const configSource = readFileSync(resolve(root, 'js/domain-config.js'), 'utf8');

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

// 在 vm 沙箱里加载台账 + Person，模拟浏览器 localStorage
function createHarness(seed = {}, search = '?domain=DECOR') {
  const localStorage = createStorage(seed);
  const context = {
    console, Date, Math, Object, JSON, Array, Number, String, isFinite,
    localStorage, URL, URLSearchParams,
    location: { search },
  };
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(ledgerSource, context);
  vm.runInContext(configSource, context);
  vm.runInContext(personSource, context);
  return { Ledger: context.AcademyLedger, Person: context.Person, localStorage, context };
}

test('旧 fs_exam_results 迁移到台账：域副本 / 通用兜底 / 重复执行不重复计分', () => {
  const legacy = {
    'DIM-1': { pct: 72, score: 18, total: 25, timestamp: '2026-12-01T00:00:00.000Z' },
    'DIM-3': {
      pct: 90,
      timestamp: '2026-12-02T00:00:00.000Z',
      by_domain: {
        TRANSACTION: { pct: 90, timestamp: '2026-12-02T00:00:00.000Z' },
        DECOR: { pct: 55, timestamp: '2026-12-03T00:00:00.000Z' },
      },
    },
  };
  const { Ledger } = createHarness({ fs_exam_results: legacy });

  const first = Ledger.snapshot({ domain: 'TRANSACTION' });
  assert.equal(first.examCount, 2, '全领域去重维度数 = 2（DIM-1 通用 + DIM-3）');
  assert.equal(first.exams['DIM-1'].pct, 72, '无 domain 的旧成绩按通用兜底进入当前域');
  assert.equal(first.exams['DIM-3'].pct, 90);
  assert.equal(first.exams['DIM-3'].count, 1);
  assert.equal(first.migrations[Ledger.MIGRATION_ID].imported, 3, 'DIM-1 通用 + DIM-3×2 域 = 3 条');

  const decor = Ledger.snapshot({ domain: 'DECOR' });
  assert.equal(decor.exams['DIM-3'].pct, 55, 'DECOR 读自己域的历史成绩');

  const second = Ledger.snapshot({ domain: 'TRANSACTION' });
  assert.equal(second.examCount, 2, '重复读取不新增维度');
  assert.equal(second.exams['DIM-3'].count, 1, '重复迁移不重复计次');
  assert.deepEqual(
    second.migrations[Ledger.MIGRATION_ID],
    first.migrations[Ledger.MIGRATION_ID],
    '迁移标记保持首次统计'
  );
});

test('迁移后旧键继续读取（旧页面回写也能进台账），重复迁移仍然幂等', () => {
  const seed = {
    fs_exam_results: {
      'DIM-3': { pct: 90, by_domain: { TRANSACTION: { pct: 90, timestamp: '2026-12-02T00:00:00.000Z' } } },
    },
  };
  const { Ledger, localStorage } = createHarness(seed);
  const first = Ledger.snapshot({ domain: 'TRANSACTION' });
  assert.equal(first.exams['DIM-3'].pct, 90);

  // 旧版本页面继续写旧键（新增一个维度）
  const legacy = JSON.parse(localStorage.getItem('fs_exam_results'));
  legacy['DIM-5'] = { pct: 40, timestamp: '2026-12-05T00:00:00.000Z' };
  localStorage.setItem('fs_exam_results', JSON.stringify(legacy));

  const second = Ledger.snapshot({ domain: 'TRANSACTION' });
  assert.equal(second.exams['DIM-5'].pct, 40, '旧键新增成绩仍被台账读到');
  assert.equal(second.exams['DIM-5'].count, 1);
  assert.equal(second.exams['DIM-3'].count, 1, '老记录不因重扫而重复计次');
});

test('≥80 / <80 / 缺考三种结果：都写台账，缺考不凭空生成成绩', () => {
  const { Ledger } = createHarness({});
  const empty = Ledger.snapshot({ domain: 'DECOR' });
  assert.equal(empty.domainExamCount, 0, '缺考：没有作答就没有维度成绩');
  assert.equal(empty.bestExamAvg, null);
  assert.deepEqual(empty.weakDims, []);

  // <80 也写入（批次 2 之前这条会被丢弃）
  Ledger.record({ domain: 'DECOR', dim: 'DIM-3', pct: 55, score: 11, total: 20, mode: 'dim_exam', id: 'a1', ts: '2026-12-16T01:00:00.000Z' });
  const low = Ledger.snapshot({ domain: 'DECOR' });
  assert.equal(low.exams['DIM-3'].pct, 55, '<80 成绩进台账');
  assert.equal(low.exams['DIM-3'].weak, true, '低于 70 标记为弱项');
  assert.deepEqual(low.weakDims, ['DIM-3']);
  assert.equal(low.domainExamCount, 1);

  // ≥80 刷新最好成绩
  Ledger.record({ domain: 'DECOR', dim: 'DIM-3', pct: 88, score: 35, total: 40, mode: 'dim_exam', id: 'a2', ts: '2026-12-16T02:00:00.000Z' });
  const high = Ledger.snapshot({ domain: 'DECOR' });
  assert.equal(high.exams['DIM-3'].pct, 88);
  assert.equal(high.exams['DIM-3'].last, 88);
  assert.equal(high.exams['DIM-3'].count, 2);
  assert.equal(high.exams['DIM-3'].weak, false);

  // 重考失手：最好成绩不被拉低，最近成绩仍记录
  Ledger.record({ domain: 'DECOR', dim: 'DIM-3', pct: 60, score: 12, total: 20, mode: 'dim_exam', id: 'a3', ts: '2026-12-16T03:00:00.000Z' });
  const retake = Ledger.snapshot({ domain: 'DECOR' });
  assert.equal(retake.exams['DIM-3'].pct, 88, '画像取历史最好成绩');
  assert.equal(retake.exams['DIM-3'].last, 60, '最近一次失手仍留痕');
  assert.equal(retake.exams['DIM-3'].count, 3);
  assert.equal(retake.bestExamAvg, 88);
});

test('同一次作答按 ledgerId 去重：台账与 Person 双写只记一次', () => {
  const { Ledger, Person } = createHarness({}, '?domain=DECOR');
  const p = new Person();
  p.submitExam('DIM-4', 76, { domain: 'DECOR', ledgerId: 'exam_x', ts: '2026-12-16T04:00:00.000Z', mode: 'dim_exam' });
  p.submitExam('DIM-4', 76, { domain: 'DECOR', ledgerId: 'exam_x', ts: '2026-12-16T04:00:00.000Z', mode: 'dim_exam' });
  const snap = Ledger.snapshot({ domain: 'DECOR' });
  assert.equal(snap.exams['DIM-4'].count, 1, '同一 ledgerId 不重复计次');
  assert.equal(snap.exams['DIM-4'].pct, 76);
});

test('Person 与成长条读同一份台账：<80 也进入能力画像聚合', () => {
  const { Ledger, Person } = createHarness({}, '?domain=DECOR');
  // 模拟考核页写入（低于 80）
  Ledger.record({ domain: 'DECOR', dim: 'DIM-3', pct: 55, score: 11, total: 20, mode: 'dim_exam', id: 'b1', ts: '2026-12-16T05:00:00.000Z' });

  const snap = Ledger.snapshot({ domain: 'DECOR' });
  assert.equal(snap.domainExamCount, 1, '成长条 examCount 读台账');
  assert.equal(snap.weakDims[0], 'DIM-3');

  // Person（画像页与考核页共用）应看到这条 <80 成绩
  const p = new Person();
  const dim3 = p.getAbilityProfile().find(d => d.dimId === 'DIM-3');
  assert.equal(dim3.measured, true, '<80 也是已测证据');
  assert.equal(dim3.breakdown.exam, 55);
  assert.equal(dim3.score, 55);
});

test('成长条口径与 #400 旧键算法一致：课程进度计数不变', () => {
  const courseProgress = { 'DIM-1': ['c1', 'c2'], 'DIM-2': [], 'DIM-3': ['c1'] };
  const { Ledger } = createHarness({
    fs_course_progress: courseProgress,
    fs_practice_journal_v1: {
      version: 1,
      domains: {
        TRANSACTION: { s1: { attempts: 2, bestScore: 80 }, s2: { attempts: 0, bestScore: null, legacyDone: true } },
        DECOR: { d1: { attempts: 1, bestScore: 60 } },
      },
    },
  }, '?domain=DECOR');
  const snap = Ledger.snapshot({ domain: 'DECOR' });
  const legacyCourseCount = Object.keys(courseProgress).filter((key) => {
    const value = courseProgress[key];
    return Array.isArray(value) ? value.length > 0 : !!value;
  }).length;
  assert.equal(snap.courseCount, legacyCourseCount, '课程数按有进度的维度计，与 #400 同口径');
  assert.equal(snap.practiceCount, 1, '练习完成数按当前域 journal 计（#399）');
  assert.equal(snap.practiceAvgScore, 60);
});

test('考核页：≥80 与 <80 都写台账，且不再有 80 分线跳过画像的分支', () => {
  assert.match(examHtml, /<script src="\/js\/academy-ledger\.js"><\/script>/);
  assert.match(examHtml, /window\.AcademyLedger\.record\(/);
  assert.doesNotMatch(examHtml, /skipProfile:\s*!passed/, '不得再按 80 分线跳过画像');
  assert.doesNotMatch(examHtml, /skipProfile:\s*s\.pct\s*<\s*80/, '岗位卷分维也不得跳过画像');
  assert.doesNotMatch(examHtml, /pct\s*>=\s*80\)\s*_p\.submitExam/, 'Person 提交不得再按 80 分线过滤');
  assert.match(examHtml, /ledgerId:\s*attemptId/, 'Person 与台账共用 ledgerId 去重');
});

test('工作台成长条从台账读数，台账缺失时可回退旧键', () => {
  // 注：academy/profile/index.html 本轮冻结（#402 正在同 PR 修 fs_practice_done 口径），
  // 待其合并后在新 main 上补画像页接入（台账脚本 + snapshot 覆盖）。
  assert.match(workspaceHtml, /<script src="\/js\/academy-ledger\.js"><\/script>/);
  assert.ok(
    workspaceHtml.indexOf('/js/academy-ledger.js') < workspaceHtml.indexOf('/js/person.js'),
    '工作台台账脚本应在 person.js 之前'
  );
  assert.match(workspaceHtml, /AcademyLedger\.snapshot\(\{\s*domain:\s*domain\s*\}\)/);
  assert.doesNotMatch(workspaceHtml, /fs_exam_count/, '成长条不再读 fs_exam_count');
  // #400 的成果保留：台账不可用时仍可回退到旧键读取
  assert.match(workspaceHtml, /回退路径（台账脚本缺失时）/);
  assert.match(workspaceHtml, /localStorage\.getItem\('fs_course_progress'\)/);
});

test('考核页 saveResults 真跑：≥80 / <80 / 缺考 / 岗位卷分维只升不降', () => {
  const start = examHtml.indexOf('function saveResults(');
  const end = examHtml.indexOf('function filterByRole(', start);
  assert.ok(start > 0 && end > start, '应能从考核页抽取真实 saveResults 函数');

  const localStorage = createStorage();
  const ExamResultsStore = require('../academy/exam-results.js');
  const context = {
    console, JSON, Object, Date, Math, isFinite,
    localStorage, CURRENT_DOMAIN: 'TRANSACTION',
    window: null,
  };
  context.window = context;
  context.globalThis = context;
  context.ExamResultsStore = ExamResultsStore;
  context.loadResults = function () {
    try { return JSON.parse(localStorage.getItem('fs_exam_results') || '{}'); } catch (e) { return {}; }
  };
  context.loadDomainResults = function (domain) {
    return ExamResultsStore.selectForDomain(context.loadResults(), domain || context.CURRENT_DOMAIN);
  };
  context.loadHistory = function () {
    try { return JSON.parse(localStorage.getItem('fs_exam_history') || '[]'); } catch (e) { return []; }
  };
  // LS11-103：考核页的旧维度判定在页面内定义；本用例在 TRANSACTION 域验台账机制，先放行
  context.isLegacyExamDim = function () { return false; };
  vm.createContext(context);
  vm.runInContext(ledgerSource, context);
  vm.runInContext(examHtml.slice(start, end), context);

  // 缺考：没有任何提交
  assert.equal(context.AcademyLedger.snapshot({ domain: 'TRANSACTION' }).domainExamCount, 0);

  // <80：批次 2 之前不会写画像，现在必须写
  context.saveResults('DIM-3', 11, 20, [], { mode: 'dim_exam', domain: 'TRANSACTION' }, { ledgerId: 'e1' });
  let snap = context.AcademyLedger.snapshot({ domain: 'TRANSACTION' });
  assert.equal(snap.exams['DIM-3'].pct, 55, '<80 写入台账');
  assert.equal(snap.exams['DIM-3'].weak, true);
  assert.equal(context.loadDomainResults('TRANSACTION')['DIM-3'].pct, 55, '<80 也写入旧键（页面读取路径）');

  // ≥80：刷新最好成绩
  context.saveResults('DIM-4', 17, 20, [], { mode: 'dim_exam', domain: 'TRANSACTION' }, { ledgerId: 'e2' });
  snap = context.AcademyLedger.snapshot({ domain: 'TRANSACTION' });
  assert.equal(snap.exams['DIM-4'].pct, 85);
  assert.equal(snap.domainExamCount, 2);

  // 岗位卷分维 keepBest：40 分不覆盖专项卷 85 分，但台账仍留痕
  context.saveResults('DIM-4', 8, 20, [], { mode: 'role_paper_dim', domain: 'TRANSACTION' }, { skipHistory: true, keepBest: true, ledgerId: 'e3' });
  snap = context.AcademyLedger.snapshot({ domain: 'TRANSACTION' });
  assert.equal(snap.exams['DIM-4'].pct, 85, '岗位卷低分不压低专项卷最好成绩');
  assert.equal(snap.exams['DIM-4'].last, 40, '台账仍记录最近一次失手');
  assert.equal(context.loadDomainResults('TRANSACTION')['DIM-4'].pct, 85, '旧键不被岗位卷低分覆盖');
  assert.equal(snap.exams['DIM-4'].count, 2, '两次作答各记一次');

  // LS11-103：家装旧维度题（DIM-1~7 标 legacy）只练习不计分，不得落台账
  context.isLegacyExamDim = function (dim, domain) {
    return (domain || context.CURRENT_DOMAIN) === 'DECOR' && /^DIM-[1-7]$/.test(dim);
  };
  const beforeLegacy = context.AcademyLedger.snapshot({ domain: 'DECOR' }).domainExamCount;
  context.saveResults('DIM-3', 11, 20, [], { mode: 'dim_exam', domain: 'DECOR' }, { ledgerId: 'legacy-1' });
  assert.equal(context.AcademyLedger.snapshot({ domain: 'DECOR' }).domainExamCount, beforeLegacy, '家装旧维度题不回写台账');
});

test('旧键五种形态全部迁移：数字 / 无域记录 / 带域记录 / by_domain / best+pct', () => {
  const legacy = {
    'DIM-1': 72,                                                 // 形态 1：纯数字
    'DIM-2': { pct: 65, timestamp: '2026-12-01T00:00:00.000Z' }, // 形态 2：无 domain 的扁平记录
    'DIM-3': { pct: 80, domain: 'DECOR', timestamp: '2026-12-02T00:00:00.000Z' }, // 形态 3：带 domain
    'DIM-4': {                                                   // 形态 4：by_domain 分域副本
      pct: 90,
      by_domain: {
        TRANSACTION: { pct: 90, timestamp: '2026-12-03T00:00:00.000Z' },
        DECOR: { pct: 55, timestamp: '2026-12-04T00:00:00.000Z' },
      },
    },
    'DIM-5': { best: 90, pct: 60, timestamp: '2026-12-05T00:00:00.000Z' }, // 形态 5：best + pct
  };
  const { Ledger } = createHarness({ fs_exam_results: legacy });

  const tx = Ledger.snapshot({ domain: 'TRANSACTION' });
  assert.equal(tx.exams['DIM-1'].pct, 72, '数字形态不再被跳过');
  assert.equal(tx.exams['DIM-2'].pct, 65);
  assert.equal(tx.exams['DIM-3'], undefined, '明确属于其它域的记录不混入');
  assert.equal(tx.exams['DIM-4'].pct, 90);
  assert.equal(tx.exams['DIM-5'].pct, 90, '{best:90,pct:60} 取较大值 90');
  assert.equal(tx.migrations[Ledger.MIGRATION_ID].skipped, 0, '五种形态都不应被跳过');

  const decor = Ledger.snapshot({ domain: 'DECOR' });
  assert.equal(decor.exams['DIM-3'].pct, 80, '带 domain 的记录进入对应域');
  assert.equal(decor.exams['DIM-4'].pct, 55, 'by_domain 各域读自己的副本');
  assert.equal(decor.exams['DIM-1'].pct, 72, '数字形态按通用兜底进入各域');
  assert.equal(decor.exams['DIM-5'].pct, 90);
});

test('端到端：一次提交（saveResults + Person 同 ledgerId 与时间戳）台账只记 1 次', () => {
  const start = examHtml.indexOf('function saveResults(');
  const end = examHtml.indexOf('function filterByRole(', start);
  assert.ok(start > 0 && end > start);

  const localStorage = createStorage();
  const ExamResultsStore = require('../academy/exam-results.js');
  const context = {
    console, JSON, Object, Date, Math, isFinite,
    localStorage, CURRENT_DOMAIN: 'TRANSACTION',
    window: null,
  };
  context.window = context;
  context.globalThis = context;
  context.ExamResultsStore = ExamResultsStore;
  context.loadResults = function () {
    try { return JSON.parse(localStorage.getItem('fs_exam_results') || '{}'); } catch (e) { return {}; }
  };
  context.loadDomainResults = function (domain) {
    return ExamResultsStore.selectForDomain(context.loadResults(), domain || context.CURRENT_DOMAIN);
  };
  context.loadHistory = function () {
    try { return JSON.parse(localStorage.getItem('fs_exam_history') || '[]'); } catch (e) { return []; }
  };
  // LS11-103：本用例验「一次提交只记一次」的台账机制，在非旧维度域（TRANSACTION）执行
  context.isLegacyExamDim = function () { return false; };
  vm.createContext(context);
  vm.runInContext(ledgerSource, context);
  vm.runInContext(personSource, context);
  vm.runInContext(examHtml.slice(start, end), context);

  // 复刻考核页提交顺序：先 saveResults，再 Person.submitExam，两者共用 attemptId 与 attemptTs
  const attemptTs = '2026-12-16T08:00:00.000Z';
  const attemptId = 'exam_e2e_1';
  context.saveResults('DIM-3', 17, 20, [], { mode: 'dim_exam', domain: 'TRANSACTION' }, { ledgerId: attemptId, timestamp: attemptTs });
  const p = new context.Person();
  p.submitExam('DIM-3', 85, { domain: 'TRANSACTION', mode: 'dim_exam', ts: attemptTs, ledgerId: attemptId });

  const snap = context.AcademyLedger.snapshot({ domain: 'TRANSACTION' });
  assert.equal(snap.exams['DIM-3'].count, 1, '一次提交在台账只记 1 次');
  assert.equal(snap.exams['DIM-3'].best, 85);
  assert.equal(snap.exams['DIM-3'].attempts, 1);

  // 再读一次会触发旧键回扫（ts+pct 去重），仍应保持 1
  const again = context.AcademyLedger.snapshot({ domain: 'TRANSACTION' });
  assert.equal(again.exams['DIM-3'].count, 1, '旧键回扫不额外计次');
  assert.equal(context.loadDomainResults('TRANSACTION')['DIM-3'].timestamp, attemptTs, '旧键与台账同一时间戳');
  const rawLedger = JSON.parse(localStorage.getItem(context.AcademyLedger.LEDGER_KEY));
  const attempts = rawLedger.exams.TRANSACTION['DIM-3'].attempts;
  assert.equal(attempts.length, 1, '台账里只留一条作答');
  assert.equal(attempts[0].ts, attemptTs, '台账作答使用提交时间戳，不再各生成一份');
  assert.equal(attempts[0].id, attemptId, '同一次提交保留同一 ledgerId');
});

test('SPECIAL 内切换岗位后地址栏 role 跟着变，刷新解析仍是新岗位', () => {
  const paramsStart = workspaceHtml.indexOf('function getWorkspaceURLParams(){');
  const patchStart = workspaceHtml.indexOf('function updateURLPatch(patch){');
  const patchEnd = workspaceHtml.indexOf('// ===== 三套岗位固定 Timeline', patchStart);
  const rbStart = workspaceHtml.indexOf('window.__rbSwitchPosition = function(domainId, positionId){');
  const rbEnd = workspaceHtml.indexOf('\n    };', rbStart) + 7;
  assert.ok(paramsStart > 0 && patchStart > paramsStart && patchEnd > patchStart, '应能定位 URL 解析与更新函数');
  assert.ok(rbStart > 0 && rbEnd > rbStart, '应能定位岗位 Banner 切换回调');

  const store = createStorage();
  const context = {
    console, JSON, Object, String, URL, URLSearchParams, localStorage: store,
    location: { href: 'https://fengsheng.tech/workspace/?m=SPECIAL&role=ELDER', search: '?m=SPECIAL&role=ELDER' },
    history: {
      replaceState(_state, _title, url) {
        const parsed = new URL(url, 'https://fengsheng.tech');
        context.location.href = parsed.toString();
        context.location.search = parsed.search;
      },
    },
    POS_KEY: 'fs_workspace_position',
    ROLE_DOMAIN_MAP: { BROKER: 'TRANSACTION', LEASE: 'TRANSACTION', NEW_HOME: 'TRANSACTION', ELDER: 'SPECIAL', TRAVEL: 'SPECIAL', COMMERCIAL: 'SPECIAL' },
    modelData: {
      domains: {
        SPECIAL: {
          positions: [
            { position_id: 'ELDER', position_name: '适老顾问' },
            { position_id: 'TRAVEL', position_name: '旅居顾问' },
          ],
        },
      },
    },
    switchPositionTimeline() {},
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(workspaceHtml.slice(paramsStart, patchStart), context);
  vm.runInContext(workspaceHtml.slice(patchStart, patchEnd), context);
  vm.runInContext(workspaceHtml.slice(rbStart, rbEnd), context);

  context.__rbSwitchPosition('SPECIAL', 'TRAVEL');
  let params = context.getWorkspaceURLParams();
  assert.equal(params.role, 'TRAVEL', 'Banner 切到旅居顾问后 role 同步为 TRAVEL');
  assert.equal(params.m, 'SPECIAL');
  assert.equal(store.getItem('fs_workspace_position'), 'TRAVEL');
  assert.match(context.location.href, /role=TRAVEL/);

  // 刷新：同一 URL 重新解析仍是 TRAVEL（initV16Workspace 的入口口径）
  const reloaded = context.getWorkspaceURLParams();
  assert.equal(reloaded.role, 'TRAVEL', '刷新后保持所选岗位');

  context.__rbSwitchPosition('SPECIAL', 'ELDER');
  params = context.getWorkspaceURLParams();
  assert.equal(params.role, 'ELDER', '切回适老顾问后 role 回到 ELDER');
  assert.match(context.location.href, /m=SPECIAL/);
});
