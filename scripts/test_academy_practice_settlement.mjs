import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const html = readFileSync(resolve(root, 'academy/practice/index.html'), 'utf8');

function inlineScripts(source) {
  const scripts = [];
  const re = /<script([^>]*)>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = re.exec(source))) {
    const attrs = match[1] || '';
    if (!/\bsrc\s*=/.test(attrs) && !/\btype\s*=/.test(attrs)) scripts.push(match[2]);
  }
  return scripts;
}

// 说明：JSDOM 内 eval 经典脚本时动态 import 不可用，practiceJournal 恒为 null，
// 此处覆盖的是「journal 不可用时的降级单点结算」路径；journal 正常路径由
// test_practice_loop.mjs 的函数级用例覆盖。
function setup(t) {
  const dom = new JSDOM(html, {
    url: 'https://fengsheng.tech/academy/practice/?domain=TRANSACTION&position=BROKER&scene=contract-signing',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const timers = [];
  window.fetch = () => new Promise(() => {});
  window.setTimeout = (fn) => {
    timers.push(fn);
    return timers.length;
  };
  window.clearTimeout = () => {};
  window.AcademyContext = { syncLinks() {} };

  const code = inlineScripts(html).find((script) => script.includes('function chooseOption'));
  assert.ok(code, '应找到练习答题主脚本');
  window.eval(code);
  t.after(() => window.close());

  function flushTimers() {
    let guard = 0;
    while (timers.length && guard < 10) {
      const fn = timers.shift();
      fn();
      guard++;
    }
    assert.ok(guard < 10, '自动推进不得形成无限定时器循环');
  }

  function doneMap() {
    return JSON.parse(window.localStorage.getItem('fs_practice_done') || '{}');
  }

  function journal() {
    return window.localStorage.getItem('fs_practice_journal_v1');
  }

  return { window, state: window.state, timers, flushTimers, doneMap, journal };
}

test('直接进入场景只走过客户发言，未选择前不完成、不结算', (t) => {
  const ctx = setup(t);
  ctx.flushTimers();

  assert.equal(ctx.state.turnIdx, 1, '应停在第一个选择回合');
  assert.equal(ctx.state.feedbackShown, false);
  assert.equal(ctx.state.choiceCount, 0);
  assert.deepEqual(ctx.doneMap(), {});

  ctx.window.nextTurn();
  assert.equal(ctx.state.turnIdx, 1, '未作答不能通过“下一题”跳过选择');
  assert.deepEqual(ctx.doneMap(), {});
});

test('即使直接处于结局状态，零有效作答也不得记完成或写成绩', (t) => {
  const ctx = setup(t);
  const scene = windowScene(ctx);
  ctx.state.turnIdx = scene.turns.length;
  ctx.window.render();

  assert.deepEqual(ctx.doneMap(), {});
  assert.equal(ctx.journal(), null, '未作答不得写 journal');
});

function windowScene(ctx) {
  return ctx.window.HARD_SCENES.find((scene) => scene.id === 'contract-signing');
}

test('同一回合重复选择不重复计数，结局重复渲染只结算一次', (t) => {
  const ctx = setup(t);
  ctx.flushTimers();

  ctx.window.chooseOption(0);
  ctx.window.chooseOption(1);
  assert.equal(ctx.state.choiceCount, 1, '重复点击同一回合只计一次作答');
  assert.equal(ctx.state.goodCount, 1);
  assert.deepEqual(ctx.doneMap(), {}, '看结局前不写完成标记');

  ctx.window.nextTurn();
  assert.equal(ctx.state.turnIdx, 2);
  assert.deepEqual(ctx.doneMap()['contract-signing'], {
    timestamp: ctx.doneMap()['contract-signing'].timestamp,
    score: 100,
    correct: 1,
    total: 1,
    domain: 'TRANSACTION',
  }, '真实答完后才按本轮成绩结算一次，且完成标记带域信息');
  assert.equal(ctx.journal(), null, 'journal 不可用时不得伪造 journal 记录');

  const snapshot = JSON.stringify(ctx.doneMap());
  ctx.window.render();
  ctx.window.render();
  ctx.window.nextTurn();
  assert.equal(ctx.state.turnIdx, 2, '结局不得继续推进');
  assert.equal(JSON.stringify(ctx.doneMap()), snapshot, '同一轮成绩只结算一次');
  assert.equal(ctx.timers.length, 0, '结局不得再安排自动推进');
});

test('重玩清空上一轮计数和结算状态，坏结局成绩覆盖为本轮', (t) => {
  const ctx = setup(t);
  ctx.flushTimers();
  ctx.window.chooseOption(0);
  ctx.window.nextTurn();
  assert.equal(ctx.doneMap()['contract-signing'].score, 100);

  ctx.window.resetScene();
  assert.equal(ctx.state.goodCount, 0);
  assert.equal(ctx.state.choiceCount, 0);
  assert.equal(ctx.state.savedAttempt, false);
  ctx.flushTimers();
  ctx.window.chooseOption(1);
  ctx.window.nextTurn();

  assert.equal(ctx.state.choiceCount, 1);
  assert.equal(ctx.state.goodCount, 0);
  assert.equal(ctx.doneMap()['contract-signing'].score, 0, '重玩成绩覆盖首轮，画像不再停在旧值');
});

test('练习页只有一处结算写入，不再重复调用 Person.submitPractice', () => {
  assert.equal((html.match(/submitPractice/g) || []).length, 0);
  assert.equal((html.match(/recordPracticeAttempt\(/g) || []).length, 1);
  // 全局 fs_practice_done 只在 journal 不可用的降级分支写一次，且必须带 domain
  assert.equal((html.match(/localStorage\.setItem\('fs_practice_done'/g) || []).length, 1,
    'journal 可用时不得再写全局 fs_practice_done');
  assert.match(html, /if \(!practiceJournal\) \{[\s\S]{0,600}?domain: CURRENT_DOMAIN_PRACTICE/,
    '降级分支写入必须带域信息');
});
