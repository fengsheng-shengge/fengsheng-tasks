#!/usr/bin/env node
/**
 * check-truth.mjs — 题库四口径漂移闸（阶段 0 / T11）
 * ============================================================================
 * 背景：
 *   页面曾显示“40,491 道题”，线上用户实际只能测 215 道（页面自测口径），
 *   学院考核上限又是 240。三个数字混用造成口径事故。本闸门把四口径钉死：
 *     quiz_files_total   40,491  内部（题库文件行数合计，PR-4′ 不变式 I-1）
 *     quiz_unique_total  15,176  内部（唯一题干，与 audit_quiz_duplicates.py 同源）
 *     self_test_total       215  外部（页面自测，只允许页面渲染这个数）
 *     exam_cap              240  外部（页面考核，只允许页面渲染这个数）
 *
 * 五条不变量：
 *   I-1 Σ=40,491                每个题库文件行数求和必须等于 40,491
 *   I-2 自测 ≤ 文件合计          self_test_total ≤ quiz_files_total
 *   I-3 考核两处一致             exam.cap == summary.exam_cap == transaction_max_questions == 240
 *   I-4 derived/court 不回退     derived ≥ 2,790 且 court ≥ 862
 *   I-5 四值与脚本一次跑出一致    build_truth.py 与 audit_quiz_duplicates.py 各跑一次，
 *                               结果必须与 truth.json / quiz_loadable.json 完全一致，
 *                               否则报「去重三轴漂移」并失败。
 *
 * 另：五页（knowledge/quiz、atlas、workspace、academy/exam、care-test）不得出现
 *     40,491 / 15,176（含 meta、og、JSON-LD 与正文）。
 *
 * 运行：node scripts/check-truth.mjs
 * 退出码：0 通过；1 有漂移/违规
 * ============================================================================
 */
'use strict';

import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BASE = path.resolve(__dirname, '..');
const TRUTH_PATH = path.join(BASE, 'data', 'truth.json');
const LOADABLE_PATH = path.join(BASE, 'data', 'quiz_loadable.json');

const PAGES = [
  'knowledge/quiz/index.html',
  'knowledge/atlas/index.html',
  'workspace/index.html',
  'academy/exam/index.html',
  'care-test/index.html',
];

// B 口径：题量数字必须带限定词；裸数一律判失败
const CALIBER_QUALIFIERS = {
  '40,491': ['题库文件合计'], '40491': ['题库文件合计'],
  '15,176': ['唯一题干'], '15176': ['唯一题干'],
  '29,171': ['岗位 TOP'], '29171': ['岗位 TOP'],
  '25,513': ['岗位 TOP'], '25513': ['岗位 TOP'],
  '5,710': ['该域题量', '域题量'], '5710': ['该域题量', '域题量'],
  '215': ['care-test 自测'],
  '240': ['考核上限'],
};
const NUMBER_RE = new RegExp(
  `(?<![\\d.,])(${Object.keys(CALIBER_QUALIFIERS)
    .sort((a, b) => b.length - a.length)
    .join('|')})(?![\\d.,]|px)`, 'g');

// 四口径期望值（产品口径，不随文件变化而自动放行）
const EXPECTED = {
  quiz_files_total: 40491,
  quiz_unique_total: 15176,
  self_test_total: 215,
  exam_cap: 240,
};

// I-4 权威来源底线
const AUTHORITY_FLOOR = { derived: 2790, court: 862 };

// quiz_loadable.json 的单文件五条判定
const CHECK_KEYS = [
  'in_deploy_manifest',
  'http_200',
  'bytes_complete',
  'json_parseable',
  'page_consumed',
];

const errors = [];
const driftErrors = [];

function fail(msg) {
  errors.push(msg);
}

function drift(msg) {
  driftErrors.push(msg);
  errors.push(msg);
}

function readJson(file, label) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch (err) {
    fail(`${label} 读取/解析失败：${err.message}`);
    return null;
  }
}

