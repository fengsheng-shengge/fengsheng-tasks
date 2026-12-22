#!/usr/bin/env node
// R2 泛化闸 · 五包重跑（可复现 / 可审计 / 防旧闸充数）
//
// 合并门槛（#541，生哥 2026-12-22 改执行序）：新闸（R1+R2 口径）下五包各自 errors=[]，
// 且重跑时间戳晚于 R2 合入 main 的时间。正式输出必须在 R2 入 main 之后生成。
//
// 用法：
//   node scripts/r2_gate_rerun.mjs
//     正式：闸门与字典都取 origin/main，任何包有 errors 即非零退出
//   node scripts/r2_gate_rerun.mjs --mode=dry-run \
//       --gate-ref=origin/feat/pack-r2-literacy-exact \
//       --dict-ref=origin/main
//     预演：闸门取指定 ref（仅证明脚本可用，不能当验收证据）
//
// 守卫：所取 ref 的闸门源码里找不到 R2 判据（错误文案常量）→ 直接非零退出，不给输出。
// 隔离：所有 fetch/读取都在临时 git 仓（partial clone，--filter=blob:none）里做，
//       不改动、也不污染本地工作仓的 ref 与 shallow 边界。
// 输出：<out-dir>/r2-gate-<mode>-<UTC 时间戳>.json|md（默认 /home/trae/r2-gate，仓库工作树外）
//
// 每个包的来源固定为 PR 号 + 当次 PR head SHA + 文件路径，全部写进输出，便于复算。

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// —— 五包来源（PR 号 + 内容包路径）；head SHA 每次从 refs/pull/<n>/head 实测并记录 ——
const PACKS = [
  { pr: 582, packId: 'PK-BK-DIM2', path: 'docs/academy-content/20261220-BK-DIM2-demand-insight-v1.1.content.json' },
  { pr: 564, packId: 'PK-BK-03', path: 'docs/academy-content/20261221-BK-03-listing-verification-v0.1.content.json' },
  { pr: 565, packId: 'PK-BK-04', path: 'docs/academy-content/20261221-BK-04-matching-disclosure-v0.1.content.json' },
  { pr: 587, packId: 'PK-BK-07', path: 'docs/academy-content/20261222-BK-07-contract-risks-v0.1.content.json' },
  { pr: 588, packId: 'PK-BK-09', path: 'docs/academy-content/20261222-BK-09-aftercare-v0.1.content.json' },
];

// R2 判据在闸门源码里的锚（错误文案常量）；找不到即视为旧闸
const R2_MARK = 'R2 逐字判据(#541)';

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const hit = argv.find((a) => a === '--' + name || a.startsWith('--' + name + '='));
  if (!hit) return dflt;
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : dflt;
};

const mode = arg('mode', 'formal');
const gateRef = arg('gate-ref', 'origin/main');
const dictRef = arg('dict-ref', mode === 'formal' ? 'origin/main' : gateRef);
const dictPath = arg('dict-path', 'data/academy-v1.4.3.json');
const outDir = arg('out-dir', '/home/trae/r2-gate');

function plainGit(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, ...opts });
}

const REPO_URL = process.env.R2_REPO_URL ||
  plainGit(['remote', 'get-url', 'origin']).trim();

// —— 隔离审计仓：不碰本地工作仓的 ref / shallow ——
const auditRoot = mkdtempSync(join(tmpdir(), 'r2-audit-'));
const AUDIT = join(auditRoot, 'repo');
plainGit(['init', '-q', AUDIT]);
plainGit(['-C', AUDIT, 'remote', 'add', 'origin', REPO_URL]);
process.on('exit', () => rmSync(auditRoot, { recursive: true, force: true }));

function git(args) {
  try {
    return execFileSync('git', ['-C', AUDIT, ...args], { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 }).trim();
  } catch (e) {
    throw new Error('git ' + args.join(' ') + ' 失败: ' + String((e && e.stderr) || (e && e.message) || e).trim());
  }
}

