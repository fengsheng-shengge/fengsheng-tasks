#!/usr/bin/env node
/**
 * test_quiz_numbers.mjs — 题量口径静态回归（不写死数字，全部现读 data/）
 *
 * 校验收口后的页面文案与已下线口径：
 *   - 学习中心只保留“考核备选 240/120 道”，不得出现 40,491 / 78,262 / 题库全景
 *   - 考核页家装 12 维、240 备选，不得出现 180 题统一题库 / 7 维 × 5 题
 *   - 工作台叫“岗位题库（含通用题）”，不再叫“可练”
 *   - care-test 215 绑定 truth；atlas 的 quizHowNum 只有 truth-loader 一个写入者
 *   - 知识库页 40,491 与 15,176 并列，并标注技术口径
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
const loadable = JSON.parse(read('data/quiz_loadable.json'));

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

test('学习中心：只保留考核备选池，题库全景/角色题次已下线', () => {
  const html = read('academy/index.html');
  assert.match(html, /id="academyQuizBig"/);
  assert.match(html, /道备选/);
  assert.match(html, /考核备选/);
  assert.match(html, /单次 10–120 题/);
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

test('工作台：岗位题库（含通用题），不再用“可练”把池当单次题量', () => {
  const html = read('workspace/index.html');
  assert.match(html, /当前岗位题库/);
  assert.match(html, /含通用题/);
  assert.doesNotMatch(html, /当前岗位可练/);
  // 数字必须来自 quiz_loadable.json 的两个文件求和，而不是新硬编码
  const broker = loadable.files['quiz_generated.json'].questions
    + loadable.files['quiz_highorder_broker.json'].questions;
  assert.equal(broker, 14401);
  assert.match(html, /ROLE_QUIZ_MAP/);
  assert.match(html, /quiz_loadable\.json/);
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
