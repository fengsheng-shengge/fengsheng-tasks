#!/usr/bin/env node
/**
 * check-claims.mjs — 对外宣称合规闸门（T02 · v1.1）
 *
 * 依据 data/claim-whitelist.json：
 *   1. 全站 HTML 不得命中 banned_patterns（大小写 / 空白归一化后比对，防变体绕过）
 *   2. 白名单宣称是排他的：只允许出现在 allowed_pages；出现任何未授权页面即失败
 *   3. 演示页必须有「演示数据」可见角标 + title 前缀【演示】
 *   4. 不得残留 alert 类「开发中」占位按钮
 *
 * 用法：node scripts/check-claims.mjs [--root <dir>] [--self-test]
 * 退出码：0 合规 / 1 违规
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
let ROOT = process.cwd();
let SELF_TEST = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--root' && args[i + 1]) ROOT = path.resolve(args[i + 1]);
  if (args[i] === '--self-test') SELF_TEST = true;
}

const NORMALIZE = { ignoreCase: true, ignoreWhitespace: true };

function normalize(input) {
  let s = String(input);
  if (NORMALIZE.ignoreWhitespace) s = s.replace(/[\s\u3000]+/g, '');
  if (NORMALIZE.ignoreCase) s = s.toLowerCase();
  return s;
}

/**
 * 核心审计逻辑：纯函数，便于 --self-test 用正反样本验证规则本身没失效。
 * @param {{rel:string,text:string}[]} files
 * @param {object} manifest
 * @returns {string[]} failures
 */
function audit(files, manifest) {
  const failures = [];
  const relSet = new Map(files.map(f => [f.rel, f]));
  const normFiles = files.map(f => ({ rel: f.rel, norm: normalize(f.text) }));

  // 1) 禁用模式（归一化比对）
  for (const item of manifest.banned_patterns || []) {
    const pattern = normalize(item.pattern);
    if (!pattern) continue;
    for (const f of normFiles) {
      if (!f.norm.includes(pattern)) continue;
      const raw = relSet.get(f.rel).text;
      const lines = [];
      raw.split('\n').forEach((line, idx) => {
        if (normalize(line).includes(pattern)) lines.push(idx + 1);
      });
      failures.push(`禁用措辞「${item.pattern}」（${item.reason}）出现在 ${f.rel}:${lines.slice(0, 5).join(',')}`);
    }
  }

  // 2) 白名单宣称：排他制
  for (const [key, claim] of Object.entries(manifest.canonical_claims || {})) {
    if (!claim.text) {
      failures.push(`白名单 ${key} 缺少 text 字段`);
      continue;
    }
    const needle = normalize(claim.text);
    const allowed = new Set((claim.allowed_pages || []).map(p => p.split(path.sep).join('/')));
    const hits = normFiles.filter(f => f.norm.includes(needle)).map(f => f.rel);
    if (hits.length === 0) {
      failures.push(`白名单宣称 ${claim.id} 未出现在任何 allowed_pages：${[...allowed].join(', ')}`);
      continue;
    }
    for (const rel of hits) {
      if (!allowed.has(rel)) {
        failures.push(`白名单宣称 ${claim.id} 出现在未授权页面：${rel}（仅允许 ${[...allowed].join(', ')}）`);
      }
    }
  }

  // 3) 演示页角标
  const demo = manifest.demo_requirements || {};
  for (const rel of demo.pages || []) {
    const f = relSet.get(rel);
    if (!f) {
      failures.push(`演示页清单登记了不存在的文件：${rel}`);
      continue;
    }
    const title = (f.text.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
    if (!title.includes(demo.title_prefix)) {
      failures.push(`${rel} 缺少 title 前缀「${demo.title_prefix}」`);
    }
    if (!f.text.includes(demo.badge_marker)) {
      failures.push(`${rel} 缺少演示角标（${demo.badge_marker}）`);
    } else if (!f.text.includes(demo.badge_text)) {
      failures.push(`${rel} 演示角标未写明「${demo.badge_text}」`);
    }
  }

  // 4) alert 类「开发中」占位
  for (const phrase of manifest.placeholder_alerts || []) {
    for (const f of files) {
      if (f.text.includes(phrase)) failures.push(`残留「开发中」占位文案「${phrase}」：${f.rel}`);
    }
  }
  return failures;
}

const manifestPath = path.join(ROOT, 'data/claim-whitelist.json');
let manifest;
try {
  manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
} catch (err) {
  console.error(`✗ 无法读取白名单 ${path.relative(ROOT, manifestPath)}: ${err.message}`);
  process.exit(1);
}
const baseFailures = audit([], { ...manifest, canonical_claims: {}, demo_requirements: {}, placeholder_alerts: [] });
if (baseFailures.length) {
  console.error('✗ 白名单结构异常：');
  for (const f of baseFailures) console.error(`  - ${f}`);
  process.exit(1);
}

const EXCLUDE_DIRS = new Set(manifest.scan?.exclude_dirs || []);
const INCLUDE_SUFFIX = manifest.scan?.include_suffix || '.html';

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const abs = path.join(dir, name);
    let st;
    try {
      st = statSync(abs);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      if (EXCLUDE_DIRS.has(name)) continue;
      walk(abs, out);
    } else if (name.endsWith(INCLUDE_SUFFIX)) {
      out.push(abs);
    }
  }
  return out;
}

