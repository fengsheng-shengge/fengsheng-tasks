/* 家装场景结果汇总：只读既有学习记录，不把训练分解释为工程或职业结论。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('./decor-catalog.js'),
      require('./decor-learning.js'),
      require('./learning-records.js'),
      require('./exam-results.js')
    );
  } else {
    root.DecorSceneResults = factory(root.DecorCatalog, root.DecorLearning, root.LearningRecords, root.ExamResultsStore);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (catalog, learning, records, examStore) {
  'use strict';

  var SCENE_RESULT_KEY = 'fs_decor_scene_results';

  function objectValue(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }

  function readJSON(storage, key) {
    try {
      var raw = storage && storage.getItem(key);
      return raw ? JSON.parse(raw) : {};
    } catch (error) {
      return {};
    }
  }

  function formatTime(value) {
    if (!value) return '';
    var date = new Date(value);
    if (isNaN(date.getTime())) return String(value);
    return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  }

  var PRACTICE_JOURNAL_KEY = 'fs_practice_journal_v1';

  // 与 practice-journal.mjs 的 mergeLegacyPracticeDone 同口径：journal（分域）记录优先，
  // 旧 fs_practice_done 只补 journal 里没有的场景，并按域归属过滤（显式 domain 或 decor- 前缀）。
  function mergedPracticeScenes(storage, sceneIds) {
    var journal = objectValue(readJSON(storage, PRACTICE_JOURNAL_KEY));
    var decorated = objectValue(objectValue(journal.domains).DECOR);
    var merged = {};
    Object.keys(decorated).forEach(function (sceneId) { merged[sceneId] = objectValue(decorated[sceneId]); });
    var legacy = objectValue(readJSON(storage, 'fs_practice_done'));
    (sceneIds || []).forEach(function (sceneId) {
      if (merged[sceneId] || !legacy[sceneId] || typeof legacy[sceneId] !== 'object') return;
      var record = legacy[sceneId];
      var explicit = record.domain || record.sceneDomain || record.scene_domain;
      var belongs = typeof explicit === 'string' && explicit.trim()
        ? explicit.trim().toUpperCase() === 'DECOR'
        : /^decor-/.test(String(sceneId));
      if (!belongs) return;
      merged[sceneId] = {
        legacyDone: true,
        attempts: 0,
        lastScore: record.score != null && isFinite(record.score) ? record.score : null,
        bestScore: record.score != null && isFinite(record.score) ? record.score : null,
        lastPracticedAt: record.timestamp || '',
        answers: Array.isArray(record.answers) ? record.answers : [],
        sceneName: record.sceneName || '',
      };
    });
    return merged;
  }

  // journal 的 lastAttempt.choices → 逐题回顾口径；旧记录没有 choices 时不补造明细。
  function journalAnswers(record) {
    var lastAttempt = objectValue(record.lastAttempt);
    if (!Array.isArray(lastAttempt.choices)) return [];
    return lastAttempt.choices.map(function (choice) {
      var item = objectValue(choice);
      return {
        correct: item.feedback === 'good',
        choiceText: item.text || item.choiceText || '',
        fbText: item.fbText || item.feedbackText || '',
      };
    });
  }

  function practiceRows(storage, sceneIds) {
    var attempts = objectValue(readJSON(storage, 'fs_practice_records'));
    var scenes = mergedPracticeScenes(storage, sceneIds);
    var rows = [];
    (sceneIds || []).forEach(function (sceneId) {
      var record = scenes[sceneId];
      if (!record || record.completed === false) return;
      var history = Array.isArray(attempts[sceneId]) ? attempts[sceneId].filter(function (row) {
        return row && row.domain === 'DECOR';
      }) : [];
      var latest = history.length ? history[history.length - 1] : null;
      var answers = journalAnswers(record);
      if (!answers.length) {
        answers = Array.isArray(latest && latest.answers) ? latest.answers :
          (Array.isArray(record.answers) ? record.answers : []);
      }
      var scores = history.map(function (row) { return row.score; }).filter(function (score) {
        return score != null && isFinite(score);
      });
      if (record.bestScore != null && isFinite(record.bestScore)) scores.push(record.bestScore);
      var latestScore = Number.isInteger(record.lastScore) ? record.lastScore
        : (latest && latest.score != null ? latest.score
          : (record.lastScore != null && isFinite(record.lastScore) ? record.lastScore : null));
      var attemptCount = Number.isInteger(record.attempts) && record.attempts > 0
        ? record.attempts
        : (history.length || 1);
      var lastAt = objectValue(record.lastAttempt).timestamp || record.lastPracticedAt ||
        (latest && (latest.at || latest.timestamp)) || '';
      rows.push({
        sceneId: sceneId,
        sceneName: (latest && latest.sceneName) || record.sceneName || sceneId,
        bestScore: scores.length ? Math.max.apply(null, scores.map(Number)) : null,
        latestScore: latestScore,
        attempts: attemptCount,
        lastAt: lastAt,
        answers: answers,
        hasAnswerDetails: answers.length > 0,
      });
    });
    return rows;
  }

  function careRecord(storage) {
    var direct = readJSON(storage, 'fs_care_profile');
    if (direct && direct.domain === 'DECOR') return direct;
    var person = readJSON(storage, 'fs_person_v2');
    var byDomain = person && person.careTests && person.careTests.by_domain;
    return byDomain && objectValue(byDomain.DECOR) || {};
  }

  function summarize(storage, scene, roleId) {
    if (!scene) return null;
    var course = catalog.getCourse(scene.primaryCourseId);
    var courseSummary = course
      ? learning.courseProgressSummary(storage, roleId || scene.roleId, course)
      : { completedEntries: 0, totalEntries: 0, courseCompleted: false, nextEntryId: '' };
    var practices = practiceRows(storage, scene.practice.sceneIds);
    var practice = {
      status: practices.length ? 'recorded' : 'missing',
      rows: practices,
      bestScore: practices.length ? Math.max.apply(null, practices.map(function (row) {
        return row.bestScore == null ? 0 : row.bestScore;
      })) : null,
      lastAt: practices.map(function (row) { return row.lastAt; }).filter(Boolean).sort().pop() || '',
      answerDetails: practices.reduce(function (all, row) { return all.concat(row.answers); }, []),
      hasAnswerDetails: practices.some(function (row) { return row.hasAnswerDetails; }),
    };

    var allExams = readJSON(storage, 'fs_exam_results');
    var decorExams = examStore ? examStore.selectForDomain(allExams, 'DECOR') : allExams;
    var examRecord = scene.exam.dim ? objectValue(decorExams[scene.exam.dim]) : {};
    var exam = {
      status: examRecord.pct != null && isFinite(examRecord.pct)
        ? (scene.exam.mode === 'dim' ? 'general_recorded' : 'recorded')
        : 'missing',
      scope: scene.exam.scope,
      dim: scene.exam.dim,
      label: scene.exam.mode === 'dim' ? '通用' + scene.exam.label : scene.exam.label,
      pct: examRecord.pct != null ? examRecord.pct : null,
      at: examRecord.timestamp || examRecord.lastAt || '',
      sceneKey: examRecord.sceneKey || '',
      note: scene.exam.note,
    };
    var care = careRecord(storage);
    var careScores = objectValue(care.dim_scores || care.scores);
    var careValue = scene.care.dim ? careScores[scene.care.dim] : null;
    if (careValue == null && scene.care.dim) {
      var dimIndex = Number(scene.care.dim.replace('DIM-', ''));
      var authNames = { 1: '品牌获客', 2: '住户画像', 3: '全案设计', 4: '方案呈现', 5: '施工交底', 6: '交付兑现', 7: '数字化工具' };
      careValue = careScores[authNames[dimIndex]];
    }
    var careDone = !!(care && Object.keys(careScores).length);
    care = {
      status: careDone ? 'recorded' : 'missing',
      scope: 'general_care',
      label: scene.care.dim ? scene.care.dim + ' 通用测评' : '家装能力测评',
      pct: careValue != null && isFinite(careValue) ? Number(careValue) : null,
      at: care.timestamp || care.ts || '',
    };

    var missing = [];
    if (!courseSummary.courseCompleted) missing.push('course');
    if (!practices.length) missing.push('practice');
    if (exam.status === 'missing') missing.push('exam');
    if (care.status === 'missing') missing.push('care');

    return {
      key: scene.key,
      roleId: roleId || scene.roleId,
      scene: scene,
      course: Object.assign({ id: course && course.id, title: course && course.title, completed: courseSummary.courseCompleted }, courseSummary),
      practice: practice,
      exam: exam,
      care: care,
      missing: missing,
      nextAction: missing.indexOf('course') >= 0
        ? { label: '继续本场景任务课', href: learning.courseHref(course), kind: 'course' }
        : missing.indexOf('practice') >= 0
          ? { label: '完成一个场景练习', href: practiceHref(scene, roleId), kind: 'practice' }
          : missing.indexOf('care') >= 0
            ? { label: '完成能力测评', href: careHref(scene, roleId), kind: 'care' }
            : missing.indexOf('exam') >= 0
              ? { label: '参加通用维度考核', href: examHref(scene, roleId), kind: 'exam' }
              : { label: '整理本场景学习/交付草稿', href: reportHref(scene, roleId), kind: 'report' },
    };
  }

  function baseParams(scene, roleId) {
    var params = new URLSearchParams({ domain: 'DECOR' });
    if (roleId) params.set('position', catalog.getRole(roleId) ? catalog.getRole(roleId).position : roleId);
    if (roleId) params.set('learnRole', roleId);
    if (scene) params.set('scene', scene.key);
    return params;
  }

  function practiceHref(scene, roleId) {
    var params = baseParams(scene, roleId);
    if (scene.practice.sceneIds.length) params.set('scene', scene.practice.sceneIds[0]);
    else params.set('ai', '1');
    return '/academy/practice/?' + params.toString();
  }

  function aiHref(scene) {
    var params = new URLSearchParams({ domain: 'DECOR', stage: scene.stageId, scene: scene.key });
    return '/ai-advisor/?' + params.toString();
  }

  function examHref(scene, roleId) {
    var params = baseParams(scene, roleId);
    if (scene.exam.dim) params.set('dim', scene.exam.dim);
    return '/academy/exam/?' + params.toString();
  }

  function careHref(scene, roleId) {
    var params = baseParams(scene, roleId);
    if (scene.care.dim) params.set('dim', scene.care.dim);
    return '/care-test/?' + params.toString();
  }

  function profileHref(scene, roleId) {
    return '/academy/profile/?' + baseParams(scene, roleId).toString();
  }

  function reportHref(scene, roleId) {
    var params = new URLSearchParams({ type: scene.reportType || 'generic', fromScene: scene.key });
    if (roleId) params.set('learnRole', roleId);
    return '/reports/?' + params.toString();
  }

  function escapeReportText(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character];
    });
  }

  function buildReportData(storage, scene, roleId, options) {
    var result = summarize(storage, scene, roleId);
    var opts = options || {};
    var lines = [
      '【系统读取的本机训练记录】',
      '场景：' + scene.title + '（' + scene.key + '）',
      '学习岗位：' + ((catalog.getRole(roleId) || {}).name || roleId || '未选择'),
      '任务课：' + (result.course.title || '未配置') + '；课程完成状态：' + (result.course.courseCompleted ? '已完成全部知识条目' : '未完成') +
        '；知识条目 ' + result.course.completedEntries + '/' + result.course.totalEntries + '。',
    ];
    if (result.practice.rows.length) {
      result.practice.rows.forEach(function (row) {
        lines.push('练习：' + row.sceneName + '；最近得分 ' + (row.latestScore == null ? '未记录' : row.latestScore) +
          '；历史最好 ' + (row.bestScore == null ? '未记录' : row.bestScore) + '；尝试 ' + row.attempts + ' 次；最近时间 ' + (formatTime(row.lastAt) || '未记录') + '。');
        if (row.hasAnswerDetails) lines.push('逐题明细：' + row.answers.length + ' 题，正确 ' + row.answers.filter(function (answer) { return answer.correct; }).length + ' 题。');
        else lines.push('逐题明细：旧记录仅保留总分，未保存作答选项。');
      });
    } else {
      lines.push('练习：当前没有该场景的结构化练习完成记录。');
    }
    if (result.exam.status !== 'missing') {
      lines.push('通用考核：' + result.exam.label + '，成绩 ' + result.exam.pct + ' 分（' + (formatTime(result.exam.at) || '时间未记录') +
        '）。这是通用维度成绩，不是本场景专属试卷或实操验收。');
    } else {
      lines.push('通用考核：尚无可用成绩；不得填写为“本场景考核通过”。');
    }
    if (result.care.status !== 'missing') lines.push('能力测评：已有通用家装测评记录；当前场景关联维度参考值 ' + (result.care.pct == null ? '本次未取得该维度数值' : result.care.pct + ' 分') + '。');
    lines.push('');
    lines.push('【以下为人工现场记录区，系统不代为判定】');
    lines.push('请填写实际参与人、检查部位、原始读数、影像编号、发现的问题和客户确认。无现场记录的项目保留“待核验”，不要根据以上训练分数推断工程合格。');

    var actions = [];
    if (result.missing.indexOf('course') >= 0) actions.push('完成任务课剩余知识条目：' + (result.course.nextEntryId || '按课程列表继续') + '。');
    if (result.missing.indexOf('practice') >= 0) actions.push('完成本场景练习或 AI 对练；AI 对练如未结构化结算，不计入练习成绩。');
    if (result.missing.indexOf('exam') >= 0) actions.push('按需参加' + result.exam.label + '通用考核；不要把它当作本场景专属考试。');
    if (result.missing.indexOf('care') >= 0) actions.push('完成通用家装能力测评，复测后回到学习画像查看变化。');
    actions.push('现场待核事项：' + (scene.reportType === 'decor_hidden'
      ? '由责任人核验真实管材、压力/时长/压降、通水、电路或防水记录，并补充影像与签字。'
      : scene.reportType === 'decor_rectification'
        ? '逐项记录问题位置、整改证据、复核数据、责任人和关闭时间；未复核不得关闭。'
        : '由参与方核对图纸版本、点位、材料封样、房屋原状、变更和授权。'));

    return {
      type: scene.reportType || 'generic',
      data: {
        clientName: '',
        city: '',
        storeName: '',
        serviceScene: scene.title + '｜' + scene.key,
        clientNeeds: '由人工补充本项目客户需求与约定；训练记录不能替代合同、图纸或现场需求确认。',
        decorProjectName: '待补充（由人工填写真实项目/房号）',
        facts: lines.join('\n'),
        sources: '【知识依据不等于现场验收证据】\n' + scene.entryIds.map(function (id) { return '/entry/?id=' + encodeURIComponent(id) + ' ' + id; }).join('\n') +
          '\n【学习记录来源】本机 fs_decor_learning_progress、fs_practice_journal_v1（旧 fs_practice_done 合并兜底）/ fs_practice_records、fs_exam_results、fs_care_profile；生成时间 ' +
          (opts.generatedAt || new Date().toISOString()) + '。请逐项核对后再保存。',
        risks: '待核验：真实项目身份与授权、合同/图纸版本、现场原始数据、影像和签字。通用学习成绩不构成工程质量、法律责任或职业资格结论。',
        nextActions: actions.join('\n'),
      },
    };
  }

  return {
    SCENE_RESULT_KEY: SCENE_RESULT_KEY,
    summarize: summarize,
    practiceRows: practiceRows,
    examHref: examHref,
    careHref: careHref,
    practiceHref: practiceHref,
    aiHref: aiHref,
    profileHref: profileHref,
    reportHref: reportHref,
    buildReportData: buildReportData,
    escapeReportText: escapeReportText,
    formatTime: formatTime,
  };
});
