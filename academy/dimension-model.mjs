// 学习成长中心 · v1.4.2 分域维度模型（纯函数，Node 与浏览器共用）
// 唯一数据源：/data/academy-v1.4.2.json
// 规则：域 → dimensionSets[].domains；岗位网格 → dimensionProfile.active；
//       排序只按 count；标题只用 weighting.labelRule；跨域只看 drawable 的素养维度。

export const DATASET_PATH = '/data/academy-v1.4.2.json';

export const DOMAIN_CODES = Object.freeze(['TRANSACTION', 'ASSET', 'DECOR', 'AFTER', 'SPECIAL']);

export function getDimensionSet(dataset, domainCode) {
  const set = (dataset.dimensionSets || []).find((s) => (s.domains || []).includes(domainCode));
  if (!set) throw new Error('没有找到领域 ' + domainCode + ' 的维度集');
  return set;
}

export function getDomainPositions(dataset, domainCode) {
  return (dataset.positions || []).filter((p) => p.domainCode === domainCode);
}

export function getPosition(dataset, domainCode, positionCode) {
  return getDomainPositions(dataset, domainCode).find((p) => p.code === positionCode) || null;
}

export function dimensionMeta(dataset, prefix) {
  const set = (dataset.dimensionSets || []).find((s) => s.prefix === prefix);
  return new Map(((set && set.dimensions) || []).map((d) => [d.code, d]));
}

// 只返回岗位有做法的维度；缺失维度永远不会出现在返回值里。
export function positionDimensionCards(dataset, position) {
  if (!position) return [];
  const set = (dataset.dimensionSets || []).find((s) => s.prefix === position.dimensionSet);
  const meta = new Map(((set && set.dimensions) || []).map((d) => [d.code, d]));
  const profile = position.dimensionProfile || {};
  return (profile.active || [])
    .filter((code) => meta.has(code))
    .map((code) => {
      const dim = meta.get(code);
      const count = Number((profile.counts || {})[code] || 0);
      return { code, name: dim.name, def: dim.def, count, label: countLabel(dataset, count) };
    })
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
}

export function countLabel(dataset, count) {
  const rule = (dataset.weighting && dataset.weighting.labelRule) || '已收录 {count} 条做法';
  return rule.replace('{count}', String(count));
}

export function caveatText(dataset) {
  return (dataset.weighting && dataset.weighting.caveat) || '条数不等于重要度';
}

// 跨域素养：只把 drawable===true 的维度给雷达；pending 只拿来做“待补”文案，不画 0 分。
export function softDrawableView(dataset) {
  const all = dataset.softDimensions || [];
  return {
    drawable: all.filter((d) => d.drawable === true),
    pending: all.filter((d) => d.drawable !== true),
  };
}

export function assessmentAliasMap(dataset) {
  const map = new Map();
  for (const t of dataset.assessmentTypes || []) {
    for (const a of t.aliases || []) map.set(a, t);
  }
  return map;
}

export function assessmentKey(assessment) {
  return String(assessment || '').split(/[：:]/)[0].trim();
}

export function assessmentTypeOf(dataset, assessment, aliasMap) {
  return (aliasMap || assessmentAliasMap(dataset)).get(assessmentKey(assessment)) || null;
}

// 所有能上屏的岗位网格维度都只来自 dimensionProfile.active；校验不过就报错，避免再次出现空壳维度。
export function validateDataset(dataset) {
  const errors = [];
  const check = (ok, msg) => { if (!ok) errors.push(msg); };
  const s = dataset.stats || {};
  const live = new Set((dataset.dimensionSets || []).flatMap((ds) => ds.domains || []));
  check(live.size === s.domains, 'stats.domains 与 dimensionSets[].domains 不一致');
  check((dataset.positions || []).length === s.positions, 'stats.positions 不一致');
  check((dataset.courses || []).length === s.courses, 'stats.courses 不一致');
  check((dataset.softDimensions || []).length === s.softDimensions, 'stats.softDimensions 不一致');
  check((dataset.assessmentTypes || []).length === s.assessmentTypes, 'stats.assessmentTypes 不一致');
  let stages = 0, comps = 0, lits = 0;
  const allCodes = new Set((dataset.dimensionSets || []).flatMap((ds) => ds.dimensions.map((d) => d.code)));
  const softCodes = new Set((dataset.softDimensions || []).map((d) => d.code));
  for (const p of dataset.positions || []) {
    const profile = p.dimensionProfile || {};
    const active = profile.active || [];
    check(active.length === profile.activeCount, p.code + ': activeCount 不一致');
    check((profile.missing || []).length + active.length === profile.dimensionTotal, p.code + ': dimensionTotal 不一致');
    for (const code of active) check(allCodes.has(code) || softCodes.has(code), p.code + ': active 出现未知维度 ' + code);
    const used = new Map();
    for (const st of p.stages || []) {
      stages += 1;
      for (const c of st.competencies || []) {
        comps += 1;
        if (c.dimension && c.dimension.startsWith('SOFT-')) continue;
        used.set(c.dimension, (used.get(c.dimension) || 0) + 1);
      }
      lits += (st.literacy || []).length;
    }
    const usedKeys = [...used.keys()].sort();
    check(usedKeys.join(',') === [...active].slice().sort().join(','), p.code + ': dimensionProfile.active 与 competencies 实际维度不一致');
    const sum = Object.values(profile.counts || {}).reduce((a, b) => a + Number(b || 0), 0);
    check(sum === profile.businessCount, p.code + ': counts 之和 != businessCount');
    check(profile.businessCount + profile.softCount === profile.competencyCount, p.code + ': businessCount + softCount != competencyCount');
  }
  check(stages === s.stages, 'stats.stages 不一致');
  check(comps === s.competencies, 'stats.competencies 不一致');
  check(lits === s.literacy, 'stats.literacy 不一致');
  for (const sd of dataset.softDimensions || []) {
    check(sd.drawable === (Number(sd.count) >= Number(dataset.softPolicy && dataset.softPolicy.minItemsToDraw || 3)), sd.code + ': drawable 与条目数规则不一致');
  }
  return errors;
}
