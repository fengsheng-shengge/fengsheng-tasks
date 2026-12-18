// CDP 浏览器验证：360px 布局、渲染、跨页切换、报名参数、控制台错误
const BASE = 'http://127.0.0.1:8125';
const version = await (await fetch('http://127.0.0.1:9229/json/version')).json();
const ws = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let nextId = 1;
const pending = new Map();
const events = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
  } else if (msg.method) {
    events.push(msg);
  }
};
function send(method, params = {}, sessionId) {
  const id = nextId++;
  const payload = { id, method, params };
  if (sessionId) payload.sessionId = sessionId;
  ws.send(JSON.stringify(payload));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
const S = sessionId;

await send('Runtime.enable', {}, S);
await send('Page.enable', {}, S);
await send('Log.enable', {}, S);
await send('Emulation.setDeviceMetricsOverride', {
  width: 360, height: 800, deviceScaleFactor: 2, mobile: true,
}, S);

const failures = [];
function check(name, ok, detail) {
  console.log(`${ok ? '✅' : '❌'} ${name} — ${detail}`);
  if (!ok) failures.push(name);
}

async function evaluate(expression) {
  const r = await send('Runtime.evaluate', {
    expression, awaitPromise: true, returnByValue: true, userGesture: true,
  }, S);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + JSON.stringify(r.exceptionDetails.exception));
  return r.result.value;
}

async function waitFor(expression, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try { if (await evaluate(`!!(${expression})`)) return true; } catch (e) {}
    await new Promise(r => setTimeout(r, 200));
  }
  return false;
}

async function navigate(url) {
  await send('Page.navigate', { url }, S);
  await new Promise(r => setTimeout(r, 600));
}

const overflowProbe = `(() => {
  const vw = window.innerWidth;
  const bad = [...document.querySelectorAll('body *')].filter(el => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    if (getComputedStyle(el).position === 'fixed') return false;
    return r.right > vw + 1 || r.left < -1;
  }).slice(0, 6).map(el => el.tagName.toLowerCase() + '.' + (el.className || '').toString().split(' ')[0] + ':' + Math.round(el.getBoundingClientRect().right));
  return { vw, scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), bad };
})()`;

const pageProbe = `(() => ({
  title: document.title,
  canonical: document.querySelector('link[rel=canonical]')?.getAttribute('href') || '',
  h1: document.querySelector('.hero h1')?.innerText || '',
  tagline: document.querySelector('.hero-sub')?.innerText || '',
  pkgCount: document.querySelectorAll('.pkg-card').length,
  pkgTitle: document.querySelector('.pkg-section .section-title')?.innerText || '',
  benefitCount: document.getElementById('benefit-count')?.textContent || '',
  benefits: document.querySelectorAll('#benefits .benefit').length,
  mentor: document.querySelector('#mentor-box .mentor-text')?.innerText || '',
  faqCount: document.querySelectorAll('.faq-item').length,
  navLease: !!document.querySelector('.job-tabs a[href="/wotu/lease/"]'),
  navBroker: !!document.querySelector('.job-tabs a[href="/wotu/broker/"]'),
  navAll: !!document.querySelector('.job-tabs a[href="/wotu/"]'),
  academy: (() => {
    const a = document.querySelector('a[href="/academy/"]');
    if (!a) return null;
    const r = a.getBoundingClientRect();
    return { text: a.innerText.trim(), visible: r.width > 0 && r.height > 0, href: a.getAttribute('href') };
  })()
}))()`;

