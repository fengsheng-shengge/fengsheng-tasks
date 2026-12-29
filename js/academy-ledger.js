/* eslint-disable */
/**
 * academy-ledger.js · 学习成长统一台账（批次 2）
 * UMD → window.AcademyLedger / module.exports
 *
 * 台账键：fs_academy_ledger_v1
 *   成绩（exams）：按 domain + 维度记录 best / last / 每次作答 attempts / 弱项标记
 *   进度（progress）：课程进度与练习训练进度的聚合快照（写方仍为 learn 页与练习 journal）
 *
 * 兼容读取（至少保留一个版本周期）：
 *   fs_exam_results（旧成绩，迁移来源）、fs_exam_history、fs_course_progress、
 *   fs_practice_journal_v1（#399 练习记录）
 * 迁移幂等：迁移标记 + 作答级去重（legacy:<domain>:<dim>），重复执行不重复计分。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.AcademyLedger = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  var LEDGER_KEY = 'fs_academy_ledger_v1';
  var LEGACY_EXAM_KEY = 'fs_exam_results';
  var LEGACY_HISTORY_KEY = 'fs_exam_history';
  var COURSE_KEY = 'fs_course_progress';
  var PRACTICE_JOURNAL_KEY = 'fs_practice_journal_v1';
  var ROLE_PAPER_DIM = 'ROLE_PAPER';
  // 与 academy/exam-results.js 同义：无 domain 归属的历史成绩，仅作各域兜底
  var LEGACY_DOMAIN = '_legacy';
  var DOMAINS = ['TRANSACTION', 'ASSET', 'DECOR', 'AFTER', 'SPECIAL'];
  var WEAK_THRESHOLD = 70;   // 与考核页既有弱项口径一致（画像分 < 70）
  var MAX_ATTEMPTS = 10;
  var MIGRATION_ID = 'fs_exam_results';
  var MIGRATION_VERSION = 1;
  var LEGACY_TS = '1970-01-01T00:00:00.000Z';

  function isRecord(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function normalizeDomain(value) {
    if (value === LEGACY_DOMAIN) return LEGACY_DOMAIN;
    return DOMAINS.indexOf(value) >= 0 ? value : 'TRANSACTION';
  }

  function toPct(value) {
    var num = Number(value);
    if (!isFinite(num)) return null;
    return Math.max(0, Math.min(100, Math.round(num)));
  }

  function toIso(value) {
    if (typeof value === 'string' && value) return value;
    if (value instanceof Date) return value.toISOString();
    return new Date().toISOString();
  }

  function parseJson(raw) {
    if (typeof raw !== 'string') return raw;
    try { return JSON.parse(raw); } catch (e) { return null; }
  }

  function emptyLedger() {
    return {
      version: 1,
      updatedAt: null,
      exams: {},
      progress: { courses: { count: 0, dims: [] }, practice: {} },
      migrations: {},
    };
  }

  function normalizeAttempt(raw) {
    if (!isRecord(raw)) return null;
    var pct = toPct(raw.pct);
    if (pct == null) return null;
    return {
      id: typeof raw.id === 'string' ? raw.id : '',
      ts: toIso(raw.ts),
      pct: pct,
      score: typeof raw.score === 'number' ? raw.score : null,
      total: typeof raw.total === 'number' ? raw.total : null,
      mode: typeof raw.mode === 'string' ? raw.mode : '',
      position: typeof raw.position === 'string' ? raw.position : '',
      migrated: raw.migrated === true,
    };
  }

  function normalizeRecord(raw, domain, dim) {
    if (!isRecord(raw)) return null;
    var attempts = [];
    if (Array.isArray(raw.attempts)) {
      raw.attempts.forEach(function (item) {
        var attempt = normalizeAttempt(item);
        if (attempt) attempts.push(attempt);
      });
    }
    var best = toPct(raw.best);
    var last = toPct(raw.last);
    if (best == null && attempts.length) best = attempts.reduce(function (max, a) { return Math.max(max, a.pct); }, 0);
    if (last == null && attempts.length) last = attempts[attempts.length - 1].pct;
    if (best == null) return null;
    if (last == null) last = best;
    while (attempts.length > MAX_ATTEMPTS) attempts.shift();
    return {
      domain: normalizeDomain(domain),
      dim: dim,
      best: best,
      last: last,
      lastTs: typeof raw.lastTs === 'string' ? raw.lastTs : (attempts.length ? attempts[attempts.length - 1].ts : LEGACY_TS),
      attempts: attempts,
      count: attempts.length,
      weak: best < WEAK_THRESHOLD,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
    };
  }

  function readLedger(raw) {
    var ledger = emptyLedger();
    var parsed = parseJson(raw);
    if (!isRecord(parsed)) return ledger;
    ledger.updatedAt = typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null;

    if (isRecord(parsed.exams)) {
      Object.keys(parsed.exams).forEach(function (domain) {
        var bucket = parsed.exams[domain];
        if (!isRecord(bucket)) return;
        Object.keys(bucket).forEach(function (dim) {
          var record = normalizeRecord(bucket[dim], domain, dim);
          if (!record) return;
          if (!ledger.exams[record.domain]) ledger.exams[record.domain] = {};
          ledger.exams[record.domain][dim] = record;
        });
      });
    }

    if (isRecord(parsed.progress)) {
      if (isRecord(parsed.progress.courses)) {
        ledger.progress.courses = {
          count: Number(parsed.progress.courses.count) || 0,
          dims: Array.isArray(parsed.progress.courses.dims) ? parsed.progress.courses.dims.slice() : [],
        };
      }
      if (isRecord(parsed.progress.practice)) {
        Object.keys(parsed.progress.practice).forEach(function (domain) {
          var item = parsed.progress.practice[domain];
          if (!isRecord(item)) return;
          ledger.progress.practice[domain] = {
            completed: Number(item.completed) || 0,
            attempts: Number(item.attempts) || 0,
            averageBestScore: typeof item.averageBestScore === 'number' ? item.averageBestScore : null,
            updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : null,
          };
        });
      }
    }

    if (isRecord(parsed.migrations)) {
      Object.keys(parsed.migrations).forEach(function (key) {
        var item = parsed.migrations[key];
        if (!isRecord(item)) return;
        ledger.migrations[key] = {
          version: Number(item.version) || 0,
          at: typeof item.at === 'string' ? item.at : null,
          imported: Number(item.imported) || 0,
          skipped: Number(item.skipped) || 0,
        };
      });
    }

    return ledger;
  }

  function ensureBucket(ledger, domain) {
    var key = normalizeDomain(domain);
    if (!ledger.exams[key]) ledger.exams[key] = {};
    return ledger.exams[key];
  }

  function pushAttempt(record, attempt) {
    var list = record.attempts;
    var hit = -1;
    for (var i = 0; i < list.length; i++) {
      if (attempt.id && list[i].id === attempt.id) { hit = i; break; }
      // 同一次作答可能经由「新键写入 + 旧键回扫」两条路径到达，按 ts+pct 去重
      if (list[i].ts === attempt.ts && list[i].pct === attempt.pct) { hit = i; break; }
      if (!attempt.id && list[i].pct === attempt.pct &&
          list[i].score === attempt.score && list[i].total === attempt.total && list[i].mode === attempt.mode) {
        hit = i;
        break;
      }
    }
    if (hit >= 0) {
      // 同一作答重复提交（页面双写 / 旧键回扫 / 迁移重放）：就地更新，不新增计数
      var merged = Object.assign({}, list[hit], attempt);
      if (list[hit].id && list[hit].id.indexOf('legacy:') !== 0) merged.id = list[hit].id;
      list[hit] = merged;
      return false;
    }
    list.push(attempt);
    while (list.length > MAX_ATTEMPTS) list.shift();
    return true;
  }

  /**
   * 写入一条维度成绩。best 只增不减（画像取最好成绩），last 跟最近一次。
   * @returns {boolean} 台账是否发生变化
   */
  function recordExam(ledger, input) {
    if (!isRecord(ledger) || !isRecord(input)) return false;
    var dim = typeof input.dim === 'string' ? input.dim.trim() : '';
    var pct = toPct(input.pct);
    if (!dim || dim === ROLE_PAPER_DIM || pct == null) return false;

    var domain = normalizeDomain(input.domain);
    var bucket = ensureBucket(ledger, domain);
    var record = bucket[dim] || {
      domain: domain,
      dim: dim,
      best: pct,
      last: pct,
      lastTs: toIso(input.ts),
      attempts: [],
      count: 0,
      weak: false,
      updatedAt: null,
    };

    var attempt = {
      id: typeof input.id === 'string' ? input.id : '',
      ts: toIso(input.ts),
      pct: pct,
      score: typeof input.score === 'number' ? input.score : null,
      total: typeof input.total === 'number' ? input.total : null,
      mode: typeof input.mode === 'string' ? input.mode : '',
      position: typeof input.positionId === 'string' ? input.positionId : '',
      migrated: input.migrated === true,
    };

    var before = JSON.stringify(record);
    pushAttempt(record, attempt);
    record.best = Math.max(record.best, pct);
    // last = 最近一次真实作答；旧键回扫（migrated）不改变「最近」，只补历史
    if (!record.lastTs || !attempt.migrated) {
      record.last = pct;
      record.lastTs = attempt.ts;
    }
    record.count = record.attempts.length;
    record.weak = record.best < WEAK_THRESHOLD;
    record.updatedAt = attempt.ts;

    bucket[dim] = record;
    return JSON.stringify(record) !== before;
  }

  function importOne(ledger, dim, value, domain, counters) {
    // 兼容 {pct} / {best} / {best, pct} 三种字段组合：取两者较大值，避免 {best:90,pct:60} 迁成 60
    var pctFromPct = toPct(value.pct);
    var pctFromBest = toPct(value.best);
    var pct = pctFromPct == null ? pctFromBest
      : (pctFromBest == null ? pctFromPct : Math.max(pctFromPct, pctFromBest));
    if (pct == null) {
      counters.skipped += 1;
      return;
    }
    var ts = typeof value.timestamp === 'string' ? value.timestamp
      : (typeof value.ts === 'string' ? value.ts : LEGACY_TS);
    var changed = recordExam(ledger, {
      domain: domain,
      dim: dim,
      pct: pct,
      score: typeof value.score === 'number' ? value.score : null,
      total: typeof value.total === 'number' ? value.total : null,
      mode: typeof value.mode === 'string' ? value.mode : 'legacy',
      positionId: typeof value.position_id === 'string' ? value.position_id : '',
      ts: ts,
      id: 'legacy:' + normalizeDomain(domain) + ':' + dim,
      migrated: true,
    });
    if (changed) counters.imported += 1;
    else counters.skipped += 1;
  }

  /**
   * 旧 fs_exam_results → 台账。幂等：作答 id 去重（legacy:<domain>:<dim>），重复执行不重复计分。
   * options.force = true 时即使已有迁移标记也重扫（旧键仍可能被旧版本页面写入）。
   */
  function importLegacyExamResults(ledger, legacyRaw, options) {
    options = options || {};
    var counters = { imported: 0, skipped: 0, already: false };
    if (!isRecord(ledger)) return counters;
    var marker = ledger.migrations[MIGRATION_ID];
    if (!options.force && marker && Number(marker.version) >= MIGRATION_VERSION) {
      counters.already = true;
      return counters;
    }

    var legacy = parseJson(legacyRaw);
    if (isRecord(legacy)) {
      Object.keys(legacy).forEach(function (dim) {
        var value = legacy[dim];
        // 形态 1：纯数字（最老的写入形态）
        if (typeof value === 'number') {
          importOne(ledger, dim, { pct: value, mode: 'legacy_number' }, LEGACY_DOMAIN, counters);
          return;
        }
        if (!isRecord(value)) { counters.skipped += 1; return; }
        if (isRecord(value.by_domain)) {
          Object.keys(value.by_domain).forEach(function (domainKey) {
            var record = value.by_domain[domainKey];
            if (!isRecord(record)) { counters.skipped += 1; return; }
            importOne(ledger, dim, record, normalizeDomain(domainKey), counters);
          });
          return;
        }
        importOne(ledger, dim, value, value.domain ? normalizeDomain(value.domain) : LEGACY_DOMAIN, counters);
      });
    }

    // 首次迁移才登记统计；force 重扫保持原始迁移记录可追溯
    if (!marker) {
      ledger.migrations[MIGRATION_ID] = {
        version: MIGRATION_VERSION,
        at: toIso(options.now),
        imported: counters.imported,
        skipped: counters.skipped,
      };
    }
    return counters;
  }

  function publicRecord(record) {
    return {
      dim: record.dim,
      domain: record.domain,
      pct: record.best,      // 画像/考核卡沿用 pct = 最好成绩
      best: record.best,
      last: record.last,
      lastTs: record.lastTs,
      timestamp: record.lastTs,
      count: record.count,
      attempts: record.count,
      weak: record.weak,
    };
  }

  /**
   * 取某领域的维度成绩。域内没有的维度回落到 _legacy 桶（与 exam-results.js 同语义）。
   */
  function selectDomainExams(ledger, domain) {
    var selected = {};
    if (!isRecord(ledger) || !isRecord(ledger.exams)) return selected;
    var legacy = ledger.exams[LEGACY_DOMAIN] || {};
    Object.keys(legacy).forEach(function (dim) { selected[dim] = publicRecord(legacy[dim]); });
    var own = ledger.exams[normalizeDomain(domain)] || {};
    Object.keys(own).forEach(function (dim) { selected[dim] = publicRecord(own[dim]); });
    return selected;
  }

  function allDomainExams(ledger) {
    var dims = {};
    if (!isRecord(ledger) || !isRecord(ledger.exams)) return dims;
    Object.keys(ledger.exams).forEach(function (domain) {
      Object.keys(ledger.exams[domain] || {}).forEach(function (dim) { dims[dim] = true; });
    });
    return dims;
  }

  function weakDims(ledger, domain, limit) {
    var selected = selectDomainExams(ledger, domain);
    var list = Object.keys(selected)
      .filter(function (dim) { return selected[dim].best < WEAK_THRESHOLD; })
      .sort(function (a, b) { return selected[a].best - selected[b].best; });
    var max = typeof limit === 'number' && limit > 0 ? limit : list.length;
    return list.slice(0, max);
  }

  function countCourseProgress(raw) {
    var data = parseJson(raw);
    if (!isRecord(data)) return { count: 0, dims: [] };
    var dims = Object.keys(data).filter(function (key) {
      var value = data[key];
      return Array.isArray(value) ? value.length > 0 : !!value;
    });
    return { count: dims.length, dims: dims };
  }

  function summarizePractice(raw) {
    var journal = parseJson(raw);
    var summary = {};
    if (!isRecord(journal) || !isRecord(journal.domains)) return summary;
    Object.keys(journal.domains).forEach(function (domain) {
      var scenes = journal.domains[domain];
      if (!isRecord(scenes)) return;
      var ids = Object.keys(scenes).filter(function (id) {
        var scene = scenes[id];
        if (!isRecord(scene)) return false;
        return scene.legacyDone === true || Number(scene.attempts) > 0 || typeof scene.bestScore === 'number';
      });
      var attempts = ids.reduce(function (sum, id) { return sum + (Number(scenes[id].attempts) || 0); }, 0);
      var scores = ids
        .map(function (id) { return scenes[id].bestScore; })
        .filter(function (n) { return typeof n === 'number'; });
      summary[normalizeDomain(domain)] = {
        completed: ids.length,
        attempts: attempts,
        averageBestScore: scores.length
          ? Math.round(scores.reduce(function (a, b) { return a + b; }, 0) / scores.length)
          : null,
        updatedAt: null,
      };
    });
    return summary;
  }

  function syncProgress(ledger, rawCourse, rawJournal) {
    if (!isRecord(ledger)) return false;
    var courses = countCourseProgress(rawCourse);
    var practice = summarizePractice(rawJournal);
    var next = { courses: { count: courses.count, dims: courses.dims }, practice: practice };
    if (JSON.stringify(ledger.progress) === JSON.stringify(next)) return false;
    ledger.progress = next;
    return true;
  }

  function storage() {
    try {
      if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
    } catch (e) {}
    return null;
  }

  function readRaw(key) {
    var store = storage();
    if (!store) return null;
    try { return store.getItem(key); } catch (e) { return null; }
  }

  function writeRaw(key, value) {
    var store = storage();
    if (!store) return false;
    try { store.setItem(key, value); return true; } catch (e) { return false; }
  }

  function save(ledger) {
    if (!isRecord(ledger)) return false;
    ledger.updatedAt = new Date().toISOString();
    return writeRaw(LEDGER_KEY, JSON.stringify(ledger));
  }

  /**
   * 读台账：旧键持续回流（幂等）+ 进度快照；无变化不写盘。
   */
  function load() {
    var ledger = readLedger(readRaw(LEDGER_KEY));
    var before = JSON.stringify(ledger);
    importLegacyExamResults(ledger, readRaw(LEGACY_EXAM_KEY), { force: true, now: new Date().toISOString() });
    syncProgress(ledger, readRaw(COURSE_KEY), readRaw(PRACTICE_JOURNAL_KEY));
    if (JSON.stringify(ledger) !== before) save(ledger);
    return ledger;
  }

  /**
   * 统一写入入口（考核页 / Person 共用）。
   */
  function record(input) {
    var ledger = load();
    var changed = recordExam(ledger, input);
    if (changed) save(ledger);
    return ledger;
  }

  /**
   * 统一读取入口：成绩 + 进度 + 弱项一次取全。
   * examCount 沿用旧口径（全领域去重维度数），domainExamCount 为当前领域口径。
   */
  function snapshot(options) {
    options = options || {};
    var ledger = load();
    var domain = normalizeDomain(options.domain);
    var exams = selectDomainExams(ledger, domain);
    var practiceAll = (ledger.progress && ledger.progress.practice) || {};
    var practice = practiceAll[domain] || { completed: 0, attempts: 0, averageBestScore: null, updatedAt: null };
    var domainExams = ledger.exams[domain] || {};
    var bestValues = Object.keys(domainExams).map(function (dim) { return domainExams[dim].best; });
    return {
      version: ledger.version,
      updatedAt: ledger.updatedAt,
      domain: domain,
      exams: exams,
      examCount: Object.keys(allDomainExams(ledger)).length,
      domainExamCount: Object.keys(exams).length,
      bestExamAvg: bestValues.length
        ? Math.round(bestValues.reduce(function (a, b) { return a + b; }, 0) / bestValues.length)
        : null,
      weakDims: weakDims(ledger, domain, options.weakLimit == null ? 2 : options.weakLimit),
      courseCount: (ledger.progress && ledger.progress.courses && ledger.progress.courses.count) || 0,
      courseDims: (ledger.progress && ledger.progress.courses && ledger.progress.courses.dims) || [],
      practiceCount: practice.completed || 0,
      practiceAvgScore: practice.averageBestScore == null ? null : practice.averageBestScore,
      practice: practice,
      migrations: ledger.migrations,
    };
  }

  return {
    LEDGER_KEY: LEDGER_KEY,
    LEGACY_EXAM_KEY: LEGACY_EXAM_KEY,
    LEGACY_HISTORY_KEY: LEGACY_HISTORY_KEY,
    COURSE_KEY: COURSE_KEY,
    PRACTICE_JOURNAL_KEY: PRACTICE_JOURNAL_KEY,
    LEGACY_DOMAIN: LEGACY_DOMAIN,
    DOMAINS: DOMAINS,
    WEAK_THRESHOLD: WEAK_THRESHOLD,
    MAX_ATTEMPTS: MAX_ATTEMPTS,
    MIGRATION_ID: MIGRATION_ID,
    MIGRATION_VERSION: MIGRATION_VERSION,
    emptyLedger: emptyLedger,
    readLedger: readLedger,
    recordExam: recordExam,
    importLegacyExamResults: importLegacyExamResults,
    selectDomainExams: selectDomainExams,
    weakDims: weakDims,
    countCourseProgress: countCourseProgress,
    summarizePractice: summarizePractice,
    syncProgress: syncProgress,
    load: load,
    save: save,
    record: record,
    snapshot: snapshot,
  };
});
