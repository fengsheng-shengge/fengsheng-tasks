import {
  resolvePositionId,
  topWeightDims,
  buildAcademyHref,
  readPositionStorage,
} from '/academy/role-learning.mjs';

(function initAcademyRoleEntry() {
  const root = document.getElementById('academy-role-entry');
  const buttons = document.getElementById('academy-role-buttons');
  const nameEl = document.getElementById('academy-role-name');
  const hint = document.getElementById('academy-role-hint');
  const topsEl = document.getElementById('academy-role-tops');
  const actions = document.getElementById('academy-role-actions');
  if (!root || !buttons || !nameEl || !hint || !topsEl || !actions) return;

  const params = new URLSearchParams(location.search);
  const domain = params.get('domain') || 'TRANSACTION';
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

  function renderButtons() {
    buttons.innerHTML = positions.map((p) => {
      const pid = esc(p.position_id);
      return '<button type="button" class="role-chip' + (pid === selected ? ' active' : '') + '" data-academy-position="' + pid + '">' + esc(p.position_name) + '</button>';
    }).join('');
    buttons.querySelectorAll('[data-academy-position]').forEach((btn) => {
      btn.addEventListener('click', () => selectPosition(btn.getAttribute('data-academy-position')));
    });
  }

  function href(path, options) {
    return buildAcademyHref(path, domain, selected, options);
  }

  function render() {
    const p = selected ? positionMap[selected] : null;
    root.style.display = 'block';
    renderButtons();
    if (!p) {
      nameEl.textContent = '未选择';
      hint.textContent = '选择你的服务岗位，按岗位能力权重优先学重点、练对应场景、考岗位综合卷。';
      topsEl.innerHTML = '';
      actions.innerHTML = '<a href="' + esc(buildAcademyHref('/care-test/', domain, '')) + '" class="tc-go" style="text-decoration:none">先做岗位测评 →</a>';
      return;
    }

    nameEl.textContent = p.position_name;
    hint.textContent = '以下为该岗位权重最高的能力维度；学习建议不是人社/WSOS 正式定级条件。';
    const tops = topWeightDims(p.weights, 3);
    topsEl.innerHTML = tops.map((dim) => {
      const weight = Math.round((p.weights[dim] || 0) * 100);
      const name = p.names[dim] || dim;
      return '<a href="' + esc(href('/academy/core-courses/', { focus: '1' })) + '" style="display:block;padding:9px 11px;background:#fff;border:1px solid #e5d8bb;border-radius:9px;text-decoration:none">' +
        '<div style="font-size:12.5px;font-weight:700;color:#5f4a22">' + esc(name) + '</div>' +
        '<div style="height:5px;background:#f0eadc;border-radius:4px;margin-top:6px;overflow:hidden"><div style="width:' + weight + '%;height:100%;background:linear-gradient(90deg,#c9a962,#8a7040)"></div></div>' +
        '<div style="font-size:10.5px;color:#999;margin-top:4px">岗位权重 ' + weight + '% · 优先学习</div></a>';
    }).join('');

    const links = [
      { label: '📖 学岗位重点课', href: href('/academy/core-courses/', { focus: '1' }), primary: true },
      { label: '🎭 练对应场景', href: href('/academy/practice/'), practice: true },
      { label: '📝 考岗位综合卷', href: href('/academy/exam/'), primary: false },
      { label: '📊 看岗位画像', href: href('/academy/profile/'), primary: false },
    ];
    actions.innerHTML = links.map((link) => {
      let url = link.href;
      if (link.practice) url += (url.indexOf('?') === -1 ? '?' : '&') + 'role=' + encodeURIComponent(selected);
      return '<a href="' + esc(url) + '" class="tc-go' + (link.primary ? '' : ' secondary') + '" style="text-decoration:none' +
        (link.primary ? '' : ';background:#fff;color:#8a7040;border:1px solid #c9a962') + '">' + link.label + ' →</a>';
    }).join('');
  }

  function selectPosition(pid) {
    if (!positionMap[pid]) return;
    selected = pid;
    try { localStorage.setItem('fs_care_position_' + domain, selected); } catch (e) {}
    try {
      const url = new URL(location.href);
      url.searchParams.set('position', selected);
      history.replaceState({}, '', url.toString());
    } catch (e) {}
    render();
    track('academy_role_entry_select', { domain, position: selected });
  }

  fetch('/data/v3/dimensions_multi.json')
    .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then((dm) => {
      const list = dm && dm.domains && dm.domains[domain] && dm.domains[domain].positions || [];
      positions = list.map((p) => {
        const weights = {}, names = {};
        (p.dimensions || []).forEach((d) => {
          const dim = 'DIM-' + d.dim_id;
          weights[dim] = Number(d.weight) || 0;
          names[dim] = d.dim_name || dim;
        });
        const rec = { position_id: p.position_id, position_name: p.position_name, weights, names };
        positionMap[p.position_id] = rec;
        return rec;
      });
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
      });
      render();
    })
    .catch(() => {
      root.style.display = 'block';
      nameEl.textContent = '暂不可用';
      hint.textContent = '岗位权重加载失败；下方通用学习闭环与全部课程仍可正常使用。';
      buttons.innerHTML = '';
      topsEl.innerHTML = '';
      actions.innerHTML = '';
    });
})();
