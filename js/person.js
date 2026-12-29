/* eslint-disable */
/**
 * person.js · 服务者能力聚合层
 * IIFE → window.Person
 * 统一封装 localStorage 读写 + 加权聚合公式 + 自动快照
 * LS_KEY: fs_person_v2
 * 成绩台账: fs_academy_ledger_v1（js/academy-ledger.js，批次 2 起为成绩单一事实源）
 * 兼容迁移: fs_care_profile / fs_exam_results / fs_practice_done
 *
 * 兼容层说明（家装闭环集成）：
 * - 旧键 careTest 继续写入（旧读方不受影响），同时在 careTests.by_domain 增补领域分桶与软技能。
 * - 读取时新键优先，旧键仅在记录本身带同领域标记时兜底，避免跨领域串味。
 */
(function(global) {
  'use strict';

  var LS_KEY = 'fs_person_v2';

  function Person() {
    var cfg = global.DOMAIN_CONFIG || {};
    var saved = _load();
    this.data = saved || _default();
    this.cfg = cfg;
    // 批次 2：把统一台账里的成绩（含 <80 未达标）并入本次读取，画像与考核页同源
    this._mergeLedger();
  }

  // ===== 读取接口 =====

  Person.prototype.getAbilityProfile = function(domainOverride) {
    var dims = this.cfg.getDims ? this.cfg.getDims(domainOverride) : [];
    var self = this;
    return dims.map(function(dim) {
      var baseline = self._dimScore('careTest', dim.id, domainOverride);
      var exam = self._dimScore('exam', dim.id, domainOverride);
      // D6：练习是训练证据，不再按全域场景均分混入七维掌握分。
      // 只有测评/考试参与；缺项不归零，按已存在来源的 30/40 权重归一化。
      // 显式指定领域查询（家装闭环结果层）时，把练习作为该领域的训练证据一并返回。
      var practice = domainOverride ? self._dimScore('practice', dim.id, domainOverride) : undefined;
      var parts = [];
      if (typeof baseline === 'number' && Number.isFinite(baseline)) parts.push({ value: baseline, weight: 0.3 });
      if (typeof exam === 'number' && Number.isFinite(exam)) parts.push({ value: exam, weight: 0.4 });
      if (typeof practice === 'number' && Number.isFinite(practice)) parts.push({ value: practice, weight: 0.3 });
      var measured = parts.length > 0;
      var rawScore = null;
      var weightedScore = null;
      if (measured) {
        var weightSum = parts.reduce(function(sum, part) { return sum + part.weight; }, 0);
        rawScore = parts.reduce(function(sum, part) { return sum + part.value * part.weight; }, 0) / weightSum;
        weightedScore = rawScore * (dim.weight || 0.14);
      }
      var eth = self.cfg.getEthicsById ? self.cfg.getEthicsById(dim.eth) : null;
      return {
        dimId: dim.id,
        dimName: dim.name,
        emoji: dim.emoji,
        score: measured ? Math.round(rawScore) : null,
        measured: measured,
        weightedScore: weightedScore == null ? null : Math.round(weightedScore * 100),
        weight: dim.weight,
        ethId: dim.eth,
        ethName: eth ? eth.name : '',
        breakdown: {
          baseline: typeof baseline === 'number' ? Math.round(baseline) : null,
          exam: typeof exam === 'number' ? Math.round(exam) : null,
          practice: domainOverride && typeof practice === 'number' ? Math.round(practice) : null,
        },
      };
    });
  };

  Person.prototype.getEthicsProfile = function(domainOverride) {
    var profile = this.getAbilityProfile(domainOverride);
    var ethics = this.cfg.ETHICS || [];
    return ethics.map(function(eth) {
      var related = profile.filter(function(p) { return p.ethId === eth.id && p.measured; });
      var avg = related.length ? Math.round(related.reduce(function(s,p){return s+p.score;},0) / related.length) : null;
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
      .filter(function(p) { return p.measured; })
      .sort(function(a,b){ return a.score - b.score; })
      .slice(0, 2)
      .map(function(p){ return p.dimId; });
  };

  // ===== 写入接口 =====

  // 兼容层：旧键 careTest 照旧写入（main 现有读方不受影响）；在其之上补写领域分桶与软技能。
  Person.prototype.submitCareTest = function(scores, softScores) {
    var domain = this.cfg.getCurrentDomain ? this.cfg.getCurrentDomain() : 'TRANSACTION';
    this.data.careTest = { ts: Date.now(), scores: scores, domain: domain };
    this._snapshot('careTest');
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
    var mergedSoft = {};
    var previousSoft = previous.softScores || {};
    Object.keys(previousSoft).forEach(function(dimId) {
      if (previousSoft[dimId] != null) mergedSoft[dimId] = previousSoft[dimId];
    });
    Object.keys(softScores || {}).forEach(function(dimId) {
      if (softScores[dimId] != null && isFinite(softScores[dimId])) mergedSoft[dimId] = softScores[dimId];
    });
    var bucket = { ts: Date.now(), scores: merged };
    if (Object.keys(mergedSoft).length) bucket.softScores = mergedSoft;
    this.data.careTests.by_domain[domain] = bucket;
    this._save();
  };

  Person.prototype.submitExam = function(dimId, score, options) {
    options = options || {};
    var domain = options.domain || (this.cfg.getCurrentDomain ? this.cfg.getCurrentDomain() : 'TRANSACTION');
    // LS11-103：旧维度题只练习、不计分——不写画像、掌握分、快照与台账（判定由考核页单点提供）
    if (typeof global.__FS_LEGACY_EXAM_DIMS === 'function' &&
        global.__FS_LEGACY_EXAM_DIMS(domain).indexOf(dimId) !== -1) return;
    if (!this.data.exams) this.data.exams = {};
    if (!this.data.exams[domain]) this.data.exams[domain] = {};
    var prev = this.data.exams[domain][dimId] || { best: 0, attempts: [] };
    if (!prev.attempts) prev.attempts = [];
    prev.best = Math.max(prev.best, score);
    prev.attempts.push({ ts: Date.now(), score: score });
    this.data.exams[domain][dimId] = prev;
    this._snapshot('exam', dimId);
    this._save();
    // 批次 2：同一次作答写进统一台账（ledgerId 相同 → 台账内去重，不重复计次）
    _recordLedgerExam({
      domain: domain,
      dim: dimId,
      pct: score,
      mode: options.mode || 'person_submit',
      positionId: options.positionId,
      ts: options.ts,
      id: options.ledgerId
    });
  };

  Person.prototype.submitPractice = function(sceneId, score, domainOverride) {
    var domain = domainOverride || (this.cfg.getCurrentDomain ? this.cfg.getCurrentDomain() : 'TRANSACTION');
    if (!this.data.practices[domain]) this.data.practices[domain] = {};
    this.data.practices[domain][sceneId] = { ts: Date.now(), score: score };
    this._snapshot('practice', sceneId, domain);
    this._save();
  };

  // ===== 内部 =====

  // 统一台账（js/academy-ledger.js）。未加载时降级为旧键行为，不影响页面可用性。
  Person.prototype._mergeLedger = function() {
    var ledger = _ledgerApi();
    if (!ledger) return;
    var domain = this.cfg.getCurrentDomain ? this.cfg.getCurrentDomain() : 'TRANSACTION';
    var exams;
    try {
      exams = ledger.selectDomainExams(ledger.load(), domain);
    } catch(e) { return; }
    if (!exams) return;
    if (!this.data.exams) this.data.exams = {};
    if (!this.data.exams[domain]) this.data.exams[domain] = {};
    var target = this.data.exams[domain];
    Object.keys(exams).forEach(function(dim) {
      var record = exams[dim];
      if (!record || typeof record.best !== 'number') return;
      var prev = target[dim] || { best: 0, attempts: [] };
      if (!prev.attempts) prev.attempts = [];
      prev.best = Math.max(typeof prev.best === 'number' ? prev.best : 0, record.best);
      // 台账已有时便携次数，仅供展示；掌握分只认 best
      prev.ledgerCount = record.count;
      prev.weak = record.weak;
      target[dim] = prev;
    });
  };

  Person.prototype._dimScore = function(source, dimId, domainOverride) {
    var domain = domainOverride || (this.cfg.getCurrentDomain ? this.cfg.getCurrentDomain() : 'TRANSACTION');
    if (source === 'careTest') {
      // 兼容层：新键（当前领域分桶）优先；旧键仅在记录标注同领域时兜底，避免跨领域串味。
      var byDomain = this.data.careTests && this.data.careTests.by_domain;
      var bucket = byDomain && byDomain[domain];
      if (bucket && bucket.scores && bucket.scores[dimId] != null) return bucket.scores[dimId];
      var legacy = this.data.careTest;
      if (legacy && legacy.domain === domain && legacy.scores && legacy.scores[dimId] != null) {
        return legacy.scores[dimId];
      }
      return undefined;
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
      var profile = this.getAbilityProfile(domainOverride);
      profile.forEach(function(p) { if (p.score != null) scores[p.dimId] = p.score; });
      this.getEthicsProfile(domainOverride).forEach(function(e) { if (e.score != null) ethics[e.id] = e.score; });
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

  function _ledgerApi() {
    var api = global.AcademyLedger;
    if (!api || typeof api.load !== 'function' || typeof api.selectDomainExams !== 'function') return null;
    return api;
  }

  function _recordLedgerExam(input) {
    var api = _ledgerApi();
    if (!api || typeof api.record !== 'function') return;
    try { api.record(input); } catch(e) {}
  }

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
        if (v.by_domain && typeof v.by_domain === 'object') {
          Object.keys(v.by_domain).forEach(function(domain) {
            var record = v.by_domain[domain];
            if (!record || typeof record !== 'object' || typeof record.pct !== 'number') return;
            if (!result.exams[domain]) result.exams[domain] = {};
            result.exams[domain][dimId] = {
              best: record.pct,
              attempts: [{ ts: record.ts || Date.now(), score: record.pct }]
            };
          });
        } else if (typeof v.pct === 'number' || typeof v.best === 'number') {
          var domain = v.domain || 'TRANSACTION';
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
