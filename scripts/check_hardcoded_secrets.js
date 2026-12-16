#!/usr/bin/env node
/**
 * check_hardcoded_secrets.js — 高置信度硬编码密钥扫描
 *
 * 背景：
 *   旧 CI 规则是「同一行出现 password/secret/token，且有 = "8字符以上"」就报警，
 *   导致 `class="semantic-token-fallback"`、中文「Token 申请制」、
 *   CSS 变量、压缩后的第三方 bundle 全部误报，CI 长期为红。
 *
 * 新规则只报两类高置信度风险：
 *   A. 已知密钥前缀（GitHub / OpenAI / AWS / Slack / Google / 私钥头等）；
 *   B. 敏感变量名（password/secret/token/apiKey 等）被直接赋值为
 *      足够长、疑似随机的字符串字面量。
 *
 * 明确豁免（避免误伤公开前端标识与占位符）：
 *   - HTML input password、csrf-token meta、name="token"
 *   - fs-admin / fengsheng-ops / demo-admin 测试账户
 *   - 含 placeholder / your- / example / dummy / changeme / replace-me 等占位词
 *   - 纯中文/普通文案、CSS class/id、模板拼接（非单一字面量）
 *   - node_modules、*.min.js、.git、构建产物 dist（源码扫描即可覆盖）
 *
 * 用法：
 *   node scripts/check_hardcoded_secrets.js            # 扫描仓库
 *   node scripts/check_hardcoded_secrets.js --json     # JSON 输出
 *   node scripts/check_hardcoded_secrets.js --self-test # 运行内置正反样本
 *
 * 退出码：0 无高置信度泄露；1 发现疑似密钥；2 运行错误
 */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SCAN_EXT = new Set(['.js', '.mjs', '.cjs', '.html', '.htm', '.py', '.ts', '.tsx', '.jsx', '.json']);
const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.wrangler', 'coverage',
  '.next', '.nuxt', 'vendor', 'outputs', 'uploads',
]);
const SKIP_FILE_RE = /\.min\.(js|css)$/i;

