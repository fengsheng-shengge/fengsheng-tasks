/* eslint-disable */
/**
 * person.js · 服务者能力聚合层
 * IIFE → window.Person
 * 统一封装 localStorage 读写 + 加权聚合公式 + 自动快照
 * LS_KEY: fs_person_v2
 * 成绩台账: fs_academy_ledger_v1（js/academy-ledger.js，批次 2 起为成绩单一事实源）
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
    // 批次 2：把统一台账里的成绩（含 <80 未达标）并入本次读取，画像与考核页同源
    this._mergeLedger();
  }

  // ===== 读取接口 =====

  Person.prototype.getAbilityProfile = function() {
    var dims = this.cfg.getDims ? this.cfg.getDims() : [];
    var self = this;
    return dims.map(function(dim) {
      var baseline = self._dimScore('careTest', dim.id);
      var exam = self._dimScore('exam', dim.id);
      // D6：练习是训练证据，不再按全域场景均分混入七维掌握分。
      // 只有测评/考试参与；缺项不归零，按已存在来源的 30/40 权重归一化。
      var parts = [];
      if (typeof baseline === 'number' && Number.isFinite(baseline)) parts.push({ value: baseline, weight: 0.3 });
      if (typeof exam === 'number' && Number.isFinite(exam)) parts.push({ value: exam, weight: 0.4 });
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
          practice: null,
        },
      };
    });
  };

  Person.prototype.getEthicsProfile = function() {
    var profile = this.getAbilityProfile();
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

  Person.prototype.submitCareTest = function(scores) {
    this.data.careTest = { ts: Date.now(), scores: scores };
    this._snapshot('careTest');
    this._save();
  };

  Person.prototype.submitExam = function(dimId, score, options) {
    options = options || {};
    var domain = options.domain || (this.cfg.getCurrentDomain ? this.cfg.getCurrentDomain() : 'TRANSACTION');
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

  Person.prototype.submitPractice = function(sceneId, score) {
    var domain = this.cfg.getCurrentDomain ? this.cfg.getCurrentDomain() : 'TRANSACTION';
    if (!this.data.practices[domain]) this.data.practices[domain] = {};
    this.data.practices[domain][sceneId] = { ts: Date.now(), score: score };
    this._snapshot('practice', sceneId);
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

  Person.prototype._dimScore = function(source, dimId) {
    var domain = this.cfg.getCurrentDomain ? this.cfg.getCurrentDomain() : 'TRANSACTION';
    if (source === 'careTest') {
      return this.data.careTest && this.data.careTest.scores ? this.data.careTest.scores[dimId] : undefined;
    }
    if (source === 'exam') {
      var d = this.data.exams && this.data.exams[domain];
      return d && d[dimId] ? d[dimId].best : undefined;
    }
    if (source === 'practice') {
      var scenes = this.data.practices && this.data.practices[domain];
      if (!scenes) return undefined;
      var vals = Object.values(scenes);
      if (!vals.length) return undefined;
      return Math.round(vals.reduce(function(s,x){ return s + (x.score || 0); }, 0) / vals.length);
    }
  };

  Person.prototype._snapshot = function(trigger, extra) {
    var scores = {};
    var ethics = {};
    try {
      var profile = this.getAbilityProfile();
      profile.forEach(function(p) { scores[p.dimId] = p.score; });
      this.getEthicsProfile().forEach(function(e) { ethics[e.id] = e.score; });
    } catch(e) { /* 配置未加载时跳过 */ }
    var snap = {
      ts: Date.now(),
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
    if (v1Care && v1Care.scores) {
      result.careTest = { ts: v1Care.ts || Date.now(), scores: v1Care.scores };
    }
    if (v1Exam && typeof v1Exam === 'object') {
      result.exams.TRANSACTION = {};
      Object.keys(v1Exam).forEach(function(dimId) {
        var v = v1Exam[dimId];
        if (typeof v === 'number') {
          result.exams.TRANSACTION[dimId] = { best: v, attempts: [{ ts: Date.now(), score: v }] };
        } else if (v && typeof v.best === 'number') {
          result.exams.TRANSACTION[dimId] = v;
        }
      });
    }
    if (!v1Care && !v1Exam) return null;
    return result;
  }

  function _default() {
    return {
      careTest: null,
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
