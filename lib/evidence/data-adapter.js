/**
 * data-adapter.js
 * ────────────────────────────────────────────────────────
 * Evidence Schema v0.1 桥接层
 * 旧字段（legalRef / caseRef / dataRef / source / source_url / authority / lastVerified）
 *   → 新 schema（evidence[] / b_level_tag / l3_blocked / caveat）
 *
 * 目的：entries.json 暂时不改，前端统一用新 schema 读数据。
 *       小眼镜 M1-M4 批量迁移脚本跑的时候，这层自动降级为 no-op。
 *
 * 契约来源：Evidence Schema v0.1（草案 2026-11-11）
 *   https://schema.evidence.v0.1
 */

(function (global) {
  'use strict';

  // ============ 契约常量 ============

  /** type → authority_level 默认映射（Schema v0.1 §三） */
  const TYPE_AUTHORITY_DEFAULT = {
    law: 'A',
    policy: 'A',
    case: 'A',
    data: 'B',   // 政府统计 → 后续手动升 A
    experience: 'C',
  };

  /** entry_type → 允许的 evidence.type 集合 */
  const ENTRY_TYPE_MAP = {
    LAW: ['law'],
    POL: ['policy'],
    PROC: ['experience', 'law'],
    RISK: ['experience', 'policy'],
    CASE: ['case'],
    DATA: ['data'],
  };

  /** 过期阻断规则（Schema v0.1 §四-2） */
  const EXPIRY_RULES = {
    LAW:    { hard: false, soft_days: null },     // 不阻断，季度核查
    POL:    { hard: false, soft_days: 180 },
    PROC:   { hard: false, soft_days: 180 },
    RISK:   { hard: false, soft_days: 180 },
    CASE:   { hard: false, soft_days: 180 },
    DATA:   { hard: false, soft_days: 30 },       // 30 天降权
  };

  /** authority_level 显示色值 */
  const AUTHORITY_COLOR = { A: '#2d7a3e', B: '#8a6f2b', C: '#7d7d7d' };
  const AUTHORITY_LABEL = { A: '官方', B: '权威', C: '经验' };

  /**
   * 字典 v1.3 §二：entry.authority 五值枚举 → 组件 A/B/C 映射
   * official/court → A（绿）；industry/data → B（金）；derived → C（灰）
   * 特殊降权：CITY + official + source_url 空 → 降为 B（补证前不渲染绿徽章）
   */
  const ENTRY_AUTHORITY_TO_LEVEL = {
    official: 'A',
    court:    'A',
    industry: 'B',
    data:     'B',
    derived:  'C',
  };
  const ENTRY_AUTHORITY_LABEL = {
    official: '官方', court: '判例', industry: '行业', data: '统计', derived: '经验',
  };
  const ENTRY_AUTHORITY_BADGE = {
    official: '🟢 官方', court: '🟢 判例', industry: '🟡 行业', data: '🟡 统计', derived: '⚪ 经验',
  };
  const CITY_SUPPRESS_GREEN = true;  // 字典 v1.3：CITY 补证前不渲染绿徽章

  // ============ 核心桥接函数 ============

  /**
   * 把一个旧 entry 对象转换为新 schema 格式。
   * 无论 entries.json 现在是旧格式还是已经部分迁移，这个函数都输出 v0.1 schema。
   *
   * @param {object} e 单条 entry（entries.json 原始格式）
   * @returns {object} v0.1 schema 对象，含 evidence[] / b_level_tag / l3_blocked / caveat
   */
  function adaptEntry(e) {
    // v1.2 数据兼容：有些条目的 dataRef/legalRef/caseRef 是 list 不是 string → 展平
    const STRING_FIELDS = ['dataRef', 'legalRef', 'caseRef', 'source', 'source_url', 'authority', 'lastVerified'];
    for (const f of STRING_FIELDS) {
      const v = e[f];
      if (Array.isArray(v)) {
        e[f] = v.map(x => String(x)).filter(Boolean).join('；');
      } else if (v != null && typeof v !== 'string') {
        e[f] = String(v);
      }
    }

    // 已经是新 schema 的 → 直接返回（M1 迁移跑了之后）
    if (Array.isArray(e.evidence) && e.evidence.length > 0) {
      return normalizeNewEntry(e);
    }
    return migrateOldEntry(e);
  }

  /** 新 schema 归一化（兜底）——M1 迁移后 entries 走这个分支 */
  function normalizeNewEntry(e) {
    const entryType = e.entry_type || e.entryType || 'PROC';
    const rawEvidence = (e.evidence || []).map(normalizeEvidence);
    
    // v1.0 §三 同 type 去重（和 migrateOldEntry 保持一致）
    const evidence = dedupeEvidenceByType(rawEvidence);
    
    // v1.0 §四 B 级标签自动触发
    const allC = evidence.length > 0 && evidence.every(ev => ev.authority_level === 'C');
    
    // v1.0 §六 占位标记
    const caveat = normalizeCaveat(e.caveat);
    const hasCaveat = ['advantage', 'risk', 'scope', 'no_commit'].some(k => caveat[k] && String(caveat[k]).trim());
    const isCaveatPlaceholder = (entryType === 'RISK' && !hasCaveat);

    // 字典 v1.3：entry.authority 五值 → 衍生徽章等级
    const rawAuth = e.authority || null;
    const derivedAuth = deriveEntryAuth(rawAuth, entryType, e.source_url);
    const ol = e.ola || e.oneLineAnswer || '';  // 字段别名兼容

    return {
      entry_id: e.entry_id || e.id,
      entry_type: entryType,
      entry_authority: rawAuth,          // 原始五值（小眼镜批量赋值）
      _entry_auth_level: derivedAuth.level, // 降权后 A/B/C
      _entry_auth_badge: derivedAuth.badge, // 显示徽章
      _has_dual_evidence: derivedAuth.is_dual, // derived + 双引证
      ol,                                  // 字典 v1.3：ola↔oneLineAnswer 兼容
      evidence,
      b_level_tag: !!e.b_level_tag || allC,
      l3_blocked: !!e.l3_blocked,
      caveat,
      severity: e.severity,
      stance: normalizeStance(e.stance),
      signedBy: cleanPersonName(e.signedBy),
      verifiedBy: cleanPersonName(e.verifiedBy),
      owner: cleanPersonName(e.owner),
      dataSource: e.dataSource == null ? null : e.dataSource,
      // V1.6: 三层标签透传（domain 字段反推）
      lastVerified: e.lastVerified || null,
      module_tags: e.module_tags || (e.tags && e.tags.module_tags) || [],
      consumer_tags: e.consumer_tags || (e.tags && e.tags.consumer_tags) || [],
      stage_tags: e.stage_tags || (e.tags && e.tags.stage_tags) || [],
      name: e.name || '',
      detail: e.detail || '',
      consumerQ: e.consumerQ || '',
      consumerBenefit: e.consumerBenefit || '',
      ownerQ: e.ownerQ || '',
      ownerBenefit: e.ownerBenefit || '',
      priority: e.priority || '',
      domain: e.domain || '',
      subScene: e.subScene || '',
      sceneDomain: e.sceneDomain || '',
      source: e.source || '',
      source_url: e.source_url || e.sourceUrl || '',
      authority_raw: rawAuth,
      dim: e.dim || '',
      toolType: e.toolType || '',
      clientType: (e.tags && e.tags.clientType) || [],
      alias: Array.isArray(e.alias) ? e.alias : [],
      cap_skills: Array.isArray(e.cap_skills) ? e.cap_skills : [],
      // 场景卡卡片级匹配：词条若显式挂了卡片 id，保留给 scene-evidence-match 优先命中
      sceneId: e.sceneId || '',
      cardId: e.cardId || e.card_id || '',
      _adapted_from: 'new',
      _schema_version: 'v1.0',
      _placeholder: { b_level_tag: false, caveat: isCaveatPlaceholder },
    };
  }

  function normalizeEvidence(ev) {
    if (!ev.authority_level) {
      ev.authority_level = TYPE_AUTHORITY_DEFAULT[ev.type] || 'B';
    }
    if (!ev.verified_date) {
      ev.verified_date = ev.as_of || null;
    }
    // v1.0: url 空字符串 '' = 待核验，不强制转 null（和空值语义区分）
    if (ev.url === undefined || ev.url === null) ev.url = '';
    return ev;
  }

  /**
   * 字典 v1.3 §二 + §四：entry.authority 五值 → 组件徽章等级
   * - 五值 A/B/C 映射：official/court→A, industry/data→B, derived→C
   * - CITY 降权：CITY + official + 无 source_url → 降为 B（补证前不渲染绿徽章）
   * - authority 为空时，按 entryType 兜底推导
   * @returns {{ level: 'A'|'B'|'C', badge: string, is_dual: boolean }}
   */
  function deriveEntryAuth(rawAuth, entryType, sourceUrl) {
    let auth = rawAuth;

    // 兜底：没填 authority 时按 entryType 推导（小眼镜批量赋值前的过渡态）
    if (!auth) {
      const fallback = { LAW: 'official', POL: 'official', CASE: 'court', DATA: 'data', STD: 'industry', TERM: 'industry', PROC: 'derived', RISK: 'derived' };
      auth = fallback[entryType] || 'derived';
    }

    let level = ENTRY_AUTHORITY_TO_LEVEL[auth] || 'C';
    let badge = ENTRY_AUTHORITY_BADGE[auth] || '⚪ 经验';

    // CITY 降权：CITY + official + source_url 空 → A 降为 B
    if (CITY_SUPPRESS_GREEN && entryType === 'CITY' && auth === 'official' && (!sourceUrl || !String(sourceUrl).trim())) {
      level = 'B';
      badge = '🟡 官方（待补证）';
    }

    return { level, badge, is_dual: auth === 'derived' };
  }

  function normalizeCaveat(c) {
    if (!c || typeof c !== 'object') {
      return { advantage: '', risk: '', scope: '', no_commit: '' };
    }
    return {
      advantage: c.advantage || '',
      risk: c.risk || '',
      scope: c.scope || '',
      no_commit: c.no_commit || '',
    };
  }

  /** 旧 → 新 迁移主逻辑 */
  function migrateOldEntry(e) {
    const evidence = [];
    const entryType = e.entry_type || e.entryType || 'PROC';

    // 1. legalRef（法条）
    if (e.legalRef) {
      evidence.push({
        type: 'law',
        title: stripBrackets(e.legalRef),
        source_name: guessSourceName(e.legalRef),
        url: null,  // W1 批量补
        authority_level: 'A',
        verified_date: e.lastVerified || null,
        as_of: null,
        basis: 'legalRef',
      });
    }

    // 2. dataSource（工单 #245 指定的第二依据来源，支持字符串和结构化对象）
    appendDataSourceEvidence(evidence, e.dataSource, e.lastVerified);

    // 3. dataRef（数据来源）——跳过与 legalRef 重复的"法条伪装数据"
    if (e.dataRef && !isLawText(e.dataRef)) {
      evidence.push({
        type: 'data',
        title: e.dataRef,
        source_name: '数据来源',
        url: null,
        authority_level: e.dataRef.startsWith('国家') || e.dataRef.includes('统计局') ? 'A' : 'B',
        verified_date: e.lastVerified || null,
        as_of: e.lastVerified || null,
        basis: 'dataRef',
      });
    }

    // 3. caseRef（判例）
    if (e.caseRef) {
      const isPlaceholderCase = /待补充|占位|未采|回流|案例库/.test(String(e.caseRef));
      evidence.push({
        type: 'case',
        title: e.caseRef,
        source_name: isPlaceholderCase ? '判例待补充' : '司法判例',
        url: null,
        authority_level: isPlaceholderCase ? 'C' : 'A',  // 占位判例 → 降权 C 级，不加 🟢官方 徽章
        verified_date: e.lastVerified || null,
        as_of: null,
        basis: 'caseRef',
      });
    }

    // 4. source_url（已经有外链的直接用上）
    if (e.source_url && !isEvidenceUsed(evidence, e.source_url)) {
      evidence.push({
        type: 'experience',
        title: e.source || '经验参考',
        source_name: '原始来源',
        url: e.source_url,
        authority_level: e.authority || 'B',
        verified_date: e.lastVerified || null,
        as_of: null,
        basis: 'source_url',
      });
    }

    // 5. 兜底：source 字段不拆，作为一条 experience 类
    if (evidence.length === 0 && e.source) {
      evidence.push({
        type: 'experience',
        title: e.source,
        source_name: '来源说明',
        url: null,
        authority_level: 'C',
        verified_date: e.lastVerified || null,
        as_of: null,
        basis: 'source',
      });
    }

    // caveat：RISK 类必填四要素，其他可选
    const caveat = normalizeCaveat(e.caveat || {
      risk: e.caveat || '',   // 旧 caveat 字段直接是风险描述
      advantage: e.ola || e.ownerBenefit || '',
    });

    // v1.0 §三 去重：同 type 重复只保留 authority_level 最高的
    const deduped = dedupeEvidenceByType(evidence);

    // B 级标签：b_level_tag=true 或 authority_level 全是 C
    const allC = deduped.length > 0 && deduped.every(ev => ev.authority_level === 'C');

    // v1.0 §六 占位：12.31 前 b_level_tag / caveat 允许为占位状态
    // _placeholder 标记：前端 EvidenceLink 组件不渲染这些块
    const isBLevelPlaceholder = false;  // 后续 M6a 批量标记
    const isCaveatPlaceholder = (entryType === 'RISK' && !hasCaveatContent(caveat));

    // 字典 v1.3：entry.authority 五值 → 衍生徽章等级 + 双引证检测
    const rawAuth = e.authority || null;
    const derivedAuth = deriveEntryAuth(rawAuth, entryType, e.source_url);
    const ol = e.ola || e.oneLineAnswer || '';
    const isDualEv = derivedAuth.is_dual || (
      rawAuth === 'derived' && e.legalRef && e.caseRef && String(e.legalRef).trim() && String(e.caseRef).trim()
    );

    return {
      entry_id: e.id,
      entry_type: entryType,
      entry_authority: rawAuth,
      _entry_auth_level: derivedAuth.level,
      _entry_auth_badge: derivedAuth.badge,
      _has_dual_evidence: isDualEv,
      ol,
      evidence: deduped,
      b_level_tag: !!e.b_level_tag || allC,
      l3_blocked: !!e.l3_blocked,
      caveat,
      severity: e.severity,
      stance: normalizeStance(e.stance),
      signedBy: cleanPersonName(e.signedBy),
      verifiedBy: cleanPersonName(e.verifiedBy),
      owner: cleanPersonName(e.owner),
      dataSource: e.dataSource == null ? null : e.dataSource,
      lastVerified: e.lastVerified || null,
      _adapted_from: 'old',
      _schema_version: 'v1.0',
      name: e.name || '',
      detail: e.detail || '',
      consumerQ: e.consumerQ || '',
      consumerBenefit: e.consumerBenefit || '',
      ownerQ: e.ownerQ || '',
      ownerBenefit: e.ownerBenefit || '',
      priority: e.priority || '',
      domain: e.domain || '',
      subScene: e.subScene || '',
      sceneDomain: e.sceneDomain || '',
      source: e.source || '',
      source_url: e.source_url || e.sourceUrl || '',
      authority_raw: rawAuth,
      dim: e.dim || '',
      toolType: e.toolType || '',
      module_tags: e.module_tags || (e.tags && e.tags.module_tags) || [],
      consumer_tags: e.consumer_tags || (e.tags && e.tags.consumer_tags) || [],
      stage_tags: e.stage_tags || (e.tags && e.tags.stage_tags) || [],
      clientType: (e.tags && e.tags.clientType) || [],
      alias: Array.isArray(e.alias) ? e.alias : [],
      cap_skills: Array.isArray(e.cap_skills) ? e.cap_skills : [],
      sceneId: e.sceneId || '',
      cardId: e.cardId || e.card_id || '',
      _placeholder: { b_level_tag: isBLevelPlaceholder, caveat: isCaveatPlaceholder },
    };
  }

  /**
   * v1.0 §三 去重：evidence 数组内同 type 的条目
   * title 相同或相似度 >80% → 只保留 authority_level 最高的（A > B > C）
   */
  function dedupeEvidenceByType(list) {
    const AUTHORITY_RANK = { A: 3, B: 2, C: 1 };
    const groups = {};
    for (const ev of list) {
      if (!groups[ev.type]) groups[ev.type] = [];
      groups[ev.type].push(ev);
    }

    const result = [];
    for (const [type, items] of Object.entries(groups)) {
      if (items.length === 1) {
        result.push(items[0]);
        continue;
      }
      // 按 authority_level 从高到低 + 选 title 最短（通常最精准）
      items.sort((a, b) => {
        const rank = (AUTHORITY_RANK[b.authority_level] || 0) - (AUTHORITY_RANK[a.authority_level] || 0);
        if (rank !== 0) return rank;
        return a.title.length - b.title.length;
      });
      // 相似度 >80% 去重
      const kept = [];
      for (const candidate of items) {
        const dup = kept.find(k => similarTitle(k.title, candidate.title));
        if (!dup) kept.push(candidate);
      }
      result.push(...kept);
    }
    return result;
  }

  /** 简易相似度：common chars / max(len(a), len(b)) > 0.8 → 视为重复 */
  function similarTitle(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    const longer = a.length >= b.length ? a : b;
    const shorter = a.length >= b.length ? b : a;
    // 短串完全包含在长串里 → 高度相似
    if (longer.includes(shorter) && shorter.length / longer.length > 0.5) return true;
    return false;
  }

  function hasCaveatContent(c) {
    return ['advantage', 'risk', 'scope', 'no_commit'].some(k => c[k] && String(c[k]).trim());
  }

  function stripBrackets(s) {
    return String(s).replace(/[《》\[\]【】]/g, '').trim();
  }

  function guessSourceName(legalRef) {
    if (legalRef.includes('民法典')) return '全国人大';
    if (legalRef.includes('房地产经纪管理办法')) return '住建部';
    if (legalRef.includes('民事诉讼法')) return '全国人大';
    if (legalRef.includes('合同法')) return '全国人大';
    if (legalRef.includes('合伙企业法')) return '全国人大';
    if (legalRef.includes('物业管理条例')) return '国务院';
    if (legalRef.includes('商品房销售管理办法')) return '住建部';
    return '立法机关';
  }

  /** 判断一段文本是不是法律条文（避免 dataRef 与 legalRef 重复） */
  function isLawText(s) {
    const lawKeywords = [
      '《', '》', '法》', '条例》', '办法》', '规定》', '解释》',
      '第', '条', '款', '项', '章', '节',
    ];
    // 至少命中 2 个以上关键词
    let hits = 0;
    for (const kw of lawKeywords) {
      if (String(s).includes(kw)) hits++;
      if (hits >= 2) return true;
    }
    return false;
  }

  function isEvidenceUsed(arr, url) {
    return arr.some(ev => ev.url === url);
  }

  function normalizeStance(value) {
    const stance = String(value || '').trim();
    return ['buyer', 'seller', 'neutral'].includes(stance) ? stance : null;
  }

  function cleanPersonName(value) {
    if (typeof value !== 'string') return null;
    const name = value.trim();
    return name ? name.slice(0, 80) : null;
  }

  function safeHttpUrl(value) {
    if (!value || typeof value !== 'string') return null;
    const url = value.trim();
    return /^https?:\/\/[^\s]+$/i.test(url) ? url : null;
  }

  function isPlaceholderSource(title, url) {
    const text = String(title || '').trim();
    if (!text) return true;
    if (safeHttpUrl(url)) return false;
    return /^(无|暂无|无直接法条|无直接法条[，,].*|待补充.*|占位.*|未采.*)$|entries_5000\.json|AI生成-风声知识底座|回流/.test(text);
  }

  function appendDataSourceEvidence(evidence, rawDataSource, lastVerified) {
    if (rawDataSource == null || rawDataSource === '') return;
    const items = Array.isArray(rawDataSource) ? rawDataSource : [rawDataSource];

    for (const item of items) {
      if (item == null || item === '') continue;
      if (typeof item === 'string') {
        const title = item.trim();
        const match = title.match(/https?:\/\/[^\s；;，,]+/i);
        const url = match ? safeHttpUrl(match[0]) : null;
        if (isPlaceholderSource(title, url)) continue;
        evidence.push({
          type: 'data',
          title,
          source_name: '数据来源',
          url,
          authority_level: /国家|政府|统计局|住建|公积金/.test(title) ? 'A' : 'B',
          verified_date: lastVerified || null,
          as_of: lastVerified || null,
          basis: 'dataSource',
        });
        continue;
      }

      if (typeof item !== 'object') continue;
      const title = item.name || item.title || item.source_name || item.site || '';
      const url = safeHttpUrl(item.url || item.source_url || '');
      if (isPlaceholderSource(title, url)) continue;
      const date = item.date || item.verified_date || lastVerified || null;
      evidence.push({
        type: 'data',
        title: String(title),
        source_name: String(item.site || item.source_name || '数据来源'),
        url,
        authority_level: 'B',
        verified_date: date,
        as_of: item.date || lastVerified || null,
        basis: 'dataSource',
      });
    }
  }

  function hasExportBasis(adaptedEntry) {
    if (!adaptedEntry || !Array.isArray(adaptedEntry.evidence)) return false;
    return adaptedEntry.evidence.some(function (ev) {
      if (!ev || !String(ev.title || '').trim()) return false;
      // source 兜底只是内部来源说明，不冒充工单要求的法条/数据/案例锚点。
      if (ev.basis === 'source') return false;
      return !isPlaceholderSource(ev.title, ev.url);
    });
  }

  function parseVerifiedDate(value) {
    if (!value) return null;
    if (value instanceof Date) return isNaN(value.getTime()) ? null : value;
    const text = String(value).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
      const date = new Date(text + 'T00:00:00.000Z');
      return isNaN(date.getTime()) ? null : date;
    }
    const date = new Date(text);
    return isNaN(date.getTime()) ? null : date;
  }

  // ============ 过期阻断管道 ============

  /**
   * 对一个已适配的 entry 做时效评估。
   * @returns {object} { status: 'fresh'|'soft_expired'|'hard_blocked', days, reason }
   */
  function assessExpiry(adaptedEntry, today) {
    today = today || new Date();
    const rule = EXPIRY_RULES[adaptedEntry.entry_type] || EXPIRY_RULES.PROC;

    // L3 硬拦截（Schema §四-4）
    if (adaptedEntry.l3_blocked) {
      return { status: 'hard_blocked', days: 0, reason: 'L3_blocked' };
    }

    // 时效只认词条级 lastVerified；证据对象各自的日期不能覆盖它。
    const dateStr = adaptedEntry.lastVerified;
    if (!dateStr) {
      return { status: 'fresh', days: 0, reason: 'no_date' };
    }

    const refDate = parseVerifiedDate(dateStr);
    if (!refDate) {
      return { status: 'hard_blocked', days: 0, reason: 'invalid_last_verified' };
    }
    const todayDate = today instanceof Date ? today : new Date(today);
    const days = Math.floor((todayDate - refDate) / (1000 * 60 * 60 * 24));

    if (rule.soft_days && days > rule.soft_days) {
      return { status: 'soft_expired', days, reason: `${adaptedEntry.entry_type} > ${rule.soft_days}d` };
    }
    if (rule.hard && days > rule.hard) {
      return { status: 'hard_blocked', days, reason: `${adaptedEntry.entry_type} > ${rule.hard}d` };
    }

    return { status: 'fresh', days, reason: null };
  }

  /**
   * 批量过滤 + 降权。
   * @param {object[]} rawEntries entries.json 原始数组
   * @returns {object[]} 已适配 + 已过时效筛选的数组
   */
  function filterAndAdaptAll(rawEntries, opts) {
    opts = Object.assign({ drop_hard: true, expire_soft: true }, opts);
    const today = new Date();

    return rawEntries
      .map(e => {
        const adapted = adaptEntry(e);
        const exp = assessExpiry(adapted, today);
        adapted._expiry = exp;
        adapted._dropped = exp.status === 'hard_blocked' && opts.drop_hard;
        adapted._expired = exp.status === 'soft_expired' && opts.expire_soft;
        return adapted;
      })
      .filter(e => !e._dropped);
  }

  /**
   * 外发分区：只返回可进入打印 / 保存 HTML / 转发文件的条目。
   * 普通页面仍可使用 assessExpiry 做提醒，但外发必须排除软、硬过期与无依据项。
   */
  function partitionForExport(rawEntries, opts) {
    opts = opts || {};
    const today = opts.today || new Date();
    const entries = [];
    const excluded = [];
    const reasonLabels = {
      soft_expired: '已超过核验有效期',
      hard_blocked: '内容已被拦截或核验日期无效',
      missing_date: '缺少 lastVerified 核验日期',
      no_evidence: '缺少可核验的依据锚点',
      adapt_error: '词条数据无法解析',
    };

    for (const raw of Array.isArray(rawEntries) ? rawEntries : []) {
      let adapted;
      try {
        adapted = raw && raw._schema_version ? raw : adaptEntry(raw);
      } catch (err) {
        excluded.push({ entry_id: raw && (raw.id || raw.entry_id), reason: 'adapt_error' });
        continue;
      }

      const expiry = assessExpiry(adapted, today);
      let reason = null;
      if (expiry.status === 'soft_expired' || expiry.status === 'hard_blocked') {
        reason = expiry.status;
      } else if (!adapted.lastVerified) {
        reason = 'missing_date';
      } else if (!hasExportBasis(adapted)) {
        reason = 'no_evidence';
      }

      if (reason) {
        excluded.push({
          entry_id: adapted.entry_id,
          reason,
          reasonLabel: reasonLabels[reason],
          expiry,
        });
        continue;
      }

      adapted._expiry = expiry;
      entries.push(adapted);
    }

    const counts = {};
    for (const item of excluded) counts[item.reason] = (counts[item.reason] || 0) + 1;
    return { entries, excluded, counts, reasonLabels };
  }

  // ============ EvidenceLink 渲染辅助 ============

  /** 给 EvidenceLink 组件用的扁平视图 */
  function flattenEvidence(adaptedEntry) {
    if (!adaptedEntry || !Array.isArray(adaptedEntry.evidence)) return [];
    return adaptedEntry.evidence.map((ev, i) => ({
      key: `${adaptedEntry.entry_id}_ev_${i}`,
      type: ev.type,
      type_label: typeLabel(ev.type),
      title: ev.title,
      source_name: ev.source_name,
      url: ev.url,
      clickable: !!ev.url,
      authority_level: ev.authority_level,
      authority_label: AUTHORITY_LABEL[ev.authority_level] || '?',
      authority_color: AUTHORITY_COLOR[ev.authority_level] || '#7d7d7d',
      verified_date: ev.verified_date,
      as_of: ev.as_of,
    }));
  }

  function typeLabel(t) {
    return { law: '📜 法条', policy: '📋 政策', case: '⚖️ 判例', data: '📊 数据', experience: '💡 经验' }[t] || t;
  }

  // ============ 导出 ============

  const EvidenceAdapter = {
    // 契约常量（EvidenceLink 组件引用）
    CONSTANTS: { TYPE_AUTHORITY_DEFAULT, AUTHORITY_COLOR, AUTHORITY_LABEL, EXPIRY_RULES, ENTRY_TYPE_MAP },
    // 单条适配
    adaptEntry,
    flattenEvidence,
    assessExpiry,
    partitionForExport,
    // 批量过滤
    filterAndAdaptAll,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = EvidenceAdapter;
  } else {
    global.EvidenceAdapter = EvidenceAdapter;
  }
})(typeof window !== 'undefined' ? window : globalThis);
