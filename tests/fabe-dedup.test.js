/**
 * #430 F 区 / 详细解读 去重断言
 * ============================================================================
 * 背景：entry/index.html 的 F 区展示 oneLineAnswer（API 由 ola 映射）+ def，
 * 下方「详细解读」展示 detail。主库里与 F 区逐字相同的 detail 为 0 条，但只差
 * 标点/空白的近似重复有一批（样本 ABIL-AZ-001：detail 只比 oneLineAnswer 多一个
 * 句号），旧逻辑会把同一段正文在页面上显示两遍。
 *
 * 统计口径（与页面里的 buildFabeDetailRender 完全一致）：
 *   归一 = 去掉空白 + 去掉中英标点与 % 等符号 + 转小写
 *   A 完全重复     ：归一后 detail === F 文本（F 文本 = oneLineAnswer/ola + def）
 *   B detail 无增量：归一后 detail 是 F 文本的子串（不含相等）
 *   C 前缀增量     ：归一后 detail 以 F 文本开头且不相等 → 只渲染剩余增量
 *   D 长文中段包含 ：F 短句出现在长文中段，长文另有独有内容 → 全文渲染
 *                    （D 组口径已定 2026-12-16：80 条保留全文、不截断）
 * 重复渲染判定 = A 仍整段渲染 + B 仍整段渲染 + C 仍整段渲染，要求为 0。
 * 注：本文件只做渲染层断言，不改 data/；已接入 ci.yml 的 arch-validation job（不新增 job / check 名）。
 *
 * 运行：node --test tests/fabe-dedup.test.js
 * ============================================================================
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const PAGE_HTML = fs.readFileSync(path.join(ROOT, 'entry/index.html'), 'utf8');
const ENTRIES = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'entries.json'), 'utf8'));

// evidence 组件按浏览器全局挂载，先备好全局 window 再加载（与 scripts/test_evidence_export.js 同法）
const globalDom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://fengsheng.tech/entry/' });
global.window = globalDom.window;
global.document = globalDom.window.document;
const evidenceAdapter = require(path.join(ROOT, 'lib', 'evidence', 'data-adapter.js'));
window.EvidenceAdapter = evidenceAdapter;
require(path.join(ROOT, 'lib', 'evidence', 'evidence-link.js'));
const EvidenceLink = window.EvidenceLink;

const NOISE = /[\s。，、；：！？·—…\-–_,.;:!?()（）\[\]【】「」『』“”‘’"'《》<>\/\\|~`*#@&%$^+=]/;
const normalize = (s) => String(s == null ? '' : s).replace(new RegExp(NOISE.source, 'g'), '').toLowerCase();
const fTextOf = (e) => [e.oneLineAnswer || e.ola || '', e.def || ''].filter(Boolean).join('');

// 用真页面 + 桩 fetch 打开词条页，返回 { dom, doc, main, hook }
async function openEntryPage(entry) {
  const dom = new JSDOM(PAGE_HTML, {
    url: 'https://fengsheng.tech/entry/' + encodeURIComponent(entry.id),
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  w.EvidenceAdapter = evidenceAdapter;
  w.EvidenceLink = EvidenceLink;
  w.fetch = async (url) => {
    const parsed = new URL(String(url), 'https://fengsheng.tech');
    const hit = parsed.pathname === '/api/entry' && parsed.searchParams.get('id') === entry.id;
    if (parsed.pathname === '/api/entry') {
      return { ok: hit, status: hit ? 200 : 404, json: async () => (hit ? JSON.parse(JSON.stringify(entry)) : { error: 'not found' }) };
    }
    return { ok: true, status: 200, json: async () => ({ id: entry.id, related: [] }) };
  };
  for (const script of [...w.document.querySelectorAll('script:not([src])')]) {
    if (script.textContent.includes('renderEntryDetail')) w.eval(script.textContent);
  }
  await new Promise((resolve) => setTimeout(resolve, 150));
  return { dom, doc: w.document, main: w.document.getElementById('mainContent'), hook: w.__fabeDetailDedupe };
}

test('数组型 tags.layer：详情页高亮全部当前层级', async () => {
  for (const [entryId, expected] of [
    ['PRE-FINA-082', ['道']],
    ['CAR-SKILL-015', ['道', '术']],
  ]) {
    const entry = ENTRIES.find((e) => e.id === entryId);
    assert.ok(entry, `回归样本 ${entryId} 必须存在于 data/entries.json`);
    assert.ok(Array.isArray(entry.tags && entry.tags.layer), `${entryId} 应使用数组型 layer`);
    const { dom, doc } = await openEntryPage(entry);
    try {
      const active = [...doc.querySelectorAll('.layer-step.active')].map((el) => el.textContent.trim());
      assert.deepEqual(active, expected, `${entryId} 的层高亮不正确`);
    } finally {
      dom.window.close();
    }
  }
});

test('字符串型 tags.layer：详情页保持原有单层高亮', async () => {
  const source = ENTRIES.find((e) => e.id === 'PRE-FINA-082');
  const entry = { ...source, tags: { ...source.tags, layer: 'dao' } };
  const { dom, doc } = await openEntryPage(entry);
  try {
    const active = [...doc.querySelectorAll('.layer-step.active')].map((el) => el.textContent.trim());
    assert.deepEqual(active, ['道']);
  } finally {
    dom.window.close();
  }
});

test('ABIL-AZ-001：F 区正文只出现一次，详细解读不再重复渲染', async () => {
  const entry = ENTRIES.find((e) => e.id === 'ABIL-AZ-001');
  assert.ok(entry, '回归样本 ABIL-AZ-001 必须存在于 data/entries.json');
  const { dom, doc, main } = await openEntryPage(entry);
  try {
    assert.ok(main, '词条页必须有 #mainContent');
    const fSection = main.querySelector('.fabe-section');
    assert.ok(fSection, 'FABE 卡片 F 区必须渲染');
    const fBody = fSection.textContent;
    const countOf = (hay, needle) => hay.split(needle).length - 1;
    assert.equal(countOf(fBody, entry.ola), 1, 'F 区应恰好展示一次一句话答案');
    assert.equal(main.querySelector('.detail-section'), null, '完全重复（只差句号）的 detail 不应再渲染“详细解读”');
    assert.ok(!main.textContent.includes(entry.detail), '正文不得再出现一遍 detail 原文');
    assert.ok(doc.body.textContent.includes(entry.ola), '一句话答案仍在页面上');
  } finally {
    dom.window.close();
  }
});

test('遍历主库：归一后与 F 区重复的 detail 一律不重复渲染（计数清零）', async () => {
  const anchor = ENTRIES.find((e) => e.id === 'ABIL-AZ-001');
  const { dom, hook } = await openEntryPage(anchor);
  try {
    assert.equal(typeof hook, 'function', '页面必须暴露 buildFabeDetailRender 自测钩子');

    const stat = { A: 0, B: 0, C: 0, D: 0, other: 0 };
    const dupRendered = [];      // 重复渲染计数：四组里仍把 F 区正文再整段渲染一遍的条目
    const cNotIncremental = [];
    const dNotDistinct = [];
    const dMostlyF = [];

    for (const entry of ENTRIES) {
      const fText = fTextOf(entry);
      const detail = String(entry.detail == null ? '' : entry.detail).trim();
      const fNorm = normalize(fText);
      const dNorm = normalize(detail);
      const result = hook(entry.detail, fText);
      const rendered = String(result.text || '');
      const rendersFull = rendered === detail && detail !== '';

      if (fNorm && dNorm === fNorm) {
        stat.A += 1;
        if (rendered !== '') dupRendered.push([entry.id, 'A', result.mode]);
      } else if (fNorm && dNorm && fNorm.indexOf(dNorm) !== -1) {
        stat.B += 1;
        if (rendered !== '') dupRendered.push([entry.id, 'B', result.mode]);
      } else if (fNorm && dNorm && dNorm.indexOf(fNorm) === 0) {
        stat.C += 1;
        if (rendered === '' || rendersFull) {
          cNotIncremental.push([entry.id, result.mode]);
          dupRendered.push([entry.id, 'C', result.mode]);
        }
      } else if (fNorm && dNorm && fNorm.indexOf(dNorm) === -1 && dNorm.indexOf(fNorm) > 0) {
        stat.D += 1;
        // D 组是「F 短句嵌在长文中段」：长文含大量独有内容（F 归一后占比 < 50%），
        // 判为非重复渲染、全文保留；若 F 占比过半则说明 detail 主要是 F 的复述，必须去重。
        if (result.mode !== 'distinct') {
          dNotDistinct.push([entry.id, result.mode]);
          dupRendered.push([entry.id, 'D', result.mode]);
        }
        if (fNorm.length / dNorm.length >= 0.5) {
          dMostlyF.push([entry.id, (fNorm.length / dNorm.length).toFixed(2)]);
          dupRendered.push([entry.id, 'D-ratio', (fNorm.length / dNorm.length).toFixed(2)]);
        }
      } else {
        stat.other += 1;
      }
    }

    console.log(`\n  [口径统计] 归一后 F⊆detail（旧口径 265 条 / 标点归一后 ${stat.A + stat.C + stat.D} 条）= `
      + `A 完全重复 ${stat.A} + C 前缀增量 ${stat.C} + D 长文中段 ${stat.D}`);
    console.log(`  [口径统计] 归一后 detail⊆F（detail 无增量）${stat.B} 条；其余 ${stat.other} 条`);
    console.log(`  [口径统计] 重复渲染计数 ${dupRendered.length}`
      + `（A 仍渲染 ${dupRendered.filter((x) => x[1] === 'A').length}`
      + ` / B 仍渲染 ${dupRendered.filter((x) => x[1] === 'B').length}`
      + ` / C 未走增量 ${dupRendered.filter((x) => x[1] === 'C').length}`
      + ` / D 异常 ${dupRendered.filter((x) => String(x[1]).startsWith('D')).length}）`);

    assert.ok(stat.A > 0, '主库应存在归一后完全重复的样本，否则断言空转');
    assert.ok(stat.C > 0, '主库应存在前缀增量样本，否则断言空转');
    assert.deepEqual(dupRendered.slice(0, 10), [], `归一后重复的 detail 必须去重：${JSON.stringify(dupRendered.slice(0, 10))}`);
    assert.deepEqual(cNotIncremental.slice(0, 10), [], `F 是 detail 摘要前缀时必须只渲染增量：${JSON.stringify(cNotIncremental.slice(0, 10))}`);
    assert.deepEqual(dNotDistinct.slice(0, 10), [], `长文中段包含应走全文渲染：${JSON.stringify(dNotDistinct.slice(0, 10))}`);
    assert.deepEqual(dMostlyF.slice(0, 10), [], `F 占长文过半时必须去重：${JSON.stringify(dMostlyF.slice(0, 10))}`);
    assert.equal(dupRendered.length, 0, '归一后重复渲染计数必须为 0');
  } finally {
    dom.window.close();
  }
});

test('前缀增量与模糊包含的渲染文本仍保留独有内容（不丢信息）', async () => {
  const anchor = ENTRIES.find((e) => e.id === 'ABIL-AZ-001');
  const { dom, hook } = await openEntryPage(anchor);
  try {
    const prefixSample = ENTRIES.find((e) => e.id === 'BJ-DK-001');
    const detail = String(prefixSample.detail).trim();
    const out = hook(prefixSample.detail, fTextOf(prefixSample));
    assert.equal(out.mode, 'prefix');
    assert.ok(out.text.length > 0 && out.text.length < detail.length, '增量应短于全文');
    assert.ok(detail.includes(out.text), '增量必须是 detail 的连续片段，不得改写原文');
    assert.ok(!normalize(out.text).startsWith(normalize(fTextOf(prefixSample))), '增量不得再以 F 文本开头');

    const truncated = ENTRIES.find((e) => e.id === 'BJ-DK-005');
    const tOut = hook(truncated.detail, fTextOf(truncated));
    assert.ok(['prefix', 'preview'].includes(tOut.mode), '省略号截断的 F 文本应走增量或预览兜底');
    if (tOut.mode === 'prefix') {
      assert.ok(!/^[，。、；：]/.test(tOut.text), '增量不得以标点起头');
    }

    const distinct = hook('完全不同的长文内容，与 F 区无重叠。', 'F 区的一句话答案');
    assert.equal(distinct.mode, 'distinct');
    assert.equal(distinct.text, '完全不同的长文内容，与 F 区无重叠。', '不相关长文必须原样渲染');
  } finally {
    dom.window.close();
  }
});
