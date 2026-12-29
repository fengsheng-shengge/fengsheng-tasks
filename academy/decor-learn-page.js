/* 家装任务课详情：直接展示知识底座词条，不回退到交易课程章节。 */
(function () {
  'use strict';
  var catalog = window.DecorCatalog;
  var learning = window.DecorLearning;
  if (!catalog || !learning) return;

  var readyResolve;
  window.__decorLearnReady = new Promise(function (resolve) { readyResolve = resolve; });
  var entriesById = {};
  var activeCourse = null;

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function params() { return new URLSearchParams(location.search); }

  function contextQuery(extra) {
    var p = params();
    var q = new URLSearchParams();
    q.set('domain', 'DECOR');
    q.set('learnRole', activeCourse ? activeCourse.roleId : (p.get('learnRole') || 'DESIGNER'));
    if (extra) Object.keys(extra).forEach(function (key) {
      if (extra[key]) q.set(key, extra[key]);
    });
    return '?' + q.toString();
  }

  function renderMissing(message) {
    var root = document.getElementById('course-root');
    root.innerHTML = '<div class="back-bar"><a href="/academy/core-courses/?domain=DECOR">← 返回家装岗位课程</a></div>' +
      '<div class="no-course">' + esc(message || '课程不存在') + ' · <a href="/academy/core-courses/?domain=DECOR">选择岗位任务课 →</a></div>';
    readyResolve(false);
  }

  function render() {
    var p = params();
    var courseId = p.get('course') || '';
    var course = catalog.getCourse(courseId);
    if (!course) { renderMissing('未找到这门家装任务课'); return; }
    activeCourse = course;
    var role = catalog.getRole(course.roleId);
    var root = document.getElementById('course-root');
    var summary = learning.courseProgressSummary(localStorage, course.roleId, course);
    var pct = Math.round(summary.completedEntries / summary.totalEntries * 100);
    var listHref = '/academy/core-courses/?domain=DECOR&learnRole=' + encodeURIComponent(course.roleId);

    var html = '<div class="back-bar"><a href="' + esc(listHref) + '">← 返回' + esc(role.name) + '课程</a></div>' +
      '<div class="course-hdr">' +
        '<span class="ch-badge">' + esc(course.stageName) + '</span>' +
        '<h1>' + esc(course.title) + '</h1>' +
        '<div class="ch-sub">' + esc(course.summary) + '</div>' +
        '<div class="ch-meta"><span>🛠 ' + esc(role.name) + ' · 岗位任务课</span><span>📚 ' + summary.totalEntries + ' 节真实知识条目</span><span>✅ 已完成 ' + summary.completedEntries + '/' + summary.totalEntries + '</span></div>' +
      '</div>' +
      '<div class="progress-box">' +
        '<div class="progress-bar"><div class="progress-fill" style="width:' + pct + '%"></div></div>' +
        '<div class="progress-label">课程进度 · <span>' + pct + '%</span></div>' +
        '<p style="font-size:12px;color:#666;margin-top:10px">完成状态按“岗位 + 课程 + 知识条目”保存在本机。规范、政策和案例的适用范围请回到词条原文核对。</p>' +
        '<div style="margin-top:12px;display:flex;gap:10px;flex-wrap:wrap">' +
          '<a href="/academy/practice/?domain=DECOR&position=' + encodeURIComponent(role.position) + '" class="ch-body-btn secondary">🎭 浏览家装通用练习</a>' +
          '<a href="/academy/exam/?domain=DECOR&position=' + encodeURIComponent(role.position) + '" class="ch-body-btn secondary">📝 通用考核（非本课程专属试卷）</a>' +
          '<a href="/academy/profile/?domain=DECOR&position=' + encodeURIComponent(role.position) + '" class="ch-body-btn secondary">📊 查看能力画像</a>' +
        '</div>' +
      '</div>' +
      '<div class="chapter-list decor-entry-list">';

    course.entryIds.forEach(function (entryId, index) {
      var entry = entriesById[entryId];
      if (!entry) return;
      var done = learning.courseProgress(localStorage, course.roleId, course).indexOf(entryId) >= 0;
      var title = entry.name || entry.title || entryId;
      var body = entry.oneLineAnswer || entry.summary || entry.detail || '暂无摘要，请打开词条原文。';
      var detail = entry.detail && entry.detail !== body ? entry.detail : '';
      html += '<section class="chapter decor-entry' + (done ? ' done chapter-open' : ' chapter-open') + '" data-entry-id="' + esc(entryId) + '">' +
        '<div class="chapter-top"><span class="ch-top-num">' + String(index + 1).padStart(2, '0') + '</span>' +
          '<span class="ch-top-title">' + esc(title) + '</span><span class="ch-top-tag std"> ' + esc(entry.entryType || '知识') + '</span>' +
          '<span class="ch-top-done">✓</span></div>' +
        '<div class="chapter-body"><div class="ch-body-summary">' + esc(body) + '</div>' +
          (detail ? '<div class="ch-body-points"><strong>📖 词条说明：</strong><p style="white-space:pre-line">' + esc(detail) + '</p></div>' : '') +
          '<div class="course-source-note' + (entry.authority === 'official' ? '' : ' generic') + '">来源：' + esc(entry.source_note || entry.source || '知识底座') +
            (entry.authority ? '｜证据类型：' + esc(entry.authority) : '') + '</div>' +
          '<div class="ch-body-actions">' +
            '<button type="button" class="ch-body-btn primary" data-decor-entry-done="' + esc(entryId) + '">' + (done ? '✓ 标记未完成' : '标记本节完成') + '</button>' +
            '<a class="ch-body-btn secondary" href="/entry/?id=' + encodeURIComponent(entryId) + '" target="_blank" rel="noopener">查看词条原文与证据 →</a>' +
          '</div>' +
        '</div>' +
      '</section>';
    });
    html += '</div>';

    var index = catalog.DECOR_COURSES.findIndex(function (item) { return item.id === course.id; });
    var next = catalog.DECOR_COURSES.slice(index + 1).find(function (item) { return item.roleId === course.roleId; });
    if (next) {
      html += '<div class="progress-box" style="margin-top:18px"><strong>下一门任务：</strong>' + esc(next.title) +
        '<div style="margin-top:10px"><a class="ch-body-btn primary" href="' + esc(learning.courseHref(next)) + '">继续下一门 →</a></div></div>';
    }
    root.innerHTML = html;
    document.title = course.title + ' · ' + role.name + ' | 风声学习成长';

    root.querySelectorAll('[data-decor-entry-done]').forEach(function (button) {
      button.addEventListener('click', function (event) {
        event.stopPropagation();
        var entryId = button.getAttribute('data-decor-entry-done');
        var doneIds = learning.courseProgress(localStorage, course.roleId, course);
        if (doneIds.indexOf(entryId) >= 0) {
          var all = learning.readAll(localStorage);
          all[course.roleId][course.id] = doneIds.filter(function (id) { return id !== entryId; });
          try { localStorage.setItem(learning.STORAGE_KEY, JSON.stringify(all)); } catch (e) {}
        } else {
          learning.markEntryDone(localStorage, course.roleId, course.id, entryId);
        }
        render();
      });
    });
    if (window.AcademyContext) {
      window.AcademyContext.syncLinks(document, { domain: 'DECOR', position: role.position });
    }
    readyResolve(true);
  }

  window.__renderDecorLearn = function () {
    var course = catalog.getCourse(params().get('course') || '');
    if (!course) { renderMissing(); return; }
    if (Object.keys(entriesById).length) { render(); return; }
    fetch('/data/domains/家装服务.json')
      .then(function (response) { if (!response.ok) throw new Error('HTTP ' + response.status); return response.json(); })
      .then(function (data) {
        data.forEach(function (entry) { entriesById[entry.id] = entry; });
        render();
      })
      .catch(function () { renderMissing('家装课件加载失败，请刷新重试'); });
  };
})();
