(function () {
  'use strict';

  const state = { index: null, line: 'purchase', stage: '', audience: 'servicer' };
  const $ = (selector) => document.querySelector(selector);
  const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
  const encode = encodeURIComponent;

  const DECOR_STAGE_REPORTS = {
    d4: {
      type: 'decor_briefing',
      title: '三方交底与点位确认记录',
      description: '整理图纸版本、三方参与人、水电与设备点位、房屋原状及待确认变更；不代表已完成交底、签署或验收。'
    },
    d5: {
      type: 'decor_hidden',
      title: '水电隐蔽 / 打压检查记录',
      description: '记录隐蔽范围、影像索引、打压读数与待复核偏差；知识依据不等于现场验收证据，不代表已验收。'
    },
    d6: {
      type: 'decor_rectification',
      title: '整改清单与复核记录',
      description: '逐项记录问题、整改证据、复核过程和遗留分歧；不自动关闭问题，不代表整改已经复核通过。'
    }
  };

  function toast(message) {
    const el = $('#toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove('show'), 2800);
  }

  function currentLine() {
    return state.index.lines.find((line) => line.code === state.line) || state.index.lines[0];
  }

  function dictionaryUrl(extra) {
    const params = new URLSearchParams({ businessLine: state.line });
    if (state.line === 'purchase' || state.line === 'lease' || state.line === 'decor') {
      if (state.stage) params.set('stage', state.stage);
    }
    if (state.audience === 'consumer') {
      const role = { purchase: 'buyer', lease: 'renter', decor: 'owner' }[state.line];
      if (role) params.set('clientType', role);
    }
    Object.entries(extra || {}).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') params.set(key, value);
    });
    return '/dictionary/?' + params.toString();
  }

  function renderLineTabs() {
    $('#businessLines').innerHTML = state.index.lines.map((line) => {
      const detail = line.mode === 'stages'
        ? (line.code === 'purchase' ? '需求、看房、签约、交易' : line.code === 'lease' ? '匹配、签约、入住、退租' : '设计、报价、施工、验收')
        : line.domains.length + ' 个知识域入口';
      const icons = { home: '⌂', key: '⚿', tools: '⚒', building: '▦', growth: '↗', layers: '◇' };
      return `<button type="button" class="line${line.code === state.line ? ' active' : ''}" data-line="${esc(line.code)}" aria-pressed="${line.code === state.line}">
        <span class="line-icon" aria-hidden="true">${icons[line.icon] || '◇'}</span>
        <strong>${esc(line.name)}</strong><small>${esc(detail)}</small></button>`;
    }).join('');
  }

  function renderStages() {
    const line = currentLine();
    const stagesPanel = $('#stagesPanel');
    const domainsPanel = $('#domainsPanel');
    if (line.mode !== 'stages') {
      stagesPanel.hidden = true;
      domainsPanel.classList.add('show');
      domainsPanel.innerHTML = line.domains.map((domain) => {
        const count = 0;
        return `<a class="domain-link" href="/dictionary/?businessLine=${encode(line.code)}&domain=${encode(domain)}"><span>${esc(domain)}</span><span>查看内容 →</span></a>`;
      }).join('');
      $('#stageHeading').textContent = line.name + ' · 按知识域浏览';
      $('#stageNote').textContent = '未配置完整阶段路径，保留全部相关词条入口。';
      $('#stageMore').href = dictionaryUrl();
      $('#stageMore').textContent = '浏览该业务线全部内容 →';
      renderEntries(null);
      renderReports(['generic']);
      return;
    }

    stagesPanel.hidden = false;
    domainsPanel.classList.remove('show');
    if (!state.stage || !line.stages.some((stage) => stage.code === state.stage)) state.stage = line.stages[0].code;
    const stage = line.stages.find((item) => item.code === state.stage);
    $('#stageHeading').textContent = line.name + '服务路径';
    $('#stageNote').textContent = '当前：' + stage.name + ' · 相关条目 ' + stage.count.toLocaleString('zh-CN') + ' 条';
    $('#stageMore').href = dictionaryUrl();
    $('#stageMore').textContent = '查看本阶段全部结果 →';
    $('#steps').innerHTML = line.stages.map((item, index) => `<button type="button" class="step${item.code === state.stage ? ' active' : ''}" data-stage="${esc(item.code)}" aria-pressed="${item.code === state.stage}">
      <span class="step-num">${String(index + 1).padStart(2, '0')}</span>
      <strong>${esc(item.name)}</strong><small>${item.count.toLocaleString('zh-CN')} 条相关</small></button>`).join('');
    renderEntries(stage);
    renderReports(stage.report_types || []);
  }

  function evidenceLabel(entry) {
    const labels = [];
    if (entry.evidence.legal) labels.push('法规/政策引用');
    if (entry.evidence.data) labels.push('数据引用');
    if (entry.evidence.case) labels.push('案例引用');
    return labels.length ? labels.slice(0, 2).join(' · ') : '查看正文与适用边界';
  }

  function emptyActions(primaryHref, primaryLabel, secondaryHref, secondaryLabel) {
    return `<div class="empty-actions"><a class="empty-action primary" href="${esc(primaryHref)}">${esc(primaryLabel)}</a><a class="empty-action" href="${esc(secondaryHref)}">${esc(secondaryLabel)}</a></div>`;
  }

  function renderEntries(stage) {
    if (!stage || !stage.featured.length) {
      const domainMode = currentLine().mode === 'domains';
      const title = domainMode ? currentLine().name + ' · 精选词条尚未配置' : '本阶段尚未配置精选内容';
      const reason = domainMode
        ? '精选清单按业务线单独配置，这条线还没有配；此处不借用购房、租赁线的词条充数，也不做默认推荐。'
        : '该阶段精选清单为空，不使用无关条目凑数，也不按热度自动补位。';
      const where = domainMode
        ? `上方 ${currentLine().domains.length} 个知识域入口可直达这条线的全部词条，也可在全量词典里按业务线与知识域筛选。`
        : '可先看本阶段全部相关内容，或到全量词典按业务线、阶段和知识域筛选。';
      const primaryLabel = domainMode ? '浏览该业务线全部内容 →' : '浏览本阶段全部相关内容 →';
      $('#entryList').innerHTML = `<div class="empty-state"><strong>${esc(title)}</strong><p class="empty-reason">${esc(reason)}</p><p class="empty-reason">${esc(where)}</p>${emptyActions(dictionaryUrl(), primaryLabel, '/dictionary/?feedback=1', '提交内容缺口 →')}</div>`;
    } else {
      $('#entryList').innerHTML = stage.featured.map((entry) => `<a class="entry" href="/entry/?id=${encode(entry.id)}">
        <div class="entry-top"><span class="type${entry.severity === 'hard' ? ' risk' : ''}">${esc(entry.severity === 'hard' ? '风险/红线' : entry.entryTypeLabel)}</span><span class="type">${esc(entry.entryTypeLabel)}</span><span class="entry-id">${esc(entry.id)}</span></div>
        <h4>${esc(entry.name)}</h4><p>${esc(entry.oneLineAnswer || entry.subScene || '查看完整内容、处理步骤与适用边界。')}</p>
        <div class="entry-foot"><span>${esc(evidenceLabel(entry))}</span><span>查看详情 →</span></div></a>`).join('');
    }
    $('#entryPanelTitle').textContent = stage ? stage.name + ' · 内容参考' : '按知识域浏览';
    $('#entryPanelDesc').textContent = stage
      ? (stage.featured.length
        ? `精选 ${stage.featured.length} 条；非搜索排名，非专业复核背书。`
        : '本阶段精选尚未配置；下方是进入全部内容的入口，非搜索排名，非专业复核背书。')
      : '这条业务线暂未配置精选词条，仅提供知识域与全部内容入口。';
    $('#entryCount').textContent = stage ? stage.count.toLocaleString('zh-CN') + ' 条相关' : currentLine().domains.length + ' 个知识域';
    $('#allStageLink').href = dictionaryUrl();
    $('#allStageLink').textContent = stage ? '查看本阶段全部知识内容 →' : '在全量词典中查看这条线的全部内容 →';
  }

  function reportSceneQuery() {
    return '&scene=' + encode(currentLine().code + ':' + state.stage);
  }

  function renderDecorDemoEntry() {
    const container = $('#report-demo-links');
    if (!container) return;
    const config = state.line === 'decor' ? DECOR_STAGE_REPORTS[state.stage] : null;
    if (!config) {
      container.hidden = true;
      container.innerHTML = '';
      return;
    }

    const demoHref = '/reports/?type=' + encode(config.type) + '&demo=1';
    const blankHref = '/reports/?type=' + encode(config.type) + reportSceneQuery();
    container.hidden = false;
    container.innerHTML = `<section class="demo-entry" aria-label="${esc(config.title)}演示与空白草稿">
      <strong>${esc(config.title)} · 演示样例</strong><span class="demo-entry-arrow" aria-hidden="true">↗</span>
      <small>${esc(config.description)} 演示为虚构项目、非真实现场、非验收结论。</small>
      <div class="demo-entry-actions">
        <a class="demo-primary" data-report-demo="view" href="${esc(demoHref)}">查看演示样例 →</a>
        <a class="demo-blank" data-report-demo="blank" href="${esc(blankHref)}">新建空白草稿 →</a>
      </div>
    </section>`;
  }

  function renderReports(types) {
    const reports = state.index.report_types;
    const specialConfig = state.line === 'decor' ? DECOR_STAGE_REPORTS[state.stage] : null;
    const unique = [...new Set((types || []).concat(specialConfig ? ['generic'] : []))];
    const standard = $('#report-standard-links') || $('#reportList');
    standard.innerHTML = unique.map((type) => {
      const report = reports[type];
      if (!report) return '';
      const isNew = type === 'district' || type === 'property';
      const icon = { district: '◎', property: '▦', showing: '✓', generic: '↗' }[type] || '↗';
      const separator = report.href.indexOf('?') >= 0 ? '&' : '?';
      return `<a class="report-card" href="${esc(report.href + separator + 'scene=' + encode(currentLine().code + ':' + state.stage))}">
        <div class="rc-top"><span class="rc-icon" aria-hidden="true">${icon}</span><strong>${esc(report.label)}</strong><span class="rc-arrow">↗</span></div>
        <p>${esc(report.description)}</p><div class="rc-meta">${isNew ? '<span class="rc-tag new">带看前模板</span>' : ''}<span class="rc-tag">本机草稿</span><span class="rc-tag">来源与待核事项</span></div></a>`;
    }).join('');
    renderDecorDemoEntry();
  }

  function selectLine(code) {
    state.line = code;
    state.stage = '';
    const url = new URL(location.href);
    url.searchParams.set('line', code);
    url.searchParams.delete('stage');
    history.replaceState(null, '', url.pathname + url.search + location.hash);
    renderLineTabs();
    renderStages();
  }

  function initFromUrl() {
    const params = new URLSearchParams(location.search);
    const line = params.get('line');
    // Validate against the loaded index in boot(); deep links must work on refresh.
    if (line) state.line = line;
    state.stage = params.get('stage') || '';
    const entry = params.get('entry');
    if (entry) location.replace('/entry/?id=' + encode(entry));
    else if (location.hash.startsWith('#entry=')) {
      const id = location.hash.slice('#entry='.length).split('&')[0];
      if (id) location.replace('/entry/?id=' + encode(decodeURIComponent(id)));
    }
  }

  function bind() {
    $('#businessLines').addEventListener('click', (event) => {
      const button = event.target.closest('[data-line]');
      if (button) selectLine(button.dataset.line);
    });
    $('#steps').addEventListener('click', (event) => {
      const button = event.target.closest('[data-stage]');
      if (!button) return;
      state.stage = button.dataset.stage;
      const url = new URL(location.href);
      url.searchParams.set('line', state.line);
      url.searchParams.set('stage', state.stage);
      history.replaceState(null, '', url.pathname + url.search + location.hash);
      renderStages();
    });
    $('#searchForm').addEventListener('submit', (event) => {
      event.preventDefault();
      const query = $('#searchInput').value.trim();
      if (query.length < 2) { toast('请输入至少 2 个字符'); $('#searchInput').focus(); return; }
      location.href = dictionaryUrl({ keyword: query, page: 1 });
    });
    document.querySelectorAll('[data-query]').forEach((button) => button.addEventListener('click', () => {
      $('#searchInput').value = button.dataset.query;
      $('#searchInput').focus();
    }));
    document.querySelectorAll('[data-audience]').forEach((button) => button.addEventListener('click', () => {
      state.audience = button.dataset.audience;
      document.querySelectorAll('[data-audience]').forEach((item) => {
        const active = item === button;
        item.classList.toggle('active', active);
        item.setAttribute('aria-pressed', String(active));
      });
      $('#consumerNote').classList.toggle('show', state.audience === 'consumer');
    }));
  }

  async function boot() {
    initFromUrl();
    bind();
    try {
      const response = await fetch('/data/knowledge-scenes.generated.json', { cache: 'no-cache' });
      if (!response.ok) throw new Error('scene index ' + response.status);
      state.index = await response.json();
      if (!state.index.lines.some((item) => item.code === state.line)) state.line = 'purchase';
      const total = state.index.total_entries || 6427;
      $('#totalEntries').textContent = total.toLocaleString('zh-CN');
      $('#totalDomains').textContent = state.index.lines.reduce((set, line) => new Set([...set, ...line.domains]), new Set()).size;
      renderLineTabs();
      renderStages();
      document.documentElement.classList.add('ready');
    } catch (error) {
      $('#entryList').innerHTML = '<div class="empty-state"><strong>场景索引暂时不可用</strong>请稍后重试，或直接进入全量词典查找全部内容。<div style="margin-top:12px"><a class="text-link" href="/dictionary/">进入全量词典 →</a></div></div>';
      $('#reportList').innerHTML = '<a class="report-card" href="/reports/"><strong>打开报告草稿工作台 →</strong><p>报告工具可独立使用，草稿仅保存在当前浏览器。</p></a>';
      console.error('knowledge scenes failed', error);
    }
  }

  boot();
})();
