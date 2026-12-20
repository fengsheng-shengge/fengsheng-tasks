import { buildAcademyHref as buildSharedAcademyHref } from './role-learning.mjs';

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
  return buildSharedAcademyHref(path, domain, positionId);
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

export function courseIdForDim(dim) {
  const match = /^(DIM|SOFT)-([1-7])$/.exec(String(dim || ''));
  if (!match) return null;
  const number = Number(match[2]);
  if (match[1] === 'SOFT' && number > 5) return null;
  return match[1] === 'SOFT' ? 7 + number : number;
}

/**
 * 实测未达标维度：先最低分，同分再按岗位权重，最后按维度编码稳定排序。
 * 下一步与推荐卡共用这一口径，避免双弱项时各指一个方向。
 */
export function selectWeakMeasuredDimension(dimensions, hardScores) {
  if (!Array.isArray(dimensions) || !hardScores) return null;
  return dimensions
    .filter((dim) => dim && hardScores[dim.dim] != null && hardScores[dim.dim] < 70)
    .sort((a, b) => (
      Number(hardScores[a.dim]) - Number(hardScores[b.dim])
      || (Number(b.weight) || 0) - (Number(a.weight) || 0)
      || String(a.dim).localeCompare(String(b.dim))
    ))[0] || null;
}

/**
 * 首页唯一主下一步。只使用真实测评、章节、练习与考试状态；
 * 未测分数保持 null，不用 0 制造“薄弱项”。
 */
export function buildNextLearningAction({ domain, role, summary, care, hardScores } = {}) {
  const safeSummary = summary || {};
  const courses = safeSummary.courses || {};
  const byDim = courses.byDim || {};
  const practice = safeSummary.practice || { count: 0, sceneIds: [] };
  const examDims = new Set(safeSummary.examDims || []);
  const position = role && role.position_id;
  const dimLabel = (dim) => (role && role.names && role.names[dim]) || dim;
  const withContext = (path, dim) => {
    const href = buildAcademyHref(path, domain || (role && role.domain), position);
    return href + (dim ? `${href.includes('?') ? '&' : '?'}dim=${encodeURIComponent(dim)}` : '');
  };

  if (!care && !(safeSummary.examDims || []).length && !Object.keys(byDim).some((dim) => byDim[dim] && byDim[dim].chaptersDone > 0)) {
    return {
      kind: 'test',
      title: '先测出你的能力起点',
      description: '按当前题库生成硬技能 7 维与软技能 5 维结果，再按岗位权重安排下一步。',
      cta: '开始能力测评',
      href: buildAcademyHref('/care-test/', domain || (role && role.domain), position),
    };
  }

  const inProgress = Object.keys(byDim)
    .filter((dim) => /^(DIM|SOFT)-\d+$/.test(dim))
    .map((dim) => ({ dim, ...byDim[dim] }))
    .find((course) => !course.completed && course.chaptersDone > 0 && course.chaptersDone < course.totalChapters);
  if (inProgress) {
    const courseId = courseIdForDim(inProgress.dim);
    const href = withContext(`/academy/core-courses/learn/?id=${courseId}`, inProgress.dim) +
      `&chapter=${inProgress.chaptersDone}`;
    return {
      kind: 'course', dim: inProgress.dim,
      title: `继续学习 ${dimLabel(inProgress.dim)}`,
      description: `已完成 ${inProgress.chaptersDone}/${inProgress.totalChapters} 章，从第 ${inProgress.chaptersDone + 1} 章接着学。`,
      cta: `继续第 ${inProgress.chaptersDone + 1} 章`, href,
    };
  }

  const order = role && role.dimensions && role.dimensions.length
    ? role.dimensions.map((dim) => dim.dim)
    : Object.keys(byDim);
  const weakCandidates = role && role.dimensions && role.dimensions.length
    ? role.dimensions
    : order.map((dim) => ({ dim, weight: 0 }));
  const measuredWeak = selectWeakMeasuredDimension(weakCandidates, hardScores);
  if (measuredWeak) {
    const measuredWeakDim = measuredWeak.dim;
    const courseId = courseIdForDim(measuredWeakDim);
    return {
      kind: 'review', dim: measuredWeakDim,
      title: `优先回补 ${dimLabel(measuredWeakDim)}`,
      description: `当前实测 ${hardScores[measuredWeakDim]} 分；先复习对应章节，再练同维度场景或重考。`,
      cta: '查看提升路径',
      href: courseId
        ? withContext(`/academy/core-courses/learn/?id=${courseId}`, measuredWeakDim)
        : withContext('/academy/core-courses/', measuredWeakDim),
    };
  }

  const learnedDim = order.find((dim) => byDim[dim] && byDim[dim].completed);
  if ((!practice.count || practice.count === 0) && learnedDim) {
    return {
      kind: 'practice', dim: learnedDim,
      title: `把 ${dimLabel(learnedDim)} 知识练成分寸`,
      description: '进入同领域、同维度的真实服务场景，完成一次有选择、有复盘的练习。',
      cta: '去练推荐场景', href: withContext('/academy/practice/', learnedDim),
    };
  }

  const untestedDim = order.find((dim) => !examDims.has(dim)) || order[0];
  if (untestedDim) {
    return {
      kind: 'exam', dim: untestedDim,
      title: practice.count ? '用一次考核检验学习成果' : '从岗位重点维度开始考核',
      description: `优先检验 ${dimLabel(untestedDim)}；未测维度不会按 0 分计入岗位匹配。`,
      cta: '去考这个维度', href: withContext('/academy/exam/', untestedDim),
    };
  }

  return {
    kind: 'profile',
    title: '查看你的能力画像与岗位匹配',
    description: '课程、练习和考试已记录；下一步查看真实覆盖率、弱项与岗位路径。',
    cta: '查看能力画像', href: buildAcademyHref('/academy/profile/', domain || (role && role.domain), position),
  };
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
