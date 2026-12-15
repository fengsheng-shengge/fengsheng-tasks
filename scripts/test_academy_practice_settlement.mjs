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

function setup(t) {
  const dom = new JSDOM(html, {
    url: 'https://fengsheng.tech/academy/practice/?domain=TRANSACTION&position=BROKER&scene=contract-signing',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const timers = [];
  const submissions = [];
  window.fetch = () => new Promise(() => {});
  window.setTimeout = (fn) => {
    timers.push(fn);
    return timers.length;
  };
  window.clearTimeout = () => {};
  window.AcademyContext = { syncLinks() {} };
  window.LearningRecords = (() => {
    const module = { exports: {} };
    const code = readFileSync(resolve(root, 'academy/learning-records.js'), 'utf8');
    new Function('module', 'exports', 'globalThis', code)(module, module.exports, window);
    return module.exports;
  })();
  window.Person = function PersonStub() {
    this.submitPractice = (sceneId, score, domain) => submissions.push({ sceneId, score, domain });
  };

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

  return { window, state: window.state, timers, submissions, flushTimers, doneMap };
}

test('直接进入场景只走过客户发言，未选择前不完成、不提交满分', (t) => {
  const ctx = setup(t);
  ctx.flushTimers();

  assert.equal(ctx.state.turnIdx, 1, '应停在第一个选择回合');
  assert.equal(ctx.state.feedbackShown, false);
  assert.equal(ctx.state.choiceCount, 0);
  assert.deepEqual(ctx.submissions, []);
  assert.deepEqual(ctx.doneMap(), {});

  ctx.window.nextTurn();
  assert.equal(ctx.state.turnIdx, 1, '未作答不能通过“下一题”跳过选择');
  assert.deepEqual(ctx.submissions, []);
  assert.deepEqual(ctx.doneMap(), {});
});

test('即使直接处于结局状态，零有效作答也不得记完成或提交成绩', (t) => {
  const ctx = setup(t);
  const scene = windowScene(ctx);
  ctx.state.turnIdx = scene.turns.length;
  ctx.window.render();

  assert.deepEqual(ctx.submissions, []);
  assert.deepEqual(ctx.doneMap(), {});
});

function windowScene(ctx) {
  return ctx.window.HARD_SCENES.find((scene) => scene.id === 'contract-signing');
}

test('同一回合重复选择不重复计数，结局重复渲染只提交一次成绩', (t) => {
  const ctx = setup(t);
  ctx.flushTimers();

  ctx.window.chooseOption(0);
  ctx.window.chooseOption(1);
  assert.equal(ctx.state.choiceCount, 1, '重复点击同一回合只计一次作答');
  assert.equal(ctx.state.goodCount, 1);
  assert.deepEqual(ctx.submissions, [], '看结局前不写 Person');

  ctx.window.nextTurn();
  assert.equal(ctx.state.turnIdx, 2);
  assert.deepEqual(ctx.submissions, [{ sceneId: 'contract-signing', score: 100, domain: 'TRANSACTION' }]);
  assert.ok(ctx.doneMap()['contract-signing'], '真实答完后才记录完成');

  ctx.window.render();
  ctx.window.render();
  ctx.window.nextTurn();
  assert.equal(ctx.state.turnIdx, 2, '结局不得继续推进');
  assert.equal(ctx.submissions.length, 1, '同一轮成绩只提交一次');
  assert.equal(ctx.timers.length, 0, '结局不得再安排自动推进');
});

test('重玩清空上一轮计数和提交状态，坏结局成绩按本轮重新计算', (t) => {
  const ctx = setup(t);
  ctx.flushTimers();
  ctx.window.chooseOption(0);
  ctx.window.nextTurn();
  assert.equal(ctx.submissions[0].score, 100);

  ctx.window.resetScene();
  assert.equal(ctx.state.goodCount, 0);
  assert.equal(ctx.state.choiceCount, 0);
  ctx.flushTimers();
  ctx.window.chooseOption(1);
  ctx.window.nextTurn();

  assert.equal(ctx.state.choiceCount, 1);
  assert.equal(ctx.state.goodCount, 0);
  assert.deepEqual(ctx.submissions.at(-1), { sceneId: 'contract-signing', score: 0, domain: 'TRANSACTION' });
  assert.equal(ctx.submissions.length, 2, '重玩是新一轮，可再提交一次');
});
