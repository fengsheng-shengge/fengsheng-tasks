// 循证档案数据工具（叠加式升级新增）
// ⚠️ 字段口径边界：三字段算法 / 承诺文案 / 公示时效均待 #253 + 字段映射单 + 法律复核
// 本模块只承载"示意"数据与结构，所有未冻结处显式标注 pending=true，不冒充定稿。

// 权威等级徽章（对齐网站 authority 双体系：A/B/C + official/court/industry/data/derived）
export const AUTHORITY_LABEL = {
  A: { text: 'A · official', cls: 'A' },
  B: { text: 'B · court', cls: 'B' },
  C: { text: 'C · derived', cls: 'C' }
}

// 证据四件套（依据 / 有效期 / 立场 / 证据包）——示意条目
export const SAMPLE_EVIDENCE = [
  {
    id: 'ev_mfswy',
    title: '满五唯一 · 个税免征口径',
    authority: 'A',
    source: 'official',
    asOf: '2026-09-12',
    validDays: 180,
    blocked: false,
    basis: '个人所得税法 + 不动产权证登记时间',
    position: '仅陈述可核验事实，不构成税务建议',
    pack: '可导出供客户核验'
  },
  {
    id: 'ev_propright',
    title: '产权清晰核验 · 不动产权证',
    authority: 'A',
    source: 'court',
    asOf: '2026-11-02',
    validDays: 180,
    blocked: false,
    basis: '不动产登记簿 · 无抵押 / 查封 / 异议',
    position: '只标注证据链存在，证明力留消费者',
    pack: '产调报告（可核验编号）'
  },
  {
    id: 'ev_rate_old',
    title: '某贷款利率口径 · 旧版文件',
    authority: 'C',
    source: 'derived',
    asOf: '2025-03-01',
    validDays: 180,
    blocked: true, // l3_blocked / as_of 过期 → 不展示，对齐网站三页阻断
    basis: '历史口径（已过期）',
    position: '过期不展示',
    pack: '—'
  }
]

// 过期过滤：blocked 或 as_of 超过 validDays 的条目不展示
export function filterValid(list, nowTs = Date.now()) {
  return (list || []).filter(e => {
    if (e.blocked) return false
    if (!e.asOf) return true
    const days = Math.floor((nowTs - new Date(e.asOf.replace(/-/g, '/')).getTime()) / 86400000)
    return days <= (e.validDays || 180)
  })
}

// 四层循证 L1-L4（对齐网站 workspace）
export const EVIDENCE_LAYERS = [
  { key: 'L4', name: '依据', desc: '可核验的证据链（最高优先展示）' },
  { key: 'L3', name: '素养', desc: '职业素养底线与合规' },
  { key: 'L2', name: '能力', desc: '能力矩阵与 skill 映射' },
  { key: 'L1', name: '流程', desc: '标准服务流程 SOP' }
]

// 承诺条款（⚠️ 文案待法律复核 + 品牌合规）
export const PLEDGE_CLAUSES = [
  '信息真实：不虚构房源、不隐瞒已知瑕疵',
  '不利因素主动告知：产权 / 贷款 / 学区等关键风险先讲清',
  '流程透明：关键节点 2 小时内书面同步',
  '证据留痕：每次服务可回放、可证伪'
]

// 信用资产三字段（⚠️ 算法待 #253，数值示意）
export const CREDIT_FIELDS = [
  { key: 'kept', label: '累计守约', value: 18, pending: true },
  { key: 'evidence', label: '证据链可核验', value: 42, pending: true },
  { key: 'sources', label: '引用来源数', value: 11, pending: true }
]
