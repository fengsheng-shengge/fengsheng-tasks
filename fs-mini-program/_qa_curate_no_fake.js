const { chromium } = require('playwright');

// 演示级收敛 P0：旧版策展结果页不得出现编造分数/政策/房源参数
const BASE = 'http://127.0.0.1:8899/#/pages/curate/index';
const FORBIDDEN = ['86', '+37%', '记忆点 ×2', 'XX 小学', '2025 入学政策', '地铁 8 分钟', '南向三开间', '林先生 / 李小姐', '近 3 月成交'];

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    if (/beian-icon|404 \(File not found\)/.test(m.text())) return;
    errors.push('CONSOLE: ' + m.text());
  });

  let pass = 0, fail = 0;
  const check = (name, ok, detail) => {
    if (ok) { pass++; console.log('PASS', name, detail || ''); }
    else { fail++; console.log('FAIL', name, detail || ''); }
  };

  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);

  const entry = await page.locator('.featured-cta').nth(1).textContent().catch(() => '');
  check('旧版入口标注流程示意', /流程示意/.test(entry || ''), entry.trim().slice(0, 60));

  await page.getByText('体验示意流程 →').click();
  await page.waitForTimeout(300);
  await page.getByText('⚡ 生成见前策展包').click();
  await page.waitForTimeout(500);

  const result = await page.locator('.overlay.active .ovcontent').first().textContent().catch(() => '');
  check('结果页声明不产出对外依据', /流程示意 · 不产出对外依据/.test(result || ''), 'len=' + (result || '').length);
  const found = FORBIDDEN.filter(k => (result || '').includes(k));
  check('无编造分数/政策/房源参数', found.length === 0, 'found=' + JSON.stringify(found));
  check('真实功能保留(沟通频道/跟进/LTRUST)', /沟通频道/.test(result || '') && /LTRUST/.test(result || '') && /见后跟进/.test(result || ''), 'ok');
  check('零JS错误', errors.length === 0, errors.slice(0, 3).join(' | '));

  console.log('\nRESULT pass=' + pass + ' fail=' + fail + ' errors=' + errors.length);
  await browser.close();
  process.exit(fail > 0 ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
