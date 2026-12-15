/* eslint-disable */
/**
 * person.js · 服务者能力聚合层
 * IIFE → window.Person
 * 统一封装 localStorage 读写 + 加权聚合公式 + 自动快照
 * LS_KEY: fs_person_v2
 * 兼容迁移: fs_care_profile / fs_exam_results / fs_practice_done
 */
(function(global) {
  'use strict';

  var LS_KEY = 'fs_person_v2';

  function Person() {
    var cfg = global.DOMAIN_CONFIG || {};
    var saved = _load();
    this.data = saved || _default();
    this.cfg = cfg;
  }

  // ===== 读取接口 =====

  Person.prototype.getAbilityProfile = function(domainOverride) {
    var dims = this.cfg.getDims ? this.cfg.getDims(domainOverride) : [];
    var self = this;
    return dims.map(function(dim) {
      var baseline = self._dimScore('careTest', dim.id, domainOverride);
      var exam     = self._dimScore('exam',     dim.id, domainOverride);
      var practice = self._dimScore('practice', dim.id, domainOverride);
      var sources = [
        { value: baseline, weight: 0.3 },
        { value: exam, weight: 0.4 },
        { value: practice, weight: 0.3 }
      ].filter(function(source) { return source.value != null && isFinite(source.value); });
      var rawScore = null;
      var weighted = null;
      if (sources.length) {
        var weightSum = sources.reduce(function(sum, source) { return sum + source.weight; }, 0);
        rawScore = sources.reduce(function(sum, source) { return sum + source.value * source.weight; }, 0) / weightSum;
        weighted = rawScore * (dim.weight || 0.14);
      }
      var eth = self.cfg.getEthicsById ? self.cfg.getEthicsById(dim.eth) : null;
      return {
        dimId: dim.id,
        dimName: dim.name,
        emoji: dim.emoji,
        score: rawScore == null ? null : Math.round(rawScore),
        weightedScore: weighted == null ? null : Math.round(weighted * 100),
        weight: dim.weight,
        ethId: dim.eth,
        ethName: eth ? eth.name : '',
        breakdown: {
          baseline: baseline == null ? null : Math.round(baseline),
          exam: exam == null ? null : Math.round(exam),
          practice: practice == null ? null : Math.round(practice)
        },
      };
    });
  };

  Person.prototype.getEthicsProfile = function(domainOverride) {
    var profile = this.getAbilityProfile(domainOverride);
    var ethics = this.cfg.ETHICS || [];
    return ethics.map(function(eth) {
      var related = profile.filter(function(p) { return p.ethId === eth.id; });
      var scored = related.filter(function(p){ return p.score != null; });
      var avg = scored.length ? Math.round(scored.reduce(function(s,p){return s+p.score;},0) / scored.length) : null;
      return {
        id: eth.id, name: eth.name, emoji: eth.emoji, color: eth.color, desc: eth.desc,
        score: avg, dims: related.map(function(p){ return p.dimName; }),
      };
    });
  };

  Person.prototype.getGrowth = function() {
    return this.data.snapshots || [];
  };

  Person.prototype.getWeakDims = function() {
    return this.getAbilityProfile()
      .filter(function(p){ return p.score != null && isFinite(p.score); })
      .sort(function(a,b){ return a.score - b.score; })
      .slice(0, 2)
      .map(function(p){ return p.dimId; });
  };

  // ===== 写入接口 =====

  Person.prototype.submitCareTest = function(scores) {
    var domain = this.cfg.getCurrentDomain ? this.cfg.getCurrentDomain() : 'TRANSACTION';
    if (!this.data.careTests) this.data.careTests = { by_domain: {} };
    if (!this.data.careTests.by_domain) this.data.careTests.by_domain = {};
    var previous = this.data.careTests.by_domain[domain] || { scores: {} };
    var merged = {};
    var previousScores = previous.scores || {};
    Object.keys(previousScores).forEach(function(dimId) {
      if (previousScores[dimId] != null) merged[dimId] = previousScores[dimId];
    });
    Object.keys(scores || {}).forEach(function(dimId) {
      if (scores[dimId] != null && isFinite(scores[dimId])) merged[dimId] = scores[dimId];
    });
    this.data.careTests.by_domain[domain] = { ts: Date.now(), scores: merged };
    this._snapshot('careTest', domain);
    this._save();
  };

  Person.prototype.submitExam = function(dimId, score) {
    var domain = this.cfg.getCurrentDomain ? this.cfg.getCurrentDomain() : 'TRANSACTION';
    if (!this.data.exams[domain]) this.data.exams[domain] = {};
    var prev = this.data.exams[domain][dimId] || { best: 0, attempts: [] };
    prev.best = Math.max(prev.best, score);
    prev.attempts.push({ ts: Date.now(), score: score });
    this.data.exams[domain][dimId] = prev;
    this._snapshot('exam', dimId);
    this._save();
  };

  Person.prototype.submitPractice = function(sceneId, score, domainOverride) {
    var domain = domainOverride || (this.cfg.getCurrentDomain ? this.cfg.getCurrentDomain() : 'TRANSACTION');
    if (!this.data.practices[domain]) this.data.practices[domain] = {};
    this.data.practices[domain][sceneId] = { ts: Date.now(), score: score };
    this._snapshot('practice', sceneId, domain);
    this._save();
  };

  // ===== 内部 =====

  Person.prototype._dimScore = function(source, dimId, domainOverride) {
    var domain = domainOverride || (this.cfg.getCurrentDomain ? this.cfg.getCurrentDomain() : 'TRANSACTION');
    if (source === 'careTest') {
      var byDomain = this.data.careTests && this.data.careTests.by_domain;
      // 旧 careTest 没有领域信息，不能自动当作当前领域实测值。
      return byDomain && byDomain[domain] && byDomain[domain].scores
        ? byDomain[domain].scores[dimId]
        : undefined;
    }
    if (source === 'exam') {
      var d = this.data.exams && this.data.exams[domain];
      return d && d[dimId] ? d[dimId].best : undefined;
    }
    if (source === 'practice') {
      var scenes = this.data.practices && this.data.practices[domain];
      if (!scenes) return undefined;
      var vals = Object.values(scenes).filter(function(x) { return x && x.score != null && isFinite(x.score); });
      if (!vals.length) return undefined;
      return Math.round(vals.reduce(function(s,x){ return s + x.score; }, 0) / vals.length);
    }
  };

  Person.prototype._snapshot = function(trigger, extra, domainOverride) {
    var scores = {};
    var ethics = {};
    var domain = domainOverride || (this.cfg.getCurrentDomain ? this.cfg.getCurrentDomain() : 'TRANSACTION');
    try {
      var profile = this.getAbilityProfile(domain);
      profile.forEach(function(p) { if (p.score != null) scores[p.dimId] = p.score; });
      this.getEthicsProfile(domain).forEach(function(e) { if (e.score != null) ethics[e.id] = e.score; });
    } catch(e) { /* 配置未加载时跳过 */ }
    var snap = {
      ts: Date.now(),
      domain: domain,
      trigger: trigger + (extra ? ':' + extra : ''),
      scores: scores,
      ethics: ethics,
    };
    if (!this.data.snapshots) this.data.snapshots = [];
    this.data.snapshots.push(snap);
    if (this.data.snapshots.length > 30) this.data.snapshots = this.data.snapshots.slice(-30);
  };

  Person.prototype._save = function() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(this.data)); } catch(e) {}
  };

  Person.prototype.getRawData = function() { return this.data; };

  // ===== 模块级工具 =====

  function _load() {
    try {
      var v2 = JSON.parse(localStorage.getItem(LS_KEY));
      if (v2) return v2;
    } catch(e) {}
    var migrated = _migrateV1();
    if (migrated) {
      try { localStorage.setItem(LS_KEY, JSON.stringify(migrated)); } catch(e) {}
      return migrated;
    }
    return null;
  }

  function _migrateV1() {
    var result = _default();
    var v1Care = null, v1Exam = null;
    try { v1Care = JSON.parse(localStorage.getItem('fs_care_profile')); } catch(e) {}
    try { v1Exam = JSON.parse(localStorage.getItem('fs_exam_results')); } catch(e) {}
    if (v1Care && (v1Care.scores || v1Care.dim_scores)) {
      var careDomain = v1Care.domain || null;
      var careScores = v1Care.scores || null;
      if (!careScores && v1Care.dim_scores && global.DOMAIN_CONFIG && global.DOMAIN_CONFIG.getDims) {
        careScores = {};
        var careDims = global.DOMAIN_CONFIG.getDims(careDomain || 'TRANSACTION');
        careDims.forEach(function(dim) {
          var aliases = [dim.name].concat(dim.aliases || []);
          for (var i = 0; i < aliases.length; i++) {
            var value = v1Care.dim_scores[aliases[i]];
            if (value != null && isFinite(value)) {
              careScores[dim.id] = value;
              break;
            }
          }
        });
      }
      if (careDomain && careScores) {
        if (!result.careTests.by_domain) result.careTests.by_domain = {};
        result.careTests.by_domain[careDomain] = {
          ts: v1Care.ts || Date.now(), scores: careScores
        };
      } else {
        // 旧全局 careTest 保留用于审计，但不自动归入任何领域。
        result.careTest = { ts: v1Care.ts || Date.now(), scores: careScores || v1Care.dim_scores };
      }
    }
    if (v1Exam && typeof v1Exam === 'object') {
      Object.keys(v1Exam).forEach(function(dimId) {
        var v = v1Exam[dimId];
        if (typeof v === 'number' && isFinite(v)) {
          result.exams.TRANSACTION[dimId] = {
            best: v, attempts: [{ ts: Date.now(), score: v }]
          };
          return;
        }
        if (!v || typeof v !== 'object') return;
        var byDomain = v.by_domain;
        if (byDomain && typeof byDomain === 'object') {
          Object.keys(byDomain).forEach(function(domain) {
            var record = byDomain[domain];
            if (!record || typeof record !== 'object' || typeof record.pct !== 'number') return;
            if (!result.exams[domain]) result.exams[domain] = {};
            result.exams[domain][dimId] = {
              best: record.pct,
              attempts: [{ ts: record.ts || Date.now(), score: record.pct }]
            };
          });
        } else if (typeof v.pct === 'number' || typeof v.best === 'number') {
          var domain = v.domain || (v.by_domain ? null : 'TRANSACTION');
          if (!domain) return;
          var best = typeof v.best === 'number' ? v.best : v.pct;
          if (!result.exams[domain]) result.exams[domain] = {};
          result.exams[domain][dimId] = {
            best: best,
            attempts: [{ ts: v.ts || Date.now(), score: best }]
          };
        }
      });
    }
    var hasMigratedExams = Object.keys(result.exams).some(function(domain) {
      return Object.keys(result.exams[domain] || {}).length > 0;
    });
    if (!v1Care && !hasMigratedExams) return null;
    return result;
  }

  function _default() {
    return {
      careTest: null,
      careTests: { by_domain: {} },
      exams: { TRANSACTION: {}, DECOR: {} },
      practices: { TRANSACTION: {}, DECOR: {} },
      roleId: null,
      consumerId: null,
      snapshots: [],
    };
  }

  global.Person = Person;
  global.PersonLS_KEY = LS_KEY;
})(typeof window !== 'undefined' ? window : globalThis);
