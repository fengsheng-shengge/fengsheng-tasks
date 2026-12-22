#!/usr/bin/env node
/**
 * 生成 data/academy-counts.json —— 学习中心计数单一事实源
 *
 * 数据来源（全部取自仓库内既有资产，不新增手写数字）：
 * - 核心课程门数 / 章节数：academy/core-courses/learn/index.html 的 COURSES 数据
 * - 专业硬技能维度数：js/domain-config.js 的 DIMENSIONS.DECOR 长度
 * - 软技能维度数：js/domain-config.js 的 SOFT_DIMS.DECOR 长度
 * - 外部推荐课门数：academy/ext-courses/index.html 实际列出的课程卡数量
 * - 服务领域 / 领域岗位组合 / 维度套数 / 业务维度 / 素养维度：data/academy-v1.4.2.json（学院现行唯一数据源）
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

// 学院口径：岗位组合 = v1.4.2 positions 实际条目数；领域/维度套数/业务维度从 dimensionSets 结构直接统计，
// 不读 stats 里的汇总字段，避免汇总字段与明细脱节。
function parseAcademy(dataset) {
  const sets = dataset.dimensionSets || [];
  const domains = new Set();
  sets.forEach((set) => (set.domains || []).forEach((code) => domains.add(code)));
  return {
    serviceDomains: domains.size,
    positionCombos: (dataset.positions || []).length,
    dimensionSets: sets.length,
    businessDims: sets.reduce((sum, set) => sum + (set.dimensions || []).length, 0),
    softDims: (dataset.softDimensions || []).length,
  };
}

const courses = parseCourses(read('academy/core-courses/learn/index.html'));
const coreCourses = Object.keys(courses).length;
const hardCourses = Object.keys(courses).filter((k) => /^DIM-/.test((courses[k] || {}).dim || '')).length;
const softCourses = Object.keys(courses).filter((k) => /^SOFT-/.test((courses[k] || {}).dim || '')).length;
const coreChapters = Object.keys(courses)
  .reduce((sum, key) => sum + ((courses[key] && courses[key].chapters) || []).length, 0);
const { hard, soft } = parseDomainConfig();
const extCourses = countExtCourses(read('academy/ext-courses/index.html'));
const academy = parseAcademy(JSON.parse(read('data/academy-v1.4.2.json')));

const payload = {
  core_courses: coreCourses,
  hard_courses: hardCourses,
  soft_courses: softCourses,
  core_chapters: coreChapters,
  ext_courses: extCourses,
  hard_dims: hard,
  soft_dims: soft,
  academy_service_domains: academy.serviceDomains,
  academy_position_combos: academy.positionCombos,
  academy_dimension_sets: academy.dimensionSets,
  academy_business_dims: academy.businessDims,
  academy_soft_dims: academy.softDims,
  sources: {
    hard_courses: 'academy/core-courses/learn/index.html · dim 以 DIM- 开头的课程数',
    soft_courses: 'academy/core-courses/learn/index.html · dim 以 SOFT- 开头的课程数',
    core_courses: 'academy/core-courses/learn/index.html · COURSES 数据',
    core_chapters: 'academy/core-courses/learn/index.html · chapters 数组条目合计',
    ext_courses: 'academy/ext-courses/index.html · 实际课程卡数量',
    hard_dims: 'js/domain-config.js · DIMENSIONS.DECOR',
    soft_dims: 'js/domain-config.js · SOFT_DIMS.DECOR',
    academy_service_domains: 'data/academy-v1.4.2.json · dimensionSets[].domains 去重',
    academy_position_combos: 'data/academy-v1.4.2.json · positions 条目数',
    academy_dimension_sets: 'data/academy-v1.4.2.json · dimensionSets 套数',
    academy_business_dims: 'data/academy-v1.4.2.json · dimensionSets[].dimensions 合计',
    academy_soft_dims: 'data/academy-v1.4.2.json · softDimensions 条目数',
  },
};
const text = JSON.stringify(payload, null, 2) + '\n';

if (process.argv.includes('--check')) {
  const actual = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
  if (actual !== text) {
    console.error('❌ data/academy-counts.json 已漂移，请运行 node scripts/gen_academy_counts.mjs 重新生成');
    process.exit(1);
  }
  console.log(`✅ academy-counts 一致：通用课 ${coreCourses} 门 / ${coreChapters} 章，外部推荐课 ${extCourses} 门，硬技能 ${hard} 维 + 软技能 ${soft} 维，${academy.serviceDomains} 个领域 / ${academy.positionCombos} 个岗位组合`);
  process.exit(0);
}

writeFileSync(OUT, text);
console.log(`✅ 已写入 data/academy-counts.json：通用课 ${coreCourses} 门（硬 ${hardCourses} / 软 ${softCourses}）/ ${coreChapters} 章，外部推荐课 ${extCourses} 门，硬技能 ${hard} 维 + 软技能 ${soft} 维，${academy.serviceDomains} 个领域 / ${academy.positionCombos} 个岗位组合`);
