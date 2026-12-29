#!/usr/bin/env node
/**
 * 生成 data/academy-counts.json —— 学习中心计数单一事实源
 *
 * 数据来源（全部取自仓库内既有资产，不新增手写数字）：
 * - 核心课程门数 / 章节数：academy/core-courses/learn/index.html 的 COURSES 数据
 * - 专业硬技能维度数：js/domain-config.js 的 DIMENSIONS.DECOR 长度
 * - 软技能维度数：js/domain-config.js 的 SOFT_DIMS.DECOR 长度
 * - 外部推荐条数：academy/ext-courses/index.html 实际列出的课程卡数量（单位：条，含非视频资源）
 * - 岗位任务课门数：data/academy-v1.4.3.json 的 stats.courses（字典口径）
 * - 已上线岗位任务课：academy/content-pack.mjs 的 CONTENT_PACKS 覆盖的课号去重数（有学习包才算课件上线）
 *
 * 用法：
 *   node scripts/gen_academy_counts.mjs           # 写入
 *   node scripts/gen_academy_counts.mjs --check    # 只校验是否漂移（CI 用）
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(root, 'data/academy-counts.json');

function read(rel) {
  return readFileSync(resolve(root, rel), 'utf8');
}

// 从 learn 页取 COURSES 字面量：定位 "var COURSES = {" 后按花括号配平截取，再在沙箱里求值。
function parseCourses(html) {
  const start = html.indexOf('var COURSES');
  if (start < 0) throw new Error('academy/core-courses/learn/index.html 未找到 COURSES 数据');
  const braceStart = html.indexOf('{', start);
  let depth = 0;
  let end = -1;
  for (let i = braceStart; i < html.length; i++) {
    const ch = html[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) { end = i; break; }
    }
  }
  if (end < 0) throw new Error('COURSES 字面量未闭合');
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext('courses = ' + html.slice(braceStart, end + 1), sandbox);
  return sandbox.courses;
}

function parseDomainConfig() {
  const sandbox = { location: { search: '' }, URLSearchParams, console };
  vm.createContext(sandbox);
  vm.runInContext(read('js/domain-config.js'), sandbox, { filename: 'js/domain-config.js' });
  const cfg = sandbox.DOMAIN_CONFIG;
  if (!cfg) throw new Error('js/domain-config.js 未导出 DOMAIN_CONFIG');
  const dims = (cfg.DIMENSIONS && cfg.DIMENSIONS.DECOR) || [];
  const soft = (cfg.SOFT_DIMS && cfg.SOFT_DIMS.DECOR) || [];
  return { hard: dims.length, soft: soft.length };
}

// 外部推荐课：数页面上真实渲染的课程卡（空态时为 0），不读任何手写文案数字。
function countExtCourses(html) {
  const cards = html.match(/class="[^"]*\bext-course-card\b[^"]*"/g) || [];
  return cards.length;
}

const courses = parseCourses(read('academy/core-courses/learn/index.html'));
const coreCourses = Object.keys(courses).length;
const hardCourses = Object.keys(courses).filter((k) => /^DIM-/.test((courses[k] || {}).dim || '')).length;
const softCourses = Object.keys(courses).filter((k) => /^SOFT-/.test((courses[k] || {}).dim || '')).length;
const coreChapters = Object.keys(courses)
  .reduce((sum, key) => sum + ((courses[key] && courses[key].chapters) || []).length, 0);
const { hard, soft } = parseDomainConfig();
const extCourses = countExtCourses(read('academy/ext-courses/index.html'));

// 岗位任务课：门数取字典 stats.courses；已上线取学习包注册表覆盖的课号（无学习包 = 课件待补）
const dataset = JSON.parse(read('data/academy-v1.4.3.json'));
const roleCourses = Number((dataset.stats || {}).courses || (dataset.courses || []).length);
const { CONTENT_PACKS } = await import('../academy/content-pack.mjs');
const readyCourseIds = new Set(Object.keys(CONTENT_PACKS).flatMap((id) => CONTENT_PACKS[id].courseIds || []));
const roleReady = (dataset.courses || []).filter((c) => readyCourseIds.has(c.id)).length;
const rolePending = Math.max(0, roleCourses - roleReady);

const payload = {
  core_courses: coreCourses,
  hard_courses: hardCourses,
  soft_courses: softCourses,
  core_chapters: coreChapters,
  ext_courses: extCourses,
  role_courses: roleCourses,
  role_ready: roleReady,
  role_pending: rolePending,
  hard_dims: hard,
  soft_dims: soft,
  sources: {
    hard_courses: 'academy/core-courses/learn/index.html · dim 以 DIM- 开头的课程数',
    soft_courses: 'academy/core-courses/learn/index.html · dim 以 SOFT- 开头的课程数',
    core_courses: 'academy/core-courses/learn/index.html · COURSES 数据',
    core_chapters: 'academy/core-courses/learn/index.html · chapters 数组条目合计',
    ext_courses: 'academy/ext-courses/index.html · 实际资源卡数量（条，含视频/图文/报道）',
    role_courses: 'data/academy-v1.4.3.json · stats.courses',
    role_ready: 'academy/content-pack.mjs · CONTENT_PACKS.courseIds 去重后与字典 courses[] 的交集',
    role_pending: 'role_courses - role_ready',
    hard_dims: 'js/domain-config.js · DIMENSIONS.DECOR',
    soft_dims: 'js/domain-config.js · SOFT_DIMS.DECOR',
  },
};
const text = JSON.stringify(payload, null, 2) + '\n';

if (process.argv.includes('--check')) {
  const actual = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
  if (actual !== text) {
    console.error('❌ data/academy-counts.json 已漂移，请运行 node scripts/gen_academy_counts.mjs 重新生成');
    process.exit(1);
  }
  console.log(`✅ academy-counts 一致：通用课 ${coreCourses} 门 / ${coreChapters} 章，岗位任务课 ${roleCourses} 门（已上线 ${roleReady} 门），外部推荐 ${extCourses} 条，硬技能 ${hard} 维 + 软技能 ${soft} 维`);
  process.exit(0);
}

writeFileSync(OUT, text);
console.log(`✅ 已写入 data/academy-counts.json：通用课 ${coreCourses} 门（硬 ${hardCourses} / 软 ${softCourses}）/ ${coreChapters} 章，岗位任务课 ${roleCourses} 门（已上线 ${roleReady} · 待补 ${rolePending}），外部推荐 ${extCourses} 条，硬技能 ${hard} 维 + 软技能 ${soft} 维`);
