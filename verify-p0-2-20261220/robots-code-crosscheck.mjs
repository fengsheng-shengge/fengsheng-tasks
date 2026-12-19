// 独立脚本：robots.txt 与 _worker.js 两张 UA 表双向一致性核对（不引用开发方测试代码）
import { readFile } from 'node:fs/promises';

const ROOT = '/tmp/verify/base';
const workerSrc = await readFile(`${ROOT}/_worker.js`, 'utf8');
const robotsSrc = await readFile(`${ROOT}/robots.txt`, 'utf8');

function extractTable(name) {
  const start = workerSrc.indexOf(`const ${name} = [`);
  const end = workerSrc.indexOf('];', start);
  const body = workerSrc.slice(start, end);
  // 只取 /.../i 形式的正则字面量，忽略注释里的内容
  const cleaned = body.replace(/\/\/.*$/gm, '');
  const pats = [...cleaned.matchAll(/\/((?:\\.|[^/\n])+)\/([gimsuy]*)/g)].map(m => ({ src: m[1], flags: m[2] }));
  return pats.map(p => ({ ...p, re: new RegExp(p.src, p.flags) }));
}

const SEARCH = extractTable('SEARCH_ENGINE_UA_PATTERNS');
const AI = extractTable('AI_SCRAPER_UA_PATTERNS');
console.log(`代码搜索表 ${SEARCH.length} 条: ${SEARCH.map(p => `/${p.src}/`).join(', ')}`);
console.log(`代码 AI 表 ${AI.length} 条`);

// robots 分组解析
const groups = [];
for (const raw of robotsSrc.split(/\r?\n/)) {
  const line = raw.replace(/#.*/, '').trim();
  if (!line) continue;
  const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
  if (!m) continue;
  const [, k, v] = m;
  if (/^user-agent$/i.test(k)) groups.push({ ua: v.trim(), rules: [] });
  else if (/^(allow|disallow)$/i.test(k) && groups.length) groups[groups.length - 1].rules.push({ k: k.toLowerCase(), v: v.trim() });
}
const allowBots = groups.filter(g => g.ua !== '*' && g.rules.some(r => r.k === 'allow' && r.v === '/')).map(g => g.ua);
const disallowBots = groups.filter(g => g.ua !== '*' && g.rules.some(r => r.k === 'disallow' && r.v === '/')).map(g => g.ua);

console.log(`\nrobots Allow 组 ${allowBots.length}: ${allowBots.join(', ')}`);
console.log(`robots Disallow 组 ${disallowBots.length}: ${disallowBots.join(', ')}`);

let bad = 0;
console.log('\n=== 方向 A：robots Allow 的 UA 是否都能在代码搜索表命中 ===');
for (const bot of allowBots) {
  const hit = SEARCH.filter(p => p.re.test(bot)).map(p => `/${p.src}/`);
  const ok = hit.length > 0;
  if (!ok) bad++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  robots Allow ${bot} → 代码搜索表命中: ${hit.join(' ') || '(无)'}`);
}

console.log('\n=== 方向 B：代码搜索表的每条规则是否都有 robots Allow 对应 ===');
for (const p of SEARCH) {
  const hit = allowBots.filter(bot => p.re.test(bot));
  const ok = hit.length > 0;
  if (!ok) bad++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  代码 /${p.src}/ → robots Allow: ${hit.join(', ') || '(无)'}`);
}

console.log('\n=== 互斥性：搜索表规则是否仍残留在 AI 表（双重登记） ===');
for (const p of SEARCH) {
  const dup = AI.filter(a => a.re.test(p.src) || p.re.test(a.src) || a.re.test(robotToken(p)));
  const ok = dup.length === 0;
  if (!ok) bad++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  /${p.src}/ 是否被 AI 表覆盖: ${dup.map(d => `/${d.src}/`).join(' ') || '无'}`);
}

console.log('\n=== 方向 C：robots Disallow 是否都能被 AI 表拦截 ===');
for (const bot of disallowBots) {
  const hit = AI.filter(p => p.re.test(bot)).map(p => `/${p.src}/`);
  if (!hit.length) bad++;
  console.log(`${hit.length ? 'PASS' : 'FAIL'}  robots Disallow ${bot} → AI 表命中: ${hit.join(' ') || '(无)'}`);
}

console.log('\n=== 参考（非阻断）：AI 表有、robots 未显式 Disallow 的条目 ===');
const reverseGap = AI.filter(p => !disallowBots.some(bot => p.re.test(bot))).map(p => `/${p.src}/`);
console.log(`共 ${reverseGap.length} 条: ${reverseGap.join(', ')}`);

function robotToken(p) {
  return p.src.replace(/\\./g, '');
}

console.log(`\n合计严重不一致条目: ${bad}`);
process.exit(bad === 0 ? 0 : 1);
