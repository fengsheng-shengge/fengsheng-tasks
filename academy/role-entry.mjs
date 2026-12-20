import {
  resolvePositionId,
  buildAcademyHref,
  readPositionStorage,
} from '/academy/role-learning.mjs';
import {
  buildRolePaths, buildNextLearningAction, courseIdForDim,
  isSharedDimensionDomain, buildSharedDomainCards, buildSharedDomainNextAction,
} from '/academy/role-paths.mjs';
import {
  getPosition, positionDimensionCards, legacyPositionCode, legacyDecorLearnRoleCode,
} from '/academy/dimension-model.mjs';

(function initAcademyRoleEntry() {
  const root = document.getElementById('academy-next-action');
  const buttons = document.getElementById('academy-role-buttons');
  const nameEl = document.getElementById('academy-role-name');
  const hint = document.getElementById('academy-role-hint');
  const topsEl = document.getElementById('academy-role-tops');
  const actions = document.getElementById('academy-role-actions');
  const coverage = document.getElementById('academy-role-coverage');
  const allCourses = document.getElementById('academy-role-course-link');
  const nextTitle = document.getElementById('next-action-title');
  const nextDescription = document.getElementById('academy-next-description');
  const nextCta = document.getElementById('academy-next-cta');
  const nextKicker = document.getElementById('academy-next-kicker');
  const recommendationGrid = document.getElementById('academy-recommendation-grid');
  if (!root || !buttons || !nameEl || !hint || !topsEl || !actions || !coverage || !nextTitle || !nextDescription || !nextCta || !recommendationGrid) return;

  const params = new URLSearchParams(location.search);
  // 旧裸深链（无 domain）且 role/position 是家装专属码（PROJ / QA / FOREMAN / QA_INSPECTOR，
  // 含大小写与别名归一后的结果）时推断家装域；其余 role 保持原默认 TRANSACTION（?role=BROKER 等不变）。
  const DECOR_LEGACY_ROLE_CODES = ['PROJ', 'FOREMAN', 'QA', 'QA_INSPECTOR'];
  const explicitDomain = params.get('domain') || '';
  const legacyRoleCode = String(params.get('role') || params.get('position') || '').trim().toUpperCase();
  const legacyDecorDomain = !explicitDomain && DECOR_LEGACY_ROLE_CODES.includes(legacyRoleCode);
  let domain = explicitDomain || (legacyDecorDomain ? 'DECOR' : 'TRANSACTION');
  let positions = [];
  let positionMap = {};
  let selected = '';
  let currentLearnRole = '';
  // v1.4.2 岗位与维度名（共享域下一步的「岗位重点维度」文案只从这里取）。
  let academyDataset = null;

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
  }

  function track(name, data) {
    try { if (typeof window.fsTrack === 'function') window.fsTrack(name, data || {}); } catch (e) {}
  }

  function persistUrl() {
    try {
      const url = new URL(location.href);
      url.searchParams.set('domain', domain);
      if (selected) url.searchParams.set('position', selected);
      else url.searchParams.delete('position');
      url.searchParams.delete('role');
      if (domain === 'DECOR') {
        const learnRole = currentLearnRole || params.get('learnRole');
        if (learnRole) url.searchParams.set('learnRole', learnRole);
      } else {
        url.searchParams.delete('learnRole');
      }
      params.set('position', selected);
      if (domain === 'DECOR' && currentLearnRole) params.set('learnRole', currentLearnRole);
      history.replaceState({}, '', url.toString());
    } catch (e) { /* 静态预览或受限环境不影响使用 */ }
  }

  function renderButtons() {
    if (domain === 'DECOR' && window.DecorCatalog) {
      buttons.innerHTML = window.DecorCatalog.DECOR_ROLES.map((role) =>
        '<button type="button" class="role-chip' + (role.id === currentLearnRole ? ' active' : '') + '" aria-pressed="' + (role.id === currentLearnRole) + '" data-decor-learn-role="' + role.id + '">' + esc(role.name) + '</button>'
      ).join('');
      buttons.querySelectorAll('[data-decor-learn-role]').forEach((btn) => {
        btn.addEventListener('click', () => selectDecorLearnRole(btn.getAttribute('data-decor-learn-role')));
      });
      return;
    }
    buttons.innerHTML = positions.map((p) => {
      const pid = esc(p.position_id);
      return '<button type="button" class="role-chip' + (pid === selected ? ' active' : '') + '" aria-pressed="' + (pid === selected) + '" data-academy-position="' + pid + '">' + esc(p.position_name) + '</button>';
    }).join('');
    buttons.querySelectorAll('[data-academy-position]').forEach((btn) => {
      btn.addEventListener('click', () => selectPosition(btn.getAttribute('data-academy-position')));
    });
  }

  function learningState(p) {
    const records = window.LearningRecords;
    const summary = records ? records.academySummary(
      localStorage,
      domain,
      window.ExamResultsStore ? window.ExamResultsStore.selectForDomain : null,
    ) : { courses: { byDim: {} }, practice: { count: 0 }, examDims: [], hardExamDims: [] };
    let care = null;
    try { care = JSON.parse(localStorage.getItem('fs_care_profile') || 'null'); } catch (e) {}
    if (window.ExamResultsStore) care = window.ExamResultsStore.careForDomain(care, domain);
    else if (care && care.domain && care.domain !== domain) care = null;
    const hardScores = {};
    const examResults = window.ExamResultsStore
      ? window.ExamResultsStore.selectForDomain(records ? records.readJSON(localStorage, 'fs_exam_results', {}) : {}, domain)
      : {};
    (p ? p.dimensions : []).forEach((dim) => {
      const exam = examResults[dim.dim];
      if (exam && exam.pct != null) hardScores[dim.dim] = exam.pct;
      if (care && care.dim_scores && dim.name && care.dim_scores[dim.name] != null) {
        hardScores[dim.dim] = Math.max(hardScores[dim.dim] == null ? -1 : hardScores[dim.dim], care.dim_scores[dim.name]);
      }
    });
    return { summary, care, hardScores, examResults };
  }

  function hrefWithDim(path, dim) {
    return path + (dim ? `${path.includes('?') ? '&' : '?'}dim=${encodeURIComponent(dim)}` : '');
  }

  function renderRecommendations(p, state) {
    const topDims = p ? p.dimensions.slice(0, 3) : [];
    const focusDim = topDims[0] && topDims[0].dim;
    const course = focusDim && state.summary.courses.byDim[focusDim];
    const exam = focusDim && state.examResults[focusDim];
    const courseId = courseIdForDim(focusDim);
    const courseHref = hrefWithDim(buildAcademyHref(
      courseId ? `/academy/core-courses/learn/?id=${courseId}` : '/academy/core-courses/',
      domain,
      selected,
    ), focusDim);
    const practiceHref = hrefWithDim(p ? p.practiceHref : buildAcademyHref('/academy/practice/', domain, selected), focusDim);
    const examHref = hrefWithDim(p ? p.examHref : buildAcademyHref('/academy/exam/', domain, selected), focusDim);
    const cards = [
      {
        kind: 'course', mark: '学', english: 'COURSE', tag: '岗位重点课',
        title: focusDim ? `${topDims[0].name} · 先学核心方法` : '按岗位维度学重点',
        description: course
          ? (course.completed ? '该维度章节已完成，可复习或继续提升其他维度。' : `已完成 ${course.chaptersDone}/${course.totalChapters} 章，从下一章继续。`)
          : (window.FS_ACADEMY_COUNTS
            ? window.FS_ACADEMY_COUNTS.core_courses + ' 门通用核心课、' + window.FS_ACADEMY_COUNTS.core_chapters + ' 章；岗位做法条数用于排序，不代表岗位专属课程。'
            : '通用核心课按岗位做法条数排序，不代表岗位专属课程。'),
        meta: course ? `${course.chaptersDone}/${course.totalChapters} 章已完成` : '章节进度保存在本机',
        href: course && !course.completed && course.chaptersDone > 0 ? courseHref + '&chapter=' + course.chaptersDone : courseHref,
        cta: course && !course.completed && course.chaptersDone > 0 ? '继续学习' : '去学习',
      },
      {
        kind: 'practice', mark: '练', english: 'PRACTICE', tag: '同维度场景',
        title: focusDim ? `练习「${topDims[0].name}」真实场景` : '在真实服务场景中练判断',
        description: '完成选择、获得反馈并复盘；重玩会增加完成次数，但不会虚增场景覆盖数。',
        meta: `当前领域已练 ${state.summary.practice.count} 个场景`,
        href: practiceHref, cta: '去练习',
      },
      {
        kind: 'exam', mark: '考', english: 'EXAM', tag: '单维检验 / 岗位综合卷',
        title: focusDim ? `检验「${topDims[0].name}」` : '用考核检验学习成果',
        description: exam && exam.pct != null ? `当前维度最佳/最近记录 ${exam.pct} 分；可重考刷新。` : '按岗位维度抽题，真实成绩回写当前领域画像。',
        meta: `本域已有 ${state.summary.hardExamCount || 0}/7 个硬技能维度成绩`,
        href: examHref, cta: exam && exam.pct != null ? '再次考核' : '去考核',
      },
    ];
    recommendationGrid.innerHTML = cards.map((card) =>
      '<a class="learning-card" data-learning-kind="' + card.kind + '" href="' + esc(card.href) + '">' +
        '<div class="learning-card-cover ' + card.kind + '"><span>' + card.mark + '</span><small>' + card.english + '</small></div>' +
        '<div class="learning-card-body"><span class="learning-card-tag">' + esc(card.tag) + '</span>' +
        '<h4>' + esc(card.title) + '</h4><p>' + esc(card.description) + '</p>' +
        '<div class="learning-card-meta"><span>' + esc(card.meta) + '</span><span>' + esc(card.cta) + ' ›</span></div></div>' +
      '</a>'
    ).join('');
  }

  function renderDecorLearningPath(p) {
    const catalog = window.DecorCatalog;
    const learning = window.DecorLearning;
    if (domain !== 'DECOR' || !catalog || !learning) return false;
    let roleId = currentLearnRole || params.get('learnRole') || '';
    if (!catalog.getRole(roleId)) {
      let storedRole = '';
      try { storedRole = localStorage.getItem('fs_decor_learn_role') || ''; } catch (e) {}
      if (catalog.getRole(storedRole)) roleId = storedRole;
    }
    if (!catalog.getRole(roleId)) {
      const byPosition = catalog.DECOR_ROLES.find((role) => role.position === selected);
      roleId = byPosition ? byPosition.id : 'DESIGNER';
    }
    currentLearnRole = roleId;
    const role = catalog.getRole(roleId);
    // 家装五岗位均已进权威表；目录 roleId 与 position 一一对应，权重类逻辑照常读取权威权重。
    if (role.position) selected = role.position;
    const courses = catalog.coursesForRole(roleId);
    const nextCourse = courses.find((course) => !learning.courseProgressSummary(localStorage, roleId, course).courseCompleted) || courses[0];
    const progress = learning.roleProgress(localStorage, roleId);
    const nextHref = learning.courseHref(nextCourse);

    nextKicker.textContent = '我的下一步 · ' + role.name;
    nextTitle.textContent = nextCourse.title;
    nextDescription.textContent = nextCourse.summary;
    nextCta.textContent = progress.completedEntries > 0 ? '继续任务课 →' : '开始任务课 →';
    nextCta.setAttribute('href', nextHref);

    recommendationGrid.innerHTML = [
      { kind: 'course', mark: '学', english: 'COURSE', tag: '本岗位任务课', title: nextCourse.title, description: nextCourse.summary, meta: `已完成 ${progress.completedEntries}/${progress.totalEntries} 节`, href: nextHref, cta: '继续学习' },
      { kind: 'practice', mark: '练', english: 'PRACTICE', tag: '家装通用练习', title: '在真实家装场景中练判断', description: '练习场景按现有内容提供，不等同于本任务课的专属练习。', meta: `当前领域已练 ${stateCount()} 个场景`, href: buildAcademyHref('/academy/practice/', domain, selected), cta: '去练习' },
      { kind: 'exam', mark: '考', english: 'EXAM', tag: '通用家装考核', title: '检验七维通用能力', description: '使用现有家装题库和岗位维度；本任务课暂无一一对应的专属试卷。', meta: '课程学习不会自动视为考试通过', href: buildAcademyHref('/academy/exam/', domain, selected), cta: '去考核' },
    ].map((card) =>
      '<a class="learning-card" data-learning-kind="' + card.kind + '" href="' + esc(card.href) + '">' +
        '<div class="learning-card-cover ' + card.kind + '"><span>' + card.mark + '</span><small>' + card.english + '</small></div>' +
        '<div class="learning-card-body"><span class="learning-card-tag">' + esc(card.tag) + '</span>' +
        '<h4>' + esc(card.title) + '</h4><p>' + esc(card.description) + '</p>' +
        '<div class="learning-card-meta"><span>' + esc(card.meta) + '</span><span>' + esc(card.cta) + ' ›</span></div></div>' +
      '</a>'
    ).join('');

    function stateCount() {
      try {
        const done = JSON.parse(localStorage.getItem('fs_practice_done') || '{}');
        return Object.keys(done).filter((id) => done[id] && done[id].domain === 'DECOR').length;
      } catch (e) { return 0; }
    }

    if (allCourses) allCourses.setAttribute('href', '/academy/core-courses/?domain=DECOR&learnRole=' + encodeURIComponent(roleId));
    nameEl.textContent = role.name;
    hint.textContent = '这里是岗位任务学习路径；下方维度仅用于原有测评、考核与匹配，不代表九类学习身份已有各自权威维度。';
    topsEl.innerHTML = '';
    coverage.textContent = `本路径 ${courses.length} 门任务课，引用真实家装知识条目；未建专属题库的课程不生成“课程已通过”承诺。`;
    actions.innerHTML = '<a href="' + esc(nextHref) + '" class="tc-go" style="text-decoration:none">继续任务课 →</a>' +
      '<a href="/academy/core-courses/?domain=DECOR&learnRole=' + encodeURIComponent(roleId) + '" class="tc-go secondary" style="text-decoration:none">查看全部任务课 →</a>';
    persistUrl();
    return true;
  }

  function cardMarkup(card) {
    return '<a class="learning-card" data-learning-kind="' + card.kind + '" href="' + esc(card.href) + '">' +
      '<div class="learning-card-cover ' + card.kind + '"><span>' + card.mark + '</span><small>' + card.english + '</small></div>' +
      '<div class="learning-card-body"><span class="learning-card-tag">' + esc(card.tag) + '</span>' +
      '<h4>' + esc(card.title) + '</h4><p>' + esc(card.description) + '</p>' +
      '<div class="learning-card-meta"><span>' + esc(card.meta) + '</span><span>' + esc(card.cta) + ' ›</span></div></div>' +
    '</a>';
  }

  function currentLearnRoleId() {
    return currentLearnRole || params.get('learnRole') || '';
  }

  // v1.4.2 岗位重点维度 = 该岗位已收录做法条数最多的维度；共享域只借它做「起点」文案。
  function sharedFocusDimName(p) {
    if (!academyDataset || !p) return '';
    const code = legacyDecorLearnRoleCode(currentLearnRoleId())
      || legacyPositionCode(domain, p.position_id);
    const position = code ? getPosition(academyDataset, domain, code) : null;
    if (!position) return '';
    const cards = positionDimensionCards(academyDataset, position);
    return cards.length ? cards[0].name : '';
  }

  // DECOR / AFTER / SPECIAL 显式走域级共享：卡片与下一步都不出现 DIM 编码或旧七维名。
  function renderSharedDomainPlan(p, state) {
    const learnRole = currentLearnRoleId();
    const action = buildSharedDomainNextAction({
      domain, role: p, summary: state.summary, focusDimName: sharedFocusDimName(p), learnRole,
    });
    nextKicker.textContent = p ? `我的下一步 · ${p.position_name}` : '我的下一步';
    nextTitle.textContent = action.title;
    nextDescription.textContent = action.description;
    nextCta.textContent = action.cta + ' →';
    nextCta.setAttribute('href', action.href);
    recommendationGrid.innerHTML = buildSharedDomainCards({
      domain,
      positionId: p ? p.position_id : selected,
      learnRole,
      practiceCount: state.summary.practice.count,
    }).map(cardMarkup).join('');
  }

  function renderNextAction(p, state) {
    if (renderDecorLearningPath(p)) return;
    if (isSharedDimensionDomain(domain)) {
      renderSharedDomainPlan(p, state);
      return;
    }
    const action = buildNextLearningAction({ domain, role: p, summary: state.summary, care: state.care, hardScores: state.hardScores });
    nextKicker.textContent = p ? `我的下一步 · ${p.position_name}` : '我的下一步';
    nextTitle.textContent = action.title;
    nextDescription.textContent = action.description;
    nextCta.textContent = action.cta + ' →';
    nextCta.setAttribute('href', action.href);
    renderRecommendations(p, state);
  }

  function render() {
    const p = selected ? positionMap[selected] : null;
    const state = learningState(p);
    root.style.display = 'block';
    const decorPathReady = domain === 'DECOR' && renderDecorLearningPath(p);
    renderButtons();
    if (decorPathReady) {
      if (allCourses) allCourses.setAttribute('href', '/academy/core-courses/?domain=DECOR&learnRole=' + encodeURIComponent(currentLearnRole));
      if (window.AcademyContext) window.AcademyContext.syncLinks(document, { domain, position: selected });
      return;
    }
    renderNextAction(p, state);
    if (allCourses) {
      const allHref = buildAcademyHref('/academy/core-courses/', domain, selected);
      const learnRole = domain === 'DECOR' ? currentLearnRoleId() : '';
      allCourses.setAttribute('href', learnRole ? allHref + '&learnRole=' + encodeURIComponent(learnRole) : allHref);
    }
    ['learn', 'practice', 'exam'].forEach((kind) => {
      const card = document.getElementById('mode-' + kind);
      if (card) card.setAttribute('href', buildAcademyHref('/academy/' + (kind === 'learn' ? 'core-courses' : kind) + '/', domain, selected));
    });
    if (!p) {
      nameEl.textContent = '未选择';
      hint.textContent = '选择你的服务岗位，按岗位维度优先学重点、练对应场景、考岗位综合卷。';
      topsEl.innerHTML = '';
      coverage.textContent = '';
      actions.innerHTML = '<a href="' + esc(buildAcademyHref('/care-test/', domain, '')) + '" class="tc-go" style="text-decoration:none">先做岗位测评 →</a>';
      renderNextAction(null, state);
      return;
    }

    nameEl.textContent = p.position_name;
    hint.textContent = '以下为该岗位的 3 个能力维度；学习建议不是正式职级或人社定级条件。';
    topsEl.innerHTML = p.dimensions.slice(0, 3).map((dim) => {
      const weight = Math.round(dim.weight * 100);
      return '<div class="role-dim">' +
        '<div class="role-dim-name">' + esc(dim.name) + '</div>' +
        '<div class="role-dim-track" aria-hidden="true"><div class="role-dim-bar" style="width:' + weight + '%"></div></div>' +
        '<div class="role-dim-weight">优先学习</div></div>';
    }).join('');

    coverage.textContent = p.hasLocalExamBank && p.hasLocalPractice
      ? '课程与场景为本领域共享内容，按岗位做法条数推荐；不将通用内容标记为岗位专属。'
      : '本页尚未接入当前领域的专属课程、场景和题库；学练考暂用通用交易内容，并按本岗位维度组织，非岗位专属。';

    const links = [
      { label: '学 · 岗位重点课', href: p.courseHref, primary: true },
      { label: '练 · 推荐场景', href: p.practiceHref, primary: false },
      { label: '考 · 岗位综合卷', href: p.examHref, primary: false },
      { label: '评 · 能力画像', href: buildAcademyHref('/academy/profile/', domain, selected), primary: false },
    ];
    actions.innerHTML = links.map((link) => (
      '<a href="' + esc(link.href) + '" class="tc-go' + (link.primary ? '' : ' secondary') + '" style="text-decoration:none">' + esc(link.label) + ' →</a>'
    )).join('');
    if (window.AcademyContext) {
      window.AcademyContext.syncLinks(document, { domain, position: selected });
    }
  }

  function selectDecorLearnRole(roleId) {
    const role = window.DecorCatalog && window.DecorCatalog.getRole(roleId);
    if (!role) return;
    currentLearnRole = roleId;
    selected = positionMap[role.position] ? role.position : selected;
    params.set('learnRole', roleId);
    try { localStorage.setItem('fs_decor_learn_role', roleId); } catch (e) {}
    persistUrl();
    render();
  }

  function selectPosition(pid) {
    if (!positionMap[pid]) return;
    selected = pid;
    try { localStorage.setItem('fs_care_position_' + domain, selected); } catch (e) {}
    persistUrl();
    render();
    track('academy_role_entry_select', { domain, position: selected });
  }

  Promise.all([
    fetch('/data/v3/dimensions_multi.json').then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }),
    // 共享域的岗位重点维度名以 v1.4.2 为唯一来源；读取失败时降级为不带维度名的文案。
    fetch('/data/academy-v1.4.2.json', { cache: 'no-cache' })
      .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .catch(() => null),
  ])
    .then(([dm, academy]) => {
      academyDataset = academy && Array.isArray(academy.dimensionSets) ? academy : null;
      const allPaths = buildRolePaths(dm);
      if (!allPaths.some((p) => p.domain === domain)) domain = 'TRANSACTION';
      positions = allPaths.filter((p) => p.domain === domain);
      positionMap = Object.fromEntries(positions.map((p) => [p.position_id, p]));
      if (!positions.length) {
        root.style.display = 'none';
        return;
      }
      const stored = readPositionStorage(localStorage, domain);
      selected = resolvePositionId({
        list: positions.map((p) => p.position_id),
        domain,
        urlPosition: params.get('position') || params.get('role') || '',
        care: stored.care,
        domainMemory: stored.domainMemory,
        workspace: stored.workspace,
      }) || positions[0].position_id;
      persistUrl();
      render();
    })
    .catch(() => {
      root.style.display = 'block';
      nameEl.textContent = '暂不可用';
      hint.textContent = '岗位维度加载失败；下方通用学习闭环与全部课程仍可正常使用。';
      buttons.innerHTML = '';
      topsEl.innerHTML = '';
      coverage.textContent = '';
      actions.innerHTML = '';
    });
})();
