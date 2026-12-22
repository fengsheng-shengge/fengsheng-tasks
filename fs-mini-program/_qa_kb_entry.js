const { chromium } = require('playwright');
const BASE = 'http://127.0.0.1:8899/';

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text();
    // 已知非缺陷：本地测试环境缺备案图标（mp-weixin 端不涉及）
    if (/beian-icon|404 \(File not found\)/.test(t)) return;
    errors.push('CONSOLE: ' + t);
  });

  let pass = 0, fail = 0;
  const check = (name, ok, detail) => {
    if (ok) { pass++; console.log('PASS', name, detail || ''); }
    else { fail++; console.log('FAIL', name, detail || ''); }
  };

  await page.goto(BASE + '#/pages/knowledge/index', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);

  // 1. 知识页真实域计数（应为 37 域 / 6427 条）
  const header = await page.locator('.section-more').first().textContent().catch(() => '');
  check('知识页真实计数', /37\s*域\s*6427\s*条/.test(header || ''), 'got=' + header);

  // 2. 域卡数量 = 37
  const cards = await page.locator('.dict-card').count();
  check('域卡数=37', cards === 37, 'got=' + cards);

  // 3. 点第一个域卡 → 列表页
  await page.locator('.dict-card').first().click();
  await page.waitForTimeout(1500);
  const listUrl = page.url();
  check('进入列表页', listUrl.includes('pages/knowledge/list'), 'url=' + listUrl);

  // 4. 列表有真实词条
  const items = await page.locator('.ls-item').count();
  check('列表词条>0', items > 0, 'got=' + items);
  const firstName = await page.locator('.ls-name').first().textContent().catch(() => '');
  const meta = await page.locator('.ls-meta').textContent().catch(() => '');
  check('列表真实数据标注', /权威源真实数据/.test(meta || ''), 'meta=' + meta);

  // 5. 点第一条 → 详情页真实字段
  await page.locator('.ls-item').first().click();
  await page.waitForTimeout(1500);
  const detailUrl = page.url();
  check('进入详情页', detailUrl.includes('pages/knowledge/detail'), 'url=' + detailUrl);
  const detailTitle = await page.locator('.kd-title').textContent().catch(() => '');
  const detailBody = await page.locator('.page').textContent().catch(() => '');
  check('详情标题非空', detailTitle && !detailTitle.includes('加载中'), 'title=' + detailTitle);
  check('详情无示意占位', !/示意|示意占位|待接网站/.test(detailBody || ''), 'body snippet=' + (detailBody || '').slice(0, 80));
  check('详情真实字段(核验四要素)', /核验四要素|陈述要点|对谁有价值/.test(detailBody || ''), 'ok');

  // 6. JS 错误
  check('零JS错误', errors.length === 0, errors.slice(0, 3).join(' | '));

  console.log('\nRESULT pass=' + pass + ' fail=' + fail + ' errors=' + errors.length);
  console.log('firstDomainCard=', firstName);
  await browser.close();
  process.exit(fail > 0 ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
