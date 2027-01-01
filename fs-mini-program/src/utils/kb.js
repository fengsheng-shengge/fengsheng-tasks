/**
 * 知识库数据包加载器（词条接真 P0；分包改造 12-31）
 * 权威源 data/entries.json → 小程序本地数据包
 *
 * 体积铁律（微信主包 ≤2MB）：主包只放 index.json（id/n/d 摘要）+ manifest.json；
 * 正文 36 域分片按体积装箱落 6 个数据分包（src/package-kb0..5/data/），
 * 由分包页面壳（kb_sync 自动生成）静态 import 并在本分包内按域/按 id 取用。
 * 本文件不 import 任何分片，避免正文回流主包。
 *
 * 设计依据：outputs/小程序词条接真_P0设计方案_20261222.md（生哥授权「你帮我决定」定版 v1.1）
 * 数据诚实：字段空值一律降级「未标/待核」，不编造。
 */
import indexData from '../data/kb/index.json'
import manifest from '../data/kb/manifest.json'

const domainListCache = { v: null }

// authority 原值 → UI 档位（决策4：court/data 归 A 档，不升不降）
export const AUTHORITY_MAP = {
  official: { grade: 'A', label: 'A · 官方', cls: 'A' },
  court:    { grade: 'A', label: 'A · 司法', cls: 'A' },
  data:     { grade: 'A', label: 'A · 数据', cls: 'A' },
  industry: { grade: 'B', label: 'B · 行业', cls: 'B' },
  derived:  { grade: 'C', label: 'C · 推导', cls: 'C' },
  '':       { grade: '—', label: '未标权威', cls: 'X' }
}

// severity 原值 → UI（决策：5 值映射，空不显示）
export const SEVERITY_MAP = {
  hard:   '硬约束 · 必须核',
  medium: '中 · 建议核',
  soft:   '软 · 参考',
  low:    '低 · 参考',
  '':     ''
}

const DOMAIN_ICON = {
  '签约前': '📋', '签约中': '📝', '签约后': '🔑', '居住中': '🏠',
  '购房': '🏡', '租住': '🔑', '退租出售': '🔄', '职业成长': '📈',
  '家装服务': '🔨', '资产持有与运营': '💼', '业主': '👤', '业主出售': '🏷',
  '能力画像': '🧩', '匠星认证': '⭐', '后市场': '🛠'
}

/** 域清单：从 index 按 domain 聚合真实计数，替换写死的 knowledgeDomains */
export function getDomains() {
  if (domainListCache.v) return domainListCache.v
  const counter = {}
  for (const e of indexData) {
    const d = e.d || '未分类'
    counter[d] = (counter[d] || 0) + 1
  }
  const iconOf = name => {
    if (DOMAIN_ICON[name]) return DOMAIN_ICON[name]
    for (const k of Object.keys(DOMAIN_ICON)) if (name.includes(k) || k.includes(name)) return DOMAIN_ICON[k]
    return '📚'
  }
  domainListCache.v = Object.keys(counter)
    .sort((a, b) => counter[b] - counter[a])
    .map(d => ({ name: d, icon: iconOf(d), count: counter[d], pack: packOfDomain(d) }))
  return domainListCache.v
}

/** 权威源 md5 / 条数（用于页面「数据截至」标注，数据诚实） */
export function getMeta() {
  return { md5: manifest.md5, count: manifest.count, syncedAt: manifest.synced_at }
}

/** 分包根（domain → package-kbN） */
export function packOfDomain(domain) {
  const dom = manifest.domains[domain]
  return dom ? dom.pack : null
}

/** 按 domain 名取分片文件名 */
export function shardFileOfDomain(domain) {
  const dom = manifest.domains[domain]
  return dom ? dom.file : null
}

/** 按 id 取所属域分片文件名（index 反查） */
export function shardFileOfId(id) {
  const e = indexData.find(x => x.id === id)
  if (!e) return null
  return shardFileOfDomain(e.d)
}

/** 分包页路由：域 → /package-kbN/pages/list?domain=...（主包知识页跳转用） */
export function listPageUrl(domain) {
  const pack = packOfDomain(domain)
  if (!pack) return '/pages/knowledge/index'
  return '/' + pack + '/pages/list?domain=' + encodeURIComponent(domain)
}

/** 过期软提示（决策2：>180 天），只提示不硬拦 */
export function isStale(lastVerified) {
  if (!lastVerified) return false
  const t = Date.parse(lastVerified)
  if (isNaN(t)) return false
  return (Date.now() - t) / 86400000 > 180
}

/** 词条 → 详情页展示模型（字段映射，空值降级） */
export function toDetailVM(e) {
  if (!e) return null
  const au = AUTHORITY_MAP[e.authority] || AUTHORITY_MAP['']
  return {
    id: e.id,
    name: e.name || '未命名词条',
    authority: au.grade,
    authorityLabel: au.label,
    authorityCls: au.cls,
    one: e.ola || '暂无论述',
    consumerQ: e.consumerQ || '',
    basis: e.legalRef || '无明确法规引用（未标权威级别）',
    lastVerified: e.lastVerified || '未标核验日期',
    severity: SEVERITY_MAP[e.severity] || '',
    stale: isStale(e.lastVerified),
    cp: Array.isArray(e.cp) ? e.cp.join('；') : (e.cp || ''),
    consumerBenefit: e.consumerBenefit || '',
    ownerBenefit: e.ownerBenefit || '',
    entryType: e.entryType || '',
    consumerTags: Array.isArray(e.consumer_tags) ? e.consumer_tags : [],
    sources: [e.legalRef, e.authority ? au.label : ''].filter(Boolean)
      .map((text, i) => ({ tag: i === 0 ? '依据' : '权威', cls: au.cls, text }))
  }
}
