#!/usr/bin/env node
// 探针校验发布门禁（A7 · #541 五包上线验收清单 §4 / §5）
//
// 门禁口径：
//   1) 注册表：CONTENT_PACKS 登记的每个包，数据文件 / 练习文件存在，课号不重复路由。
//   2) 包内容：运行时契约（validateContentPack → 泛化闸 R1–R10）+ 教学包不写 courses[]。
//   3) 探针：不计入 10 题、不占课号、不进素养门、无 answer 索引、0/1/2 三档完整。
//   4) 画像门槛：按维度汇总探针题数，<3 题只能显示「—(n/3)」，不得出分。
//
// 用法：
//   node scripts/check_pack_release_gate.mjs
//   node scripts/check_pack_release_gate.mjs --strict-coverage   # 任一维度 <3 题即失败
//   node scripts/check_pack_release_gate.mjs --out-dir=/home/trae/pack-gate
// 输出：<out-dir>/pack-gate-<UTC 时间戳>.json|md（默认仓库工作树外）
// 退出码：0 全过；1 有阻断项；2 参数/读取错误。

import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

import { CONTENT_PACKS, PACK_COURSE_ROUTES, packIdForCourse, validateContentPack } from '../academy/content-pack.mjs';

const require = createRequire(import.meta.url);
const SoftProbes = require('../js/soft-probes.js');

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const hit = argv.find((a) => a === '--' + name || a.startsWith('--' + name + '='));
  if (!hit) return dflt;
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : dflt;
};

const dictPath = arg('dict-path', 'data/academy-v1.4.3.json');
const outDir = arg('out-dir', '/home/trae/pack-gate');
const strictCoverage = argv.includes('--strict-coverage');

function readJson(rel) {
  return JSON.parse(readFileSync(resolve(root, rel), 'utf8'));
}

