#!/usr/bin/env node
/**
 * check-claims.mjs — 对外宣称合规闸门（T02）
 *
 * 依据 data/claim-whitelist.json：
 *   1. 全站 HTML 不得命中 banned_patterns（第三方背书 / 真实个人指向的虚构案例）
 *   2. 演示页必须有「演示数据」可见角标 + title 前缀【演示】
 *   3. 不得残留 alert 类「开发中」占位按钮
 *   4. 白名单宣称文本必须真实出现在其 allowed_pages 中（防止改回旧口径后悄悄消失）
 *
 * 用法：node scripts/check-claims.mjs [--root <dir>]
 * 退出码：0 合规 / 1 违规
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
let ROOT = process.cwd();
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--root' && args[i + 1]) ROOT = path.resolve(args[i + 1]);
}

const manifestPath = path.join(ROOT, 'data/claim-whitelist.json');
let manifest;
try {
  manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
} catch (err) {
  console.error(`✗ 无法读取白名单 ${path.relative(ROOT, manifestPath)}: ${err.message}`);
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

const files = walk(ROOT).map(abs => ({
  abs,
  rel: path.relative(ROOT, abs).split(path.sep).join('/'),
  text: readFileSync(abs, 'utf8'),
}));

const failures = [];
const relSet = new Map(files.map(f => [f.rel, f]));

// 1) 禁用模式
for (const { pattern, reason } of manifest.banned_patterns || []) {
  for (const f of files) {
    if (!f.text.includes(pattern)) continue;
    const lines = [];
    f.text.split('\n').forEach((line, idx) => {
      if (line.includes(pattern)) lines.push(idx + 1);
    });
    failures.push(`禁用措辞「${pattern}」（${reason}）出现在 ${f.rel}:${lines.slice(0, 5).join(',')}`);
  }
}

// 2) 演示页角标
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

// 3) alert 类「开发中」占位
for (const phrase of manifest.placeholder_alerts || []) {
  for (const f of files) {
    if (f.text.includes(phrase)) failures.push(`残留「开发中」占位文案「${phrase}」：${f.rel}`);
  }
}

// 4) 白名单宣称必须落地
for (const [key, claim] of Object.entries(manifest.canonical_claims || {})) {
  if (!claim.text) {
    failures.push(`白名单 ${key} 缺少 text 字段`);
    continue;
  }
  const hit = (claim.allowed_pages || []).some(rel => relSet.get(rel)?.text.includes(claim.text));
  if (!hit) {
    failures.push(`白名单宣称 ${claim.id} 未出现在任何 allowed_pages：${(claim.allowed_pages || []).join(', ')}`);
  }
}

const claimCount = Object.keys(manifest.canonical_claims || {}).length;
console.log(`扫描 HTML：${files.length} 个文件 · 白名单宣称 ${claimCount} 条 · 禁用模式 ${(manifest.banned_patterns || []).length} 条 · 演示页 ${(demo.pages || []).length} 个`);

if (failures.length) {
  console.error(`\n✗ 宣称合规检查失败（${failures.length} 项）：`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('✅ 宣称合规检查通过');
