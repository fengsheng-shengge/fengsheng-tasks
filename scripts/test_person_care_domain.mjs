import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const personCode = readFileSync(resolve(root, 'js/person.js'), 'utf8');

function setup(t, domain = 'TRANSACTION', saved) {
  const dom = new JSDOM('<!doctype html>', { url: 'https://fengsheng.tech/', runScripts: 'dangerously' });
  t.after(() => dom.window.close());
  const getDomain = typeof domain === 'function' ? domain : () => domain;
  dom.window.DOMAIN_CONFIG = {
    getCurrentDomain: getDomain,
    getDims: () => Array.from({ length: 7 }, (_, i) => ({
      id: `DIM-${i + 1}`, name: `维度${i + 1}`, aliases: [`别名${i + 1}`], weight: 1 / 7, eth: 'SOFT-4'
    })),
    getEthicsById: () => ({ name: '职业素养' }),
    ETHICS: []
  };
  if (saved) dom.window.localStorage.setItem('fs_person_v2', JSON.stringify(saved));
  const script = dom.window.document.createElement('script');
  script.textContent = personCode;
  dom.window.document.body.appendChild(script);
  assert.equal(typeof dom.window.Person, 'function', 'Person 应以浏览器脚本方式暴露');
  return dom.window;
}

test('测评按领域保存，切换领域不会覆盖或串用成绩', (t) => {
  let domain = 'TRANSACTION';
  const w = setup(t, () => domain);
  // setup 的参数是字符串；直接替换配置以模拟同一会话切域。
  w.DOMAIN_CONFIG.getCurrentDomain = () => domain;
  const Person = w.Person;
  new Person().submitCareTest({ 'DIM-1': 80, 'DIM-2': 70 });
  domain = 'DECOR';
  new Person().submitCareTest({ 'DIM-1': 40 });

  const raw = JSON.parse(w.localStorage.getItem('fs_person_v2'));
  assert.equal(raw.careTests.by_domain.TRANSACTION.scores['DIM-1'], 80);
  assert.equal(raw.careTests.by_domain.DECOR.scores['DIM-1'], 40);
  // 兼容层口径（2026-12-16）：旧键 careTest 照旧写入（带当前领域），旧读方不受影响；
  // 新键 by_domain 与其一致，读取时新键优先、旧键仅同域兜底。
  assert.equal(raw.careTest.domain, 'DECOR', '旧键仍写入并标注当前领域');
  assert.equal(raw.careTest.scores['DIM-1'], 40, '旧键与当前领域分桶一致');

  const decorProfile = new Person().getAbilityProfile();
  assert.equal(decorProfile[0].breakdown.baseline, 40);
  assert.equal(decorProfile[1].breakdown.baseline, null);

  domain = 'TRANSACTION';
  const transactionProfile = new Person().getAbilityProfile();
  assert.equal(transactionProfile[0].breakdown.baseline, 80);
  assert.equal(transactionProfile[1].breakdown.baseline, 70);
});

test('测评软技能按领域合并保存，旧调用不传第二参数也不丢历史', (t) => {
  let domain = 'TRANSACTION';
  const w = setup(t, () => domain);
  w.DOMAIN_CONFIG.getCurrentDomain = () => domain;
  new w.Person().submitCareTest({ 'DIM-1': 80 }, { 'SOFT-1': 88 });
  new w.Person().submitCareTest({ 'DIM-2': 70 });
  let raw = JSON.parse(w.localStorage.getItem('fs_person_v2'));
  assert.equal(raw.careTests.by_domain.TRANSACTION.softScores['SOFT-1'], 88);
  assert.equal(raw.careTests.by_domain.TRANSACTION.scores['DIM-1'], 80);
  assert.equal(raw.careTests.by_domain.TRANSACTION.scores['DIM-2'], 70);

  domain = 'DECOR';
  new w.Person().submitCareTest({ 'DIM-1': 60 }, { 'SOFT-1': 61 });
  raw = JSON.parse(w.localStorage.getItem('fs_person_v2'));
  assert.equal(raw.careTests.by_domain.TRANSACTION.softScores['SOFT-1'], 88);
  assert.equal(raw.careTests.by_domain.DECOR.softScores['SOFT-1'], 61);
});

