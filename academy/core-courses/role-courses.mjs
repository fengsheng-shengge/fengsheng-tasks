import {
  resolvePositionId,
  topWeightDims,
  rankCourses,
  readPositionStorage,
} from '/academy/role-learning.mjs';

(function initCourseRoles() {
  const grid = document.getElementById('course-grid');
  const box = document.getElementById('course-position-buttons');
  const hint = document.getElementById('course-position-hint');
  const focusBtn = document.getElementById('course-focus-btn');
  const hardLabel = document.getElementById('hard-courses-label');
  const softLabel = document.getElementById('soft-courses-label');
  if (!grid || !box || !hint || !hardLabel || !softLabel) return;

  const params = new URLSearchParams(location.search);
  const domain = params.get('domain') || 'TRANSACTION';
  const hardCards = Array.from(grid.querySelectorAll('a.card')).filter((card) => {
    const dim = card.querySelector('.c-dim');
    return dim && /^DIM-[1-7]\b/.test(dim.textContent.trim());
  }).map((card) => {
    const dim = card.querySelector('.c-dim').textContent.trim().match(/^DIM-(\d+)/)[0];
    const idMatch = (card.getAttribute('href') || '').match(/[?&]id=(\d+)/);
    const nameEl = card.querySelector('.c-name');
    return {
      card, dim, order: idMatch ? Number(idMatch[1]) : 99,
      originalDimText: card.querySelector('.c-dim').firstChild.nodeValue,
      originalName: nameEl ? nameEl.textContent : '',
    };
  });
  const softCards = Array.from(grid.querySelectorAll('a.card')).filter((card) => {
    const dim = card.querySelector('.c-dim');
    return dim && /^SOFT-[1-5]\b/.test(dim.textContent.trim());
  });
  const weakTip = document.getElementById('weak-course-tip');
  const initialGridChildren = Array.from(grid.children);
  let roleViewActivated = false;

  let positions = [];
  let positionMap = {};
  let selected = '';
  let focusOnly = params.get('focus') === '1';

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
  }

  function track(name, data) {
    try { if (typeof window.fsTrack === 'function') window.fsTrack(name, data || {}); } catch (e) {}
  }

  function record() { return selected ? positionMap[selected] : null; }

  function syncUrl() {
    try {
      const url = new URL(location.href);
      if (selected) url.searchParams.set('position', selected);
      else url.searchParams.delete('position');
      if (focusOnly && selected) url.searchParams.set('focus', '1');
      else url.searchParams.delete('focus');
      history.replaceState({}, '', url.toString());
    } catch (e) {}
  }

  function renderPositionButtons() {
    box.innerHTML = '<button type="button" class="role-chip' + (!selected ? ' active' : '') + '" data-course-position="" data-position-id="">通用顺序</button>' +
      positions.map((p) => {
        const pid = esc(p.position_id);
        return '<button type="button" class="role-chip' + (pid === selected ? ' active' : '') + '" data-course-position="' + pid + '">' + esc(p.position_name) + '</button>';
      }).join('');
    box.querySelectorAll('[data-course-position]').forEach((btn) => {
      btn.addEventListener('click', () => selectPosition(btn.getAttribute('data-course-position') || ''));
    });
  }

  function clearCardEnhancements() {
    hardCards.forEach((item) => {
      const { card, originalDimText, originalName } = item;
      card.style.display = '';
      card.classList.remove('position-top');
      card.querySelectorAll('.position-weight').forEach((el) => el.remove());
      const dimEl = card.querySelector('.c-dim');
      if (dimEl && dimEl.firstChild) dimEl.firstChild.nodeValue = originalDimText;
      const nameEl = card.querySelector('.c-name');
      if (nameEl) nameEl.textContent = originalName;
    });
    softCards.forEach((card) => { card.style.display = ''; });
    if (weakTip) weakTip.style.display = '';
  }

  function applyView() {
    const p = record();
    clearCardEnhancements();
    focusBtn.style.display = p ? 'inline-block' : 'none';
    focusBtn.classList.toggle('active', !!(p && focusOnly));
    focusBtn.textContent = focusOnly ? '显示全部硬技能' : '只看岗位重点';

    let ranked = hardCards.slice().sort((a, b) => a.order - b.order);
    if (p) {
      roleViewActivated = true;
      ranked = rankCourses(ranked, p.weights);
      const tops = topWeightDims(p.weights, 3);
      const topSet = new Set(tops);
      ranked.forEach(({ card, dim }) => {
        const dimEl = card.querySelector('.c-dim');
        const baseText = dim.replace('DIM-', 'DIM-') + ' ' + (p.names[dim] || '');
        if (p.names[dim]) {
          dimEl.childNodes[0].nodeValue = baseText;
          const nameEl = card.querySelector('.c-name');
          if (nameEl) nameEl.textContent = p.names[dim];
        }
        const badge = document.createElement('span');
        badge.className = 'position-weight';
        badge.textContent = '权重 ' + Math.round((p.weights[dim] || 0) * 100) + '%';
        dimEl.appendChild(badge);
        if (topSet.has(dim)) card.classList.add('position-top');
        card.style.display = focusOnly && !topSet.has(dim) ? 'none' : '';
      });
      const topText = tops.map((dim) => {
        const code = dim.replace('DIM-', '');
        const name = p.names[dim] || (hardCards.find((c) => c.dim === dim) || {}).card?.querySelector('.c-name')?.textContent || dim;
        return esc(name) + ' ' + Math.round((p.weights[dim] || 0) * 100) + '%';
      }).join(' · ');
      hint.innerHTML = '当前岗位：<b>' + esc(p.position_name) + '</b>｜学习重点：' + topText +
        '。课程已按权重排序，TOP3 课程有明确标记；画像低分仍是优先补强信号。' +
        (domain === 'SPECIAL' ? '<br>说明：本页尚未接入 SPECIAL 专属课程，当前为通用硬/软技能课，仅按 SPECIAL 岗位权重组排序。' : '');
      hardLabel.textContent = '专业硬技能 · 按' + p.position_name + '岗位权重排序' + (focusOnly ? '（仅岗位重点）' : '（7 门）');
      softLabel.style.display = focusOnly ? 'none' : '';
      softCards.forEach((card) => { card.style.display = focusOnly ? 'none' : ''; });
      if (weakTip) weakTip.style.display = focusOnly ? 'none' : '';
    } else {
      hint.textContent = '选择岗位后，按权威能力权重排序 7 门硬技能课；软技能课与未选岗位时的通用顺序不变。';
      hardLabel.textContent = '📐 专业硬技能 · 客户服务时间线（7 门）';
      softLabel.style.display = '';
      if (weakTip) weakTip.style.display = '';
    }

    if (!p && !roleViewActivated) {
      // 首次无岗位：保留页面原有“弱项优先”DOM 顺序，不移动任何卡片。
      syncUrl();
      return;
    }

    if (!p) {
      // 从岗位视图切回通用：恢复进入岗位增强前的完整分组顺序（含弱项提示条）。
      initialGridChildren.forEach((node) => grid.appendChild(node));
    } else {
      grid.appendChild(hardLabel);
      ranked.forEach(({ card }) => grid.appendChild(card));
      grid.appendChild(softLabel);
      softCards.forEach((card) => grid.appendChild(card));
    }
    syncUrl();
  }

  function selectPosition(pid) {
    selected = positionMap[pid] ? pid : '';
    focusOnly = false;
    try {
      if (selected) localStorage.setItem('fs_care_position_' + domain, selected);
    } catch (e) {}
    renderPositionButtons();
    applyView();
    track('academy_course_position_select', { domain, position: selected });
  }

  focusBtn.addEventListener('click', () => {
    if (!record()) return;
    focusOnly = !focusOnly;
    applyView();
    track('academy_course_focus_toggle', { domain, position: selected, focus: focusOnly ? 1 : 0 });
  });

  fetch('/data/v3/dimensions_multi.json')
    .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then((dm) => {
      const list = dm && dm.domains && dm.domains[domain] && dm.domains[domain].positions || [];
      positions = list.map((p) => {
        const weights = {};
        const names = {};
        (p.dimensions || []).forEach((d) => {
          const dim = 'DIM-' + d.dim_id;
          weights[dim] = Number(d.weight) || 0;
          names[dim] = d.dim_name || dim;
        });
        const rec = { position_id: p.position_id, position_name: p.position_name, weights, names };
        positionMap[p.position_id] = rec;
        return rec;
      });
      const stored = readPositionStorage(localStorage, domain);
      selected = resolvePositionId({
        list: positions.map((p) => p.position_id),
        domain,
        urlPosition: params.get('position') || params.get('role') || '',
        care: stored.care,
        domainMemory: stored.domainMemory,
        workspace: stored.workspace,
      });
      renderPositionButtons();
      applyView();
    })
    .catch(() => {
      box.innerHTML = '<span style="font-size:12px;color:#999">岗位权重加载失败，仍显示通用课表</span>';
      focusBtn.style.display = 'none';
      clearCardEnhancements();
    });
})();
