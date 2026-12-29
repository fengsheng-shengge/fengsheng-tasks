// R11（#541 R5）来源外部可核判据：正例 + 四类反例 + 硬闸豁免
// 运行：node --test tests/academy-pack-r5-source.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditPackSources, auditPackSourceFindings, validatePack, R11_EXEMPT_PACKS } from '../academy/pack-config-validator.mjs';

const PACK = (items, extra = {}) => ({
  packId: 'PK-R11-SELFTEST',
  packName: 'R11 来源自测包',
  items,
  literacyGate: [],
  ...extra,
});

const ITEM = (over = {}) => ({
  id: 'ITEM-01',
  assessmentType: '流程题',
  prompt: '存量房过户办理流程是什么？',
  source: '《房地产经纪管理办法》第25条',
  sourceUrl: 'https://www.gov.cn/zhengce/2022-01/25/content_5711966.htm',
  region: '北京市',
  accessDate: '2026-12-24',
  ...over,
});

const codes = (pack) => auditPackSourceFindings(pack).map((f) => f.code);

test('正例：单一外部来源 + 流程题带属地与访问日期 → 无 R11 命中', () => {
  assert.deepEqual(auditPackSources(PACK([ITEM()])), []);
});

test('正例：非流程题不强制属地/访问日期', () => {
  const pack = PACK([ITEM({
    assessmentType: '判断题',
    prompt: '经纪机构不得隐瞒真实房屋交易信息。',
    region: undefined,
    accessDate: undefined,
  })]);
  assert.deepEqual(auditPackSources(pack), []);
});

test('反例 1：非 http(s) 来源 → NON_HTTP，文案带题号', () => {
  const findings = auditPackSourceFindings(PACK([ITEM({ sourceUrl: 'ftp://example.com/rules.pdf' })]));
  assert.ok(findings.some((f) => f.code === 'NON_HTTP'));
  assert.match(findings.find((f) => f.code === 'NON_HTTP').message, /^R11 ITEM-01 非 http\(s\) 来源/);
});

test('反例 1b：sourceUrl 为相对路径 → NON_HTTP', () => {
  assert.ok(codes(PACK([ITEM({ sourceUrl: '/docs/rules.pdf' })])).includes('NON_HTTP'));
});

test('反例 2：source 用能力项/素养 ID 自引 → INTERNAL_ID，点名 id', () => {
  const findings = auditPackSourceFindings(PACK([ITEM({ source: 'BK-S6-1（v1.4.3）' })]));
  const hit = findings.find((f) => f.code === 'INTERNAL_ID');
  assert.ok(hit);
  assert.match(hit.message, /^R11 ITEM-01 自引：source 含内部标识 BK-S6-1/);
});

test('反例 2b：source 混入内部标识（即使另有法规）也命中', () => {
  assert.ok(codes(PACK([ITEM({ source: 'BK-S6-1；《房地产经纪管理办法》第25条' })])).includes('INTERNAL_ID'));
});

test('反例 3：同题多源 → MULTI_SOURCE', () => {
  const pack = PACK([ITEM({ source: '《民法典》第962条；《房地产经纪管理办法》第25条' })]);
  assert.ok(codes(pack).includes('MULTI_SOURCE'));
});

test('反例 3b：零源 → ZERO_SOURCE', () => {
  assert.ok(codes(PACK([ITEM({ source: '' })])).includes('ZERO_SOURCE'));
});

test('反例 4：流程类题缺属地与访问日期 → MISSING_REGION + MISSING_DATE', () => {
  const pack = PACK([ITEM({ region: undefined, accessDate: undefined })]);
  const c = codes(pack);
  assert.ok(c.includes('MISSING_REGION'));
  assert.ok(c.includes('MISSING_DATE'));
});

test('反例 4b：访问日期格式非法 → MISSING_DATE', () => {
  assert.ok(codes(PACK([ITEM({ accessDate: '2026/12/24' })])).includes('MISSING_DATE'));
});

test('反例 5：指向站内链接 → SITE_URL', () => {
  assert.ok(codes(PACK([ITEM({ sourceUrl: 'https://www.fengsheng.tech/academy/pack.json' })])).includes('SITE_URL'));
});

test('反例 6：source 只写站内课程引用 → INTERNAL_REF', () => {
  assert.ok(codes(PACK([ITEM({ source: '本课 §3.2' })])).includes('INTERNAL_REF'));
});

test('素养门同样受 R11 约束', () => {
  const pack = PACK([], {
    literacyGate: [{
      id: 'S6-L1',
      assessmentType: '判断题',
      prompt: '首付可以打到经纪个人账户代管。',
      source: 'BK-S6-L1（v1.4.3）',
      sourceUrl: 'https://www.gov.cn/zhengce/2022-01/25/content_5711966.htm',
    }],
  });
  const messages = auditPackSources(pack);
  assert.ok(messages.some((m) => m.startsWith('R11 素养门 S6-L1 自引：')));
});

// ===== 硬闸与豁免（生哥 2026-12-24 拍板，#672）=====
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATASET = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/academy-v1.4.3.json'), 'utf8'));
const BK09 = JSON.parse(fs.readFileSync(
  path.join(ROOT, 'docs/academy-content/20261222-BK-09-aftercare-v0.1.content.json'), 'utf8'));

test('豁免名单写死为五个在产包', () => {
  assert.deepEqual([...R11_EXEMPT_PACKS].sort(), [
    'PK-BK-03', 'PK-BK-04', 'PK-BK-07', 'PK-BK-09', 'PK-BK-DIM2',
  ]);
});

test('豁免包：R11 仍出 findings，但 validatePack 不 fail', () => {
  let seen = null;
  const errs = validatePack({
    pack: BK09,
    dataset: DATASET,
    onR11Findings: (findings, meta) => { seen = { findings, meta }; },
  });
  assert.deepEqual(errs, []);
  assert.ok(seen.findings.length > 0, '豁免包仍应产出 R11 findings');
  assert.deepEqual(seen.findings, auditPackSources(BK09));
  assert.deepEqual(seen.meta, { packId: 'PK-BK-09', exempt: true });
});

test('非豁免包：命中 R11 必 fail，报错带题号与原因', () => {
  const pack = JSON.parse(JSON.stringify(BK09));
  pack.packId = 'PK-BK-99'; // 名单外，模拟返工后的新包
  let seen = null;
  const errs = validatePack({
    pack,
    dataset: DATASET,
    onR11Findings: (findings, meta) => { seen = { findings, meta }; },
  });
  assert.equal(seen.meta.exempt, false);
  assert.ok(seen.findings.length > 0);
  assert.ok(errs.some((e) => /^R11 ITEM-01 自引：source 含内部标识 BK-S7-1/.test(e)));
  assert.ok(errs.includes(seen.findings[0]), 'R11 findings 应原样并入 errs');
});

