/**
 * 学习成长页（academy）域卡片计数：只从仓库既有配置聚合，页面不写死数字。
 *
 * 卡片字段 → 配置字段
 *   scenes  → academy/practice/practice-scene-catalog.mjs 的 PRACTICE_SCENE_CATALOG[domain].length
 *   exam_qs → data/truth.json 的 exam.transaction_max_questions / exam.decor_questions
 *             （由 scripts/build_truth.py 从 academy/exam/index.html 的 EXAM_DB/EXAM_DB_DECOR
 *              与 data/v3/quiz.json 聚合生成）
 *
 * ASSET / AFTER / SPECIAL 复用通用交易题库与交易场景目录，DECOR 独立成卷。
 * 配置缺失时返回 null，由页面保留静态占位，不猜数。
 */
import { PRACTICE_SCENE_CATALOG } from './practice/practice-scene-catalog.mjs';

export const CARD_DOMAINS = ['ASSET', 'AFTER', 'TRANSACTION', 'DECOR', 'SPECIAL'];

const EXAM_CALIBER = {
  ASSET: 'transaction',
  AFTER: 'transaction',
  TRANSACTION: 'transaction',
  SPECIAL: 'transaction',
  DECOR: 'decor',
};

function pickNumber() {
  for (var i = 0; i < arguments.length; i++) {
    var v = arguments[i];
    if (typeof v === 'number' && isFinite(v)) return v;
  }
  return null;
}

export function sceneCount(domain, catalog) {
  var table = catalog || PRACTICE_SCENE_CATALOG;
  var rows = table && table[domain];
  return Array.isArray(rows) ? rows.length : null;
}

export function examQuestionCount(domain, truth) {
  if (!truth) return null;
  var exam = truth.exam || {};
  var summary = truth.summary || {};
  if ((EXAM_CALIBER[domain] || 'transaction') === 'decor') {
    return pickNumber(exam.decor_questions, summary.exam_decor_questions);
  }
  return pickNumber(exam.transaction_max_questions, summary.exam_transaction_max_questions);
}

export function buildDomainCardMetrics(truth, catalog) {
  var out = {};
  CARD_DOMAINS.forEach(function (domain) {
    out[domain] = {
      scenes: sceneCount(domain, catalog),
      exam_qs: examQuestionCount(domain, truth),
    };
  });
  return out;
}
