import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import {
  DEFAULT_ACADEMY_DOMAIN,
  resolveDomainContext,
  resolvePositionContext,
} from '../academy/dimension-context.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const read = (file) => readFileSync(resolve(root, file), 'utf8');

const DOMAIN_CODES = ['TRANSACTION', 'ASSET', 'DECOR', 'AFTER', 'SPECIAL'];
const DOMAIN_NAMES = {
  TRANSACTION: '交易服务',
  ASSET: '资产运营',
  DECOR: '家装服务',
  AFTER: '后市场服务',
  SPECIAL: '特殊居住',
};
const domainName = (code) => DOMAIN_NAMES[code] || code;
const DECOR_POSITIONS = [
  { code: 'DC-DS', name: '室内设计师' },
  { code: 'DC-PM', name: '项目经理' },
];

test('缺 domain 参数：回落到交易服务并给出明确默认提示', () => {
  const ctx = resolveDomainContext({ domainParam: null, domainCodes: DOMAIN_CODES, domainName });
  assert.equal(ctx.domain, DEFAULT_ACADEMY_DOMAIN);
  assert.equal(ctx.reason, 'missing');
  assert.match(ctx.notice, /未指定领域/);
  assert.match(ctx.notice, /交易服务/);
});

test('未知 domain 参数：回落到默认领域，提示里带上原始参数', () => {
  const ctx = resolveDomainContext({ domainParam: 'LeaseX', domainCodes: DOMAIN_CODES, domainName });
  assert.equal(ctx.domain, DEFAULT_ACADEMY_DOMAIN);
  assert.equal(ctx.reason, 'unknown');
  assert.match(ctx.notice, /未识别领域参数「LeaseX」/);
});

test('合法 domain 参数（含大小写与空格）：原样采用且不打扰用户', () => {
  const ctx = resolveDomainContext({ domainParam: ' decor ', domainCodes: DOMAIN_CODES, domainName });
  assert.equal(ctx.domain, 'DECOR');
  assert.equal(ctx.reason, 'ok');
  assert.equal(ctx.notice, '');
});

test('缺 position 参数：默认展示本域第一个岗位并给出提示，不返回空岗位', () => {
  const ctx = resolvePositionContext({ domain: 'DECOR', positions: DECOR_POSITIONS, rawPosition: '' });
  assert.equal(ctx.code, 'DC-DS');
  assert.equal(ctx.reason, 'missing');
  assert.match(ctx.notice, /未指定岗位/);
  assert.match(ctx.notice, /室内设计师/);
});

test('未知 position 参数：默认岗位兜底 + 明确提示，避免空网格', () => {
  const ctx = resolvePositionContext({ domain: 'DECOR', positions: DECOR_POSITIONS, rawPosition: 'NOT_A_ROLE' });
  assert.equal(ctx.code, 'DC-DS');
  assert.equal(ctx.reason, 'unknown');
  assert.match(ctx.notice, /未识别岗位参数「NOT_A_ROLE」/);
  assert.match(ctx.notice, /室内设计师/);
});

test('历史岗位码可映射：按映射结果展示，不额外提示', () => {
  const ctx = resolvePositionContext({
    domain: 'DECOR',
    positions: DECOR_POSITIONS,
    rawPosition: '',
    learnRole: 'PM_DECOR',
    legacyPositionCode: (domain, raw) => (domain === 'DECOR' && raw === 'PM_DECOR' ? 'DC-PM' : ''),
    legacyLearnRoleCode: (role) => (role === 'PM_DECOR' ? 'DC-PM' : ''),
  });
  assert.equal(ctx.code, 'DC-PM');
  assert.equal(ctx.reason, 'legacy');
  assert.equal(ctx.unmapped, false);
  assert.equal(ctx.notice, '');
});

test('未设岗的历史码（安装师傅）：标记 unmapped，由页面给具体说明且不重复提示', () => {
  const ctx = resolvePositionContext({
    domain: 'DECOR',
    positions: DECOR_POSITIONS,
    rawPosition: 'CRAFTSMAN',
    unmappedPositions: ['CRAFTSMAN'],
  });
  assert.equal(ctx.code, 'DC-DS');
  assert.equal(ctx.reason, 'unmapped_legacy');
  assert.equal(ctx.unmapped, true);
  assert.equal(ctx.notice, '');
});

