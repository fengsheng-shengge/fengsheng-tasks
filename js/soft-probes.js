/* eslint-disable */
/**
 * soft-probes.js · 软技能探针统一写回（A5）
 * UMD → window.SoftProbes / module.exports
 *
 * 规则（#541 五包上线验收清单 §4）：
 *   1) 探针不进 10 题知识层、不占课号、不进 courses[]，不计入 100 分总分。
 *   2) 同一维度累计 ≥3 题才出分；不足显示「—(n/3)」，不出具体分数。
 *   3) 分数 = 该维度全部探针题均分（不取最好单题、不取最高分）。
 *
 * 存储键：fs_soft_probes_v1
 *   { version:1, updatedAt, probes:{ <probeId>:{ probeId, packId, dimension, level, ts } } }
 * 每题只保留最近一次作答，均分按「题」算，不按「次数」算。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SoftProbes = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  var KEY = 'fs_soft_probes_v1';
  var MIN_COUNT = 3;
  var DIMENSIONS = ['SOFT-1', 'SOFT-2', 'SOFT-3', 'SOFT-4', 'SOFT-5'];
  var TIER_POINTS = { 0: 0, 1: 60, 2: 100 };

  function isRecord(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function toLevel(value) {
    var num = Number(value);
    return num === 0 || num === 1 || num === 2 ? num : null;
  }

  function toIso(value) {
    if (typeof value === 'string' && value) return value;
    if (value instanceof Date) return value.toISOString();
    return new Date().toISOString();
  }

  function emptyStore() {
    return { version: 1, updatedAt: null, probes: {} };
  }

  // 容错读：坏 JSON / 旧结构 / 未知维度一律丢弃，不抛错。
  function normalize(raw) {
    var src = raw;
    if (typeof src === 'string') {
      try { src = JSON.parse(src); } catch (e) { return emptyStore(); }
    }
    if (!isRecord(src) || !isRecord(src.probes)) return emptyStore();
    var probes = {};
    Object.keys(src.probes).forEach(function (id) {
      var item = src.probes[id];
      if (!isRecord(item)) return;
      var dimension = String(item.dimension || '');
      var level = toLevel(item.level);
      if (DIMENSIONS.indexOf(dimension) < 0 || level == null) return;
      var probeId = String(item.probeId || id);
      probes[probeId] = {
        probeId: probeId,
        packId: String(item.packId || ''),
        dimension: dimension,
        level: level,
        ts: toIso(item.ts),
      };
    });
    return { version: 1, updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : null, probes: probes };
  }

  function read(storage) {
    try {
      if (!storage || typeof storage.getItem !== 'function') return emptyStore();
      return normalize(storage.getItem(KEY));
    } catch (e) {
      return emptyStore();
    }
  }

  function write(storage, store) {
    try {
      if (!storage || typeof storage.setItem !== 'function') return false;
      storage.setItem(KEY, JSON.stringify(store));
      return true;
    } catch (e) {
      return false;
    }
  }

  // 维度汇总：count = 该维探针「题数」，score 只在 count>=3 时给出。
  function summarize(store) {
    var normalized = normalize(store);
    var out = {};
    DIMENSIONS.forEach(function (dimension) {
      out[dimension] = { dimension: dimension, count: 0, ready: false, score: null, text: '—(0/' + MIN_COUNT + ')' };
    });
    Object.keys(normalized.probes).forEach(function (id) {
      var item = normalized.probes[id];
      var bucket = out[item.dimension];
      bucket.count += 1;
      bucket.points = (bucket.points || 0) + TIER_POINTS[item.level];
    });
    DIMENSIONS.forEach(function (dimension) {
      var bucket = out[dimension];
      if (bucket.count >= MIN_COUNT) {
        bucket.score = Math.round(bucket.points / bucket.count);
        bucket.ready = true;
        bucket.text = String(bucket.score);
      } else {
        bucket.text = '—(' + bucket.count + '/' + MIN_COUNT + ')';
      }
      delete bucket.points;
    });
    return out;
  }

  /**
   * A5 · 探针作答写回（泛化，不绑定单个包）
   * @param {object|string} prev    上一次 store（或 localStorage 原文）
   * @param {object} input          { packId, probes, answers, ts }
   *        probes  该包 pack.softProbes
   *        answers { probeId: 0|1|2 }
   * @returns {{store:object, written:string[], skipped:string[], summary:object}}
   */
  function buildSoftProbeWriteback(prev, input) {
    var payload = isRecord(input) ? input : {};
    var store = normalize(prev);
    var probes = Array.isArray(payload.probes) ? payload.probes : [];
    var answers = isRecord(payload.answers) ? payload.answers : {};
    var ts = toIso(payload.ts);
    var written = [];
    var skipped = [];

    probes.forEach(function (probe) {
      if (!isRecord(probe) || !probe.id) return;
      var level = toLevel(answers[probe.id]);
      if (level == null) return;
      var dimension = String(probe.dimension || '');
      if (DIMENSIONS.indexOf(dimension) < 0) { skipped.push(String(probe.id)); return; }
      store.probes[String(probe.id)] = {
        probeId: String(probe.id),
        packId: String(payload.packId || ''),
        dimension: dimension,
        level: level,
        ts: ts,
      };
      written.push(String(probe.id));
    });

    if (written.length) store.updatedAt = ts;
    return { store: store, written: written, skipped: skipped, summary: summarize(store) };
  }

  // 结构校验（发布门禁用）：探针不得冒充题、不得占课号、不得有答案索引。
  function validateProbes(pack) {
    var errs = [];
    var probes = pack && pack.softProbes;
    if (probes == null) return errs;
    if (!Array.isArray(probes)) return ['softProbes 必须是数组'];

    var itemIds = ((pack && pack.items) || []).map(function (it) { return it && it.id; });
    var gateIds = ((pack && pack.literacyGate) || []).map(function (g) { return g && g.id; });
    var courseIds = (pack && pack.courseIds) || [];
    var seen = {};

    probes.forEach(function (probe, index) {
      var label = 'softProbes[' + index + ']';
      if (!isRecord(probe)) { errs.push(label + ' 不是对象'); return; }
      var id = String(probe.id || '');
      if (!id) { errs.push(label + ' 缺 id'); return; }
      if (seen[id]) errs.push('探针 id 重复：' + id);
      seen[id] = true;

      if (DIMENSIONS.indexOf(String(probe.dimension || '')) < 0) errs.push('探针维度非法：' + id + ' ' + probe.dimension);
      if (!String(probe.prompt || '').trim()) errs.push('探针缺题干：' + id);
      if (!String(probe.source || '').trim()) errs.push('探针缺来源：' + id);
      if ('answer' in probe) errs.push('探针不得有 answer 索引：' + id);
      if (itemIds.indexOf(id) >= 0) errs.push('探针混进 10 题知识层：' + id);
      if (gateIds.indexOf(id) >= 0) errs.push('探针混进素养门：' + id);
      if (courseIds.indexOf(id) >= 0) errs.push('探针占用课号：' + id);

      var tiers = probe.tiers;
      if (!Array.isArray(tiers) || tiers.length !== 3) {
        errs.push('探针必须有 0/1/2 三档：' + id);
        return;
      }
      var levels = tiers.map(function (t) { return t && toLevel(t.level); }).sort();
      if (levels.join(',') !== '0,1,2') errs.push('探针档位必须是 0/1/2：' + id);
      tiers.forEach(function (t) {
        if (!isRecord(t) || !String(t.text || '').trim()) errs.push('探针档位缺文案：' + id);
      });
    });
    return errs;
  }

  return {
    KEY: KEY,
    MIN_COUNT: MIN_COUNT,
    DIMENSIONS: DIMENSIONS,
    TIER_POINTS: TIER_POINTS,
    normalize: normalize,
    read: read,
    write: write,
    summarize: summarize,
    buildSoftProbeWriteback: buildSoftProbeWriteback,
    validateProbes: validateProbes,
  };
});
