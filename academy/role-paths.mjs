/**
 * 学习成长 · 全领域岗位路径纯函数。
 * 岗位、名称、维度与权重只来自 data/v3/dimensions_multi.json。
 * 这里不判断课程或场景是否“岗位专属”；它们是否通用由实际内容集合决定。
 */

export const ACADEMY_DOMAINS = Object.freeze([
  { id: 'TRANSACTION', name: '交易服务', shortName: '交易' },
  { id: 'ASSET', name: '资产运营', shortName: '资产' },
  { id: 'DECOR', name: '家装服务', shortName: '家装' },
  { id: 'AFTER', name: '后市场服务', shortName: '后市场' },
  { id: 'SPECIAL', name: '特殊居住', shortName: '特殊居住' },
]);

// 考试页当前只有 TRANSACTION / DECOR / SPECIAL 三种题库加载分支。
// ASSET 与 AFTER 可复用通用能力题库，但必须在界面明确标注。
export const EXAM_BANK_DOMAINS = Object.freeze({
  TRANSACTION: 'TRANSACTION',
  ASSET: 'TRANSACTION',
  DECOR: 'DECOR',
  AFTER: 'TRANSACTION',
  SPECIAL: 'TRANSACTION',
});

export function positionKey(domain, positionId) {
  return `${domain}:${positionId}`;
}

export function buildAcademyHref(path, domain, positionId) {
  const params = new URLSearchParams();
  if (domain) params.set('domain', domain);
  if (positionId) params.set('position', positionId);
  const query = params.toString();
  return `${path}${query ? `?${query}` : ''}`;
}

export function buildRolePaths(authority) {
  const domains = authority && authority.domains;
  if (!domains) throw new Error('缺少岗位权威配置 domains');
  const paths = [];

  for (const domainMeta of ACADEMY_DOMAINS) {
    const domain = domainMeta.id;
    const config = domains[domain];
    if (!config || !Array.isArray(config.positions)) continue;

    for (const position of config.positions) {
      const dimensions = (position.dimensions || []).map((dim) => ({
        dim: `DIM-${dim.dim_id}`,
        name: dim.dim_name || `DIM-${dim.dim_id}`,
        weight: Number(dim.weight) || 0,
      })).sort((a, b) => b.weight - a.weight || a.dim.localeCompare(b.dim));
      const topDims = dimensions.slice(0, 3).map((dim) => dim.dim);
      const hasLocalExamBank = domain === 'TRANSACTION' || domain === 'DECOR';
      const hasLocalPractice = domain === 'TRANSACTION' || domain === 'DECOR';
      const examDomain = EXAM_BANK_DOMAINS[domain] || 'TRANSACTION';

      paths.push({
        key: positionKey(domain, position.position_id),
        domain,
        domainName: config.domain_name || domainMeta.name,
        position_id: position.position_id,
        position_name: position.position_name,
        dimensions,
        weights: Object.fromEntries(dimensions.map((dim) => [dim.dim, dim.weight])),
        names: Object.fromEntries(dimensions.map((dim) => [dim.dim, dim.name])),
        topDims,
        hasLocalExamBank,
        hasLocalPractice,
        examBankDomain: examDomain,
        courseHref: buildAcademyHref('/academy/core-courses/', domain, position.position_id),
        practiceHref: buildAcademyHref('/academy/practice/', domain, position.position_id),
        examHref: buildAcademyHref('/academy/exam/', domain, position.position_id),
      });
    }
  }
  return paths;
}

export function sceneDim(scene) {
  const direct = scene && scene.dim;
  if (direct && /^DIM-[1-7]$/.test(direct)) return direct;
  const match = String(scene && scene.scene || '').match(/^DIM-([1-7])(?:\s|$)/);
  return match ? `DIM-${match[1]}` : '';
}

/**
 * 仅推荐当前领域、当前岗位有维度对应关系的场景。
 * 先按岗位权重，再按场景原始顺序；同一维度最多取 2 个，避免刷屏。
 */
export function buildPracticeRecommendations(role, scenes, limit = 3) {
  if (!role) return { items: [], matchedDimensions: new Set(), missingDims: [], usingGenericFallback: false };
  const weights = role.weights || {};
  const dimensionOrder = role.dimensions || Object.keys(weights).map((dim) => ({
    dim,
    weight: weights[dim],
  }));
  const originalIndex = new Map(scenes.map((scene, index) => [scene.id, index]));
  const sameDomainScenes = scenes.filter((scene) => !scene.domain || scene.domain === role.domain);
  const perDim = new Map();
  const items = sameDomainScenes
    .map((scene) => ({ scene, dim: sceneDim(scene) }))
    .filter(({ scene, dim }) => (
      dim
      && Object.prototype.hasOwnProperty.call(weights, dim)
    ))
    .sort((a, b) => (
      (weights[b.dim] || 0) - (weights[a.dim] || 0)
      || Number(b.scene.domain === role.domain) - Number(a.scene.domain === role.domain)
      || (originalIndex.get(a.scene.id) || 0) - (originalIndex.get(b.scene.id) || 0)
    ))
    .filter(({ dim }) => {
      const count = perDim.get(dim) || 0;
      if (count >= 2) return false;
      perDim.set(dim, count + 1);
      return true;
    })
    .slice(0, Math.max(0, limit))
    .map(({ scene, dim }) => ({ ...scene, recommendedDim: dim }));

  const localScenes = scenes.filter((scene) => scene.domain === role.domain);
  const genericScenes = scenes.filter((scene) => !scene.domain);
  // 无 domain 的历史通用场景可用于临时练习，但不能算作非交易领域的本地内容覆盖。
  const coverageScenes = localScenes.length ? localScenes : (role.domain === 'TRANSACTION' ? genericScenes : []);
  const availableDims = new Set(coverageScenes.map(sceneDim).filter(Boolean));
  const matchedDimensions = new Set(items.map((scene) => scene.recommendedDim));
  const missingDims = dimensionOrder
    .map((dim) => dim.dim)
    .filter((dim) => (weights[dim] || 0) > 0 && !availableDims.has(dim));

  return {
    items,
    matchedDimensions,
    missingDims,
    usingGenericFallback: role.domain !== 'TRANSACTION' && localScenes.length === 0 && genericScenes.length > 0,
  };
}