test('旧的无领域 careTest 不自动归入当前领域，缺失基线不按 0 伪造', (t) => {
  const saved = {
    careTest: { ts: 1, scores: { 'DIM-1': 99 } },
    exams: {}, practices: {}, snapshots: []
  };
  const w = setup(t, 'DECOR', saved);
  const profile = new w.Person().getAbilityProfile();
  assert.equal(profile[0].breakdown.baseline, null);
  assert.equal(profile[0].score, null);
  assert.equal(profile[0].weightedScore, null);
});

test('没有实测能力时弱项为空，不得把 null 当成 0 推荐补短板', (t) => {
  const saved = {
    careTest: null,
    careTests: { by_domain: {} },
    exams: {}, practices: {}, snapshots: []
  };
  const w = setup(t, 'TRANSACTION', saved);
  const person = new w.Person();
  assert.deepEqual(person.getWeakDims(), []);

  person.submitCareTest({ 'DIM-3': 80 });
  assert.deepEqual(person.getWeakDims(), ['DIM-3'], '只推荐已有实测分数的维度');
});

test('练习快照显式使用提交领域，不被当前 URL 领域带偏', (t) => {
  const w = setup(t, 'TRANSACTION');
  const person = new w.Person();
  person.submitPractice('decor-scene', 88, 'DECOR');
  assert.equal(person.getRawData().practices.DECOR['decor-scene'].score, 88);
  const snapshot = person.getGrowth().at(-1);
  assert.equal(snapshot.domain, 'DECOR');
  assert.equal(snapshot.scores['DIM-1'], 88);
  assert.equal(person.getAbilityProfile('DECOR')[0].breakdown.practice, 88);
  assert.equal(person.getAbilityProfile('TRANSACTION')[0].breakdown.practice, null);
});

test('旧考试迁移保留 by_domain，不把其他领域成绩整体搬进 TRANSACTION', (t) => {
  const w = setup(t, 'TRANSACTION');
  w.localStorage.setItem('fs_exam_results', JSON.stringify({
    'DIM-1': { pct: 95, by_domain: { DECOR: { pct: 95 }, AFTER: { pct: 62 } } },
    'DIM-2': { pct: 77, domain: 'TRANSACTION' },
    'DIM-3': { pct: 55 }
  }));
  const person = new w.Person();
  const raw = person.getRawData();
  assert.equal(raw.exams.DECOR['DIM-1'].best, 95);
  assert.equal(raw.exams.AFTER['DIM-1'].best, 62);
  assert.equal(raw.exams.TRANSACTION['DIM-1'], undefined);
  assert.equal(raw.exams.TRANSACTION['DIM-2'].best, 77);
  assert.equal(raw.exams.TRANSACTION['DIM-3'].best, 55, '真正无领域旧成绩才兼容 TRANSACTION');
  assert.equal(person.getAbilityProfile('DECOR')[0].breakdown.exam, 95);
  assert.equal(person.getAbilityProfile('AFTER')[0].breakdown.exam, 62);
  assert.equal(person.getAbilityProfile('TRANSACTION')[0].breakdown.exam, null);
});

test('旧领域测评迁移把维度名称转成 DIM，旧全局测评仍不归入任何领域', (t) => {
  const w = setup(t, 'DECOR');
  w.localStorage.setItem('fs_care_profile', JSON.stringify({
    domain: 'DECOR', dim_scores: { 别名1: 66, 未知维度: 100 }
  }));
  const decor = new w.Person();
  assert.equal(decor.getAbilityProfile('DECOR')[0].breakdown.baseline, 66);

  const w2 = setup(t, 'TRANSACTION');
  w2.localStorage.setItem('fs_care_profile', JSON.stringify({ dim_scores: { 别名1: 70 } }));
  const legacy = new w2.Person();
  assert.equal(legacy.getAbilityProfile('TRANSACTION')[0].breakdown.baseline, null);
});
