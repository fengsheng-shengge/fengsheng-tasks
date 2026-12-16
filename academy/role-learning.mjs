/**
 * 学习成长中心 · 岗位学习上下文（D4）
 * 岗位/权重权威来源：/data/v3/dimensions_multi.json
 * 不包含 DOM 操作；首页、课程页与 Node 测试共用。
 */

export function normalizePositionId(value) {
  if (!value) return '';
  let v = value;
  if (typeof v === 'string') {
    const s = v.trim();
    if (!s) return '';
    if (s.startsWith('{')) {
      try { v = JSON.parse(s); } catch (e) { return s; }
    } else {
      return s;
    }
  }
  if (v && typeof v === 'object') {
    return String(v.position_id || v.positionId || v.id || '').trim();
  }
  return '';
}

/**
 * 家装旧岗位码 → 权威 position_id 兼容映射。
 * 与 academy/decor-stage-loop.mjs 的 POSITION_ALIASES / ROLE_ID_BY_POSITION 同口径；
 * 本模块是无 DOM 的纯 ESM（Node 测试直接 import），不依赖 classic 全局，
 * 因此保留最小同源表：旧深链 ?role=PROJ / ?role=QA 分别落到 FOREMAN / QA_INSPECTOR。
 */
const DECOR_ROLE_ID_BY_POSITION = Object.freeze({
  DESIGNER: 'DESIGNER', DSGN: 'DESIGNER',
  FOREMAN: 'FOREMAN', PROJ: 'FOREMAN',
  PM_DECOR: 'PM_DECOR', MGR: 'PM_DECOR', PROJ_MGR: 'PM_DECOR',
  CRAFTSMAN: 'CRAFTSMAN', TRADES: 'CRAFTSMAN',
  QA_INSPECTOR: 'QA_INSPECTOR', QA: 'QA_INSPECTOR',
});

export function decorRoleIdOf(value) {
  const raw = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return DECOR_ROLE_ID_BY_POSITION[raw] || '';
}

/**
 * URL position > 当前 domain 最近 care-test > domain 岗位记忆 > 工作台岗位。
 * 所有候选必须属于当前 domain 的权威岗位列表。
 */
export function resolvePositionId(ctx) {
  const list = Array.isArray(ctx.list) ? ctx.list : [];
  const domain = ctx.domain;
  const care = ctx.care;
  // 家装旧岗位码兼容：PROJ / QA 等先归一到权威 position_id（DESIGNER/FOREMAN/PM_DECOR/
  // CRAFTSMAN/QA_INSPECTOR），再按当前 domain 权威列表放行；非家装域不做映射。
  const normalizeCandidate = (value) => {
    const id = normalizePositionId(value);
    if (!id) return '';
    return domain === 'DECOR' ? decorRoleIdOf(id) || id : id;
  };
  const candidates = [
    normalizeCandidate(ctx.urlPosition),
    care && (!care.domain || care.domain === domain) ? normalizeCandidate(care.position_id || care.positionId) : '',
    normalizeCandidate(ctx.domainMemory),
    normalizeCandidate(ctx.workspace),
  ];
  // 家装五岗位已全部进权威表（2026-12-16 补 FOREMAN / QA_INSPECTOR），候选一律按权威列表放行。
  for (const candidate of candidates) {
    if (candidate && list.includes(candidate)) return candidate;
  }
  return '';
}

/**
 * 权重最高的前 N 维；与 profile 的 TOP3 口径一致，固定 N 项。
 * 同权重按 DIM 编码稳定排序，避免不同页面截取结果漂移。
 */
export function topWeightDims(weights, limit = 3) {
  return Object.entries(weights || {})
    .filter(([, weight]) => Number(weight) > 0)
    .map(([dim, weight]) => ({ dim, weight: Number(weight) }))
    .sort((a, b) => b.weight - a.weight || a.dim.localeCompare(b.dim))
    .slice(0, Math.max(0, limit))
    .map((x) => x.dim);
}

/**
 * 硬技能课程排序：画像弱项（<70）优先，其次按岗位权重降序；同条件保持原始顺序。
 * 画像缺省时退化为纯岗位权重排序，不修改入参数组。
 */
export function rankCourses(courses, weights, scores) {
  const list = Array.isArray(courses) ? courses : [];
  const scoreMap = scores && typeof scores === 'object' ? scores : {};
  const isWeak = (dim) => typeof scoreMap[dim] === 'number' && scoreMap[dim] < 70;
  return list
    .map((course, index) => ({ course, index }))
    .sort((a, b) => {
      const dimA = a.course.dim, dimB = b.course.dim;
      const weakA = isWeak(dimA), weakB = isWeak(dimB);
      if (weakA !== weakB) return weakA ? -1 : 1;
      if (weakA && weakB && scoreMap[dimA] !== scoreMap[dimB]) return scoreMap[dimA] - scoreMap[dimB];
      const wa = Number(weights && weights[dimA]) || 0;
      const wb = Number(weights && weights[dimB]) || 0;
      if (wb !== wa) return wb - wa;
      return a.index - b.index;
    })
    .map((x) => x.course);
}

export function rankPracticeScenes(scenes, ctx = {}) {
  const list = Array.isArray(scenes) ? scenes : [];
  const weights = ctx.weights && typeof ctx.weights === 'object' ? ctx.weights : null;
  const scores = ctx.scores && typeof ctx.scores === 'object' ? ctx.scores : {};
  const hasRole = !!weights && Object.keys(weights).length > 0;
  const hasProfile = Object.keys(scores).length > 0;
  const dimOf = (scene) => {
    const match = String(scene && scene.scene || '').match(/(?:DIM|SOFT)-\d+/);
    return match ? match[0] : '';
  };
  const scoreOf = (scene) => {
    const dim = dimOf(scene);
    return dim && scores[dim] != null ? Number(scores[dim]) : 999;
  };
  return list.map((scene, index) => ({ scene, index, dim: dimOf(scene) })).sort((a, b) => {
    if (hasRole) {
      const wa = Number(weights[a.dim]) || 0;
      const wb = Number(weights[b.dim]) || 0;
      if (wb !== wa) return wb - wa;
    }
    if (hasProfile) {
      const sa = scoreOf(a.scene);
      const sb = scoreOf(b.scene);
      if (sa !== sb) return sa - sb;
    }
    return a.index - b.index;
  }).map((item) => item.scene);
}

export function buildAcademyHref(path, domain, positionId, options = {}) {
  const raw = String(path || '');
  const hashIndex = raw.indexOf('#');
  const hash = hashIndex >= 0 ? raw.slice(hashIndex) : '';
  const withoutHash = hashIndex >= 0 ? raw.slice(0, hashIndex) : raw;
  const queryIndex = withoutHash.indexOf('?');
  const base = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
  const params = new URLSearchParams(queryIndex >= 0 ? withoutHash.slice(queryIndex + 1) : '');
  if (domain) params.set('domain', domain);
  else params.delete('domain');
  if (positionId) params.set('position', positionId);
  else params.delete('position');
  if (options.focus) params.set('focus', String(options.focus));
  if (options.dim) params.set('dim', String(options.dim));
  const query = params.toString();
  return base + (query ? '?' + query : '') + hash;
}

export function readPositionStorage(storage, domain) {
  let care = null;
  try { care = JSON.parse(storage.getItem('fs_care_profile') || 'null'); } catch (e) {}
  return {
    care,
    domainMemory: storage.getItem('fs_care_position_' + domain) || '',
    workspace: storage.getItem('fs_workspace_position') || '',
  };
}
