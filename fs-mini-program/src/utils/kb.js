/**
 * 知识库数据包加载器（词条接真 P0）
 * 权威源 data/entries.json → 小程序本地数据包 src/data/kb/
 * 主包只放 index.json（id/n/d 摘要）+ manifest.json；正文按域分片 dNN.json 动态加载。
 *
 * 设计依据：outputs/小程序词条接真_P0设计方案_20261222.md（生哥授权「你帮我决定」定版 v1.1）
 * 数据诚实：字段空值一律降级「未标/待核」，不编造。
 */
import indexData from '../data/kb/index.json'
import manifest from '../data/kb/manifest.json'

const shardCache = {}          // dNN.json 内存缓存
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
    .map(d => ({ name: d, icon: iconOf(d), count: counter[d] }))
  return domainListCache.v
}

/** 权威源 md5 / 条数（用于页面「数据截至」标注，数据诚实） */
export function getMeta() {
  return { md5: manifest.md5, count: manifest.count, syncedAt: manifest.synced_at }
}

/** 按 id 在 index 定位所属域文件名 */
function shardFileOf(id) {
  const e = indexData.find(x => x.id === id)
  if (!e) return null
  const dom = manifest.domains[e.d]
  return dom ? dom.file : null
}

/** 按 domain 名取分片文件名 */
export function shardFileOfDomain(domain) {
  const dom = manifest.domains[domain]
  return dom ? dom.file : null
}

/**
 * 分片静态映射：Vite 构建期生成 36 个独立 chunk，主包只持映射表不含正文。
 * 不用运行时路径拼接（@vite-ignore 模板字符串在 H5 下路径不存在、mp-weixin 下无法解析）。
 * #641：代码域 OWN 收编进「资产持有与运营」后域数 37→36，分片 d00–d35（d36 已随重生成删除）。
 */
const SHARDS = {
  'd00.json': () => import('../data/kb/d00.json'),
  'd01.json': () => import('../data/kb/d01.json'),
  'd02.json': () => import('../data/kb/d02.json'),
  'd03.json': () => import('../data/kb/d03.json'),
  'd04.json': () => import('../data/kb/d04.json'),
  'd05.json': () => import('../data/kb/d05.json'),
  'd06.json': () => import('../data/kb/d06.json'),
  'd07.json': () => import('../data/kb/d07.json'),
  'd08.json': () => import('../data/kb/d08.json'),
  'd09.json': () => import('../data/kb/d09.json'),
  'd10.json': () => import('../data/kb/d10.json'),
  'd11.json': () => import('../data/kb/d11.json'),
  'd12.json': () => import('../data/kb/d12.json'),
  'd13.json': () => import('../data/kb/d13.json'),
  'd14.json': () => import('../data/kb/d14.json'),
  'd15.json': () => import('../data/kb/d15.json'),
  'd16.json': () => import('../data/kb/d16.json'),
  'd17.json': () => import('../data/kb/d17.json'),
  'd18.json': () => import('../data/kb/d18.json'),
  'd19.json': () => import('../data/kb/d19.json'),
  'd20.json': () => import('../data/kb/d20.json'),
  'd21.json': () => import('../data/kb/d21.json'),
  'd22.json': () => import('../data/kb/d22.json'),
  'd23.json': () => import('../data/kb/d23.json'),
  'd24.json': () => import('../data/kb/d24.json'),
  'd25.json': () => import('../data/kb/d25.json'),
  'd26.json': () => import('../data/kb/d26.json'),
  'd27.json': () => import('../data/kb/d27.json'),
  'd28.json': () => import('../data/kb/d28.json'),
  'd29.json': () => import('../data/kb/d29.json'),
  'd30.json': () => import('../data/kb/d30.json'),
  'd31.json': () => import('../data/kb/d31.json'),
  'd32.json': () => import('../data/kb/d32.json'),
  'd33.json': () => import('../data/kb/d33.json'),
  'd34.json': () => import('../data/kb/d34.json'),
  'd35.json': () => import('../data/kb/d35.json')
}

/** 加载分片（静态映射 + 内存缓存） */
export async function loadShard(file) {
  if (!file || !SHARDS[file]) return []
  if (shardCache[file]) return shardCache[file]
  try {
    const mod = await SHARDS[file]()
    const arr = mod.default || mod
    shardCache[file] = arr
    return arr
  } catch (e) {
    console.warn('[kb] 分片加载失败', file, e)
    return []
  }
}

/** 按 id 取词条全文 */
export async function getEntry(id) {
  const file = shardFileOf(id)
  const arr = await loadShard(file)
  return arr.find(e => e.id === id) || null
}

/** 按 domain 名取该域全部词条全文 */
export async function getDomainEntries(domain) {
  return loadShard(shardFileOfDomain(domain))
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
