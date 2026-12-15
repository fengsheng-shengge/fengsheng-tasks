/*
 * 学习考核成绩的领域兼容存储。
 * 保留 fs_exam_results[dim] 的旧结构；每条记录可用 by_domain 保存各领域副本。
 * 无 domain 的旧记录视为历史通用成绩，仅在当前领域没有新记录时兜底。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ExamResultsStore = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  var LEGACY_DOMAIN = '_legacy';

  function isRecord(value) {
    return value && typeof value === 'object' && !Array.isArray(value);
  }

  function recordForDomain(value, domain) {
    if (!isRecord(value)) return value;
    var wanted = domain || 'TRANSACTION';
    var byDomain = value.by_domain;
    if (isRecord(byDomain)) {
      if (isRecord(byDomain[wanted])) return byDomain[wanted];
      if (isRecord(byDomain[LEGACY_DOMAIN])) return byDomain[LEGACY_DOMAIN];
      return null;
    }
    if (!value.domain || value.domain === wanted) return value;
    return null;
  }

  function selectForDomain(all, domain) {
    var selected = {};
    if (!isRecord(all)) return selected;
    Object.keys(all).forEach(function (dim) {
      var record = recordForDomain(all[dim], domain);
      if (record != null) selected[dim] = record;
    });
    return selected;
  }

  function careForDomain(value, domain) {
    if (!isRecord(value)) return null;
    var wanted = domain || 'TRANSACTION';
    if (value.domain) return value.domain === wanted ? value : null;
    // 旧无 domain 测评只兼容交易领域，不能证明其他领域能力。
    return wanted === 'TRANSACTION' ? value : null;
  }

  function profileScores(allExamResults, care, domain, hardNames, softNames) {
    var wanted = domain || 'TRANSACTION';
    var exams = selectForDomain(allExamResults, wanted);
    var currentCare = careForDomain(care, wanted);
    var scores = {};
    function maxRecord(target, values) {
      var numbers = values.filter(function (value) {
        return value != null && isFinite(value);
      }).map(Number);
      if (numbers.length) scores[target] = Math.max.apply(null, numbers);
    }
    (hardNames || []).forEach(function (entry, index) {
      var names = Array.isArray(entry) ? entry : [entry];
      var code = 'DIM-' + (index + 1);
      var values = [exams[code] && exams[code].pct];
      names.forEach(function (name) {
        if (currentCare && currentCare.dim_scores) values.push(currentCare.dim_scores[name]);
      });
      maxRecord(code, values);
    });
    (softNames || []).forEach(function (entry, index) {
      var names = Array.isArray(entry) ? entry : [entry];
      var code = 'SOFT-' + (index + 1);
      var values = [exams[code] && exams[code].pct];
      names.forEach(function (name) {
        if (currentCare) {
          if (currentCare.soft_dim_scores) values.push(currentCare.soft_dim_scores[name]);
          if (currentCare.soft_scores) values.push(currentCare.soft_scores[name]);
        }
      });
      maxRecord(code, values);
    });
    return scores;
  }

  function mergePersonBest(selected, personExams, domain) {
    var next = Object.assign({}, selected || {});
    if (!isRecord(personExams)) return next;
    Object.keys(personExams).forEach(function (dim) {
      var entry = personExams[dim];
      if (!isRecord(entry) || typeof entry.best !== 'number') return;
      // Person.best 是该维度考试原始最好成绩；AbilityProfile.score 才是加权综合分。
      if (next[dim] && typeof next[dim].pct === 'number' && next[dim].pct >= entry.best) return;
      next[dim] = { pct: entry.best, domain: domain || 'TRANSACTION' };
    });
    return next;
  }

  function writeResult(all, dim, record, domain) {
    var next = Object.assign({}, all || {});
    var previous = next[dim];
    var byDomain = {};
    if (isRecord(previous) && isRecord(previous.by_domain)) {
      Object.keys(previous.by_domain).forEach(function (key) {
        if (isRecord(previous.by_domain[key])) byDomain[key] = previous.by_domain[key];
      });
    } else if (isRecord(previous)) {
      byDomain[previous.domain || LEGACY_DOMAIN] = previous;
    }

    var saved = Object.assign({}, record);
    delete saved.by_domain;
    byDomain[domain || 'TRANSACTION'] = saved;

    // 顶层保留最近一次成绩及旧字段，兼容只读取 all[dim].pct 的既有页面。
    var topLevel = Object.assign({}, saved);
    topLevel.by_domain = byDomain;
    next[dim] = topLevel;
    return next;
  }

  return {
    LEGACY_DOMAIN: LEGACY_DOMAIN,
    recordForDomain: recordForDomain,
    selectForDomain: selectForDomain,
    careForDomain: careForDomain,
    profileScores: profileScores,
    mergePersonBest: mergePersonBest,
    writeResult: writeResult,
  };
});
