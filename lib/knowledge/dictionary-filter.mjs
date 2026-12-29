import {
  asArray,
  clientTypesForQuery,
  entryDomain,
  entryLayer,
  includesValue,
  stagesForQuery,
} from './entry-query.mjs';

export const BUSINESS_LINES = Object.freeze([
  'purchase', 'lease', 'decor', 'owner', 'career', 'cross',
]);

const BUSINESS_LINE_SET = new Set(BUSINESS_LINES);

// Keep the dictionary's existing unknown-group behavior: an unknown group does
// not add a restriction, while a known group requires an exact subScene match.
export const DEFAULT_SUBSCENE_GROUPS = Object.freeze({
  '带看匹配': ['需求确认', '房源匹配', '带看服务', '价格评估', '资格审查', '看房接待', '房源包装', '房源评估', '家庭画像与需求预判', '商圈分析与服务'],
  '谈判斡旋': ['谈判斡旋', '议价谈判', '客户解码'],
  '合同签署': ['合同审查', '合同条款', '合同签署', '网签备案', '资金监管', '付款方式', '定金订金', '阴阳合同', '税费计算', '税费缴纳', '税务筹划', '继承赠与', 'transfer_gift'],
  '交易办理': ['贷款办理', '产权登记', '过户交房', '融资贷款', '抵押贷款', '贷款还款', '购房·贷款办理', '购房·整装服务', '资格审查', '贷款不批合同解除', '贷款审批失败退定金', '公积金贷款失败'],
  '交房售后': ['交房流程', '交房验房', '售后服务', '权属维护'],
  '纠纷处理': ['纠纷', '纠纷处理', '纠纷处置', '维权', '租客纠纷应对', '邻里纠纷', '物业费纠纷', '跳单后果', '跳单抗辩', '跳单认定', '跳单调解', 'dispute'],
  '出租管理': ['出租管理', '租赁管理', '退租', '出租', '租住·租期内服务', '租住·续约谈判', '租住·转租换租', '租赁法规', '出租定价与空置控制', '租客筛选与背调', '租赁合同与押金约定', '转租纠纷', '押金保护新规'],
  '业主服务': ['出售管理', '出售决策', '出售', '房屋维护', '房屋维护维修', '房产改造', '装修', '装修装饰', '资产运营', '空置期管理', '出售委托', '出售咨询', '委托托管与维修责任', '委托管理模式', '托管合同与风险', '代运营服务', '便民服务'],
  '职业发展': ['职业发展', '考试', '考试考证', '资格考试', '技能', '成长', '成长发展', '专业技能', '通用基础'],
  '合规风控': ['合规经营', '合规', '风险识别', '安全保障', '保险', '保险保障', '政策', '政策应对', '调控政策', '不动产法律', '法规政策'],
  '社区服务': ['社区关系维护', '社区治理', '社区治理参与', '社区活动与口碑', '邻里关系', '物业管理', '社区服务', '公共收益归属', '公共设施维修'],
  '学区教育': ['学区房', '学区政策', '学校评估', '教育规划'],
});

export function isBusinessLine(value) {
  return BUSINESS_LINE_SET.has(String(value || ''));
}

function normalizedFilters(filters) {
  return filters && typeof filters === 'object' && !Array.isArray(filters) ? filters : {};
}

export function businessLineDomains(sceneConfig, businessLine) {
  const line = String(businessLine || '');
  if (!isBusinessLine(line)) return null;
  const lines = sceneConfig && Array.isArray(sceneConfig.lines) ? sceneConfig.lines : [];
  const matched = lines.find(item => item && item.code === line);
  if (!matched || !Array.isArray(matched.domains)) return null;
  const domains = [...new Set(matched.domains
    .filter(domain => typeof domain === 'string' && domain)
    .map(String))];
  return domains.length ? new Set(domains) : null;
}

function matchesSingleValue(actual, expected) {
  if (expected === undefined || expected === null || expected === '') return true;
  return asArray(actual).map(String).includes(String(expected));
}