if (SELF_TEST) {
  // 规则自检：正样本必通过、反样本必失败，防止规则被改坏后静默放行
  const good = [{ rel: 'shuowenjiedao/index.html', text: '<title>【演示】x</title><div id="fs-demo-badge">演示数据</div>风声聚匠星云 · 品质居住六维标准（自研 v1.0）' }];
  const badVariants = [
    '清华大学建筑学院 × 贝壳研究院 联合验证',
    '清华 × 贝壳 联合认证',
    '清华X贝壳联合发布',
    '贝壳教育中心 · 新居住人才培养',
    '联合  研究',
  ];
  const demoManifest = {
    banned_patterns: manifest.banned_patterns || [],
    canonical_claims: { only: { id: 'T', text: '风声聚匠星云 · 品质居住六维标准（自研 v1.0）', allowed_pages: ['shuowenjiedao/index.html'] } },
    demo_requirements: { pages: [], title_prefix: '【演示】', badge_marker: 'fs-demo-badge', badge_text: '演示数据' },
    placeholder_alerts: [],
  };
  let ok = true;
  if (audit(good, demoManifest).length !== 0) {
    console.error('✗ 自检失败：正样本被误判为违规');
    ok = false;
  }
  for (const v of badVariants) {
    const sample = [{ rel: 'some/page.html', text: `${v} 风声聚匠星云 · 品质居住六维标准（自研 v1.0）` }];
    if (audit(sample, demoManifest).length === 0) {
      console.error(`✗ 自检失败：变体未被拦截 → ${v}`);
      ok = false;
    }
  }
  // 排他性自检：宣称出现在未授权页面必须失败
  const leaked = [{ rel: 'about/index.html', text: '风声聚匠星云 · 品质居住六维标准（自研 v1.0）' }];
  if (!audit(leaked, demoManifest).some(f => f.includes('未授权页面'))) {
    console.error('✗ 自检失败：白名单排他性未生效');
    ok = false;
  }
  if (!ok) process.exit(1);
  console.log('✅ 自检通过（变体拦截 + 排他性生效）');
  process.exit(0);
}

const files = walk(ROOT).map(abs => ({
  rel: path.relative(ROOT, abs).split(path.sep).join('/'),
  text: readFileSync(abs, 'utf8'),
}));

const failures = audit(files, manifest);
const demo = manifest.demo_requirements || {};
console.log(`扫描 HTML：${files.length} 个文件 · 白名单宣称 ${Object.keys(manifest.canonical_claims || {}).length} 条（排他） · 禁用模式 ${(manifest.banned_patterns || []).length} 条 · 演示页 ${(demo.pages || []).length} 个`);

if (failures.length) {
  console.error(`\n✗ 宣称合规检查失败（${failures.length} 项）：`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('✅ 宣称合规检查通过');
