import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const helperPath = resolve(root, 'academy/context-links.js');
const require = createRequire(import.meta.url);
const pages = [
  'academy/index.html',
  'academy/core-courses/index.html',
  'academy/practice/index.html',
  'academy/exam/index.html',
  'academy/profile/index.html',
  'academy/match/index.html',
];

function loadHelper() {
  assert.ok(existsSync(helperPath), '六个学习页面需要共享 academy/context-links.js');
  const helper = require(helperPath);
  assert.equal(typeof helper.withContext, 'function', 'withContext 必须可用于链接回归测试');
  assert.equal(typeof helper.syncLinks, 'function', 'syncLinks 必须可用于真实导航同步');
  return helper;
}

test('普通学习链接保留已有业务参数，并同步 domain 与 position', () => {
  const { withContext } = loadHelper();
  const base = 'https://fengsheng.tech/academy/practice/?domain=AFTER&position=REPAIR';
  assert.equal(
    withContext('/academy/exam/?dim=DIM-3', base, { domain: 'AFTER', position: 'REPAIR' }),
    '/academy/exam/?dim=DIM-3&domain=AFTER&position=REPAIR'
  );
  assert.equal(
    withContext('/academy/core-courses/learn/?id=3', base, { domain: 'AFTER', position: 'REPAIR' }),
    '/academy/core-courses/learn/?id=3&domain=AFTER&position=REPAIR'
  );
  assert.equal(
    withContext('/academy/practice/?scene=repair-1&dim=DIM-5#steps', base, { domain: 'AFTER', position: 'REPAIR' }),
    '/academy/practice/?scene=repair-1&dim=DIM-5&domain=AFTER&position=REPAIR#steps'
  );
});

test('无岗位时清理旧 position/role，重复同步保持幂等', () => {
  const { withContext } = loadHelper();
  const base = 'https://fengsheng.tech/academy/exam/';
  const first = withContext('/academy/profile/?position=OLD&role=OLD&focus=1', base, {
    domain: 'AFTER', position: '',
  });
  assert.equal(first, '/academy/profile/?focus=1&domain=AFTER');
  const second = withContext(first, base, { domain: 'AFTER', position: '' });
  assert.equal(second, first);
});

test('只同步学习中心内部导航，不覆盖领域切换和显式岗位切换链接', () => {
  const { syncLinks } = loadHelper();
  const dom = new JSDOM(`<!doctype html><body>
    <a id="home" href="/academy/">学习首页</a>
    <a id="courses" href="/academy/core-courses/">课程</a>
    <a id="practice" href="/academy/practice/">练习</a>
    <a id="exam" href="/academy/exam/">考核</a>
    <a id="profile" href="/academy/profile/">画像</a>
    <a id="match" href="/academy/match/">匹配</a>
    <a id="domain-switch" data-domain="ASSET" href="/academy/core-courses/?domain=ASSET">资产</a>
    <a id="position-switch" data-exam-position="CLEANER" href="/academy/exam/?domain=AFTER&position=CLEANER">保洁</a>
    <a id="preserved" data-preserve-context href="/academy/exam/?domain=SPECIAL&position=COMMERCIAL">商业岗</a>
    <a id="care" href="/care-test/">测评</a>
    <a id="external" href="https://example.com/academy/exam/">外部</a>
    <a id="other" href="/knowledge/">知识</a>
  </body>`, { url: 'https://fengsheng.tech/academy/practice/' });

  syncLinks(dom.window.document, {
    base: dom.window.location.href,
    domain: 'AFTER',
    position: 'REPAIR',
  });

  for (const id of ['home', 'courses', 'practice', 'exam', 'profile', 'match']) {
    const url = new URL(dom.window.document.getElementById(id).getAttribute('href'), dom.window.location.origin);
    assert.equal(url.searchParams.get('domain'), 'AFTER', id);
    assert.equal(url.searchParams.get('position'), 'REPAIR', id);
  }
  assert.equal(dom.window.document.getElementById('domain-switch').getAttribute('href'), '/academy/core-courses/?domain=ASSET');
  assert.equal(dom.window.document.getElementById('position-switch').getAttribute('href'), '/academy/exam/?domain=AFTER&position=CLEANER');
  assert.equal(dom.window.document.getElementById('preserved').getAttribute('href'), '/academy/exam/?domain=SPECIAL&position=COMMERCIAL');
  assert.equal(dom.window.document.getElementById('care').getAttribute('href'), '/care-test/?domain=AFTER&position=REPAIR');
  assert.equal(dom.window.document.getElementById('external').getAttribute('href'), 'https://example.com/academy/exam/');
  assert.equal(dom.window.document.getElementById('other').getAttribute('href'), '/knowledge/');
});

test('能力测评保留已支持领域的岗位上下文，未建设领域由测评页明确拦截', () => {
  const { withContext } = loadHelper();
  const base = 'https://fengsheng.tech/academy/core-courses/';
  for (const [domain, position] of [
    ['TRANSACTION', 'BROKER'],
    ['DECOR', 'PM_DECOR'],
    ['SPECIAL', 'ELDER'],
    ['ASSET', 'PM'],
    ['AFTER', 'REPAIR'],
  ]) {
    const target = new URL(withContext('/care-test/', base, { domain, position }), base);
    assert.equal(target.searchParams.get('domain'), domain, `${domain} 不得静默回退交易测评`);
    assert.equal(target.searchParams.get('position'), position, `${position} 岗位不得丢失`);
    assert.equal(target.searchParams.has('role'), false, '客户角色筛选不得跨页误传');
  }
});

test('六个学习页面都接入共享导航同步', () => {
  for (const page of pages) {
    const html = readFileSync(resolve(root, page), 'utf8');
    const loader = '<script src="/academy/context-links.js"></script>';
    const loaderAt = html.indexOf(loader);
    assert.ok(loaderAt >= 0, `${page} 必须加载共享链接模块`);
    const callAt = html.indexOf('AcademyContext.syncLinks(');
    assert.ok(callAt > loaderAt, `${page} 必须在首次调用前加载共享模块`);
  }
});
