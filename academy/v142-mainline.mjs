// 学习成长中心主线：把首页的「岗位重点维度」块接到 v1.4.2 口径。
// 不改 role-entry 的推荐引擎，只在 DOM 层覆盖它的岗位维度块与相关提示。
import {
  getDimensionSet, getDomainPositions, getPosition,
  positionDimensionCards, caveatText,
  legacyDecorLearnRoleCode, legacyPositionCode,
} from './dimension-model.mjs';

const BOOT_Q = new URLSearchParams(location.search);
const dataset = await fetch('/data/academy-v1.4.3.json', { cache: 'no-cache' }).then((r) => r.json());
const topsEl = document.getElementById('academy-role-tops');
if (topsEl) {
  const hint = document.getElementById('academy-role-hint');
  const nameEl = document.getElementById('academy-role-name');
  const coverage = document.getElementById('academy-role-coverage');
  const INITIAL_Q = BOOT_Q;
  const INITIAL_RAW = (INITIAL_Q.get('position') || INITIAL_Q.get('role') || '').trim().toUpperCase();
  const INITIAL_LEARN = INITIAL_Q.get('learnRole') || '';
  const INITIAL_DOMAIN = (INITIAL_Q.get('domain') || 'TRANSACTION').toUpperCase();
  let roleClicked = false;
  document.addEventListener('click', function (e) { if (e.target && e.target.closest && e.target.closest('#academy-role-buttons')) roleClicked = true; }, true);

  function context() {
    if (INITIAL_RAW === 'CRAFTSMAN' && !INITIAL_LEARN && !roleClicked) return { domain: 'DECOR', raw: 'CRAFTSMAN', code: '' };
    const q = new URLSearchParams(location.search);
    let domain = (q.get('domain') || 'TRANSACTION').toUpperCase();
    if (!dataset.dimensionSets.some((s) => (s.domains || []).includes(domain))) domain = 'TRANSACTION';
    const raw = (q.get('position') || q.get('role') || '').trim().toUpperCase();
    const learnRole = q.get('learnRole') || '';
    let code = '';
    if (raw && dataset.positions.some((p) => p.domainCode === domain && p.code === raw)) code = raw;
    else code = legacyDecorLearnRoleCode(learnRole) || legacyPositionCode(domain, raw) || '';
    if (code && !dataset.positions.some((p) => p.domainCode === domain && p.code === code)) code = '';
    if (!code && !raw) { const ps = getDomainPositions(dataset, domain); code = ps.length ? ps[0].code : ''; }
    return { domain, raw, code };
  }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  function paint() {
    const ctx = context();
    document.querySelectorAll('a[href^="/academy/dimensions/"]').forEach(function (a) {
      const u = new URL(a.getAttribute('href'), location.origin);
      u.searchParams.set('domain', ctx.domain);
      if (ctx.code) u.searchParams.set('position', ctx.code); else if (ctx.raw) u.searchParams.set('position', ctx.raw);
      const lr = new URLSearchParams(location.search).get('learnRole');
      if (lr) u.searchParams.set('learnRole', lr); else u.searchParams.delete('learnRole');
      const next = u.pathname + u.search + u.hash;
      if (a.getAttribute('href') !== next) a.setAttribute('href', next);
    });
    const pos = ctx.code ? getPosition(dataset, ctx.domain, ctx.code) : null;
    if (pos) {
      const set = getDimensionSet(dataset, ctx.domain);
      const cards = positionDimensionCards(dataset, pos).slice(0, 3);
      const max = cards.length ? cards[0].count : 1;
      const html = cards.map((d) =>
        '<div class="role-dim" data-dim="' + esc(d.code) + '">' +
          '<div class="role-dim-name">' + esc(d.name) + '</div>' +
          '<div class="role-dim-track" aria-hidden="true"><div class="role-dim-bar" style="width:' + Math.round(d.count / max * 100) + '%"></div></div>' +
          '<div class="role-dim-weight">' + esc(d.label) + ' · ' + esc(caveatText(dataset)) + '</div>' +
        '</div>'
      ).join('');
      if (topsEl.innerHTML !== html) topsEl.innerHTML = html;
      topsEl.hidden = false;
      topsEl.dataset.v142 = '1';
      if (nameEl) nameEl.textContent = pos.name;
      if (hint) hint.textContent = '以下按该岗位「已收录做法」条数排序（条数不等于重要度）；学习建议不是正式职级或人社定级条件。';
      if (coverage) coverage.textContent = '本领域维度：' + set.name + ' ' + set.dimensions.length + ' 维；本岗位只展示有做法的 ' + pos.dimensionProfile.active.length + ' 个维度。课程与场景为本领域共享内容，按做法条数排序。';
    } else {
      const notice = ctx.raw === 'CRAFTSMAN' && ctx.domain === 'DECOR'
        ? '原「安装师傅」指定制家具 / 厨卫安装，在 v1.4.2 尚未单独设岗，请重新选择岗位。'
        : '请选择岗位查看该岗位的维度。';
      const html = '<div class="role-dim"><div class="role-dim-name">' + esc(notice) + '</div></div>';
      if (topsEl.innerHTML !== html) topsEl.innerHTML = html;
      topsEl.hidden = false;
      if (nameEl) nameEl.textContent = ctx.raw === 'CRAFTSMAN' && ctx.domain === 'DECOR' ? '安装师傅（待补）' : '未选择';
      if (hint) hint.textContent = notice;
      if (coverage) coverage.textContent = '';
      const grid = document.getElementById('academy-recommendation-grid');
      if (grid) grid.innerHTML = '<p class="note" style="padding:18px 20px;background:#fff;border:1px solid var(--fs-line);border-radius:8px;grid-column:1/-1">请重新选择岗位后查看学习推荐。</p>';
    }
  }

  new MutationObserver(paint).observe(topsEl, { childList: true, subtree: true });
  window.addEventListener('popstate', paint);
  setInterval(paint, 600);
  paint();
}


// 首屏的旧硬编码计数（13 岗位 / 硬7 + 软5）一并改到 v1.4.2 口径。
(function () {
  const heroTrust = document.querySelector('.hero-trust');
  if (!heroTrust) return;
  const quiz = document.getElementById('academyQuizCount');
  const quizText = quiz ? quiz.textContent : '240';
  heroTrust.innerHTML = '5 个服务领域 · ' + dataset.positions.length + ' 个领域岗位组合 · 4 套 ' + dataset.stats.businessDimensions + ' 个业务维度 + ' + dataset.stats.softDimensions + ' 个素养维度 · <span id="academyQuizCount">' + quizText + '</span> 道考试题库';
})();