async function testPage(path, expected) {
  await navigate(BASE + path);
  const ready = await waitFor(`document.querySelectorAll('.pkg-card').length === 3`);
  check(`${path} 渲染 3 包`, ready, ready ? '3 个 pkg-card' : '超时未渲染');
  const p = await evaluate(pageProbe);
  check(`${path} title`, p.title === expected.title, p.title);
  check(`${path} canonical`, p.canonical === expected.canonical, p.canonical);
  check(`${path} hero h1`, p.h1.includes(expected.h1), p.h1.replace(/\n/g, ' / '));
  check(`${path} tagline 来自 packs`, p.tagline === expected.tagline, p.tagline);
  check(`${path} 收益 4 项`, p.benefits === 4 && p.benefitCount === '4', `${p.benefits} 项 / count=${p.benefitCount}`);
  check(`${path} 导师`, p.mentor.includes('老经纪') && p.mentor.includes('店长'), p.mentor);
  check(`${path} FAQ 5 条`, p.faqCount === 5, `${p.faqCount} 条`);
  check(`${path} 互相切换 + 返回入口`, p.navLease && p.navBroker && p.navAll, `lease=${p.navLease} broker=${p.navBroker} all=${p.navAll}`);
  check(`${path} 学习成长中心入口`, !!(p.academy && p.academy.visible && p.academy.text.includes('学习成长中心') && p.academy.href === '/academy/'), JSON.stringify(p.academy));

  const academyStatus = await evaluate(`fetch('/academy/').then(r => r.status)`);
  check(`${path} /academy/ 返回 200`, academyStatus === 200, `HTTP ${academyStatus}`);

  const academyClickable = await evaluate(`(() => {
    const a = document.querySelector('a[href="/academy/"]');
    window.__academyClick = false;
    a.addEventListener('click', e => { e.preventDefault(); window.__academyClick = true; }, { once: true });
    a.click();
    return window.__academyClick;
  })()`);
  check(`${path} 学习成长中心入口可点击`, academyClickable === true, String(academyClickable));

  const o = await evaluate(overflowProbe);
  check(`${path} 360px 无横向溢出`, o.scrollWidth <= 361 && o.bad.length === 0, `vw=${o.vw} scrollWidth=${o.scrollWidth} bad=${JSON.stringify(o.bad)}`);
}

const expectedBroker = {
  title: '买卖经纪人 30 天实训 · 沃土计划 · 风声聚匠星云',
  canonical: 'https://fengsheng.tech/wotu/broker/',
  h1: '30 天入行 买卖经纪人',
  tagline: '1个月独立谈成第一单 · 2个月熟练带看议价',
};
const expectedLease = {
  title: '租赁管家 30 天实训 · 沃土计划 · 风声聚匠星云',
  canonical: 'https://fengsheng.tech/wotu/lease/',
  h1: '30 天入行 租赁管家',
  tagline: '1个月独立管理 50 套房源 · 2个月签 10 单',
};

// 清空此前事件，只统计本轮页面
events.length = 0;

await testPage('/wotu/broker/', expectedBroker);

// 报名：拦截 POST，检查 job 参数
await evaluate(`(() => {
  window.__posted = null;
  const orig = window.fetch;
  window.fetch = function (u, o) {
    if (String(u).indexOf('/api/wotu/signup') >= 0) {
      window.__posted = JSON.parse(o.body);
      return Promise.resolve(new Response(JSON.stringify({ ok: true, signupId: 'WTU-TEST' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    return orig.apply(this, arguments);
  };
  document.getElementById('signup-toggle').click();
})()`);
await waitFor(`document.getElementById('signup-form')`);
await evaluate(`(() => {
  const f = document.getElementById('signup-form');
  f.querySelector('[name=name]').value = '测试同学';
  f.querySelector('[name=phone]').value = '13800138000';
  f.querySelector('[name=city]').value = '北京';
  f.querySelector('[name=grad_year]').value = '2026';
  f.requestSubmit();
})()`);
const signupOk = await waitFor(`document.querySelector('.signup-result')`);
const posted = await evaluate(`window.__posted`);
check('broker 页面报名 POST job=broker', signupOk && posted && posted.job === 'broker', JSON.stringify(posted));
check('broker 页面报名字段齐全', posted && posted.name === '测试同学' && posted.phone === '13800138000' && posted.city === '北京', JSON.stringify(posted));

// 通过页内链接切到 lease
await evaluate(`document.querySelector('.job-tabs a[href="/wotu/lease/"]').click()`);
const leaseReady = await waitFor(`location.pathname === '/wotu/lease/' && document.querySelectorAll('.pkg-card').length === 3`);
check('页内链接 broker → lease', leaseReady, await evaluate('location.pathname'));

await testPage('/wotu/lease/', expectedLease);

await evaluate(`(() => {
  window.__posted = null;
  const orig = window.fetch;
  window.fetch = function (u, o) {
    if (String(u).indexOf('/api/wotu/signup') >= 0) {
      window.__posted = JSON.parse(o.body);
      return Promise.resolve(new Response(JSON.stringify({ ok: true, signupId: 'WTU-TEST' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    return orig.apply(this, arguments);
  };
  document.getElementById('signup-toggle').click();
})()`);
await waitFor(`document.getElementById('signup-form')`);
await evaluate(`(() => {
  const f = document.getElementById('signup-form');
  f.querySelector('[name=name]').value = '测试同学';
  f.querySelector('[name=phone]').value = '13800138000';
  f.querySelector('[name=city]').value = '上海';
  f.requestSubmit();
})()`);
const signup2 = await waitFor(`document.querySelector('.signup-result')`);
const posted2 = await evaluate(`window.__posted`);
check('lease 页面报名 POST job=lease', signup2 && posted2 && posted2.job === 'lease', JSON.stringify(posted2));

