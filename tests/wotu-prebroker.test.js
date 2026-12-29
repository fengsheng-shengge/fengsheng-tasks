'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const PAGE_HTML = fs.readFileSync(path.join(ROOT, 'wotu/index.html'), 'utf8');
const PACKS = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/v3/packs.json'), 'utf8'));

async function openWotu(url) {
  const dom = new JSDOM(PAGE_HTML, {
    url,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  w.scrollTo = () => {};
  w.fetch = async (requestUrl) => {
    const parsed = new URL(String(requestUrl), 'https://fengsheng.tech');
    if (parsed.pathname === '/data/v3/packs.json' || parsed.pathname === '/api/wotu/packs') {
      return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(PACKS)) };
    }
    return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
  };
  for (const script of [...w.document.querySelectorAll('script:not([src])')]) {
    w.eval(script.textContent);
  }
  await new Promise(resolve => setTimeout(resolve, 120));
  return dom;
}

test('PRE-BROKER 直达页渲染 7 天日程、考核、带教比与结果边界', async () => {
  const dom = await openWotu('https://fengsheng.tech/wotu/PRE-BROKER/');
  try {
    const doc = dom.window.document;
    assert.match(doc.querySelector('#hero').textContent, /7 天/);
    assert.strictEqual(doc.querySelectorAll('.day-card').length, 7);
    assert.match(doc.querySelector('#pkg-section').textContent, /结业测评|考核/);
    assert.match(doc.querySelector('#mentor-box').textContent, /带教/);
    assert.match(doc.querySelector('#benefit-guarantee').textContent, /不作就业或收入承诺|不承诺/);
    assert.strictEqual(doc.title, '风声聚匠星云 · 预备经纪人 7 天训练');
    assert.strictEqual(doc.querySelector('link[rel="canonical"]').href,
      'https://fengsheng.tech/wotu/PRE-BROKER/');
  } finally {
    dom.window.close();
  }
});

test('sitemap 收录 PRE-BROKER，且不再收录三个 410 页面', () => {
  const sitemap = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
  assert.match(sitemap, /https:\/\/fengsheng\.tech\/wotu\/PRE-BROKER\//);
  for (const gone of ['quality-test', 'survey', 'shuowenjiedao']) {
    assert.doesNotMatch(sitemap, new RegExp(`https://fengsheng\\.tech/${gone}/`));
  }
});

test('旧 /wotu/?job=broker 仍渲染 30 天三包，不被新岗位替代', async () => {
  const dom = await openWotu('https://fengsheng.tech/wotu/?job=broker');
  try {
    const doc = dom.window.document;
    assert.strictEqual(doc.querySelectorAll('.pkg-card').length, 3);
    assert.strictEqual(doc.querySelectorAll('.day-card').length, 0);
    assert.match(doc.querySelector('#hero').textContent, /30 天入行/);
    assert.ok(doc.querySelector('[data-job="PRE-BROKER"]'), '新岗位应可从岗位 tab 进入');
  } finally {
    dom.window.close();
  }
});
