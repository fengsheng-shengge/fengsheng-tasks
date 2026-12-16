/**
 * entry/index.html canonical 断言（有 id / 无 id 两种）
 * ============================================================================
 * 背景：词条页是「一个静态页 + 运行时 id（?id= 或 /entry/<id>）」，静态 HTML 无法预置
 * canonical，因此由页面里的 applyCanonical() 运行时创建/更新/移除 <link rel="canonical">：
 *   有 id → 输出 https://fengsheng.tech/entry/?id=<id>（且只保留一条，重复调用不叠加）
 *   无 id → 不输出该标签（异常/缺参场景不能给搜索引擎一个错的规范地址）
 * 本测试直接抽页面里的真函数在沙箱里跑，不复制一份逻辑，避免断言与实现漂移。
 * 零第三方依赖（CI 的 arch-validation job 不跑本文件，不新增 job / check 名）。
 *
 * 运行：node --test tests/entry-canonical.test.js
 * ============================================================================
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const PAGE = path.join(ROOT, 'entry/index.html');
const HTML = fs.readFileSync(PAGE, 'utf8');

// 从页面源码按大括号配对抽出真函数（同 tests/arch-validation.test.js 的 dictFunctionSource 手法）
function extractFunction(source, name) {
  const marker = 'function ' + name + '(';
  const start = source.indexOf(marker);
  assert.notStrictEqual(start, -1, `entry/index.html 缺函数 ${name}`);
  assert.strictEqual(source.indexOf(marker, start + 1), -1, `entry/index.html 出现重复函数 ${name}`);
  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  assert.fail(`entry/index.html 函数 ${name} 未闭合`);
}

// 最小 document 桩：只实现 applyCanonical 用到的 querySelector / createElement / head.appendChild
function makeDocument() {
  const head = {
    children: [],
    appendChild(node) {
      this.children.push(node);
      node.parentNode = this;
      return node;
    },
  };
  const doc = {
    head,
    createElement(tagName) {
      const el = {
        tagName,
        parentNode: null,
        attrs: {},
        setAttribute(k, v) { this.attrs[k] = String(v); },
        getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
        remove() {
          const i = head.children.indexOf(this);
          if (i >= 0) head.children.splice(i, 1);
          this.parentNode = null;
        },
      };
      return el;
    },
    querySelector(sel) {
      if (sel !== 'link[rel="canonical"]') return null;
      return head.children.find((n) => n.attrs.rel === 'canonical') || null;
    },
  };
  return doc;
}

function loadApplyCanonical(doc) {
  const sandbox = { document: doc, encodeURIComponent };
  vm.createContext(sandbox);
  vm.runInContext(extractFunction(HTML, 'applyCanonical') + '\nthis.applyCanonical = applyCanonical;', sandbox);
  return sandbox.applyCanonical;
}

const canonicalLinks = (doc) => doc.head.children.filter((n) => n.attrs.rel === 'canonical');

test('有 id：输出 /entry/?id=<id> 的 canonical', () => {
  const doc = makeDocument();
  const applyCanonical = loadApplyCanonical(doc);
  const href = applyCanonical('OWN-DSP-014');

  assert.strictEqual(href, 'https://fengsheng.tech/entry/?id=OWN-DSP-014', 'applyCanonical 返回值不对');
  const links = canonicalLinks(doc);
  assert.strictEqual(links.length, 1, `canonical 应恰好 1 条，实际 ${links.length}`);
  assert.strictEqual(links[0].tagName, 'link', 'canonical 应挂在 <link> 上');
  assert.strictEqual(links[0].attrs.href, 'https://fengsheng.tech/entry/?id=OWN-DSP-014', 'canonical href 不对');
});

test('有 id：重复调用不叠加标签，只更新 href', () => {
  const doc = makeDocument();
  const applyCanonical = loadApplyCanonical(doc);
  applyCanonical('OWN-DSP-014');
  applyCanonical('PRE-CONT-001');

  const links = canonicalLinks(doc);
  assert.strictEqual(links.length, 1, `canonical 应仍为 1 条，实际 ${links.length}`);
  assert.strictEqual(links[0].attrs.href, 'https://fengsheng.tech/entry/?id=PRE-CONT-001', 'href 未随 id 更新');
});

test('有 id：含特殊字符时做 URL 编码', () => {
  const doc = makeDocument();
  const applyCanonical = loadApplyCanonical(doc);
  applyCanonical('A B&1/2');

  const links = canonicalLinks(doc);
  assert.strictEqual(links.length, 1, 'canonical 应恰好 1 条');
  assert.strictEqual(links[0].attrs.href, 'https://fengsheng.tech/entry/?id=A%20B%261%2F2', 'canonical 未做 URL 编码');
});

test('无 id：不输出 canonical 标签', () => {
  for (const empty of ['', null, undefined]) {
    const doc = makeDocument();
    const applyCanonical = loadApplyCanonical(doc);
    const href = applyCanonical(empty);
    assert.strictEqual(href, '', `缺 id 时返回值应为空串，实际 ${JSON.stringify(href)}`);
    assert.strictEqual(canonicalLinks(doc).length, 0, `缺 id（${String(empty)}）时不应输出 canonical`);
  }
});

test('无 id：清掉先前已生成的 canonical（失败态不留错地址）', () => {
  const doc = makeDocument();
  const applyCanonical = loadApplyCanonical(doc);
  applyCanonical('OWN-DSP-014');
  assert.strictEqual(canonicalLinks(doc).length, 1, '前置条件：应先有 1 条 canonical');

  applyCanonical('');
  assert.strictEqual(canonicalLinks(doc).length, 0, '缺 id 时应移除已有 canonical');
});

test('页面接线：静态 HTML 不预置 canonical，且按解析出的 id 调用 applyCanonical', () => {
  assert.ok(!/<link[^>]+rel=["']canonical["'][^>]*>/i.test(HTML), '静态 HTML 不应预置 canonical（id 只在运行时可知）');
  assert.ok(HTML.includes('applyCanonical(entryId);'), '页面未按解析出的 entryId 调用 applyCanonical');
});
