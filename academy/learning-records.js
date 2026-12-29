/* 学院学习记录的统一读取与统计口径。无依赖 UMD，浏览器与 Node 共用。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LearningRecords = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // 与学习页 COURSES 的章节数保持一致；存储仍以 DIM/SOFT 为键。
  var COURSE_CHAPTER_TOTALS = {
    'DIM-1': 5, 'DIM-2': 5, 'DIM-3': 5, 'DIM-4': 5,
    'DIM-5': 5, 'DIM-6': 4, 'DIM-7': 4,
    'SOFT-1': 5, 'SOFT-2': 5, 'SOFT-3': 5, 'SOFT-4': 5, 'SOFT-5': 5
  };

  function objectValue(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }

  function readJSON(storage, key, fallback) {
    try {
      var raw = storage && storage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function writeJSON(storage, key, value) {
    if (!storage) return false;
    try {
      storage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  function completedChapters(progress) {
    if (Array.isArray(progress)) {
      return progress.filter(function (value, index, list) {
        return Number.isInteger(value) && value >= 0 && list.indexOf(value) === index;
      }).length;
    }
    if (progress && typeof progress === 'object') {
      if (progress.completed === true) return null;
      if (Array.isArray(progress.completedChapters)) {
        return progress.completedChapters.filter(function (v, i, list) {
          return list.indexOf(v) === i;
        }).length;
      }
      if (Array.isArray(progress.chapters)) return progress.chapters.length;
    }
    return 0;
  }

  function isCourseCompleted(dim, progress, totalChapters) {
    var total = Number(totalChapters || COURSE_CHAPTER_TOTALS[dim] || 0);
    if (!total) return false;
    if (progress && !Array.isArray(progress) && typeof progress === 'object' && progress.completed === true) return true;
    var done = completedChapters(progress);
    return done != null && done >= total;
  }

  function courseSummary(progress) {
    var all = objectValue(progress);
    var byDim = {};
    var completed = [];
    var chaptersDone = 0;
    var totalChapters = 0;
    Object.keys(COURSE_CHAPTER_TOTALS).forEach(function (dim) {
      var total = COURSE_CHAPTER_TOTALS[dim];
      var value = all[dim];
      var completedCourse = isCourseCompleted(dim, value, total);
      var count = value && !Array.isArray(value) && value.completed === true
        ? total
        : Math.min(total, completedChapters(value) || 0);
      byDim[dim] = { completed: completedCourse, chaptersDone: count, totalChapters: total };
      if (completedCourse) completed.push(dim);
      chaptersDone += count;
      totalChapters += total;
    });
    return {
      byDim: byDim,
      completedDims: completed,
      completedCount: completed.length,
      totalCourses: Object.keys(COURSE_CHAPTER_TOTALS).length,
      chaptersDone: chaptersDone,
      totalChapters: totalChapters
    };
  }

  function markPracticeDone(storage, sceneId, score, context) {
    if (!sceneId) return null;
    var all = objectValue(readJSON(storage, 'fs_practice_done', {}));
    var previous = all[sceneId] && typeof all[sceneId] === 'object' ? all[sceneId] : {};
    var now = new Date().toISOString();
    var numericScore = score == null || !isFinite(score) ? null : Number(score);
    var answers = context && Array.isArray(context.answers) ? context.answers.slice(-30).map(function (answer) {
      var item = answer && typeof answer === 'object' ? answer : {};
      var saved = {
        turnIndex: Number.isInteger(item.turnIndex) ? item.turnIndex : null,
        choiceIndex: Number.isInteger(item.choiceIndex) ? item.choiceIndex : null,
        choiceText: typeof item.choiceText === 'string' ? item.choiceText.slice(0, 1000) : '',
        correct: item.correct === true,
        fbText: typeof item.fbText === 'string' ? item.fbText.slice(0, 2000) : ''
      };
      if (item.feedback === 'good' || item.feedback === 'bad') saved.feedback = item.feedback;
      return saved;
    }) : null;
    var correctCount = answers ? answers.filter(function (answer) { return answer.correct; }).length : null;
    var record = {
      timestamp: previous.timestamp || now,
      lastAt: now,
      score: numericScore,
      completed: true,
      sceneName: context && context.sceneName ? context.sceneName : (previous.sceneName || ''),
      domain: context && context.domain ? context.domain : (previous.domain || ''),
      position: context && context.position ? context.position : (previous.position || '')
    };
    if (answers) {
      record.answers = answers;
      record.correctCount = correctCount;
      record.choiceCount = answers.length;
    }
    all[sceneId] = record;
    writeJSON(storage, 'fs_practice_done', all);

    var index = objectValue(readJSON(storage, 'fs_practice_records', {}));
    var rows = Array.isArray(index[sceneId]) ? index[sceneId] : [];
    var attempt = { at: now, score: numericScore, sceneName: record.sceneName, domain: record.domain, position: record.position };
    if (answers) {
      attempt.answers = answers;
      attempt.correctCount = correctCount;
      attempt.choiceCount = answers.length;
    }
    rows.push(attempt);
    index[sceneId] = rows.slice(-30);
    writeJSON(storage, 'fs_practice_records', index);
    return record;
  }

  function practiceSummary(done, domain, sceneDomains) {
    var all = objectValue(done);
    var ids = Object.keys(all).filter(function (id) {
      var record = all[id];
      if (record == null || record === false) return false;
      if (record && typeof record === 'object' && record.completed === false) return false;
      var recordDomain = record && typeof record === 'object' ? record.domain : '';
      if (domain) {
        if (recordDomain) return recordDomain === domain;
        var mapped = sceneDomains && sceneDomains[id];
        // 明确属于其他领域的旧场景不得计入；未知旧记录不跨域猜测。
        return mapped === domain;
      }
      return true;
    });
    return { count: ids.length, sceneIds: ids };
  }

  function academySummary(storage, domain, examSelector, sceneDomains) {
    var courses = courseSummary(readJSON(storage, 'fs_course_progress', {}));
    var practice = practiceSummary(readJSON(storage, 'fs_practice_done', {}), domain, sceneDomains);
    var allExams = objectValue(readJSON(storage, 'fs_exam_results', {}));
    var exams = examSelector ? examSelector(allExams, domain) : allExams;
    var examDims = Object.keys(exams).filter(function (key) {
      return /^(DIM|SOFT)-\d+$/.test(key) && exams[key] && exams[key].pct != null;
    });
    var hardExamDims = examDims.filter(function (key) { return /^DIM-\d+$/.test(key); });
    return {
      courses: courses,
      practice: practice,
      examDims: examDims,
      hardExamDims: hardExamDims,
      examCount: examDims.length,
      hardExamCount: hardExamDims.length,
      learned: courses.chaptersDone > 0,
      completedCourseCount: courses.completedCount,
      practiced: practice.count > 0,
      examined: examDims.length > 0
    };
  }

  return {
    COURSE_CHAPTER_TOTALS: COURSE_CHAPTER_TOTALS,
    readJSON: readJSON,
    writeJSON: writeJSON,
    completedChapters: completedChapters,
    isCourseCompleted: isCourseCompleted,
    courseSummary: courseSummary,
    markPracticeDone: markPracticeDone,
    practiceSummary: practiceSummary,
    academySummary: academySummary
  };
});