// 返回 /wotu/
await evaluate(`document.querySelector('.job-tabs a[href="/wotu/"]').click()`);
const backOk = await waitFor(`location.pathname === '/wotu/' && document.title.includes('沃土实训营')`);
check('页内链接 lease → /wotu/', backOk, await evaluate('location.pathname + " | " + document.title'));

const landingReady = await waitFor(`document.querySelector('a[href="/academy/"]')`);
check('/wotu/ 落地页渲染学习成长中心入口', landingReady, landingReady ? '入口存在' : '超时');
const landingProbe = await evaluate(pageProbe);
check('/wotu/ 落地页学习成长中心入口', !!(landingProbe.academy && landingProbe.academy.visible && landingProbe.academy.text.includes('学习成长中心') && landingProbe.academy.href === '/academy/'), JSON.stringify(landingProbe.academy));
const landingOverflow = await evaluate(overflowProbe);
check('/wotu/ 360px 无横向溢出', landingOverflow.scrollWidth <= 361 && landingOverflow.bad.length === 0, `vw=${landingOverflow.vw} scrollWidth=${landingOverflow.scrollWidth} bad=${JSON.stringify(landingOverflow.bad)}`);
const landingAcademyStatus = await evaluate(`fetch('/academy/').then(r => r.status)`);
check('/wotu/ 落地页 /academy/ 返回 200', landingAcademyStatus === 200, `HTTP ${landingAcademyStatus}`);


// #491 新增的 PRE-BROKER 7 天岗位包：确认 academy 入口也覆盖新 hero
await navigate(BASE + '/wotu/?job=PRE-BROKER');
const preReady = await waitFor(`document.querySelector('.hero h1') && document.querySelector('.hero h1').innerText.includes('7 天建立服务基本功') && document.querySelector('a[href="/academy/"]')`);
check('/wotu/?job=PRE-BROKER 渲染 7 天 hero', preReady, preReady ? 'hero 命中' : '超时');
const preProbe = await evaluate(pageProbe);
check('PRE-BROKER title', preProbe.title === '风声聚匠星云 · 预备经纪人 7 天训练', preProbe.title);
check('PRE-BROKER canonical', preProbe.canonical === 'https://fengsheng.tech/wotu/PRE-BROKER/', preProbe.canonical);
check('PRE-BROKER 学习成长中心入口', !!(preProbe.academy && preProbe.academy.visible && preProbe.academy.text.includes('学习成长中心') && preProbe.academy.href === '/academy/'), JSON.stringify(preProbe.academy));
const preOverflow = await evaluate(overflowProbe);
check('PRE-BROKER 360px 无横向溢出', preOverflow.scrollWidth <= 361 && preOverflow.bad.length === 0, `vw=${preOverflow.vw} scrollWidth=${preOverflow.scrollWidth} bad=${JSON.stringify(preOverflow.bad)}`);
const preAcademyStatus = await evaluate(`fetch('/academy/').then(r => r.status)`);
check('PRE-BROKER /academy/ 返回 200', preAcademyStatus === 200, `HTTP ${preAcademyStatus}`);

// 控制台错误（JS 异常 / console.error），忽略静态服务器 404 资源类日志
await new Promise(r => setTimeout(r, 500));
const errs = events.filter(e => e.method === 'Runtime.exceptionThrown' || (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error'));
const errText = errs.map(e => {
  if (e.method === 'Runtime.exceptionThrown') return e.params.exceptionDetails.text + ' ' + (e.params.exceptionDetails.exception?.description || '');
  return e.params.args.map(a => a.value || a.description || '').join(' ');
});
check('控制台无 JS 错误', errText.length === 0, errText.join(' | ') || '0 条');

// 最后用真实点击验证入口跳转（此前各页用 preventDefault 模拟点击，避免把 /academy/ 自身日志计入本任务页面）
await evaluate(`document.querySelector('a[href="/academy/"]').click()`);
const academyNav = await waitFor(`location.pathname === '/academy/'`, 10000);
check('落地页入口实际跳转 /academy/', academyNav, await evaluate('location.pathname'));

await send('Target.closeTarget', { targetId });
ws.close();
console.log('\n' + (failures.length ? `FAILED ${failures.length}: ${failures.join(', ')}` : 'ALL PASS'));
process.exit(failures.length ? 1 : 0);
