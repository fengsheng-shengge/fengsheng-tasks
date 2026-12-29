import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const html = readFileSync(resolve(root, 'academy/profile/index.html'), 'utf8');
const softProbes = readFileSync(resolve(root, 'js/soft-probes.js'), 'utf8');

const SOFT_DIMS = ['共情能力', '判断能力', '责任担当', '职业素养', '服务意识'];
const SOFT_CODES = { 共情能力: 'SOFT-1', 判断能力: 'SOFT-2', 责任担当: 'SOFT-3', 职业素养: 'SOFT-4', 服务意识: 'SOFT-5' };

function sliceFunction(source, name) {
  const start = source.indexOf('function ' + name + '(');
  assert.ok(start >= 0, '画像页缺少 ' + name);
  let depth = 0;
  let body = -1;
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) { body = i + 1; break; }
  }
  assert.ok(body > start);
  return source.slice(start, body);
}

function setup(t, probes) {
  const dom = new JSDOM('<!doctype html><div id="dim-soft-table"></div>', {
    url: 'https://fengsheng.tech/academy/profile/?domain=TRANSACTION&position=BK',
    runScripts: 'outside-only',
  });
  t.after(() => dom.window.close());
  const w = dom.window;
  w.eval(softProbes);
  w.localStorage.setItem('fs_soft_probes_v1', JSON.stringify({ version: 1, updatedAt: '2026-12-22T00:00:00.000Z', probes }));
  w.SOFT_DIMS = SOFT_DIMS;
  w.SOFT_CODES = SOFT_CODES;
  w.CURRENT_DOMAIN = 'TRANSACTION';
  w.CURRENT_POSITION = 'BK';
  w.eval(sliceFunction(html, 'softProbeSummary'));
  w.eval(sliceFunction(html, 'computeSoftScores'));
  w.eval(sliceFunction(html, 'renderDimTable'));
  return w;
}

const probe = (id, dimension, level) => ({ probeId: id, packId: 'PK-BK-03', dimension, level, ts: '2026-12-22T00:00:00.000Z' });

test('画像探针 <3 题：软技能表显示 —(n/3)，不显示 0 分', (t) => {
  const w = setup(t, { 'PROBE-SOFT5-BK03-01': probe('PROBE-SOFT5-BK03-01', 'SOFT-5', 2) });
  const scores = w.computeSoftScores({ care: {}, exam: {} });
  assert.equal(scores['服务意识'], null, '不足 3 题不出分');

  const meta = {};
  SOFT_DIMS.forEach((name, i) => { meta[name] = w.softProbeSummary()['SOFT-' + (i + 1)]; });
  w.renderDimTable('dim-soft-table', scores, SOFT_DIMS, SOFT_CODES, meta);
  const text = w.document.getElementById('dim-soft-table').textContent;
  assert.match(text, /—\(1\/3\)/);
  assert.match(text, /探针 1\/3 题，未达 3 题不出分/);
  assert.doesNotMatch(text, /0 分/);
});

test('画像探针 ≥3 题：按全部探针题均分计入软技能维度', (t) => {
  const w = setup(t, {
    'P-1': probe('P-1', 'SOFT-5', 2),
    'P-2': probe('P-2', 'SOFT-5', 1),
    'P-3': probe('P-3', 'SOFT-5', 0),
  });
  const scores = w.computeSoftScores({ care: {}, exam: {} });
  assert.equal(scores['服务意识'], 53, '（100+60+0）/3 四舍五入');
  assert.equal(scores['共情能力'], null, '没有探针的维度不出分');
});

test('A6 探针 1–2 题时该维不出分、不进综合分（不拿旧测评分顶替）', (t) => {
  const w = setup(t, { 'P-1': probe('P-1', 'SOFT-5', 0) });
  const scores = w.computeSoftScores({ care: { soft_dim_scores: { 服务意识: 80 } }, exam: {} });
  assert.equal(scores['服务意识'], null, '有 1 题探针但不足 3 题 → 显示 —(1/3)，不出分');

  const meta = {};
  SOFT_DIMS.forEach((name, i) => { meta[name] = w.softProbeSummary()['SOFT-' + (i + 1)]; });
  w.renderDimTable('dim-soft-table', scores, SOFT_DIMS, SOFT_CODES, meta);
  const text = w.document.getElementById('dim-soft-table').textContent;
  assert.match(text, /—\(1\/3\)/);
  assert.doesNotMatch(text, /80/, '旧测评分不得冒充探针分');

  const two = setup(t, { 'P-1': probe('P-1', 'SOFT-5', 2), 'P-2': probe('P-2', 'SOFT-5', 1) });
  assert.equal(two.computeSoftScores({ care: { soft_dim_scores: { 服务意识: 90 } }, exam: {} })['服务意识'], null, '2 题仍不出分');
});

test('画像页已加载 soft-probes.js，软表调用带探针汇总', () => {
  assert.match(html, /<script src="\/js\/soft-probes\.js"><\/script>/);
  assert.match(html, /renderDimTable\('dim-soft-table', soft, SOFT_DIMS, SOFT_CODES, _probeMeta\)/);
});
