/*
 * 学习中心跨页导航的唯一上下文合并入口。
 * 仅处理学、练、考、画像、匹配及其课程详情链接，不接管领域/岗位切换链接。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.AcademyContext = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  var CONTEXT_PATH = /^\/academy(?:\/|$)/;
  var LEGACY_POSITION_IDS = {
    DECOR: {
      DSGN: 'DESIGNER',
      MGR: 'PM_DECOR',
      PROJ: 'FOREMAN',
      TRADES: 'CRAFTSMAN',
      QA: 'QA_INSPECTOR',
      // roleId 直接透传时保持同一口径
      DESIGNER: 'DESIGNER',
      FOREMAN: 'FOREMAN',
      PM_DECOR: 'PM_DECOR',
      CRAFTSMAN: 'CRAFTSMAN',
      QA_INSPECTOR: 'QA_INSPECTOR',
    },
  };

  function isContextPath(pathname) {
    return CONTEXT_PATH.test(pathname || '');
  }

  function normalizePosition(domain, position) {
    var value = String(position || '').trim();
    var aliases = LEGACY_POSITION_IDS[domain];
    return value && aliases && aliases[value] ? aliases[value] : value;
  }

  function withContext(href, base, context) {
    if (!href || typeof href !== 'string') return href;
    if (href.charAt(0) === '#' || /^(?:[a-z]+:)?\/\//i.test(href)) return href;

    var url = new URL(href, base || 'https://fengsheng.tech/');
    if (url.origin !== new URL(base || url.href).origin) return href;

    var domain = context && context.domain;
    var position = normalizePosition(domain, context && context.position);
    if (url.pathname === '/care-test/' || url.pathname === '/care-test/index.html') {
      if (domain) url.searchParams.set('domain', domain);
      else url.searchParams.delete('domain');
      if (position) url.searchParams.set('position', position);
      else url.searchParams.delete('position');
      url.searchParams.delete('role');
      return url.pathname + url.search + url.hash;
    }
    if (!isContextPath(url.pathname)) return href;

    if (domain) url.searchParams.set('domain', domain);
    if (position) url.searchParams.set('position', position);
    else url.searchParams.delete('position');
    url.searchParams.delete('role');
    return url.pathname + url.search + url.hash;
  }

  function syncLinks(documentRef, options) {
    if (!documentRef || !documentRef.querySelectorAll) return;
    var opts = options || {};
    var base = opts.base || (documentRef.location && documentRef.location.href);
    if (!base) return;

    var links = documentRef.querySelectorAll('a[href]');
    Array.prototype.forEach.call(links, function (link) {
      if (link.hasAttribute('data-domain') ||
          link.hasAttribute('data-exam-position') ||
          link.hasAttribute('data-course-position') ||
          link.hasAttribute('data-academy-position') ||
          link.hasAttribute('data-preserve-context')) return;

      var href = link.getAttribute('href');
      if (!href || href.charAt(0) !== '/') return;
      var next = withContext(href, base, opts);
      if (next !== href) link.setAttribute('href', next);
    });
  }

  return {
    isContextPath: isContextPath,
    normalizePosition: normalizePosition,
    withContext: withContext,
    syncLinks: syncLinks,
  };
});
