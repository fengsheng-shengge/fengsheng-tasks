/**
 * LS11-104 回归：学习成长页域卡片数字必须等于配置聚合值
 * 运行：node --test tests/academy-domain-card-metrics.test.mjs
 *
 * 覆盖 ASSET / AFTER / TRANSACTION / DECOR / SPECIAL 五域的
 *   scenes  == practice-scene-catalog.mjs 目录长度
 *   exam_qs == data/truth.json 题库口径
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CARD_DOMAINS,
  buildDomainCardMetrics,
  sceneCount,
  examQuestionCount,
} from '../academy/domain-card-metrics.mjs';
import { PRACTICE_SCENE_CATALOG } from '../academy/practice/practice-scene-catalog.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TRUTH = JSON.parse(readFileSync(resolve(ROOT, 'data/truth.json'), 'utf8'));
const HTML = readFileSync(resolve(ROOT, 'academy/index.html'), 'utf8');

// 现症/应有值来自工单 LS11-104：改动配置后这里必须同步，防止页面数字悄悄漂回去。
const EXPECTED = {
  ASSET:       { scenes: 18, exam_qs: 240 },
  AFTER:       { scenes: 18, exam_qs: 240 },
  TRANSACTION: { scenes: 18, exam_qs: 240 },
  DECOR:       { scenes: 19, exam_qs: 120 },
  SPECIAL:     { scenes: 18, exam_qs: 240 },
};

test('五域卡片数字 == 配置聚合值', () => {
  const metrics = buildDomainCardMetrics(TRUTH);
  assert.deepEqual(Object.keys(metrics).sort(), Object.keys(EXPECTED).sort());
  for (const domain of Object.keys(EXPECTED)) {
    assert.equal(metrics[domain].scenes, EXPECTED[domain].scenes, `${domain} scenes`);
    assert.equal(metrics[domain].exam_qs, EXPECTED[domain].exam_qs, `${domain} exam_qs`);
  }
});

test('scenes 来自练习场景目录长度（配置变则页面跟随）', () => {
  for (const domain of CARD_DOMAINS) {
    assert.equal(sceneCount(domain), PRACTICE_SCENE_CATALOG[domain].length, `${domain} 场景数应等于目录长度`);
  }
});

test('exam_qs 来自题库口径：家装独立成卷，其余复用通用交易卷', () => {
  assert.equal(examQuestionCount('DECOR', TRUTH), TRUTH.exam.decor_questions);
  for (const domain of ['TRANSACTION', 'ASSET', 'AFTER', 'SPECIAL']) {
    assert.equal(examQuestionCount(domain, TRUTH), TRUTH.exam.transaction_max_questions, `${domain} 复用通用卷`);
  }
});

test('配置缺失时返回 null，页面保留静态占位而不猜数', () => {
  assert.equal(examQuestionCount('DECOR', null), null);
  assert.equal(sceneCount('UNKNOWN'), null);
});

test('academy/index.html 不再写死 scenes / exam_qs 数字', () => {
  assert.ok(!/\bscenes\s*:\s*\d/.test(HTML), 'DOMAIN_LABELS 仍写死 scenes');
  assert.ok(!/\bexam_qs\s*:\s*\d/.test(HTML), 'DOMAIN_LABELS 仍写死 exam_qs');
  assert.ok(HTML.includes('/academy/domain-card-metrics.mjs'), '页面未引用配置聚合模块');
  assert.ok(HTML.includes('buildDomainCardMetrics'), '页面未调用配置聚合函数');
});
