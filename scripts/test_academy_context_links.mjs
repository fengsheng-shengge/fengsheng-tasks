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

test('家装工作台旧岗位 ID 统一映射为学院权威岗位，未知值不猜测', () => {
  // 同源归一化来自 decor-stages.generated.js（页面运行时先加载它，再调用共享模块）
  new Function('window', readFileSync(resolve(root, 'academy/decor-stages.generated.js'), 'utf8'))(globalThis);
  const { normalizePosition } = loadHelper();
  assert.equal(typeof normalizePosition, 'function', '需要共享岗位归一化函数');
  // 2026-12-16 起家装五岗位统一：PROJ→FOREMAN（不再并入 CRAFTSMAN），QA→QA_INSPECTOR。
  const expected = {
    DSGN: 'DESIGNER',
    MGR: 'PM_DECOR',
    PROJ: 'FOREMAN',
    TRADES: 'CRAFTSMAN',
    QA: 'QA_INSPECTOR',
  };
  for (const [workbench, academy] of Object.entries(expected)) {
    assert.equal(normalizePosition('DECOR', workbench), academy);
  }
  assert.equal(normalizePosition('DECOR', 'DESIGNER'), 'DESIGNER');
  assert.equal(normalizePosition('DECOR', 'UNKNOWN'), 'UNKNOWN');
  assert.equal(normalizePosition('TRANSACTION', 'DSGN'), 'DSGN');
});

function createContextPage(page, query) {
  const filePath = page.endsWith('/') ? `${page}index.html` : page;
  const html = readFileSync(resolve(root, filePath.replace(/^\//, '')), 'utf8');
  const contextCode = readFileSync(resolve(root, 'academy/context-links.js'), 'utf8');
  const dom = new JSDOM(html, {
    url: `https://fengsheng.tech${page}${query}`,
    runScripts: 'dangerously',
    beforeParse(window) {
      window.eval(contextCode);
      if (page === '/home-design/') {
        const root = resolve(import.meta.dirname, '..');
        for (const file of [
          'academy/decor-stages.generated.js',
          'academy/decor-catalog.js', 'academy/decor-learning.js',
          'academy/exam-results.js', 'academy/learning-records.js',
          'academy/decor-scene-map.js', 'academy/decor-scene-results.js'
        ]) {
          window.eval(readFileSync(resolve(root, file), 'utf8'));
        }
      }
    },
  });
  return dom;
}

function absoluteUrl(href) {
  return new URL(href, 'https://fengsheng.tech/');
}

test('家装工作台切换五个角色后，课程、考核、测评和学院导航均携带权威岗位上下文', () => {
  const dom = createContextPage('/home-design/', '?role=DSGN&stage=d1');
  const { window } = dom;
  const expected = [
    ['DSGN', 'DESIGNER'],
    ['MGR', 'PM_DECOR'],
    ['PROJ', 'FOREMAN'],
    ['TRADES', 'CRAFTSMAN'],
    ['QA', 'QA_INSPECTOR'],
  ];

  for (const [workbench, academy] of expected) {
    window.switchPositionTstep(workbench);
    const links = [
      window.document.querySelector('#lc-learn a.bp-learn-item'),
      window.document.querySelector('#lc-learn-cta'),
      window.document.querySelector('#lc-practice-tasks a[href*="/academy/exam/"]'),
      window.document.querySelector('#lc-practice-tasks a[href*="/care-test/"]'),
      window.document.querySelector('.nav-links a[href*="/academy/"]'),
    ].filter(Boolean);
    assert.equal(links.length, 5, `${workbench}: 五类学习入口都必须存在`);

    for (const link of links) {
      const url = absoluteUrl(link.getAttribute('href'));
      assert.equal(url.searchParams.get('domain'), 'DECOR', `${workbench}: ${url.pathname}`);
      assert.equal(url.searchParams.get('position'), academy, `${workbench}: ${url.pathname}`);
      assert.equal(url.searchParams.has('role'), false, `${workbench}: 不得继续传旧 role`);
    }
  }
  window.close();
});

test('交易课程详情继续归一化旧 role，并把 position 传给练考画像', () => {
  const html = readFileSync(resolve(root, 'academy/core-courses/learn/index.html'), 'utf8');
  assert.ok(html.includes('<script src="/academy/context-links.js"></script>'), '课程详情必须加载共享岗位归一化');

  const dom = createContextPage(
    '/academy/core-courses/learn/',
    '?id=3&domain=TRANSACTION&role=BROKER'
  );
  const links = [...dom.window.document.querySelectorAll('#course-root a[href*="/academy/"]')];
  assert.ok(links.length >= 4, '课程页应生成考核、练习和画像入口');

  for (const link of links) {
    const url = absoluteUrl(link.getAttribute('href'));
    assert.equal(url.searchParams.get('domain'), 'TRANSACTION', url.pathname);
    assert.equal(url.searchParams.get('position'), 'BROKER', url.pathname);
    assert.equal(url.searchParams.has('role'), false, url.pathname);
  }
  dom.window.close();

  const explicit = createContextPage(
    '/academy/core-courses/learn/',
    '?id=3&domain=TRANSACTION&position=BROKER&role=DSGN'
  );
  const practice = explicit.window.document.querySelector('#course-root a[href*="/academy/practice/"]');
  const target = absoluteUrl(practice.getAttribute('href'));
  assert.equal(target.searchParams.get('position'), 'BROKER', '新 position 优先于旧 role');
  assert.equal(target.searchParams.has('role'), false);
  explicit.window.close();
});

test('旧家装 DIM 课程链接不再渲染交易章节，由家装课程模块接管', () => {
  const html = readFileSync(resolve(root, 'academy/core-courses/learn/index.html'), 'utf8');
  const renderAt = html.indexOf('function render()');
  const decorBranch = html.indexOf("decorParams.get('domain') === 'DECOR'", renderAt);
  const legacyId = html.indexOf('var id = getQueryId();', renderAt);
  assert.ok(decorBranch > renderAt && decorBranch < legacyId, 'DECOR 必须在旧 COURSES 渲染前分支');
  assert.match(html, /window\.__renderDecorLearn/);
});