// A. 已知密钥格式（前缀本身就是强信号）
const KNOWN_SECRET_PATTERNS = [
  { name: 'GitHub PAT (ghp_)', re: /\bghp_[A-Za-z0-9]{30,}\b/g },
  { name: 'GitHub fine-grained PAT', re: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/g },
  { name: 'GitHub OAuth token', re: /\bgho_[A-Za-z0-9]{30,}\b/g },
  { name: 'GitHub user token', re: /\bghu_[A-Za-z0-9]{30,}\b/g },
  { name: 'GitHub server token', re: /\bghs_[A-Za-z0-9]{30,}\b/g },
  { name: 'OpenAI API key', re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/g },
  { name: 'AWS Access Key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: 'Slack token', re: /\bxox[baprs]-[0-9A-Za-z-]{20,}\b/g },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: 'Stripe live key', re: /\bsk_live_[0-9A-Za-z]{20,}\b/g },
  { name: 'Private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
];

// B. 敏感变量名 = 字符串字面量
//    先宽松捕获"标识符 = 长字符串"，再用 SENSITIVE_NAME_TEST 判断变量名，
//    避免复杂正则在贪婪回溯时漏掉 password 这种"敏感词就是全名"的情况。
const ASSIGN_RE =
  /(?:^|[^A-Za-z0-9_$])([A-Za-z_$][A-Za-z0-9_$.-]*)\s*[:=]\s*(['"])([^'"\n]{12,})\2/g;
const SENSITIVE_NAME_TEST =
  /(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret)/i;

// 资源标识符（非凭据）：飞书多维表 app_token、表格/视图 ID 等。
// 它们出现在 URL 中，本身不携带鉴权能力，真正的 tenant token 来自环境变量。
const NON_SECRET_NAME_RE = /^(?:BASE|APP|TABLE|VIEW|SHEET|BITABLE|DOC|FOLDER|FILE|SPACE|WIKI)_?(?:TOKEN|ID)?$/i;

// 占位/示例/测试值
const PLACEHOLDER_RE =
  /placeholder|your[_-]|example|sample|dummy|changeme|change[_-]?me|replace[_-]?me|xxx+|test[_-]?(?:token|secret|password)|fake|mock|redacted|\*\*\*|未配置|待替换|发布前替换/i;

// 已批准的测试账户/公开前端标识
const APPROVED_RE = /fs-admin|fengsheng-ops|demo-admin|fs-mini-v1-placeholder/i;

// 明显不是密钥的形态：含空格/中文/标签/模板变量、纯 kebab-case 文案等
function looksLikeSecretValue(value) {
  if (!value || value.length < 12) return false;
  if (PLACEHOLDER_RE.test(value) || APPROVED_RE.test(value)) return false;
  if (/[\s\u4e00-\u9fff<>{}]/.test(value)) return false;   // 文案/HTML/模板
  if (/^[a-z]+(?:-[a-z]+)+$/.test(value)) return false;     // kebab-case 标识
  if (/^[a-z]+(?:[_-][a-z]+)+$/i.test(value) && !/[0-9]/.test(value)) return false; // 普通 snake/camel 词
  // 随机度：必须同时含字母与数字，或长度很长且混合大小写/符号
  const hasLetter = /[A-Za-z]/.test(value);
  const hasDigit = /[0-9]/.test(value);
  const hasMixedCase = /[a-z]/.test(value) && /[A-Z]/.test(value);
  const hasSymbol = /[^A-Za-z0-9]/.test(value);
  return (hasLetter && hasDigit) || (hasMixedCase && hasSymbol) || value.length >= 40;
}

function lineExempt(line, respectIgnore = true) {
  // 扫描器自身的测试夹具/文档示例可显式豁免（仅限单行）
  if (respectIgnore && /secret-scanner-ignore/.test(line)) return true;
  if (/<input[^>]*type=["']password["']/i.test(line)) return true;
  if (/<meta[^>]*csrf-token/i.test(line)) return true;
  if (/name=["']token["']/i.test(line)) return true;
  if (APPROVED_RE.test(line)) return true;
  return false;
}

/** 扫描单个文件内容，返回命中数组 */
function scanContent(content, filePath, options = {}) {
  const findings = [];
  const lines = content.split(/\r?\n/);
  const respectIgnore = options.respectIgnore !== false;

  lines.forEach((line, idx) => {
    if (lineExempt(line, respectIgnore)) return;

    for (const { name, re } of KNOWN_SECRET_PATTERNS) {
      re.lastIndex = 0;
      if (re.test(line)) {
        findings.push({ file: filePath, line: idx + 1, kind: name, preview: line.trim().slice(0, 160) });
      }
    }

    ASSIGN_RE.lastIndex = 0;
    let m;
    while ((m = ASSIGN_RE.exec(line))) {
      const varName = m[1];
      const value = m[3];
      if (!SENSITIVE_NAME_TEST.test(varName)) continue;
      if (NON_SECRET_NAME_RE.test(varName)) continue;
      if (looksLikeSecretValue(value)) {
        findings.push({
          file: filePath,
          line: idx + 1,
          kind: `敏感变量赋值 (${m[1]})`,
          preview: line.trim().slice(0, 160),
        });
      }
    }
  });

  return findings;
}

function walk(dir, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name)) continue;
      walk(full, out);
    } else if (ent.isFile()) {
      const ext = path.extname(ent.name).toLowerCase();
      if (!SCAN_EXT.has(ext)) continue;
      if (SKIP_FILE_RE.test(ent.name)) continue;
      out.push(full);
    }
  }
  return out;
}

function scanRepository(root = ROOT) {
  const findings = [];
  for (const file of walk(root)) {
    let content;
    try {
      content = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    if (content.includes('\0')) continue;
    const rel = path.relative(root, file);
    findings.push(...scanContent(content, rel));
  }
  return findings;
}

// ========== 内置自测样本（不依赖测试框架） ==========
function selfTest() {
  // 这些是检测夹具，不是真实凭据；逐行带 secret-scanner-ignore 防止自扫描误报
  const mustFlag = [
    `const GITHUB = "ghp_` + 'A'.repeat(36) + `"; // secret-scanner-ignore`,
    `api_secret = "Sk-` + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4' + `"; // secret-scanner-ignore`,
    `const password = "Tr0ub4dor&3xLong!"; // secret-scanner-ignore`,
    `OPENAI_API_KEY = "sk-proj-` + 'a'.repeat(40) + `"; // secret-scanner-ignore`,
  ];
  const mustPass = [
    `<div class="semantic-token-fallback">`,
    `<div>对外接入走 Token 申请制</div>`,
    `export const MINI_PROGRAM_TOKEN = 'fs-mini-v1-placeholder' // 发布前替换`,
    `<input type="password" name="pwd">`,
    `<meta name="csrf-token" content="abc">`,
    `const token = getToken();`,
    `const config = { token: tokenFromStore };`,
    `// token 未配置时回退到 API_BEARER_TOKEN`,
    `const label = "token";`,
    `demo-admin / fs-admin 测试账户`,
  ];

  let bad = 0;
  for (const s of mustFlag) {
    if (scanContent(s, '<sample>', { respectIgnore: false }).length === 0) {
      console.error('❌ 漏报真实样本:', s.slice(0, 80));
      bad++;
    }
  }
  for (const s of mustPass) {
    if (scanContent(s, '<sample>', { respectIgnore: false }).length > 0) {
      console.error('❌ 误报正常样本:', s.slice(0, 80), scanContent(s, '<sample>'));
      bad++;
    }
  }
  if (bad === 0) console.log(`✅ 自测通过：${mustFlag.length} 个泄露样本全部识别，${mustPass.length} 个正常样本无误报`);
  return bad === 0;
}

function main(argv) {
  if (argv.includes('--self-test')) {
    return selfTest() ? 0 : 1;
  }
  const asJson = argv.includes('--json');
  const findings = scanRepository(ROOT);
  if (asJson) {
    console.log(JSON.stringify({ count: findings.length, findings }, null, 2));
  } else if (findings.length === 0) {
    console.log('✓ 无高置信度硬编码密钥');
  } else {
    console.log(`✗ 发现 ${findings.length} 处疑似硬编码密钥：`);
    for (const f of findings) {
      console.log(`  ${f.file}:${f.line} [${f.kind}]`);
      console.log(`    ${f.preview}`);
    }
  }
  return findings.length === 0 ? 0 : 1;
}

if (require.main === module) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (e) {
    console.error('扫描异常:', e && e.stack || e);
    process.exit(2);
  }
}

module.exports = { scanContent, scanRepository, looksLikeSecretValue, selfTest };
