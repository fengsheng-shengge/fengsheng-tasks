#!/usr/bin/env node
/**
 * inline_truth_loader.js — 把 truth-loader.js 安全内联到所有产品页面
 *
 * 为什么需要内联:
 *   Trae IDE 预览代理可能屏蔽外部 <script src="/assets/truth-loader.js">，
 *   内联 <script> 可绕过该限制。
 *
 * 安全要点（事故复盘）:
 *   内联源码中任何裸 "</script>"（哪怕在 JSDoc 注释或字符串里）都会被 HTML
 *   解析器当作脚本结束标签，导致 IIFE 被截断。buildInlineBlock() 会统一把
 *   "</script" 转义为 "<\\/script"，保证脚本完整。
 *
 * 用法:
 *   node scripts/inline_truth_loader.js           # 写入/更新 14 个页面
 *   node scripts/inline_truth_loader.js --check   # 只检查是否有漂移，不写文件
 *
 * 程序化使用（测试用）:
 *   const { buildInlineBlock, injectIntoHtml, PAGES, MARKER } = require('./inline_truth_loader');
 */

'use strict';

const fs = require('fs');
const path = require('path');

const TASKS_ROOT = path.resolve(__dirname, '..');
const LOADER_PATH = path.join(TASKS_ROOT, 'assets', 'truth-loader.js');
const MARKER = 'data-truth-loader-inline';
const GENERATED_COMMENT = 'truth-loader inline source - auto-generated';

// 需要注入的核心产品页面（相对于 TASKS_ROOT）
const PAGES = [
  'index.html',
  'about/index.html',
  'toolkit/index.html',
  'knowledge/index.html',
  'knowledge/quiz/index.html',
  'knowledge/atlas/index.html',
  'academy/index.html',
  'academy/exam/index.html',
  'agent-academy/index.html',
  'workspace/index.html',
  'care-test/index.html',
  'dictionary/index.html',
  'scene/index.html',
  'wotu/index.html',
];

// 已有内联块：从注释标记到该 script 的闭合标签（非贪婪；块内已保证无裸 </script>）
const BLOCK_PAT = new RegExp(
  `\\s*<!-- truth-loader INLINE[\\s\\S]*?<script[^>]*${MARKER}[^>]*>[\\s\\S]*?</script>\\s*\\n?`,
  'i'
);

// 兼容旧版（无 data 标记）内联块：从注释到第一个 </script>
const LEGACY_BLOCK_PAT = /\s*<!-- truth-loader INLINE[\s\S]*?<\/script>\s*\n?/i;

const EXTERNAL_PAT = /<script\s+src=["'][^"']*truth-loader\.js["'][^>]*><\/script>/gi;

/**
 * 把任意 JS 源码转义为可安全放入 HTML <script> 的文本。
 * 仅替换 "</script"（HTML 解析器只关心这一序列），不影响 JS 语义：
 * 在 JS 中 "<\/script" 与 "</script" 在字符串/注释里等价（\/ === /）。
 */
function escapeScriptClose(source) {
  return String(source).replace(/<\/script/gi, '<\\/script');
}

/** 生成完整内联块（含注释与带标记的 script 标签） */
function buildInlineBlock(source) {
  const safe = escapeScriptClose(source);
  return (
    '\n<!-- truth-loader INLINE (bypass Trae proxy external-script block) -->\n' +
    `<script ${MARKER}="1">\n` +
    `/* ${GENERATED_COMMENT} */\n` +
    `${safe}\n` +
    '</script>\n'
  );
}

/**
 * 清理历史遗留的"半截内联"残骸。
 *
 * 事故背景: 旧版覆盖逻辑用非贪婪正则在第一个 </script> 处停止，而源码
 * JSDoc 示例里恰好有 "</script>"，于是第一次内联在注释处被截断；再次覆盖
 * 时只替换了前半截，从 "-->" 之后到真正脚本闭合标签之间的 ~6.6KB 源码
 * 就裸露在 HTML body 中，被浏览器当文本渲染。
 *
 * 本函数用"当前源码的未转义变体"精确计算那段后缀并删除，避免用宽泛正则
 * 误伤页面自身的其它脚本。
 */
function stripOrphanedLoaderRemains(html, source) {
  let out = html;
  let removed = 0;

  // 旧源码（内联前）中 </script> 是裸的；新源码里可能已转义。
  const unescaped = String(source).replace(/<\\\/script/gi, '</script');
  const closeRe = /<\/script/i;
  const m = closeRe.exec(unescaped);
  if (m) {
    const post = unescaped.slice(m.index + '</script>'.length);
    if (post.length > 100 && out.includes(post)) {
      out = out.split(post).join('');
      removed++;
    }
  }

  // 通用兜底：新版完整块之后，如果挂着一段"没有 <script 开标签、却以
  // </script> 结尾、且含 loader 特征"的裸露源码（旧截断块的后半段），
  // 整段删除。限定在 </body> 前，避免跨页面内容误删。
  out = out.replace(
    /(<script[^>]*data-truth-loader-inline[^>]*>[\s\S]*?<\/script>)([\s\S]*?)(<\/script>)(?=[\s\S]*?<\/body>)/i,
    (full, goodBlock, between, closeTag) => {
      if (/<script[\s>]/i.test(between)) return full; // 中间有别的脚本，不动
      if (between.length < 100) return full;
      if (!/truth-loader|fetchTruth|_truthCache|getTruthAtPath|data-format 说明/i.test(between)) return full;
      removed++;
      return goodBlock; // 连同孤立的 </script> 一起删除
    }
  );

  return { html: out, removed };
}