function matchesExact(actual, expected) {
  if (expected === undefined || expected === null || expected === '') return true;
  return String(actual === undefined || actual === null ? '' : actual) === String(expected);
}

function matchesClientType(entry, clientType, aliasGroups) {
  if (!clientType || clientType === 'all') return true;
  if (aliasGroups && aliasGroups.length) {
    const queryValues = [clientType];
    for (const group of aliasGroups) {
      if (Array.isArray(group) && group.includes(clientType)) queryValues.push(...group);
    }
    return clientTypesForQuery(entry, clientType).map(String).some(value => queryValues.includes(value));
  }
  return clientTypesForQuery(entry, clientType).map(String).includes(String(clientType));
}

function matchesStage(entry, stage) {
  if (!stage) return true;
  return stagesForQuery(entry, stage).map(String).includes(String(stage));
}

function matchesKeyword(entry, keyword) {
  if (!keyword) return true;
  const kw = String(keyword).toLowerCase();
  const fields = [
    entry && entry.name,
    entry && entry.detail,
    entry && entry.oneLineAnswer,
    entry && entry.consumerQ,
    entry && entry.ownerQ,
    entry && entry.subScene,
    ...asArray(entry && entry.alias),
    ...asArray(entry && entry.cp),
  ].filter(Boolean).map(String);
  return fields.some(field => field.toLowerCase().includes(kw));
}

/**
 * Pure dictionary predicate pipeline. Every supplied dimension is ANDed.
 *
 * A requested known business line must resolve to a non-empty domains array
 * in knowledge-scenes.json. Invalid/missing configuration throws instead of
 * silently degrading to the full library. `all` means no clientType filter and
 * is never expanded to a list of consumer tags.
 */
export function filterDictionaryEntries(entries, filters, sceneConfig, options = {}) {
  const source = Array.isArray(entries) ? entries : [];
  const query = normalizedFilters(filters);
  const requestedLine = query.businessLine || query.bl || '';
  const businessLine = requestedLine === 'all' ? '' : requestedLine;
  const allowedDomains = businessLine ? businessLineDomains(sceneConfig, businessLine) : null;

  if (businessLine && !isBusinessLine(businessLine)) {
    const error = new Error(`不支持的 businessLine: ${businessLine}`);
    error.code = 'INVALID_BUSINESS_LINE';
    error.businessLine = String(businessLine);
    throw error;
  }
  if (businessLine && !allowedDomains) {
    const error = new Error(`业务线 ${businessLine} 的 domains 配置缺失或无效，拒绝查询全库`);
    error.code = 'BUSINESS_LINE_CONFIG_UNAVAILABLE';
    error.businessLine = String(businessLine);
    throw error;
  }

  const aliasGroups = Array.isArray(options.aliasGroups) ? options.aliasGroups : [];
  const groups = options.subSceneGroups || DEFAULT_SUBSCENE_GROUPS;
  const groupName = query.subSceneGroup || '';
  const hasGroup = groupName && groups && typeof groups === 'object'
    && Object.prototype.hasOwnProperty.call(groups, groupName);
  const groupScenes = hasGroup ? groups[groupName] : null;

  return source.filter(entry => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
    if (allowedDomains && !allowedDomains.has(String(entryDomain(entry)))) return false;
    if (!matchesClientType(entry, query.clientType, aliasGroups)) return false;
    if (!matchesStage(entry, query.stage)) return false;
    if (!matchesSingleValue(entryLayer(entry), query.layer)) return false;

    if (!matchesExact(entryDomain(entry), query.domain)) return false;
    if (!matchesExact(entry.subScene, query.subScene)) return false;
    if (!matchesExact(entry.entryType, query.entryType)) return false;
    if (!matchesExact(entry.severity, query.severity)) return false;
    if (!matchesExact(entry.priority, query.priority)) return false;

    if (groupScenes && !groupScenes.includes(entry.subScene || '')) return false;
    if (!matchesKeyword(entry, query.keyword)) return false;
    return true;
  });
}

// Re-exported for callers that need exact tag semantics in enumeration code.
export { clientTypesForQuery, entryLayer, includesValue, stagesForQuery };