test('领域没有岗位配置时返回空岗位与可读说明，不抛异常', () => {
  const ctx = resolvePositionContext({ domain: 'ASSET', positions: [], rawPosition: 'AM' });
  assert.equal(ctx.code, '');
  assert.equal(ctx.reason, 'no_positions');
  assert.match(ctx.notice, /暂无岗位配置/);
});

test('维度页面接入空域防护：context-notice 容器 + 共享解析模块', () => {
  const page = read('academy/dimensions/index.html');
  assert.match(page, /id="context-notice"/);
  assert.match(page, /dimension-context\.mjs/);
  assert.match(page, /resolveDomainContext\(/);
  assert.match(page, /resolvePositionContext\(/);
  assert.doesNotMatch(page, /positions\.some\(\(p\) => p\.code === rawPosition\)\s*\?\s*rawPosition/, '不应退回旧的静默兜底写法');
});

test('学院页均有 noscript 兜底说明与返回链接', () => {
  [
    'academy/index.html',
    'academy/dimensions/index.html',
    'academy/core-courses/index.html',
    'academy/practice/index.html',
    'academy/exam/index.html',
    'academy/match/index.html',
    'academy/profile/index.html',
  ].forEach((file) => {
    const html = read(file);
    assert.match(html, /<noscript>/, `${file} 缺 noscript`);
    assert.match(html, /启用 JavaScript/, `${file} noscript 缺可读说明`);
    assert.match(html, /href="\/academy\/"/, `${file} noscript 缺返回学习成长中心链接`);
  });
});

test('学习中心首屏岗位组合数以字典 stats.positions 为准，且全站不再出现 15 组合文案', () => {
  const dict = JSON.parse(read('data/academy-v1.4.3.json'));
  const page = read('academy/index.html');
  assert.equal(dict.stats.positions, 19, '字典 stats.positions 应为 19');
  assert.match(page, /<span id="heroPositionCombos">19<\/span> 个领域岗位组合/, '首屏兜底值应为 19');
  assert.match(page, /academy-v1\.4\.3\.json/, '首屏应优先从字典取值');
  assert.match(page, /stats\.positions/, '首屏应读取字典 stats.positions');
  assert.doesNotMatch(page, /id="heroPositionCombos">15</, '不得再以 15 作为兜底');
  const comboAt = page.lastIndexOf('heroPositionCombos');
  const comboScript = page.slice(page.lastIndexOf('<script', comboAt), page.indexOf('</script>', comboAt));
  assert.doesNotMatch(comboScript, /['"]\/data\/v3\/dimensions_multi\.json['"]/, '岗位组合数不应再请求 dimensions_multi');
  ['index.html', 'academy/index.html', 'academy/dimensions/index.html', 'care-test/index.html'].forEach((file) => {
    assert.doesNotMatch(read(file), /15\s*个领域岗位组合/, `${file} 仍有 15 组合文案`);
  });
});

test('根 index.html 的词条兜底值与 truth.json 同口径，不回落旧数字', () => {
  const truth = JSON.parse(read('data/truth.json'));
  const formatted = truth.summary.entries_total.toLocaleString('en-US');
  const html = read('index.html');
  const fallbacks = [...html.matchAll(/data-truth="summary\.entries_total"[^>]*>([^<]*)</g)].map((m) => m[1]);
  assert.ok(fallbacks.length > 0, '根 index.html 缺 entries_total 绑定');
  fallbacks.forEach((value) => assert.equal(value.trim(), formatted, `兜底值「${value}」与 truth 口径不一致`));
  [
    'index.html', 'care-test/index.html', 'dictionary/index.html', 'toolkit/index.html',
    'about/index.html', 'agent-academy/index.html', 'decoder/index.html',
    'knowledge/index.html', 'knowledge/atlas/index.html', 'knowledge/quiz/index.html',
    'workspace/index.html', 'wotu/index.html', 'scene/index.html', 'academy/exam/index.html',
  ].forEach((file) => {
    assert.doesNotMatch(read(file), /6,413|6413/, `${file} 仍在用旧口径 6,413`);
  });
});
