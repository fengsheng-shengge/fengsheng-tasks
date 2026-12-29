(function () {
  'use strict';

  var CATEGORY_LABELS = {
    organic_search: '搜索引擎',
    social: '社交媒体',
    referral: '外部引荐',
    direct: '直接访问',
    internal: '站内跳转',
    email: '邮件',
    paid: '付费投放',
    other: '其他',
  };

  function text(value) {
    return String(value == null ? '' : value);
  }

  function number(value) {
    var parsed = Number(value);
    return Number.isFinite(parsed) ? parsed.toLocaleString('zh-CN') : '—';
  }

  function percent(value) {
    var parsed = Number(value);
    return Number.isFinite(parsed) ? parsed.toFixed(1) + '%' : '—';
  }

  function setText(root, id, value) {
    var node = root.querySelector('#' + id);
    if (node) node.textContent = text(value);
  }

  function clear(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  function element(document, tag, className, value) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (value != null) node.textContent = text(value);
    return node;
  }

  function renderError(root, message) {
    var status = root.querySelector('#traffic-sources-status');
    if (!status) return;
    status.hidden = false;
    status.className = 'traffic-status error';
    status.textContent = message;
  }

  function renderCategories(root, categories) {
    var list = root.querySelector('#traffic-category-list');
    if (!list) return;
    clear(list);
    if (!categories.length) {
      list.appendChild(element(root.ownerDocument, 'p', 'traffic-empty', '窗口内暂无 web pageview。'));
      return;
    }
    categories.forEach(function (item) {
      var row = element(root.ownerDocument, 'div', 'traffic-category');
      var head = element(root.ownerDocument, 'div', 'traffic-category-head');
      head.appendChild(element(root.ownerDocument, 'span', '', CATEGORY_LABELS[item.category] || item.category || '其他'));
      head.appendChild(element(root.ownerDocument, 'span', '', percent(item.share_pct) + ' · ' + number(item.pv) + ' PV'));
      var track = element(root.ownerDocument, 'div', 'traffic-track');
      track.setAttribute('aria-hidden', 'true');
      var bar = element(root.ownerDocument, 'span');
      bar.style.width = Math.max(0, Math.min(100, Number(item.share_pct) || 0)) + '%';
      track.appendChild(bar);
      row.appendChild(head);
      row.appendChild(track);
      list.appendChild(row);
    });
  }

  function renderSources(root, sources) {
    var list = root.querySelector('#traffic-source-list');
    if (!list) return;
    clear(list);
    if (!sources.length) {
      list.appendChild(element(root.ownerDocument, 'p', 'traffic-empty', '暂无来源记录。'));
      return;
    }
    var maxPv = sources.reduce(function (max, item) { return Math.max(max, Number(item.pv) || 0); }, 1);
    sources.slice(0, 10).forEach(function (item) {
      var row = element(root.ownerDocument, 'div', 'traffic-source-row');
      var name = element(root.ownerDocument, 'div', 'traffic-source-name', item.label || item.key || '未知来源');
      name.title = text(item.label || item.key || '');
      var track = element(root.ownerDocument, 'div', 'traffic-source-track');
      track.setAttribute('aria-hidden', 'true');
      var bar = element(root.ownerDocument, 'span');
      bar.style.width = Math.max(2, Math.round((Number(item.pv) || 0) / maxPv * 100)) + '%';
      track.appendChild(bar);
      row.appendChild(name);
      row.appendChild(track);
      row.appendChild(element(root.ownerDocument, 'div', 'traffic-source-pv', number(item.pv)));
      list.appendChild(row);
    });
  }

  function render(root, data) {
    if (!root) return;
    if (!data || data.available === false) {
      renderError(root, '来源数据暂不可用；未将查询失败显示为 0。请稍后刷新。');
      return;
    }

    setText(root, 'traffic-web-uv', number(data.web && data.web.uv));
    setText(root, 'traffic-web-pv', number(data.web && data.web.pv));
    setText(root, 'traffic-mp-uv', number(data.mini_program && data.mini_program.uv));
    setText(root, 'traffic-scroll-depth', data.scroll && data.scroll.avg_max_depth == null
      ? '暂无样本'
      : number(data.scroll && data.scroll.avg_max_depth) + '%');
    setText(root, 'traffic-clicks', number(data.totals && data.totals.clicks));
    setText(root, 'traffic-scroll-users', number(data.scroll && data.scroll.users));

    var sources = data.sources && Array.isArray(data.sources.categories) ? data.sources : { categories: [], by_pv: [] };
    renderCategories(root, sources.categories);
    renderSources(root, Array.isArray(sources.by_pv) ? sources.by_pv : []);

    var status = root.querySelector('#traffic-sources-status');
    if (status) {
      status.hidden = false;
      status.className = 'traffic-status';
      status.textContent = '统计窗口：近 ' + ((data.window && data.window.days) || 30) + ' 天（UTC）· 来源仅统计 web PV · 更新于 ' + text(data.updated).slice(0, 16).replace('T', ' ');
    }
  }

  async function load(root) {
    if (!root) return;
    root.setAttribute('aria-busy', 'true');
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timeout = setTimeout(function () { if (controller) controller.abort(); }, 10000);
    try {
      var response = await fetch('/api/stats/sources?days=30', {
        headers: { Accept: 'application/json' },
        signal: controller ? controller.signal : undefined,
        cache: 'no-store',
      });
      var data = await response.json();
      if (!response.ok || data.available === false) throw new Error(data.error || 'HTTP ' + response.status);
      render(root, data);
    } catch (error) {
      renderError(root, '来源数据加载失败；未将网络或接口错误显示为 0。请稍后刷新。');
    } finally {
      clearTimeout(timeout);
      root.setAttribute('data-state', 'ready');
      root.setAttribute('aria-busy', 'false');
    }
  }

  window.FSTrafficSources = { render: render, load: load };
  document.addEventListener('DOMContentLoaded', function () {
    load(document.getElementById('traffic-sources'));
  });
})();
