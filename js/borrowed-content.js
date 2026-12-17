/*
 * 借用内容口径（LS11-102）
 * - 粒度按「维度 × 域」：成绩以 dim × domain 存储，同一域下多个岗位共享，不能按岗位冻结。
 * - 借用内容一律标 source（来源域）与 counts_to_profile=false；写入画像前在题目侧打标，
 *   不在画像读取侧做事后过滤（画像只读 localStorage，事后过滤无效）。
 * - 当前 ASSET / AFTER / SPECIAL 无岗位原生题库、课程、场景与测评，统一借用交易服务内容。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.BorrowedContent = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  var BORROWED_SOURCE = Object.freeze({
    ASSET: 'TRANSACTION',
    AFTER: 'TRANSACTION',
    SPECIAL: 'TRANSACTION',
  });

  var DOMAIN_LABELS = Object.freeze({
    TRANSACTION: '交易服务',
    ASSET: '资产运营',
    DECOR: '家装服务',
    AFTER: '后市场服务',
    SPECIAL: '特殊居住',
  });

  function normalizeDomain(value) {
    var domain = String(value || 'TRANSACTION').toUpperCase();
    return Object.prototype.hasOwnProperty.call(DOMAIN_LABELS, domain) ? domain : 'TRANSACTION';
  }

  function isBorrowedDomain(domain) {
    return Object.prototype.hasOwnProperty.call(BORROWED_SOURCE, normalizeDomain(domain));
  }

  function sourceDomain(domain) {
    return BORROWED_SOURCE[normalizeDomain(domain)] || null;
  }

  function domainLabel(domain) {
    return DOMAIN_LABELS[normalizeDomain(domain)] || normalizeDomain(domain);
  }

  // 写入前打标：借用域下的题目一律带来源域且不计入画像；原生域显式标 counts_to_profile=true。
  function annotateQuestion(question, domain) {
    if (!question || typeof question !== 'object') return question;
    var next = Object.assign({}, question);
    var src = sourceDomain(domain);
    if (src) {
      next.source = src;
      next.counts_to_profile = false;
      return next;
    }
    if (!Object.prototype.hasOwnProperty.call(next, 'source')) next.source = null;
    if (!Object.prototype.hasOwnProperty.call(next, 'counts_to_profile')) next.counts_to_profile = true;
    return next;
  }

  function countsToProfile(question) {
    return !question || question.counts_to_profile !== false;
  }

  // 交卷侧统计：只累计原生（counts_to_profile !== false）题目的分，借用题单独计数。
  function aggregate(questions, answers) {
    var countedTotal = 0;
    var countedCorrect = 0;
    var borrowedTotal = 0;
    (questions || []).forEach(function (question, index) {
      if (!countsToProfile(question)) {
        borrowedTotal += 1;
        return;
      }
      countedTotal += 1;
      if (answers && answers[index] === question.a) countedCorrect += 1;
    });
    return { countedTotal: countedTotal, countedCorrect: countedCorrect, borrowedTotal: borrowedTotal };
  }

  function noticeText(domain) {
    if (!isBorrowedDomain(domain)) return '';
    return '当前为借用内容：' + domainLabel(domain) + '暂用' + domainLabel(sourceDomain(domain)) +
      '题库，仅供练习；不计分、不回写能力画像。';
  }

  function noticeHtml(domain, style) {
    if (!isBorrowedDomain(domain)) return '';
    return '<span class="fs-borrowed-notice" data-borrowed-domain="' + normalizeDomain(domain) + '"' +
      ' style="' + (style || 'display:inline-block;padding:2px 8px;border-radius:8px;background:#fdf1e7;color:#a34f22;font-size:12px;font-weight:600') + '">' +
      noticeText(domain) + '</span>';
  }

  function questionChipHtml(question) {
    if (!question || question.counts_to_profile !== false) return '';
    return '<span class="fs-borrowed-chip" style="display:inline-block;margin-left:6px;padding:1px 6px;border-radius:8px;background:#fdf1e7;color:#a34f22;font-size:10px;font-weight:700">借用 · ' +
      domainLabel(question.source || 'TRANSACTION') + ' · 不计分</span>';
  }

  return {
    BORROWED_SOURCE: BORROWED_SOURCE,
    DOMAIN_LABELS: DOMAIN_LABELS,
    normalizeDomain: normalizeDomain,
    isBorrowedDomain: isBorrowedDomain,
    sourceDomain: sourceDomain,
    domainLabel: domainLabel,
    annotateQuestion: annotateQuestion,
    countsToProfile: countsToProfile,
    aggregate: aggregate,
    noticeText: noticeText,
    noticeHtml: noticeHtml,
    questionChipHtml: questionChipHtml,
  };
});
