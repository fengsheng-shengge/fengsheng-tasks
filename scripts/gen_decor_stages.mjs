#!/usr/bin/env node
/**
 * 从 academy/decor-stage-loop.mjs 派生工作台阶段清单 → academy/decor-stages.generated.js
 *
 * 目的：home-design 的 PROJ_STAGES / QA_STAGES 不再手写第二份名称，
 * 统一由阶段单一源（decor-stage-loop.mjs 的 STAGE_ROWS）生成。
 *
 * 用法：
 *   node scripts/gen_decor_stages.mjs           # 写入
 *   node scripts/gen_decor_stages.mjs --check    # 只校验是否漂移（CI 用）
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DECOR_POSITIONS, stagesForPosition, POSITION_ALIASES, ROLE_ID_BY_POSITION } from '../academy/decor-stage-loop.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(root, 'academy/decor-stages.generated.js');

const byPosition = {};
Object.keys(DECOR_POSITIONS).forEach((key) => {
  byPosition[key] = stagesForPosition(key).map((stage) => ({
    key: stage.key,
    name: stage.name,
    positionId: stage.positionId,
    dim: stage.dim,
  }));
});

const text = `/* 自动生成，请勿手改。来源：academy/decor-stage-loop.mjs（scripts/gen_decor_stages.mjs） */
window.DECOR_STAGES_BY_POSITION = ${JSON.stringify(byPosition, null, 2)};

// 岗位归一化：与 decor-stage-loop 的 POSITION_ALIASES / ROLE_ID_BY_POSITION 同源生成，
// Classic 页面（exam / care-test / context-links / home-design）统一走这两个函数，不另写映射表。
window.DECOR_POSITION_ALIASES = ${JSON.stringify(POSITION_ALIASES, null, 2)};
window.DECOR_ROLE_ID_BY_POSITION = ${JSON.stringify(ROLE_ID_BY_POSITION, null, 2)};
window.decorNormalizePosition = function (value) {
  var raw = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return window.DECOR_POSITION_ALIASES[raw] || '';
};
window.decorRoleIdOf = function (value) {
  var key = window.decorNormalizePosition(value) || (typeof value === 'string' ? value.trim().toUpperCase() : '');
  return window.DECOR_ROLE_ID_BY_POSITION[key] || '';
};
`;

if (process.argv.includes('--check')) {
  const actual = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
  if (actual !== text) {
    console.error('❌ academy/decor-stages.generated.js 已与 decor-stage-loop.mjs 漂移，请运行 node scripts/gen_decor_stages.mjs');
    process.exit(1);
  }
  const total = Object.keys(byPosition).reduce((n, k) => n + byPosition[k].length, 0);
  console.log(`✅ 阶段清单一致：${Object.keys(byPosition).length} 岗位 / ${total} 阶段；岗位归一化同源`);
  process.exit(0);
}

writeFileSync(OUT, text);
const total = Object.keys(byPosition).reduce((n, k) => n + byPosition[k].length, 0);
console.log(`✅ 已写入 academy/decor-stages.generated.js：${Object.keys(byPosition).length} 岗位 / ${total} 阶段`);
