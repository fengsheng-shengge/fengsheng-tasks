/* 家装岗位课程进度与入口。进度键独立于交易课程的 fs_course_progress。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root.DecorCatalog || require('./decor-catalog.js'));
  else root.DecorLearning = factory(root.DecorCatalog);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (catalog) {
  'use strict';

  var STORAGE_KEY = 'fs_decor_learning_progress';

  function readAll(storage) {
    try {
      var value = JSON.parse(storage && storage.getItem(STORAGE_KEY));
      return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    } catch (e) { return {}; }
  }

  function writeAll(storage, value) {
    try { storage.setItem(STORAGE_KEY, JSON.stringify(value)); return true; }
    catch (e) { return false; }
  }

  function courseProgress(storage, roleId, course) {
    if (!course) return [];
    var all = readAll(storage);
    var byCourse = all[roleId] && typeof all[roleId] === 'object' ? all[roleId] : {};
    var saved = byCourse[course.id];
    if (!Array.isArray(saved)) return [];
    return course.entryIds.filter(function (id) {
      return saved.indexOf(id) >= 0;
    });
  }

  function courseProgressSummary(storage, roleId, course) {
    var done = courseProgress(storage, roleId, course);
    var total = course ? course.entryIds.length : 0;
    return {
      completedEntries: done.length,
      totalEntries: total,
      courseCompleted: total > 0 && done.length === total,
      nextEntryId: course && course.entryIds.find(function (id) { return done.indexOf(id) < 0; }) || '',
    };
  }

  function markEntryDone(storage, roleId, courseId, entryId) {
    var course = catalog.getCourse(courseId);
    if (!course || course.roleId !== roleId || course.entryIds.indexOf(entryId) < 0) return null;
    var all = readAll(storage);
    if (!all[roleId] || typeof all[roleId] !== 'object' || Array.isArray(all[roleId])) all[roleId] = {};
    var current = Array.isArray(all[roleId][courseId]) ? all[roleId][courseId] : [];
    if (current.indexOf(entryId) < 0) current.push(entryId);
    all[roleId][courseId] = current;
    writeAll(storage, all);
    return courseProgressSummary(storage, roleId, course);
  }

  function courseHref(course) {
    if (!course) return '/academy/core-courses/?domain=DECOR';
    return '/academy/core-courses/learn/?domain=DECOR&learnRole=' + encodeURIComponent(course.roleId) +
      '&position=' + encodeURIComponent(catalog.getRole(course.roleId).position) +
      '&course=' + encodeURIComponent(course.id);
  }

  function resolveWorkbenchCourse(workbenchRole, stageId, selectedTrade) {
    var stageMap = catalog.WORKBENCH_LEARN_MAP[workbenchRole];
    if (!stageMap) return { courseId: '', chooseRole: false };
    var mapped = stageMap[stageId];
    if (mapped && typeof mapped === 'object' && mapped.chooseRole) {
      if (selectedTrade && catalog.getRole(selectedTrade) && selectedTrade !== 'DESIGNER' && selectedTrade !== 'PM_DECOR' && selectedTrade !== 'FOREMAN' && selectedTrade !== 'QA_INSPECTOR') {
        var tradeCourse = catalog.coursesForRole(selectedTrade)[0];
        return { courseId: tradeCourse ? tradeCourse.id : '', chooseRole: !tradeCourse, roleId: selectedTrade };
      }
      return { courseId: '', chooseRole: true };
    }
    if (workbenchRole === 'TRADES' && stageId === 't2' && selectedTrade === 'WATERPROOF') {
      return { courseId: 'decor-waterproof-application', chooseRole: false, roleId: 'WATERPROOF' };
    }
    return { courseId: typeof mapped === 'string' ? mapped : '', chooseRole: false };
  }

  function roleProgress(storage, roleId) {
    var courses = catalog.coursesForRole(roleId);
    var completedCourses = 0;
    var completedEntries = 0;
    var totalEntries = 0;
    courses.forEach(function (course) {
      var summary = courseProgressSummary(storage, roleId, course);
      if (summary.courseCompleted) completedCourses += 1;
      completedEntries += summary.completedEntries;
      totalEntries += summary.totalEntries;
    });
    return {
      courses: courses.length,
      completedCourses: completedCourses,
      completedEntries: completedEntries,
      totalEntries: totalEntries,
    };
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    readAll: readAll,
    courseProgress: courseProgress,
    courseProgressSummary: courseProgressSummary,
    markEntryDone: markEntryDone,
    courseHref: courseHref,
    resolveWorkbenchCourse: resolveWorkbenchCourse,
    roleProgress: roleProgress,
  };
});
