import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const html = readFileSync(resolve(root, 'academy/profile/index.html'), 'utf8');

function loadRadar(window) {
  const start = html.indexOf('function renderRadar(');
  const end = html.indexOf('function renderDimTable(', start);
  assert.ok(start >= 0 && end > start, '应从画像页读取真实 renderRadar 函数');
  window.eval(html.slice(start, end));
}

function setup(t) {
  const dom = new JSDOM('<!doctype html><svg id="radar"></svg>', {
    url: 'https://fengsheng.tech/academy/profile/',
    runScripts: 'outside-only',
  });
  t.after(() => dom.window.close());
  loadRadar(dom.window);
  return dom.window;
}

const dims = ['DIM-1', 'DIM-2', 'DIM-3', 'DIM-4', 'DIM-5', 'DIM-6', 'DIM-7'];
const icons = Object.fromEntries(dims.map((d) => [d, '']));

test('雷达图没有数据时保留坐标轴，但不画伪造成绩点或面积', (t) => {
  const w = setup(t);
  const scores = Object.fromEntries(dims.map((d) => [d, null]));
  w.renderRadar('radar', scores, dims, icons, '#1a3d24', 'rgba(26,61,36,.22)');

  const svg = w.document.getElementById('radar');
  assert.equal(svg.querySelectorAll('.radar-data-point').length, 0);
  assert.equal(svg.querySelectorAll('.radar-data-area').length, 0);
  assert.equal(svg.querySelectorAll('text.radar-axis-label').length, 7);
  assert.match(svg.textContent, /暂无测评\/考核数据/);
});

test('真实 0 分位于圆心，缺失维度不产生数据点；不足三维不画面积', (t) => {
  const w = setup(t);
  const scores = Object.fromEntries(dims.map((d) => [d, null]));
  scores['DIM-1'] = 0;
  scores['DIM-2'] = 80;
  w.renderRadar('radar', scores, dims, icons, '#1a3d24', 'rgba(26,61,36,.22)');

  const svg = w.document.getElementById('radar');
  const points = [...svg.querySelectorAll('.radar-data-point')];
  assert.equal(points.length, 2, '只绘制真实实测的两个维度');
  assert.equal(svg.querySelectorAll('.radar-data-area').length, 0, '少于 3 个实测维度不画误导性面积');

  const zero = points.find((p) => p.getAttribute('data-dim') === 'DIM-1');
  assert.ok(zero);
  assert.equal(Number(zero.getAttribute('cx')), 190);
  assert.equal(Number(zero.getAttribute('cy')), 190);
  assert.notEqual(Number(zero.getAttribute('r')), 12, '0 分不得被最小半径伪造成非零成绩');
  assert.match(svg.textContent, /实测 2\/7 维/);
});

test('共享域画像顶部声明旧七维口径，交易/资产不显示提示', (t) => {
  const start = html.indexOf('// 共享域仍用 DIM-1..7 旧口径渲染');
  const end = html.indexOf('})();', start) + '})();'.length;
  assert.ok(start >= 0 && end > start, '画像页应包含共享域口径提示脚本');
  const noticeScript = html.slice(start, end);

  const render = (domain) => {
    const dom = new JSDOM('<!doctype html><div id="academy-dim-legacy-notice"></div>', {
      url: `https://fengsheng.tech/academy/profile/?domain=${domain}`,
      runScripts: 'outside-only',
    });
    t.after(() => dom.window.close());
    dom.window.eval(`var CURRENT_DOMAIN = ${JSON.stringify(domain)};\n${noticeScript}`);
    return dom.window.document.getElementById('academy-dim-legacy-notice');
  };

  ['DECOR', 'AFTER', 'SPECIAL'].forEach((domain) => {
    const notice = render(domain);
    assert.equal(notice.textContent, '本页仍按旧七维口径展示，v1.4.2 新维度画像待迁移', domain);
    assert.equal(notice.style.display, 'block', domain);
  });
  ['TRANSACTION', 'ASSET'].forEach((domain) => {
    const notice = render(domain);
    assert.equal(notice.textContent, '', domain);
    assert.equal(notice.style.display, 'none', domain);
  });
});