function fetchInto(spec, local) {
  const lean = ['fetch', '--depth=1', '--filter=blob:none', 'origin', spec + ':' + local];
  try {
    git(lean);
  } catch {
    git(['fetch', '--depth=1', 'origin', spec + ':' + local]);
  }
}

function resolveRef(ref) {
  const branch = ref.startsWith('origin/') ? ref.slice('origin/'.length) : ref;
  const local = 'refs/r2/' + branch.replace(/[^A-Za-z0-9._-]/g, '_');
  fetchInto('+' + branch, local);
  return git(['rev-parse', local]);
}

function resolvePrHead(pr) {
  const local = 'refs/r2/pr-' + pr;
  fetchInto('+refs/pull/' + pr + '/head', local);
  return git(['rev-parse', local]);
}

function shanghaiNow(d) {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(d).reduce((m, x) => (m[x.type] = x.value, m), {});
  return p.year + '-' + p.month + '-' + p.day + ' ' + p.hour + ':' + p.minute + ':' + p.second + ' +08:00';
}

// —— 守卫：闸门里必须有 R2 判据，否则拒绝出验收输出 ——
function loadGate(ref) {
  const commit = resolveRef(ref);
  const src = git(['show', commit + ':academy/pack-config-validator.mjs']);
  if (!src.includes(R2_MARK)) {
    console.error('');
    console.error('[BLOCKED] ' + ref + '（' + commit.slice(0, 7) + '）的泛化闸里找不到 R2 判据：' + R2_MARK);
    if (ref === 'origin/main') {
      console.error('R2 未入 main，不得出验收输出');
      console.error('等 R2 合入 main 后 git fetch 再跑；旧闸（无 R2）结果不得当验收证据。');
    } else {
      console.error('该 ref 上没有 R2 判据，不得出验收输出。');
    }
    process.exit(3);
  }
  const blob = git(['rev-parse', commit + ':academy/pack-config-validator.mjs']);
  return { ref, commit, src, blob };
}

const startedAt = Date.now();
const gate = loadGate(gateRef);

const dictCommit = resolveRef(dictRef);
let dictSrc;
let dictBlob;
try {
  dictBlob = git(['rev-parse', dictCommit + ':' + dictPath]);
  dictSrc = git(['show', dictCommit + ':' + dictPath]);
} catch {
  console.error('[BLOCKED] ' + dictRef + '（' + dictCommit.slice(0, 7) + '）上没有字典 ' + dictPath);
  console.error('字典以 main 为准；缺 v1.4.3 字典不得出验收输出（R1 字典先行）。');
  process.exit(4);
}
const dataset = JSON.parse(dictSrc);

// 闸门从所取 ref 的源码装载（临时文件，用完即弃；不读工作树副本）
const gateFile = join(auditRoot, 'pack-config-validator.mjs');
writeFileSync(gateFile, gate.src);
const { validatePack } = await import(pathToFileURL(gateFile).href);

const packs = [];
for (const src of PACKS) {
  const headSha = resolvePrHead(src.pr);
  let packRaw;
  try {
    packRaw = git(['show', headSha + ':' + src.path]);
  } catch {
    console.error('[BLOCKED] PR #' + src.pr + '（' + headSha.slice(0, 7) + '）里找不到 ' + src.path);
    process.exit(5);
  }
  const pack = JSON.parse(packRaw);
  const packBlob = git(['rev-parse', headSha + ':' + src.path]);
  const practicePath = src.path.replace(/\.content\.json$/, '.practice-extension.json');
  let practice;
  let practiceSha = null;
  try {
    const practiceRaw = git(['show', headSha + ':' + practicePath]);
    practice = JSON.parse(practiceRaw);
    practiceSha = git(['rev-parse', headSha + ':' + practicePath]);
  } catch {
    practice = undefined;
    practiceSha = null;
  }
  const errors = validatePack({ pack, practice, dataset });
  packs.push({
    packId: src.packId,
    pr: src.pr,
    head_sha: headSha,
    path: src.path,
    pack_blob_sha1: packBlob,
    practice_path: practice ? practicePath : null,
    practice_blob_sha1: practiceSha,
    literacyIds: pack.literacyIds,
    errors,
    passed: errors.length === 0,
  });
  console.log((errors.length === 0 ? '✓ ' : '✗ ') + src.packId + ' (PR #' + src.pr + ' @ ' + headSha.slice(0, 7) + ') → ' +
    (errors.length === 0 ? '[]' : JSON.stringify(errors)));
}