function runNodeBin(cmd, args) {
  const res = spawnSync(cmd, args, {
    cwd: BASE,
    encoding: 'utf-8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: 300000,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(
      `${cmd} ${args.join(' ')} 退出码 ${res.status}\nstdout:\n${res.stdout}\nstderr:\n${res.stderr}`);
  }
  return res.stdout;
}

function getAtPath(obj, dotted) {
  return dotted.split('.').reduce((cur, key) => (cur == null ? undefined : cur[key]), obj);
}

function tagAttributes(html, attr) {
  const values = [];
  const re = new RegExp(`<[^>]*\\b${attr}\\s*=\\s*"([^"]+)"[^>]*>`, 'g');
  let m;
  while ((m = re.exec(html)) !== null) values.push(m[1]);
  return values;
}

/** 把注释/注释型代码块替换为等长空白（保留换行，行号不漂移）。 */
function blankPreservingLines(html, re) {
  return html.replace(re, (m) => m.replace(/[^\n]/g, ' '));
}

/** 待扫描文本：去掉 HTML 注释、JS/CSS 块注释、SVG（viewBox 的 240 不是题量）。 */
function scannableText(html) {
  let text = blankPreservingLines(html, /<!--[\s\S]*?-->/g);
  text = blankPreservingLines(text, /\/\*[\s\S]*?\*\//g);
  text = blankPreservingLines(text, /<svg\b[\s\S]*?<\/svg>/gi);
  return text;
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

function scanPage(page) {
  const file = path.join(BASE, page);
  if (!fs.existsSync(file)) {
    fail(`页面不存在：${page}`);
    return;
  }
  const text = scannableText(fs.readFileSync(file, 'utf-8'));

  // 1) 每个题量数字必须带口径限定词（±80 字上下文）
  NUMBER_RE.lastIndex = 0;
  let m;
  while ((m = NUMBER_RE.exec(text)) !== null) {
    const num = m[1];
    const quals = CALIBER_QUALIFIERS[num] || [];
    const ctx = text.slice(Math.max(0, m.index - 160), m.index + m[0].length + 160);
    if (!quals.some((q) => ctx.includes(q))) {
      fail(`${page}:${lineOf(text, m.index)} 裸题量 ${num}（缺少限定词：${quals.join(' / ')}）`);
    }
  }

  // 2) knowledge/quiz 不出现 215（215 只属于 care-test 自测）
  if (page === 'knowledge/quiz/index.html'
      && /(?<![\d.,])215(?![\d.,]|px)/.test(text)) {
    fail('knowledge/quiz 不得出现 215（215 只属于 care-test 自测）');
  }

  // 3) atlas 题库速览：六个口径限定词齐全；不出现未定义占比
  if (page === 'knowledge/atlas/index.html') {
    const required = ['题库文件合计', '唯一题干', '岗位 TOP 题量', '该域题量', 'care-test 自测', '考核上限'];
    for (const label of required) {
      if (!text.includes(label)) fail(`atlas 缺少口径限定词：${label}`);
    }
    const start = text.indexOf("getElementById('qoCalibers')");
    const end = start >= 0 ? text.indexOf('catch(function(){});', start) : -1;
    const chunk = start >= 0 ? text.slice(start, end > 0 ? end : start + 6000) : '';
    if (!chunk) {
      fail('atlas 未找到题库速览渲染逻辑（qoCalibers）');
    } else {
      if (/%|pct|percent/i.test(chunk)) {
        fail('atlas 题库速览出现未定义占比（必须带分母与口径，或下线）');
      }
      if (!chunk.includes('quiz_top_roles') || !chunk.includes('quiz_top_domains')) {
        fail('atlas 题库速览未使用 truth 的岗位/域题量字段');
      }
    }
  }
}

function main() {
  console.log('=== 题库四口径闸门（T11 · Stage 0）===');

  const truth = readJson(TRUTH_PATH, 'data/truth.json');
  const loadable = readJson(LOADABLE_PATH, 'data/quiz_loadable.json');
  if (!truth || !loadable) return finish();

  // ── I-5：脚本各跑一次（同一份工作区，同一次探测）───────────────
  let fresh = null;
  try {
    fresh = JSON.parse(runNodeBin('python3', ['scripts/build_truth.py', '--print-caliber']));
  } catch (err) {
    drift(`build_truth.py 单次运行失败：${err.message}`);
  }

  const auditTmp = path.join(os.tmpdir(), `quiz_audit_${process.pid}.json`);
  let audit = null;
  try {
    runNodeBin('python3', ['scripts/audit_quiz_duplicates.py', '--json', auditTmp]);
    audit = JSON.parse(fs.readFileSync(auditTmp, 'utf-8'));
  } catch (err) {
    drift(`audit_quiz_duplicates.py 单次运行失败：${err.message}`);
  } finally {
    try { fs.unlinkSync(auditTmp); } catch (_) { /* 忽略 */ }
  }

  const quizCaliber = (truth.quiz && truth.quiz.caliber) || {};
  const summary = truth.summary || {};
  const loadableCaliber = loadable.caliber || {};
  const loadableSummary = loadable.summary || {};
  const loadableFiles = loadable.files || {};

  const fileQuestionsSum = Object.values(loadableFiles)
    .reduce((sum, item) => sum + (Number(item.questions) || 0), 0);

  // ── I-1：Σ=40,491 ────────────────────────────────────────────
  const filesTotalSources = {
    'truth.quiz.caliber': quizCaliber.quiz_files_total,
    'truth.summary': summary.quiz_files_total,
    'quiz_loadable.caliber': loadableCaliber.quiz_files_total,
    'quiz_loadable.summary': loadableSummary.questions_total,
    'quiz_loadable.files 求和': fileQuestionsSum,
    'build_truth 单次运行': fresh && fresh.caliber && fresh.caliber.quiz_files_total,
    'audit_quiz_duplicates.rows': audit && audit.rows,
  };
  checkAllEqual(filesTotalSources, EXPECTED.quiz_files_total, 'I-1 quiz_files_total');
  if (EXPECTED.quiz_files_total !== fileQuestionsSum) {
    drift(`I-1 失败：题库行数求和 ${fileQuestionsSum} ≠ ${EXPECTED.quiz_files_total}`);
  }

  // ── I-5：唯一题干与审计脚本同源 ──────────────────────────────
  checkAllEqual({
    'truth.quiz.caliber': quizCaliber.quiz_unique_total,
    'truth.summary': summary.quiz_unique_total,
    'quiz_loadable.caliber': loadableCaliber.quiz_unique_total,
    'build_truth 单次运行': fresh && fresh.caliber && fresh.caliber.quiz_unique_total,
    'audit_quiz_duplicates.unique_stems': audit && audit.unique_stems,
  }, EXPECTED.quiz_unique_total, 'I-5 quiz_unique_total');

  // ── 外部口径 215 ────────────────────────────────────────────
  checkAllEqual({
    'truth.quiz.caliber': quizCaliber.self_test_total,
    'truth.summary': summary.self_test_total,
    'quiz_loadable.caliber': loadableCaliber.self_test_total,
    'quiz_loadable.summary': loadableSummary.self_test_questions,
    'build_truth 单次运行': fresh && fresh.caliber && fresh.caliber.self_test_total,
  }, EXPECTED.self_test_total, 'I-5 self_test_total');

  // ── I-2：自测 ≤ 文件合计 ────────────────────────────────────
  const selfTotal = Number(summary.self_test_total);
  const fileTotal = Number(summary.quiz_files_total);
  if (!(selfTotal <= fileTotal)) {
    drift(`I-2 失败：self_test_total=${selfTotal} > quiz_files_total=${fileTotal}`);
  }

  // ── I-3：考核两处一致（实际是三处同值）─────────────────────
  const examCap = truth.exam && truth.exam.cap;
  checkAllEqual({
    'truth.quiz.caliber': quizCaliber.exam_cap,
    'truth.summary.exam_cap': summary.exam_cap,
    'truth.exam.cap': examCap,
    'truth.exam.transaction_max_questions': truth.exam && truth.exam.transaction_max_questions,
    'truth.summary.exam_transaction_max_questions': summary.exam_transaction_max_questions,
    'build_truth 单次运行': fresh && fresh.exam && fresh.exam.cap,
  }, EXPECTED.exam_cap, 'I-3 exam_cap');

  // ── B 口径字段契约：knowledge_quiz_total / unique + 岗位 TOP / 域题量 ──
  checkAllEqual({
    'truth.quiz.knowledge_quiz_total': truth.quiz && truth.quiz.knowledge_quiz_total,
    'truth.summary.knowledge_quiz_total': summary.knowledge_quiz_total,
  }, EXPECTED.quiz_files_total, 'B knowledge_quiz_total');
  checkAllEqual({
    'truth.quiz.knowledge_quiz_unique': truth.quiz && truth.quiz.knowledge_quiz_unique,
    'truth.summary.knowledge_quiz_unique': summary.knowledge_quiz_unique,
  }, EXPECTED.quiz_unique_total, 'B knowledge_quiz_unique');
  assertTopContract(truth);

  // ── I-4：derived / court 不回退 ─────────────────────────────
  const authority = summary.authority_counts || {};
  for (const [key, floor] of Object.entries(AUTHORITY_FLOOR)) {
    const value = Number(authority[key]);
    if (!(value >= floor)) {
      fail(`I-4 失败：authority.${key}=${value} 低于基线 ${floor}（不回退）`);
    }
  }

  // ── quiz_loadable 结构校验：五条判定必须齐且自洽 ────────────
  let filesChecked = 0;
  for (const [name, item] of Object.entries(loadableFiles)) {
    filesChecked += 1;
    const checks = item.checks || {};
    for (const key of CHECK_KEYS) {
      if (typeof checks[key] !== 'boolean') {
        fail(`quiz_loadable.files.${name}.checks.${key} 缺失或非布尔`);
      }
    }
    const expectedLoadable = CHECK_KEYS.every((key) => checks[key] === true);
    if (Boolean(item.loadable) !== expectedLoadable) {
      fail(`quiz_loadable.files.${name}.loadable=${item.loadable} 与五条判定不一致`);
    }
    if (!Array.isArray(item.consumers)) {
      fail(`quiz_loadable.files.${name}.consumers 必须是数组`);
    }
  }
  if (filesChecked !== Number(loadableSummary.files_total)
      || filesChecked !== Number(summary.quiz_files_count)) {
    fail(`题库文件数不一致：loadable=${filesChecked} summary=${loadableSummary.files_total} truth=${summary.quiz_files_count}`);
  }
  if (Number(loadableSummary.files_excluded) !== (loadable.excluded || []).length) {
    fail('quiz_loadable.summary.files_excluded 与 excluded 列表长度不一致');
  }
  if (!Array.isArray(loadableSummary.warnings)) {
    fail('quiz_loadable.summary.warnings 必须是数组');
  }

  // ── 五页禁数 + data-truth 解析校验 ──────────────────────────
  for (const page of PAGES) scanPage(page);

  // 自测页必须真实消费题库（否则 215 是空口径）
  const selfTestFiles = loadableSummary.self_test_files || [];
  if (!selfTestFiles.length) fail('quiz_loadable.summary.self_test_files 为空：页面自测无题库');

  printTable({ filesTotalSources, audit, truth, loadableSummary });
  return finish();
}

function checkAllEqual(sources, expected, label) {
  const entries = Object.entries(sources).filter(([, v]) => v !== undefined && v !== null);
  if (!entries.length) {
    drift(`${label}：无可用取值`);
    return;
  }
  for (const [name, value] of entries) {
    if (Number(value) !== Number(expected)) {
      drift(`${label} 漂移：${name}=${value}，期望 ${expected}`);
    }
  }
}

/** 岗位 TOP / 域题量口径：truth.quiz 与 summary 必须一致，且等于分布排序后的前 N。 */
function assertTopContract(truth) {
  const quiz = truth.quiz || {};
  const summary = truth.summary || {};
  const topRoles = quiz.top_roles || [];
  const topDomains = quiz.top_domains || [];
  if (JSON.stringify(topRoles) !== JSON.stringify(summary.quiz_top_roles || [])) {
    fail('岗位 TOP 题量口径不一致：quiz.top_roles != summary.quiz_top_roles');
  }
  if (JSON.stringify(topDomains) !== JSON.stringify(summary.quiz_top_domains || [])) {
    fail('域题量口径不一致：quiz.top_domains != summary.quiz_top_domains');
  }
  const expectedRoles = Object.entries(quiz.roles_distribution || {})
    .sort((a, b) => b[1] - a[1]).slice(0, topRoles.length)
    .map(([role, questions]) => ({ role, questions }));
  if (JSON.stringify(topRoles) !== JSON.stringify(expectedRoles)) {
    fail(`岗位 TOP 题量未按 roles_distribution 取前 ${topRoles.length}：${JSON.stringify(topRoles)}`);
  }
  const expectedDomains = Object.entries(quiz.domains_distribution || {})
    .sort((a, b) => b[1] - a[1]).slice(0, topDomains.length)
    .map(([domain, questions]) => ({ domain, questions }));
  if (JSON.stringify(topDomains) !== JSON.stringify(expectedDomains)) {
    fail(`域题量未按 domains_distribution 取前 ${topDomains.length}：${JSON.stringify(topDomains)}`);
  }
}

function printTable({ filesTotalSources, audit, truth, loadableSummary }) {
  console.log('\n[四口径]');
  console.log(`  quiz_files_total   : ${truth.summary.quiz_files_total}  (内部，PR-4′)`);
  console.log(`  quiz_unique_total  : ${truth.summary.quiz_unique_total}  (内部，唯一题干)`);
  console.log(`  self_test_total    : ${truth.summary.self_test_total}  (页面自测)`);
  console.log(`  exam_cap           : ${truth.summary.exam_cap}  (页面考核)`);
  console.log(`  knowledge_quiz_total : ${truth.summary.knowledge_quiz_total}  (题库文件合计，T13 题库全景)`);
  console.log(`  knowledge_quiz_unique: ${truth.summary.knowledge_quiz_unique}  (唯一题干)`);
  console.log(`  岗位 TOP 题量        : ${JSON.stringify(truth.summary.quiz_top_roles)}`);
  console.log(`  该域题量             : ${JSON.stringify(truth.summary.quiz_top_domains)}`);
  console.log('\n[I-1 行数来源]');
  for (const [name, value] of Object.entries(filesTotalSources)) {
    console.log(`  ${name.padEnd(34)}: ${value}`);
  }
  if (audit) {
    console.log('\n[audit_quiz_duplicates.py]');
    console.log(`  rows=${audit.rows}  unique_stems=${audit.unique_stems}  files=${audit.files_count}`);
  }
  console.log('\n[可加载探测]');
  console.log(`  files_total=${loadableSummary.files_total}  loadable=${loadableSummary.files_loadable}  excluded=${loadableSummary.files_excluded}`);
  console.log(`  self_test_files=${(loadableSummary.self_test_files || []).join(', ')}`);
  if ((loadableSummary.warnings || []).length) {
    for (const w of loadableSummary.warnings) console.log(`  ⚠ ${w}`);
  }
}

function finish() {
  console.log('\n=== 结果 ===');
  if (driftErrors.length) {
    for (const msg of driftErrors) console.log(`::error title=去重三轴漂移::${msg}`);
  }
  const otherErrors = errors.filter((msg) => !driftErrors.includes(msg));
  for (const msg of otherErrors) console.log(`::error::${msg}`);
  if (errors.length) {
    console.log(`❌ 未通过：${errors.length} 项问题（其中漂移 ${driftErrors.length} 项）`);
    process.exitCode = 1;
    return;
  }
  console.log('✅ 四口径一致，五条不变量通过，五页无内部口径泄漏');
  process.exitCode = 0;
}

main();
