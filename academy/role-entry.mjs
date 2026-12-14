import {
  resolvePositionId,
  buildAcademyHref,
  readPositionStorage,
} from '/academy/role-learning.mjs';
import { buildRolePaths } from '/academy/role-paths.mjs';

(function initAcademyRoleEntry() {
  const root = document.getElementById('academy-role-entry');
  const buttons = document.getElementById('academy-role-buttons');
  const nameEl = document.getElementById('academy-role-name');
  const hint = document.getElementById('academy-role-hint');
  const topsEl = document.getElementById('academy-role-tops');
  const actions = document.getElementById('academy-role-actions');
  const coverage = document.getElementById('academy-role-coverage');
  const allCourses = document.getElementById('academy-role-course-link');
  if (!root || !buttons || !nameEl || !hint || !topsEl || !actions || !coverage) return;

  const params = new URLSearchParams(location.search);
  const requestedDomain = params.get('domain') || 'TRANSACTION';
  let domain = requestedDomain;
  let positions = [];
  let positionMap = {};
  let selected = '';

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
      history.replaceState({}, '', url.toString());
    } catch (e) { /* 静态预览或受限环境不影响使用 */ }
  }

  function renderButtons() {
    buttons.innerHTML = positions.map((p) => {
      const pid = esc(p.position_id);
      return '<button type="button" class="role-chip' + (pid === selected ? ' active' : '') + '" aria-pressed="' + (pid === selected) + '" data-academy-position="' + pid + '">' + esc(p.position_name) + '</button>';
    }).join('');
    buttons.querySelectorAll('[data-academy-position]').forEach((btn) => {
      btn.addEventListener('click', () => selectPosition(btn.getAttribute('data-academy-position')));
    });
  }

  function render() {
    const p = selected ? positionMap[selected] : null;
    root.style.display = 'block';
    renderButtons();
    if (allCourses) allCourses.setAttribute('href', buildAcademyHref('/academy/core-courses/', domain, selected));
    ['learn', 'practice', 'exam'].forEach((kind) => {
      const card = document.getElementById('mode-' + kind);
      if (card) card.setAttribute('href', buildAcademyHref('/academy/' + (kind === 'learn' ? 'core-courses' : kind) + '/', domain, selected));
    });
    if (!p) {
      nameEl.textContent = '未选择';
      hint.textContent = '选择你的服务岗位，按岗位能力权重优先学重点、练对应场景、考岗位综合卷。';
      topsEl.innerHTML = '';
      coverage.textContent = '';
      actions.innerHTML = '<a href="' + esc(buildAcademyHref('/care-test/', domain, '')) + '" class="tc-go" style="text-decoration:none">先做岗位测评 →</a>';
      return;
    }

    nameEl.textContent = p.position_name;
    hint.textContent = '以下为该岗位权重最高的 3 个能力维度；学习建议不是正式职级或人社定级条件。';
    topsEl.innerHTML = p.dimensions.slice(0, 3).map((dim) => {
      const weight = Math.round(dim.weight * 100);
      return '<div class="role-dim">' +
        '<div class="role-dim-name">' + esc(dim.name) + '</div>' +
        '<div class="role-dim-track" aria-hidden="true"><div class="role-dim-bar" style="width:' + weight + '%"></div></div>' +
        '<div class="role-dim-weight">岗位权重 ' + weight + '% · 优先学习</div></div>';
    }).join('');

    coverage.textContent = p.hasLocalExamBank && p.hasLocalPractice
      ? '课程与场景为本领域共享内容，按岗位权重推荐；不将通用内容标记为岗位专属。'
      : '本页尚未接入当前领域的专属课程、场景和题库；学练考暂用通用交易内容，并按本岗位权重组织，非岗位专属。';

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

  function selectPosition(pid) {
    if (!positionMap[pid]) return;
    selected = pid;
    try { localStorage.setItem('fs_care_position_' + domain, selected); } catch (e) {}
    persistUrl();
    render();
    track('academy_role_entry_select', { domain, position: selected });
  }

  fetch('/data/v3/dimensions_multi.json')
    .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then((dm) => {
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
      hint.textContent = '岗位权重加载失败；下方通用学习闭环与全部课程仍可正常使用。';
      buttons.innerHTML = '';
      topsEl.innerHTML = '';
      coverage.textContent = '';
      actions.innerHTML = '';
    });
})();