const now = new Date();
const stamp = now.toISOString().replace(/[:.]/g, '-');
const result = {
  rule: 'R2 泛化闸增加判据（#541）：literacyIds 必须逐字等于 stages[].literacy[].courseId === 本包某 courseId 的集合，不以红线 id 前缀为准',
  mode,
  acceptance_eligible: mode === 'formal',
  run_at_utc: now.toISOString(),
  run_at_shanghai: shanghaiNow(now),
  duration_ms: Date.now() - startedAt,
  repo: REPO_URL,
  gate: { ref: gate.ref, commit: gate.commit, path: 'academy/pack-config-validator.mjs', r2_marker: R2_MARK, blob_sha1: gate.blob },
  dict: { ref: dictRef, commit: dictCommit, path: dictPath, version: dataset.version || null, blob_sha1: dictBlob },
  packs,
  summary: { total: packs.length, passed: packs.filter((p) => p.passed).length, failed: packs.filter((p) => !p.passed).length },
  verdict: packs.every((p) => p.passed) ? 'PASS' : 'FAIL',
};
result.summary.failed_packs = packs.filter((p) => !p.passed).map((p) => p.packId);

mkdirSync(outDir, { recursive: true });
const base = join(outDir, 'r2-gate-' + mode + '-' + stamp);
writeFileSync(base + '.json', JSON.stringify(result, null, 2) + '\n');

const md = [
  '# R2 泛化闸 · 五包重跑（' + mode + '）',
  '',
  '- 规则：' + result.rule,
  '- 时间（UTC）：' + result.run_at_utc,
  '- 时间（Asia/Shanghai）：' + result.run_at_shanghai,
  '- 闸门：' + result.gate.ref + ' @ `' + result.gate.commit + '`（blob ' + result.gate.blob_sha1.slice(0, 12) + '，含 R2 判据标记）',
  '- 字典：' + result.dict.ref + ' @ `' + result.dict.commit + '` · ' + result.dict.path + '（version ' + result.dict.version + '）',
  '- 结论：**' + result.verdict + '**（' + result.summary.passed + '/' + result.summary.total + ' 包通过）',
  '- 验收资格：' + (result.acceptance_eligible ? '正式（可用于合并门槛）' : '预演（不可作为验收证据）'),
  '',
  '| 包 | PR | head SHA | 包文件 | literacyIds | errors |',
  '|---|---|---|---|---|---|',
  ...packs.map((p) => '| ' + p.packId + ' | #' + p.pr + ' | `' + p.head_sha.slice(0, 12) + '` | `' + p.path + '` | `' + JSON.stringify(p.literacyIds) + '` | ' + (p.errors.length ? p.errors.length + ' 条' : '`[]`') + ' |'),
  '',
  '## 逐包 errors',
  '',
  ...packs.flatMap((p) => [
    '### ' + p.packId + '（PR #' + p.pr + ' @ `' + p.head_sha + '`）',
    '',
    '```json',
    JSON.stringify(p.errors, null, 2),
    '```',
    '',
  ]),
].join('\n');
writeFileSync(base + '.md', md + '\n');

console.log('');
console.log('verdict: ' + result.verdict + ' · ' + result.summary.passed + '/' + result.summary.total + ' 包通过 · ' + result.duration_ms + 'ms');
console.log('output: ' + base + '.json');
console.log('output: ' + base + '.md');
process.exit(result.verdict === 'PASS' ? 0 : 1);
