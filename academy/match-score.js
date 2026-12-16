/* 人岗匹配评分：权威岗位权重 + 实测覆盖率。无依赖 UMD。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MatchScore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DIM_CODES = ['DIM-1', 'DIM-2', 'DIM-3', 'DIM-4', 'DIM-5', 'DIM-6', 'DIM-7'];

  function roleFromPosition(position, domain) {
    if (!position || !Array.isArray(position.dimensions)) return null;
    var weights = [0, 0, 0, 0, 0, 0, 0];
    var dimNames = [];
    position.dimensions.forEach(function (dim) {
      var id = Number(dim.dim_id);
      if (id >= 1 && id <= 7) weights[id - 1] = Number(dim.weight) || 0;
      dimNames[id - 1] = dim.dim_name;
    });
    return {
      key: position.position_id,
      name: position.position_name,
      icon: '💼',
      desc: position.position_name + ' · 权威岗位权重来自 dimensions_multi.json；软技能暂用等权参考。',
      domain: domain,
      positionId: position.position_id,
      dimNames: dimNames,
      hardWeights: weights,
      softWeights: [0.2, 0.2, 0.2, 0.2, 0.2],
      strongHard: weights.map(function (weight, index) { return { index: index, weight: weight }; })
        .sort(function (a, b) { return b.weight - a.weight; })
        .slice(0, 3).map(function (item) { return item.index; }),
      // 所有七个维度都有对应通用课程；是否显示“补短板”仍由真实低分决定。
      weakHardFix: weights.map(function (_, index) { return index; }),
      path: '/academy/core-courses/',
      authoritative: true,
      softWeightSource: 'equal-reference',
      source: '/data/v3/dimensions_multi.json'
    };
  }

  function positionFromConfig(config, domain, positionId) {
    var domainConfig = config && config.domains && config.domains[domain];
    if (!domainConfig || !Array.isArray(domainConfig.positions)) return null;
    var position = domainConfig.positions.find(function (item) {
      return item.position_id === positionId;
    });
    return roleFromPosition(position, domain);
  }

  function rolesFromConfig(config, domain) {
    var domainConfig = config && config.domains && config.domains[domain];
    if (!domainConfig || !Array.isArray(domainConfig.positions)) return [];
    return domainConfig.positions.map(function (position) {
      return roleFromPosition(position, domain);
    }).filter(Boolean);
  }

  function firstMeasured(values) {
    for (var i = 0; i < values.length; i++) {
      var value = values[i];
      if (value != null && isFinite(value)) return Number(value);
    }
    return null;
  }

  function score(role, info) {
    info = info || {};
    info.hard = info.hard || {};
    info.soft = info.soft || {};
    var hardWeights = role && role.hardWeights || [];
    var hardTotal = 0;
    var hardWeightSum = 0;
    var hardMeasuredWeight = 0;
    var hardMeasured = 0;
    DIM_CODES.forEach(function (code, index) {
      var aliases = []
        .concat(info.hardAliases && info.hardAliases[index] || [])
        .concat(info.hardNames && info.hardNames[index] || [])
        .concat(role && role.dimNames && role.dimNames[index] || []);
      var unique = aliases.filter(function (name, i) { return name && aliases.indexOf(name) === i; });
      var value = firstMeasured(unique.map(function (name) { return info.hard[name]; }));
      var weight = Number(hardWeights[index]) || 0;
      if (value != null && isFinite(value)) {
        hardTotal += Number(value) * weight;
        hardWeightSum += weight;
        hardMeasuredWeight += weight;
        hardMeasured++;
      }
    });

    var softTotal = 0;
    var softWeightSum = 0;
    var softMeasuredWeight = 0;
    var softMeasured = 0;
    var softWeights = role && role.softWeights || [0.2, 0.2, 0.2, 0.2, 0.2];
    (info.softNames || []).forEach(function (name, index) {
      var value = info.soft[name];
      var weight = Number(softWeights[index]) || 0;
      // 权威配置目前只有硬技能权重；软技能使用等权参考，不冒充岗位专属权重。
      if (value != null && isFinite(value)) {
        softTotal += Number(value) * weight;
        softWeightSum += weight;
        softMeasuredWeight += weight;
        softMeasured++;
      }
    });

    var hardPct = hardWeightSum > 0 ? hardTotal / hardWeightSum : null;
    var softPct = softWeightSum > 0 ? softTotal / softWeightSum : null;
    var components = [];
    if (hardPct != null) components.push({ score: hardPct, nominalWeight: 0.6 });
    if (softPct != null) components.push({ score: softPct, nominalWeight: 0.4 });
    var nominalSum = components.reduce(function (sum, item) { return sum + item.nominalWeight; }, 0);
    var matchPct = null;
    if (components.length) {
      matchPct = components.reduce(function (sum, item) {
        return sum + item.score * item.nominalWeight;
      }, 0) / nominalSum;
    }

    var totalHardWeight = hardWeights.reduce(function (sum, value) { return sum + (Number(value) || 0); }, 0);
    var totalSoftWeight = (info.softNames || []).reduce(function (sum, _, index) {
      return sum + (Number(softWeights[index]) || 0);
    }, 0);
    // 覆盖率按评分模型的名义重要性计算：硬 60% + 软 40%。
    // 总分只在已有来源之间归一化；覆盖率另行提示证据不足，不能用 0 分补齐。
    var hardCoverageWeight = totalHardWeight > 0 ? hardMeasuredWeight / totalHardWeight : 0;
    var softCoverageWeight = totalSoftWeight > 0 ? softMeasuredWeight / totalSoftWeight : 0;
    var coverage = 0.6 * hardCoverageWeight + 0.4 * softCoverageWeight;

    return {
      matchPct: matchPct == null ? null : Math.round(matchPct),
      hardPct: hardPct == null ? null : Math.round(hardPct),
      softPct: softPct == null ? null : Math.round(softPct),
      hardMeasured: hardMeasured,
      softMeasured: softMeasured,
      hardCoverage: hardWeights.length ? hardMeasured / hardWeights.length : 0,
      softCoverage: (info.softNames || []).length ? softMeasured / info.softNames.length : 0,
      coverage: Math.round(coverage * 100) / 100,
      weightSource: role && role.authoritative ? 'authoritative-hard' : 'generic',
      softWeightSource: 'equal-reference',
      measuredOnly: true
    };
  }

  return {
    DIM_CODES: DIM_CODES,
    positionFromConfig: positionFromConfig,
    rolesFromConfig: rolesFromConfig,
    score: score
  };
});
