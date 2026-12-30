#!/usr/bin/env node
/**
 * test_quiz_numbers.mjs — 题量口径静态回归（不写死展示数字，全部现读 data/）
 *
 * 唯一口径：care-test 自测题库（测评页）
 *   交易 180（quiz.json）+ 家装 35（quiz_decor.json）= 215（summary.self_test_total）
 *
 * 三处消费端必须同源，且不得回退到旧口径：
 *   - 工作台小测：不得用「基础 + 高阶题库文件合计」（如 14,401）
 *   - 学习中心：不得用考核备选池硬编码兜底（240 / 120）
 *   - 测评页：215 以 truth 为准，静态只作 fallback
 *
 * 运行：node --test scripts/test_quiz_numbers.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(BASE, rel), 'utf-8');
const truth = JSON.parse(read('data/truth.json'));

test('truth 四口径与单次组卷字段自洽', () => {
  assert.equal(truth.summary.quiz_files_total, 40491);
  assert.equal(truth.summary.quiz_unique_total, 15176);
  assert.equal(truth.summary.self_test_total, 215);
  assert.equal(truth.summary.exam_cap, 240);
  assert.equal(truth.exam.transaction_per_paper_questions, 120);
  assert.equal(truth.exam.decor_per_paper_questions, 60);
  assert.equal(truth.summary.exam_transaction_per_paper_questions, 120);
  assert.equal(truth.summary.exam_decor_per_paper_questions, 60);
});

test('自测口径按域拆分：交易 180 + 家装 35 = 215（全站唯一题量来源）', () => {
  const tx = truth.quiz.files['quiz.json'].total;
  const decor = truth.quiz.files['quiz_decor.json'].total;
  assert.equal(tx, 180, '交易自测题库应为 quiz.json 的 180 题');
  assert.equal(decor, 35, '家装自测题库应为 quiz_decor.json 的 35 题');
  assert.equal(tx + decor, truth.summary.self_test_total,
    '自测题库合计必须等于 summary.self_test_total（215）');
});

test('学习中心：自测题库与考核组卷各带主语，题量不写死（两对象不混读）', () => {
  const html = read('academy/index.html');
  assert.match(html, /id="academyQuizBig"/);
  assert.match(html, /自测题库/);
  // 考核组卷题数必须自带「考核」主语，不得与自测题库题量并列成裸「单次 X 题」
  assert.match(html, /id="academyExamSingle">考核单次组卷/);
  assert.match(html, /id="academyExamSingleNum">—</,
    '考核单次组卷数字只留 — 占位，由 truth-loader 从 truth.exam 写入');
  assert.doesNotMatch(html, /(?<!考核)单次\s*\d{1,3}(?:\s*[–-]\s*\d{1,3})?\s*题/,
    '不得再出现未标口径的「单次 X 题」');
  assert.doesNotMatch(html, /exam_single/, 'DOMAIN_LABELS 不得再按域写死单次题量文案');
  // 静态占位只留 —，不允许写死题量
  assert.doesNotMatch(html, /id="academyQuiz(?:Count|Big|Total)">\s*\d/);
  assert.doesNotMatch(html, /exam_pool\s*:\s*\d+/, 'DOMAIN_LABELS 不得再写死考核池题量');
  assert.doesNotMatch(html, /道考核备选/);
  // 题量表只由 truth-loader 单点写入，且派生自 quiz.files 自测题库
  const loader = read('assets/truth-loader.js');
  assert.match(loader, /SELF_TEST_FILE_BY_DOMAIN/);
  assert.match(loader, /quiz_decor\.json/);
  assert.match(loader, /selfTestCountForDomain/);
  // 考核组卷题数同样单点写入，来源是 truth.exam.*_per_paper_questions
  assert.match(loader, /EXAM_PAPER_KEY_BY_DOMAIN/);
  assert.match(loader, /examPaperCountForDomain/);
  assert.match(loader, /decor_per_paper_questions/);
  assert.match(loader, /academyExamSingleNum/);
  assert.doesNotMatch(loader, /'academyQuizCount':\s*'summary\.exam_transaction_max_questions'/,
    '学习中心题量不得再映射考核备选池 cap');
  assert.doesNotMatch(html, /quizExplorer|题库全景|角色题次|道考试题库/);
  assert.doesNotMatch(html, /40,491/);
  assert.doesNotMatch(html, /78,262|80,972/);
});

test('考核页：家装 12 维、240 备选，180/7 维旧口径已清除', () => {
  const html = read('academy/exam/index.html');
  assert.match(html, /240 道考核备选题/);
  assert.match(html, /家装 12 维 × 5 题/);
  assert.match(html, /每维 20 题备选池随机抽 10 题/);
  assert.doesNotMatch(html, /180 题统一题库/);
  assert.doesNotMatch(html, /7 维 × 5 题/);
});

test('工作台：岗位可测题量取自测题库，题库文件合计口径已下线', () => {
  const html = read('workspace/index.html');
  assert.match(html, /当前岗位可测/);
  // 旧口径：题库文件合计 / 含通用题 / quiz_loadable 摘要
  assert.doesNotMatch(html, /当前岗位题库/);
  assert.doesNotMatch(html, /含通用题/);
  assert.doesNotMatch(html, /quiz_loadable\.json/);
  assert.doesNotMatch(html, /14,401|14401/);
  // 从 truth.quiz.files 按域派生（交易/特殊 → quiz.json，家装 → quiz_decor.json）
  assert.match(html, /SELF_TEST_FILE_BY_DOMAIN/);
  assert.match(html, /ROLE_DOMAIN_MAP/);
  assert.match(html, /quiz\.files/);
  // 展示值不得再累加基础 + 高阶两个题库文件
  assert.doesNotMatch(html, /base\.questions\s*\+\s*high\.questions/);
  const broker = truth.quiz.files['quiz.json'].total;
  assert.equal(broker, 180, '经纪人可测题量应为交易自测题库 180 题');
});

test('care-test：215 以 truth 为准，静态只作 fallback', () => {
  const html = read('care-test/index.html');
  assert.match(html, /SELF_TEST_TOTAL = 215/);
  assert.match(html, /summary\.self_test_total/);
  assert.match(html, /自测题库/);
});

test('atlas：#quizHowNum 只有一个写入者（truth-loader → self_test_total）', () => {
  const html = read('knowledge/atlas/index.html');
  assert.doesNotMatch(html, /set\('quizHowNum'/);
  assert.match(html, /'quizHowNum':\s*'summary\.self_test_total'/);
  assert.match(html, /care-test 自测/);
});

test('知识库页：40,491 与 15,176 并列且标技术口径', () => {
  const html = read('knowledge/quiz/index.html');
  assert.match(html, /40,491/);
  assert.match(html, /15,176/);
  assert.match(html, /题库文件技术口径/);
  assert.match(html, /跨岗位重复计入/);
});

test('六页均不再出现 consumer 题次 78,262 / 80,972', () => {
  const pages = [
    'academy/index.html', 'academy/exam/index.html', 'workspace/index.html',
    'care-test/index.html', 'knowledge/quiz/index.html', 'knowledge/atlas/index.html',
  ];
  for (const page of pages) {
    assert.doesNotMatch(read(page), /78,262|80,972/, `${page} 仍含 consumer 题次`);
  }
});
