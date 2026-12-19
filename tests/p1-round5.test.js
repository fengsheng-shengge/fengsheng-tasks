'use strict';

/**
 * 第五轮线上巡检 P1 回归：
 *  1. /scene/ 客户类型切换后按新响应重渲染，空结果给明确空态，不残留上一次列表
 *  2. /wotu/ 岗位包 evidence_refs 全部能解析到真实词条（不再出现 PROC-* 死链）
 *  3. /entry/ 词条层级导轨能高亮（tags.layer 规范值），徽标不再渲染成数组字符串
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const ENTRIES = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/entries.json'), 'utf8'));
const ENTRY_BY_ID = new Map(ENTRIES.map(e => [e.id, e]));
const TRUTH = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/truth.json'), 'utf8'));

function jsonResponse(data) {
  return {
    ok: true,
    status: 200,
    json: async () => data,
    text: async () => JSON.stringify(data),
  };
}

function notFound() {
  return { ok: false, status: 404, json: async () => ({}), text: async () => 'not found' };
}

async function waitFor(predicate, timeoutMs = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error('waitFor timeout');
}

function collectConsoleErrors() {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(`jsdomError: ${error.message}`));
  virtualConsole.on('error', (...args) => errors.push(`console.error: ${args.join(' ')}`));
  return { virtualConsole, errors };
}

function sceneDetailResponse(clientType) {
  if (clientType === 'seller') {
    // 线上实测形态：total > 0 但没有任何 layer 分组
    return {
      clientType,
      stage: 'pre',
      total: 49,
      byLayer: {},
      byPriority: { P0: 49 },
      bySeverity: {},
      byEntryType: { POL: 49 },
      filterOptions: { entryTypes: ['POL'], severities: [], layers: [] },
      groups: [],
    };
  }
  const entry = {
    id: 'BUY-TEST-001',
    name: '买方测试词条',
    oneLineAnswer: '买方结果',
    entryType: 'PROC',
    severity: 'hard',
    priority: 'P0',
    consumerQ: '买方问：测试？',
    tags: { clientType: ['buyer'], stage: ['pre'], layer: ['dao'] },
  };
  return {
    clientType: 'buyer',
    stage: 'pre',
    total: 1,
    byLayer: { dao: 1 },
    byPriority: { P0: 1 },
    bySeverity: { hard: 1 },
    byEntryType: { PROC: 1 },
    filterOptions: { entryTypes: ['PROC'], severities: ['hard'], layers: ['dao'] },
    groups: [{ layer: 'dao', label: '道·心里懂的', count: 1, entries: [entry] }],
  };
}

async function openScene() {
  const html = fs.readFileSync(path.join(ROOT, 'scene/index.html'), 'utf8');
  const { virtualConsole, errors } = collectConsoleErrors();
  const dom = new JSDOM(html, {
    url: 'https://fengsheng.tech/scene/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      window.scrollTo = () => {};
      window.fetch = async input => {
        const url = new URL(String(input), 'https://fengsheng.tech');
        if (url.pathname === '/api/scene/detail') {
          return jsonResponse(sceneDetailResponse(url.searchParams.get('clientType')));
        }
        if (url.pathname === '/data/truth.json') return jsonResponse(TRUTH);
        return notFound();
      };
    },
  });
  await waitFor(() => dom.window.document.querySelectorAll('#entries-dao .entry-card').length > 0);
  return { dom, errors };
}

test('/scene/ 从有结果切到空结果：清空列表、展示明确空态，再切回能恢复', async () => {
  const { dom, errors } = await openScene();
  const doc = dom.window.document;
  try {
    assert.strictEqual(doc.querySelectorAll('.entry-card').length, 1);
    assert.match(doc.querySelector('#entries-dao').textContent, /买方测试词条/);

    doc.querySelector('#clientTypeOptions [data-ct="seller"]').click();
    await waitFor(() => doc.querySelector('#emptyState').style.display === 'block');

    // 不残留上一次买方结果
    assert.strictEqual(doc.querySelectorAll('.entry-card').length, 0);
    assert.strictEqual(doc.querySelector('#entries-dao').textContent.trim(), '');
    // 空态文案说明接口有数据但未分层，而不是假装没有词条
    assert.match(doc.querySelector('#emptyState').textContent, /该场景暂无分层词条/);
    assert.match(doc.querySelector('#emptyState').textContent, /49/);
    // 统计条按新响应重渲染
    assert.match(doc.querySelector('#statsBar').textContent, /49/);

    // 切回买方：列表恢复，空态收起
    doc.querySelector('#clientTypeOptions [data-ct="buyer"]').click();
    await waitFor(() => doc.querySelectorAll('#entries-dao .entry-card').length > 0);
    assert.strictEqual(doc.querySelector('#emptyState').style.display, 'none');
    assert.match(doc.querySelector('#entries-dao').textContent, /买方测试词条/);

    assert.deepStrictEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test('/wotu/ 岗位包 evidence_refs 全部能解析到真实词条', () => {
  const packs = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/v3/packs.json'), 'utf8'));
  const refs = [];
  for (const [jobId, job] of Object.entries(packs.jobs || {})) {
    for (const pkg of job.packages || []) {
      for (const ref of pkg.evidence_refs || []) refs.push({ jobId, pkg: pkg.name, ref });
    }
  }
  assert.ok(refs.length > 0, 'packs.json 应有 evidence_refs');
  const missing = refs.filter(item => !ENTRY_BY_ID.has(item.ref));
  assert.deepStrictEqual(
    missing.map(item => `${item.jobId}/${item.pkg}: ${item.ref}`),
    [],
    'evidence_refs 存在无法解析的 id'
  );
  assert.ok(refs.every(item => !item.ref.startsWith('PROC-')), '不应再引用不存在的 PROC-* 命名空间');
});

test('/entry/ OWN-SLR-001 层级导轨高亮「道」，徽标不渲染数组', async () => {
  const source = ENTRY_BY_ID.get('OWN-SLR-001');
  assert.ok(source, '缺少 OWN-SLR-001');
  assert.deepStrictEqual(source.tags.layer, ['dao'], 'OWN-SLR-001 tags.layer 应归一为 ["dao"]');

  const layerSeq = ['dao', 'fa', 'shu', 'qi'];
  const entry = {
    ...source,
    oneLineAnswer: source.ola || '',
    layerPath: layerSeq.map(layer => ({ layer, label: { dao: '道', fa: '法', shu: '术', qi: '器' }[layer], active: layer === 'dao' })),
    relatedEntriesResolved: [],
  };

  const html = fs.readFileSync(path.join(ROOT, 'entry/index.html'), 'utf8');
  const { virtualConsole, errors } = collectConsoleErrors();
  const dom = new JSDOM(html, {
    url: 'https://fengsheng.tech/entry/?id=OWN-SLR-001',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      window.scrollTo = () => {};
      window.fetch = async input => {
        const url = new URL(String(input), 'https://fengsheng.tech');
        if (url.pathname === '/api/entry') return jsonResponse(entry);
        if (url.pathname === '/api/entry/related') return jsonResponse({ entries: [], related: [] });
        if (url.pathname === '/data/truth.json') return jsonResponse(TRUTH);
        return notFound();
      };
    },
  });
  const doc = dom.window.document;
  try {
    await waitFor(() => doc.querySelector('#mainContent .entry-name'));
    const activeSteps = [...doc.querySelectorAll('.layer-step.active')];
    assert.strictEqual(activeSteps.length, 1, '层级导轨应只有一步高亮');
    assert.strictEqual(activeSteps[0].textContent.trim(), '道');

    const layerBadges = [...doc.querySelectorAll('.badge-layer')];
    assert.strictEqual(layerBadges.length, 1, '应只有一个层级徽标');
    assert.strictEqual(layerBadges[0].textContent.trim(), '道');
    assert.ok(layerBadges[0].classList.contains('dao'), '徽标 class 应是规范值 dao');

    assert.deepStrictEqual(errors, []);
  } finally {
    dom.window.close();
  }
});
