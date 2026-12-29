/**
 * 学院页上下文解析：缺 domain/position 参数、未知领域或未知岗位时，
 * 统一给出「用了什么默认值 + 怎么改」的明确提示，避免空白页与空卡片。
 * 纯函数，不读 DOM、不读 localStorage，便于静态回归测试。
 */

export const DEFAULT_ACADEMY_DOMAIN = 'TRANSACTION';

function text(value) {
  return String(value == null ? '' : value).trim();
}

function nameOf(positions, code) {
  const hit = (positions || []).find((item) => item && item.code === code);
  return hit && hit.name ? hit.name : code;
}

/** 领域解析：缺参数回落到第一个领域，未知参数回落到第一个领域并说明原因。 */
export function resolveDomainContext({ domainParam, domainCodes, domainName } = {}) {
  const codes = Array.isArray(domainCodes) ? domainCodes.filter(Boolean) : [];
  const label = (code) => {
    const name = typeof domainName === 'function' ? domainName(code) : '';
    return name || code;
  };
  const fallback = codes[0] || DEFAULT_ACADEMY_DOMAIN;
  const raw = text(domainParam);

  if (!raw) {
    return {
      domain: fallback,
      reason: 'missing',
      notice: `未指定领域，已默认展示「${label(fallback)}」；可在上方切换服务领域。`,
    };
  }
  const normalized = raw.toUpperCase();
  if (!codes.includes(normalized)) {
    return {
      domain: fallback,
      reason: 'unknown',
      notice: `未识别领域参数「${raw}」，已回退到「${label(fallback)}」；可在上方重新选择服务领域。`,
    };
  }
  return { domain: normalized, reason: 'ok', notice: '' };
}

/**
 * 岗位解析：缺参数或未知岗位都回落到本域第一个岗位，并给出可读提示。
 * 历史岗位码（learnRole / legacyPositionCode）仍按原映射处理，映射成功不打扰用户；
 * 落在 unmappedPositions 里的历史码由页面显示更具体的说明，这里不重复提示。
 */
export function resolvePositionContext({
  domain,
  positions,
  rawPosition,
  learnRole,
  legacyPositionCode,
  legacyLearnRoleCode,
  unmappedPositions,
} = {}) {
  const list = Array.isArray(positions) ? positions.filter((item) => item && item.code) : [];
  const raw = text(rawPosition).toUpperCase();
  const unmapped = Array.isArray(unmappedPositions) ? unmappedPositions : [];

  if (!list.length) {
    return {
      code: '',
      reason: 'no_positions',
      unmapped: false,
      notice: '当前领域暂无岗位配置，可返回学习成长中心重新选择领域或岗位。',
    };
  }

  const fallback = list[0].code;
  const fallbackName = nameOf(list, fallback);

  if (raw && list.some((item) => item.code === raw)) {
    return { code: raw, reason: 'ok', unmapped: false, notice: '' };
  }

  const mapped = (typeof legacyLearnRoleCode === 'function' ? legacyLearnRoleCode(learnRole) : '')
    || (typeof legacyPositionCode === 'function' ? legacyPositionCode(domain, raw) : '');
  if (mapped && list.some((item) => item.code === mapped)) {
    return { code: mapped, reason: 'legacy', unmapped: false, notice: '' };
  }

  const isUnmappedLegacy = !!raw && unmapped.includes(raw);
  if (!raw) {
    return {
      code: fallback,
      reason: 'missing',
      unmapped: false,
      notice: `未指定岗位，已默认展示「${fallbackName}」；可在上方岗位列表切换。`,
    };
  }
  return {
    code: fallback,
    reason: isUnmappedLegacy ? 'unmapped_legacy' : 'unknown',
    unmapped: isUnmappedLegacy,
    notice: isUnmappedLegacy
      ? ''
      : `未识别岗位参数「${raw}」，已默认展示「${fallbackName}」；请从上方岗位列表重新选择。`,
  };
}