// '/data/x.json' → 'data/x.json'
function relFromPublic(publicPath) {
  return String(publicPath || '').replace(/^\//, '');
}

export function checkRegistry(packs, dataset, routes) {
  const errs = [];
  const courseOwners = new Map();
  const courseIds = new Set((dataset.courses || []).map((c) => c.id));

  packs.forEach(({ packId, meta }) => {
    if (!meta || meta.packId !== packId) errs.push('注册表 key 与 packId 不一致：' + packId);
    if (!Array.isArray(meta && meta.courseIds) || !meta.courseIds.length) {
      errs.push('注册表缺 courseIds：' + packId);
      return;
    }
    if (new Set(meta.courseIds).size !== meta.courseIds.length) errs.push('注册表 courseIds 重复：' + packId);
    meta.courseIds.forEach((courseId) => {
      if (!courseIds.has(courseId)) errs.push('注册表 courseId 不在字典：' + packId + ' ' + courseId);
      if (courseOwners.has(courseId)) errs.push('同一课号被两个包占用：' + courseId + '（' + courseOwners.get(courseId) + ' / ' + packId + '）');
      courseOwners.set(courseId, packId);
      if (packIdForCourse(courseId) !== packId) errs.push('课号路由不一致：' + courseId + ' → ' + packIdForCourse(courseId) + '，应为 ' + packId);
    });
    if (!existsSync(resolve(root, 'academy/pack/index.html'))) errs.push('学习包页面缺失：academy/pack/index.html');
    if (!meta.path || !existsSync(resolve(root, relFromPublic(meta.path)))) errs.push('学习包数据文件缺失：' + packId + ' ' + (meta.path || '（未登记 path）'));
    if (!meta.practicePath || !existsSync(resolve(root, relFromPublic(meta.practicePath)))) errs.push('练习数据文件缺失：' + packId + ' ' + (meta.practicePath || '（未登记 practicePath）'));
    if (meta.diagnosticPath && !existsSync(resolve(root, relFromPublic(meta.diagnosticPath)))) errs.push('诊断数据文件缺失：' + packId + ' ' + meta.diagnosticPath);
  });

  Object.keys(routes || {}).forEach((courseId) => {
    if (!courseOwners.has(courseId)) errs.push('路由表多出课号：' + courseId + ' → ' + routes[courseId]);
  });
  return errs;
}

export function checkPack({ packId, pack, practice, diagnostic, dataset }) {
  const errs = [];
  if (!pack) return ['学习包数据为空：' + packId];

  for (const msg of validateContentPack(pack, dataset, { practice })) errs.push(msg);
  if (diagnostic) {
    // 诊断只在登记的包上出现；结构由 validateSupplements 管，这里只查归属。
    if (diagnostic.packId !== packId) errs.push('diagnostic.packId 不一致：' + diagnostic.packId + ' ≠ ' + packId);
  }

  const position = (dataset.positions || []).find((p) => p.code === pack.positionCode && p.domainCode === pack.domainCode);
  const compIds = new Set((((position && position.stages) || []).flatMap((s) => s.competencies || [])).map((x) => x.id));
  for (const msg of SoftProbes.validateProbes(pack)) errs.push(msg);
  (pack.softProbes || []).forEach((probe) => {
    if (!compIds.has(probe.competencyId)) errs.push('探针能力项越界：' + probe.id + ' ' + (probe.competencyId || ''));
  });
  return errs;
}

export function probeCoverage(entries) {
  const buckets = {};
  SoftProbes.DIMENSIONS.forEach((dim) => { buckets[dim] = { dimension: dim, count: 0, ready: false, packs: [] }; });
  entries.forEach(({ packId, pack }) => {
    (pack && pack.softProbes ? pack.softProbes : []).forEach((probe) => {
      const bucket = buckets[probe.dimension];
      if (!bucket) return;
      bucket.count += 1;
      if (!bucket.packs.includes(packId)) bucket.packs.push(packId);
    });
  });
  Object.keys(buckets).forEach((dim) => {
    buckets[dim].ready = buckets[dim].count >= SoftProbes.MIN_COUNT;
  });
  return buckets;
}

export function runGate({ dataset, packs, routes, strict = false }) {
  const registryErrors = checkRegistry(packs, dataset, routes);
  const entries = packs.map(({ packId, meta }) => {
    const read = (publicPath) => (publicPath && existsSync(resolve(root, relFromPublic(publicPath))) ? readJson(relFromPublic(publicPath)) : null);
    const pack = read(meta.path);
    const practice = read(meta.practicePath);
    const diagnostic = read(meta.diagnosticPath);
    const errors = checkPack({ packId, pack, practice, diagnostic, dataset });
    return { packId, meta, pack, practice, diagnostic, errors };
  });
  const coverage = probeCoverage(entries);
  const coverageErrors = strict
    ? Object.values(coverage).filter((b) => !b.ready).map((b) => '探针样本不足 3 题（严格模式）：' + b.dimension + ' 仅 ' + b.count + ' 题')
    : [];
  const errors = registryErrors.concat(entries.flatMap((e) => e.errors.map((msg) => e.packId + '：' + msg)), coverageErrors);
  return { registryErrors, entries, coverage, coverageErrors, errors, verdict: errors.length ? 'FAIL' : 'PASS' };
}

function main() {
  let dataset;
  try {
    dataset = readJson(dictPath);
  } catch (e) {
    console.error('[BLOCKED] 读不到字典 ' + dictPath + '：' + (e && e.message ? e.message : e));
    process.exit(2);
  }

  const packs = Object.keys(CONTENT_PACKS).map((packId) => ({ packId, meta: CONTENT_PACKS[packId] }));
  const result = runGate({ dataset, packs, routes: PACK_COURSE_ROUTES, strict: strictCoverage });

  result.entries.forEach((entry) => {
    console.log((entry.errors.length ? '✗ ' : '✓ ') + entry.packId + ' → ' + (entry.errors.length ? entry.errors.length + ' 条阻断' : '[]'));
    entry.errors.forEach((msg) => console.log('    - ' + msg));
  });
  console.log('');
  Object.values(result.coverage).forEach((b) => {
    console.log((b.ready ? '✓ ' : '· ') + b.dimension + ' 探针 ' + b.count + ' 题' + (b.ready ? '' : '（画像只显示 —(' + b.count + '/3)）') + (b.packs.length ? ' · ' + b.packs.join('/') : ''));
  });

  const now = new Date();
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const payload = {
    gate: 'pack-release-gate',
    rule: '#541 §4 探针显示规则 + §5 已知缺口；A7 发布门禁',
    run_at_utc: now.toISOString(),
    dict: { path: dictPath, version: dataset.version || null },
    strict_coverage: strictCoverage,
    packs: result.entries.map((e) => ({ packId: e.packId, courseIds: e.meta.courseIds, data: e.meta.path, probe_count: (e.pack.softProbes || []).length, errors: e.errors })),
    coverage: result.coverage,
    registry_errors: result.registryErrors,
    verdict: result.verdict,
  };
  try {
    mkdirSync(outDir, { recursive: true });
    const base = join(outDir, 'pack-gate-' + stamp);
    writeFileSync(base + '.json', JSON.stringify(payload, null, 2) + '\n');
    const md = [
      '# 探针校验发布门禁（A7）',
      '',
      '- 字典：' + dictPath + '（version ' + (dataset.version || '—') + '）',
      '- 时间（UTC）：' + payload.run_at_utc,
      '- 结论：**' + result.verdict + '**',
      '',
      '| 包 | 课号 | 探针 | 阻断项 |',
      '|---|---|---|---|',
      ...result.entries.map((e) => '| ' + e.packId + ' | ' + (e.meta.courseIds || []).join('/') + ' | ' + (e.pack.softProbes || []).length + ' | ' + (e.errors.length ? e.errors.length + ' 条' : '`[]`') + ' |'),
      '',
      '## 探针覆盖（画像门槛 ≥3）',
      '',
      '| 维度 | 题数 | 出分 | 来源包 |',
      '|---|---|---|---|',
      ...Object.values(result.coverage).map((b) => '| ' + b.dimension + ' | ' + b.count + ' | ' + (b.ready ? '是' : '—(' + b.count + '/3)') + ' | ' + (b.packs.join(' / ') || '—') + ' |'),
      '',
      '## 阻断明细',
      '',
      '```json',
      JSON.stringify(result.errors, null, 2),
      '```',
    ].join('\n');
    writeFileSync(base + '.md', md + '\n');
    console.log('\nverdict: ' + result.verdict + ' · output: ' + base + '.json');
  } catch (e) {
    console.error('[WARN] 输出目录不可写（' + outDir + '）：' + (e && e.message ? e.message : e));
  }

  process.exit(result.verdict === 'PASS' ? 0 : 1);
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) main();
