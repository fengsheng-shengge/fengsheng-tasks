/* 家装课程中心：岗位任务路径。交易课程视图由原模块保留。 */
(function () {
  'use strict';
  var catalog = window.DecorCatalog;
  var learning = window.DecorLearning;
  if (!catalog || !learning) return;

  var params = new URLSearchParams(location.search);
  var enabled = (params.get('domain') || '').toUpperCase() === 'DECOR';
  var readyResolve;
  window.__decorCourseReady = new Promise(function (resolve) { readyResolve = resolve; });

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function init() {
    if (!enabled) { readyResolve(false); return; }
    var grid = document.getElementById('course-grid');
    var roleBox = document.getElementById('course-position-buttons');
    var hint = document.getElementById('course-position-hint');
    var note = document.getElementById('course-source-note');
    var pgSub = document.querySelector('.pg-sub');
    var focusBtn = document.getElementById('course-focus-btn');
    var ext = document.querySelector('.ext-section');
    if (!grid || !roleBox) { readyResolve(false); return; }
    if (focusBtn) focusBtn.style.display = 'none';
    if (ext) ext.style.display = 'none';
    if (pgSub) pgSub.textContent = '按真实岗位和工作任务学习 · 每门课由家装知识词条组成 · 完成状态只保存在当前浏览器';
    note.classList.add('generic');
    note.textContent = '课程内容来自知识底座的家装条目。岗位路径不等于岗位权威能力权重；本期未为九个学习身份分别建设专属题库，练习与通用考核不会冒充本课程专属考核。';

    var requested = params.get('learnRole') || '';
    if (!catalog.getRole(requested)) {
      var byPosition = catalog.DECOR_ROLES.find(function (role) { return role.position === params.get('position'); });
      requested = byPosition ? byPosition.id : 'DESIGNER';
    }
    var selected = requested;
    var entries = [];

    function renderRoles() {
      roleBox.innerHTML = catalog.DECOR_ROLES.map(function (role) {
        var active = role.id === selected;
        return '<button type="button" class="role-chip' + (active ? ' active' : '') + '" data-decor-role="' + role.id + '" aria-pressed="' + active + '">' + esc(role.name) + '</button>';
      }).join('');
      roleBox.querySelectorAll('[data-decor-role]').forEach(function (button) {
        button.addEventListener('click', function () {
          selected = button.getAttribute('data-decor-role');
          var url = new URL(location.href);
          url.searchParams.set('learnRole', selected);
          url.searchParams.delete('course');
          history.replaceState({}, '', url.pathname + url.search);
          render();
        });
      });
    }

    function render() {
      var role = catalog.getRole(selected);
      var courses = catalog.coursesForRole(selected);
      var total = learning.roleProgress(localStorage, selected);
      hint.innerHTML = '<b>' + esc(role.name) + '</b>｜' + esc(role.description) +
        '<br>本路径 ' + courses.length + ' 门任务课 · 已完成 ' + total.completedCourses + ' 门、' + total.completedEntries + '/' + total.totalEntries + ' 节。';
      var cards = courses.map(function (course) {
        var progress = learning.courseProgressSummary(localStorage, selected, course);
        var pct = progress.totalEntries ? Math.round(progress.completedEntries / progress.totalEntries * 100) : 0;
        var status = progress.courseCompleted ? '✓ 已学完' : (progress.completedEntries ? '已学 ' + progress.completedEntries + '/' + progress.totalEntries + ' 节' : progress.totalEntries + ' 节课件');
        return '<a class="card decor-course-card" data-course-id="' + esc(course.id) + '" href="' + esc(learning.courseHref(course)) + '">' +
          '<span class="c-dim">' + esc(course.stageName) + '</span>' +
          '<div class="c-name">' + esc(course.title) + '</div>' +
          '<div class="c-desc">' + esc(course.summary) + '</div>' +
          '<div class="c-meta"><span>' + status + '</span><span>' + pct + '%</span></div>' +
          '<div class="c-cta">' + (progress.nextEntryId ? '继续学习 →' : '复习课程 →') + '</div>' +
        '</a>';
      }).join('');
      grid.innerHTML = '<div class="card-grid-label">🛠 ' + esc(role.name) + ' · 岗位任务路径（' + courses.length + ' 门）</div>' +
        '<div id="decor-course-grid" style="display:contents">' + cards + '</div>';
      renderRoles();
      if (window.AcademyContext) {
        var position = role.position;
        window.AcademyContext.syncLinks(document, { domain: 'DECOR', position: position });
      }
    }

    fetch('/data/domains/家装服务.json')
      .then(function (response) { if (!response.ok) throw new Error('HTTP ' + response.status); return response.json(); })
      .then(function (data) {
        entries = data;
        render();
        readyResolve(true);
      })
      .catch(function () {
        grid.innerHTML = '<div class="empty"><div class="emoji">📚</div>家装课件加载失败，请稍后刷新重试。<div class="hint">不会用交易课程冒充家装内容。</div></div>';
        readyResolve(false);
      });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
