const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const BASE = 'http://127.0.0.1:8899/#/pages/knowledge/index';
// 随权威源数据包动态取域数/条数（12-24 37域→36域）
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'src/data/kb/manifest.json'), 'utf8'));
const DOMAIN_COUNT = Object.keys(manifest.domains || {}).length;
const TOTAL_COUNT = manifest.count;

// 用户视角 2 轮走查：每轮模拟真实用户从知识页出发的完整浏览路径
(async () => {
  const browser = await chromium.launch({ headless: true });
  const errors = [];
  let pass = 0, fail = 0;
  const check = (r, name, ok, detail) => {
    if (ok) { pass++; console.log(`[R${r}] PASS ${name}`, detail || ''); }
    else { fail++; console.log(`[R${r}] FAIL ${name}`, detail || ''); }
  };

  for (let round = 1; round <= 2; round++) {
    const page = await browser.newPage();
    page.on('pageerror', e => errors.push(`R${round} PAGEERROR: ` + e.message));
    page.on('console', m => {
      if (m.type() !== 'error') return;
      const t = m.text();
      if (/beian-icon|404 \(File not found\)/.test(t)) return; // 已知非缺陷
      errors.push(`R${round} CONSOLE: ` + t);
    });

    // 冷启动到知识页
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1000);

    // --- 1. 知识页首屏：真实计数 + 3 个 tab ---
    const header = await page.locator('.section-more').first().textContent().catch(() => '');
    check(round, '首屏真实计数随manifest', new RegExp(DOMAIN_COUNT + '\\s*域\\s*' + TOTAL_COUNT + '\\s*条').test(header || ''), 'got=' + header + ' expect=' + DOMAIN_COUNT + '域' + TOTAL_COUNT + '条');
    const tabs = await page.locator('.kg-tab').count();
    check(round, '三个tab齐全', tabs === 3, 'got=' + tabs);

    // --- 2. 三个域卡（首/中/尾）逐域浏览 ---
    for (const idx of [0, Math.floor((DOMAIN_COUNT - 1) / 2), DOMAIN_COUNT - 1]) {
      const cards = page.locator('.dict-card');
      const total = await cards.count();
      if (idx >= total) { check(round, `域卡#${idx}存在`, false, 'total=' + total); continue; }
      const domainName = (await cards.nth(idx).locator('.dict-name').textContent().catch(() => '')).trim();
      await cards.nth(idx).click();
      await page.waitForTimeout(1200);
      // 12-31 分包改造：词条列表/详情在数据分包 package-kbN（正文不入主包）
      const onList = /package-kb\d+\/pages\/list/.test(page.url());
      check(round, `域[${domainName}]进入列表`, onList, 'url=' + page.url().split('#')[1]);
      const itemCount = await page.locator('.ls-item').count();
      check(round, `域[${domainName}]列表有词条`, itemCount > 0, 'got=' + itemCount);

      // --- 3. 搜索过滤（取首词条名前2字）---
      if (itemCount > 0) {
        const firstName = (await page.locator('.ls-name').first().textContent().catch(() => '')).trim();
        const kw = firstName.slice(0, 2);
        const input = page.locator('.ls-search input');
        await input.fill(kw, { force: true }); // uni-app input 可见性检查绕过
        await page.waitForTimeout(400);
        const filtered = await page.locator('.ls-item').count();
        check(round, `域[${domainName}]搜索"${kw}"过滤生效`, filtered > 0 && filtered <= itemCount, `${filtered}/${itemCount}`);
        await input.fill('', { force: true }); // 清搜索
        await page.waitForTimeout(300);

        // --- 4. 进详情：真实字段 + 无示意占位 + 空值降级不编造 ---
        await page.locator('.ls-item').first().click();
        await page.waitForTimeout(1200);
        const onDetail = /package-kb\d+\/pages\/detail/.test(page.url());
        check(round, `域[${domainName}]进入详情`, onDetail, 'id=' + (page.url().split('id=')[1] || ''));
        const body = await page.locator('.page').textContent().catch(() => '');
        check(round, `域[${domainName}]详情无示意占位`, !/示意占位|待接网站|待生成|示意·待口径/.test(body || ''), 'len=' + (body || '').length);
        check(round, `域[${domainName}]详情有核验四要素`, /核验四要素/.test(body || ''), 'ok');
        // 空值降级：不应出现 undefined/NaN/[object Object]
        check(round, `域[${domainName}]无脏值渲染`, !/undefined|NaN|\[object Object\]/.test(body || ''), 'ok');
        const foot = await page.locator('.kd-foot').textContent().catch(() => '');
        check(round, `域[${domainName}]真实数据标注`, /权威源真实数据/.test(foot || ''), 'foot=' + (foot || '').slice(0, 30));

        // --- 5. 浏览器返回 → 回列表 → 回知识页 ---
        await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
        await page.waitForTimeout(600);
        const backToList = /package-kb\d+\/pages\/list/.test(page.url());
        check(round, `域[${domainName}]返回到列表`, backToList, 'url=' + page.url().split('#')[1]);
      }
      // 回知识页准备下一域（冷启动，避免二级页 tabbar 隐藏问题）
      await page.goto(BASE, { waitUntil: 'networkidle' });
      await page.waitForTimeout(600);
    }

    // --- 6. tab 切换（品质测评 / 案例灵感）---
    await page.locator('.kg-tab').nth(1).click();
    await page.waitForTimeout(300);
    const assessVisible = await page.locator('.section-title').first().textContent().catch(() => '');
    check(round, 'tab[品质测评]切换', /品质测评/.test(assessVisible || ''), 'got=' + assessVisible);
    await page.locator('.kg-tab').nth(2).click();
    await page.waitForTimeout(300);
    const casesVisible = await page.locator('.section-title').first().textContent().catch(() => '');
    check(round, 'tab[案例灵感]切换', /案例灵感/.test(casesVisible || ''), 'got=' + casesVisible);
    await page.locator('.kg-tab').nth(0).click();

    // --- 7. 案例展开/收起（先切到案例tab再计数）---
    await page.locator('.kg-tab').nth(2).click(); // 案例灵感
    await page.waitForTimeout(300);
    const caseCount = await page.locator('.kg-case').count();
    check(round, '案例列表有内容', caseCount > 0, 'got=' + caseCount);
    if (caseCount > 0) {
      await page.locator('.kg-case').first().click();
      await page.waitForTimeout(200);
      const expanded = await page.locator('.kg-case-full').first().isVisible().catch(() => false);
      check(round, '案例可展开全文', expanded, 'ok');
    }

    check(round, '零JS错误', true, 'errors so far=' + errors.length); // 汇总在最后统一判定
    await page.close();
  }

  // 全局零 JS 错误判定
  check('G', '两轮零JS错误', errors.length === 0, errors.slice(0, 5).join(' | '));

  console.log('\nRESULT pass=' + pass + ' fail=' + fail + ' errors=' + errors.length);
  await browser.close();
  process.exit(fail > 0 ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
