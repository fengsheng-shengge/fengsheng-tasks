/**
 * D5 人岗匹配纯逻辑。
 * 岗位与 7 维权重唯一来源：data/v3/dimensions_multi.json。
 * 只有硬技能权重属于岗位标准；软技能不做岗位权重推断。
 */

export function buildRoleCatalog(domainData) {
  return ((domainData && domainData.positions) || []).map((p) => {
    const weights = {};
    const names = {};
    const icons = {};
    const descriptions = {};
    (p.dimensions || []).forEach((d) => {
      const code = 'DIM-' + d.dim_id;
      weights[code] = Number(d.weight) || 0;
      names[code] = d.dim_name || code;
      icons[code] = d.dim_icon || '';
      descriptions[code] = d.dim_desc || '';
    });
    return {
      position_id: p.position_id,
      position_name: p.position_name,
      weights,
      names,
      icons,
      descriptions,
    };
  });
}

/**
 * 汇总历史 care-test 维度名。
 * configDims 必须使用自身 id 归位；domainData 中不同岗位的同码异名都作为别名。
 */
export function buildDimensionAliases(configDims, domainData) {
  const aliases = {};
  for (let i = 1; i <= 7; i++) aliases[`DIM-${i}`] = [];
  const push = (dim, name) => {
    if (!aliases[dim]) aliases[dim] = [];
    if (name && !aliases[dim].includes(name)) aliases[dim].push(name);
  };
  (Array.isArray(configDims) ? configDims : []).forEach((d) => {
    if (!d || !d.id) return;
    push(String(d.id), d.name);
  });
  ((domainData && domainData.positions) || []).forEach((position) => {
    (position.dimensions || []).forEach((d) => {
      push(`DIM-${d.dim_id}`, d.dim_name);
    });
  });
  return aliases;
}

function round(value) {
  return Math.round(value);
}

/**
 * @param {Record<string, number|null>} scores DIM-1..7
 */
export function scoreRole(role, scores, options = {}) {
  const weights = role.weights || {};
  const target = Number(options.target) || 70;
  let accumulated = 0;
  let answeredWeight = 0;
  const missingDims = [];
  const gaps = [];

  Object.keys(weights).forEach((dim) => {
    const weight = Number(weights[dim]) || 0;
    if (weight <= 0) return;
    const raw = scores ? scores[dim] : null;
    if (raw == null || !Number.isFinite(Number(raw))) {
      missingDims.push(dim);
      return;
    }
    const score = Math.max(0, Math.min(100, Number(raw)));
    accumulated += score * weight;
    answeredWeight += weight;
    if (score < target) {
      gaps.push({
        dim,
        score,
        weight,
        priority: Math.round(weight * (100 - score) * 10) / 10,
        gapToTarget: target - score,
        name: (role.names && role.names[dim]) || dim,
        description: (role.descriptions && role.descriptions[dim]) || '',
      });
    }
  });

  gaps.sort((a, b) => b.priority - a.priority || a.dim.localeCompare(b.dim));

  return {
    score: answeredWeight > 0 ? round(accumulated / answeredWeight) : null,
    coverage: Math.round(answeredWeight * 1000) / 1000,
    answeredWeight,
    missingDims,
    gaps,
  };
}

export function rankRoles(roles, scores) {
  return roles.map((role) => ({ role, ...scoreRole(role, scores) })).sort((a, b) => {
    const as = a.score == null ? -1 : a.score;
    const bs = b.score == null ? -1 : b.score;
    if (bs !== as) return bs - as;
    if (b.coverage !== a.coverage) return b.coverage - a.coverage;
    return a.role.position_id.localeCompare(b.role.position_id);
  });
}

/**
 * 从 care-test 历史名称和考试 DIM 编码中取每个维度的最高分。
 * aliases: { 'DIM-2': ['权威名','旧名'] }
 */
export function extractHardScores(care, examResults, aliases, domain) {
  const scores = {};
  const careAllowed = !!care && (!care.domain || care.domain === domain);
  for (let i = 1; i <= 7; i++) {
    const dim = 'DIM-' + i;
    const names = (aliases && aliases[dim]) || [];
    let value = null;
    if (careAllowed && care.dim_scores) {
      names.forEach((name) => {
        const raw = care.dim_scores[name];
        if (raw != null && Number.isFinite(Number(raw))) value = Math.max(value == null ? -Infinity : value, Number(raw));
      });
    }
    const exam = examResults && examResults[dim];
    if (exam && exam.pct != null && Number.isFinite(Number(exam.pct))) {
      value = Math.max(value == null ? -Infinity : value, Number(exam.pct));
    }
    scores[dim] = value == null ? null : Math.max(0, Math.min(100, value));
  }
  return scores;
}

export function roleLearningHref(dim, domain, positionId) {
  const params = new URLSearchParams();
  if (dim) params.set('id', String(dim).replace('DIM-', ''));
  if (domain) params.set('domain', domain);
  if (positionId) params.set('position', positionId);
  const query = params.toString();
  if (!dim) return '/care-test/' + (query ? '?' + query : '');
  return '/academy/core-courses/learn/?' + query;
}
