const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = process.cwd();
const scriptPath = path.join(ROOT, 'dashboard/traffic-sources.js');
const fixture = `<!doctype html><html><body>
<section id="traffic-sources">
  <div id="traffic-sources-status" hidden></div>
  <div><strong id="traffic-web-uv">—</strong><span id="traffic-web-pv">—</span></div>
  <div><strong id="traffic-mp-uv">—</strong><span id="traffic-scroll-depth">—</span></div>
  <div><span id="traffic-clicks">—</span><span id="traffic-scroll-users">—</span></div>
  <div id="traffic-category-list"></div>
  <div id="traffic-source-list"></div>
</section></body></html>`;

function loadDom() {
  const dom = new JSDOM(fixture, { runScripts: 'outside-only', url: 'https://fengsheng.tech/dashboard/' });
  dom.window.fetch = async () => { throw new Error('fetch not configured'); };
  return dom;
}

function evaluateScript(window) {
  window.eval(fs.readFileSync(scriptPath, 'utf8'));
}

test('dashboard renders real source and quality metrics without innerHTML injection', () => {
  const dom = loadDom();
  evaluateScript(dom.window);
  const data = {
    available: true,
    window: { days: 30 },
    updated: '2026-12-19T10:00:00.000Z',
    totals: { clicks: 42 },
    web: { uv: 12, pv: 80 },
    mini_program: { uv: 5 },
    scroll: { users: 7, avg_max_depth: 68 },
    sources: {
      categories: [{ category: 'organic_search', pv: 40, share_pct: 50 }],
      by_pv: [{ key: 'baidu', label: '<img src=x onerror=alert(1)>', pv: 40 }],
    },
  };

  dom.window.FSTrafficSources.render(dom.window.document.getElementById('traffic-sources'), data);

  assert.equal(dom.window.document.querySelector('#traffic-web-uv').textContent, '12');
  assert.equal(dom.window.document.querySelector('#traffic-web-pv').textContent, '80');
  assert.equal(dom.window.document.querySelector('#traffic-mp-uv').textContent, '5');
  assert.equal(dom.window.document.querySelector('#traffic-scroll-depth').textContent, '68%');
  assert.equal(dom.window.document.querySelector('#traffic-clicks').textContent, '42');
  assert.equal(dom.window.document.querySelectorAll('#traffic-source-list img').length, 0);
  assert.match(dom.window.document.querySelector('#traffic-source-list').textContent, /<img src=x/);
});

test('dashboard source section follows the existing mainContent auth visibility boundary', () => {
  const html = fs.readFileSync(path.join(ROOT, 'dashboard/index.html'), 'utf8');
  const mainStart = html.indexOf('id="mainContent"');
  const trafficStart = html.indexOf('id="traffic-sources"');
  const mainEnd = html.indexOf('</main>', trafficStart);
  const scriptTag = '<script src="/dashboard/traffic-sources.js" defer></script>';

  assert.ok(mainStart >= 0 && trafficStart > mainStart && mainEnd > trafficStart);
  assert.ok(html.includes(scriptTag));
});

test('dashboard exposes explicit error state instead of rendering zeroes', async () => {
  const dom = loadDom();
  dom.window.fetch = async () => ({
    ok: false,
    status: 503,
    json: async () => ({ available: false, error: 'stats_sources_query_failed' }),
  });
  evaluateScript(dom.window);
  const root = dom.window.document.getElementById('traffic-sources');

  await dom.window.FSTrafficSources.load(root);

  assert.equal(root.getAttribute('data-state'), 'ready');
  assert.equal(root.getAttribute('aria-busy'), 'false');
  assert.equal(dom.window.document.querySelector('#traffic-sources-status').hidden, false);
  assert.match(dom.window.document.querySelector('#traffic-sources-status').textContent, /未将.*显示为 0/);
  assert.equal(dom.window.document.querySelector('#traffic-web-uv').textContent, '—');
});