/**
 * 把内联块注入 HTML：
 *   0) 先清理历史半截内联留下的孤儿 JS 文本
 *   1) 已有新版/旧版内联块 → 整体覆盖（幂等）
 *   2) 否则替换外部 truth-loader <script src>
 *   3) 否则插到 </body> 前
 * 返回 { html, action, removedOrphans }
 */
function injectIntoHtml(html, source) {
  const block = buildInlineBlock(source);

  const cleaned = stripOrphanedLoaderRemains(html, source);
  html = cleaned.html;

  if (html.includes('<!-- truth-loader INLINE')) {
    if (BLOCK_PAT.test(html)) {
      return { html: html.replace(BLOCK_PAT, block), action: 'overwrite', removedOrphans: cleaned.removed };
    }
    // 旧版无标记块
    if (LEGACY_BLOCK_PAT.test(html)) {
      return { html: html.replace(LEGACY_BLOCK_PAT, block), action: 'overwrite-legacy', removedOrphans: cleaned.removed };
    }
  }

  EXTERNAL_PAT.lastIndex = 0;
  if (EXTERNAL_PAT.test(html)) {
    EXTERNAL_PAT.lastIndex = 0;
    return { html: html.replace(EXTERNAL_PAT, block), action: 'replace-external' };
  }

  if (html.includes('</body>')) {
    return { html: html.replace('</body>', block + '</body>'), action: 'append-body' };
  }

  return { html, action: null };
}

/** 检查单个页面是否与最新源码一致（无需写入） */
function isUpToDate(html, source) {
  const expected = buildInlineBlock(source);
  // 提取实际块并做规范化比较：允许块前后空白差异
  const probe = injectIntoHtml(html, source);
  if (!probe.action || !/overwrite/.test(probe.action)) return false;
  // 覆盖后若与原 HTML 完全相同，说明已是最新
  return probe.html === html;
}

// ========== CLI ==========
function main(argv) {
  const checkOnly = argv.includes('--check');
  const source = fs.readFileSync(LOADER_PATH, 'utf-8');

  if (!checkOnly) {
    console.log(`truth-loader.js: ${source.length} bytes`);
  }

  let changed = 0;
  let unchanged = 0;
  let failed = 0;
  const drifted = [];

  for (const relPath of PAGES) {
    const absPath = path.join(TASKS_ROOT, relPath);
    if (!fs.existsSync(absPath)) {
      console.log(`MISSING: ${relPath}`);
      failed++;
      continue;
    }

    const html = fs.readFileSync(absPath, 'utf-8');

    if (checkOnly) {
      if (isUpToDate(html, source)) {
        unchanged++;
      } else {
        drifted.push(relPath);
        console.log(`DRIFT: ${relPath}`);
      }
      continue;
    }

    const result = injectIntoHtml(html, source);
    if (!result.action) {
      console.log(`WARN: ${relPath} - 无注入点（缺少 </body>）`);
      failed++;
      continue;
    }

    if (result.html === html) {
      console.log(`UNCHANGED: ${relPath}`);
      unchanged++;
      continue;
    }

    fs.writeFileSync(absPath, result.html, 'utf-8');
    console.log(`${result.action.toUpperCase()}: ${relPath}`);
    changed++;
  }

  if (checkOnly) {
    console.log(`\n${drifted.length === 0 && failed === 0 ? '✅' : '❌'} --check: ` +
      `${unchanged} 最新, ${drifted.length} 漂移, ${failed} 缺失`);
    if (drifted.length > 0) {
      console.log('   运行 node scripts/inline_truth_loader.js 重新生成内联块');
      return 1;
    }
    return failed === 0 ? 0 : 1;
  }

  console.log(`\nDone: ${changed} updated, ${unchanged} unchanged, ${failed} failed`);
  return failed === 0 ? 0 : 1;
}

// 仅作为脚本直接执行时跑 CLI；被 require（测试）时不写任何文件
if (require.main === module) {
  process.exit(main(process.argv.slice(2)));
}

module.exports = {
  MARKER,
  GENERATED_COMMENT,
  PAGES,
  escapeScriptClose,
  buildInlineBlock,
  injectIntoHtml,
  isUpToDate,
  main,
};
