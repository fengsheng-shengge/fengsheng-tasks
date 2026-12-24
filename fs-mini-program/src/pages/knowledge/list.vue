<template>
  <view class="page">
    <view class="ls-head">
      <view class="ls-title">{{ domain }}</view>
      <view class="ls-meta">{{ entries.length }} 条 · 权威源真实数据</view>
      <view class="ls-search">
        <input v-model="kw" placeholder="搜索本域词条" confirm-type="search" />
        <text v-if="kw" class="ls-clear" @tap="kw=''">✕</text>
      </view>
    </view>

    <view v-if="loading" class="ls-tip">加载中…</view>
    <view v-else-if="filtered.length === 0" class="ls-tip">无匹配词条</view>

    <view v-else class="ls-list">
      <view class="ls-item" v-for="e in filtered" :key="e.id" @tap="goDetail(e.id)">
        <view class="ls-item-top">
          <text class="ls-name">{{ e.name }}</text>
          <text class="ls-auth" :class="au(e.authority).cls">{{ au(e.authority).label }}</text>
        </view>
        <view class="ls-ola">{{ e.ola }}</view>
        <view class="ls-tags">
          <text class="ls-tag" v-if="e.entryType">{{ e.entryType }}</text>
          <text class="ls-tag warn" v-if="stale(e.lastVerified)">核验较久</text>
        </view>
      </view>
    </view>

    <view class="ls-foot">共 {{ filtered.length }} 条 · md5 {{ meta.md5.slice(0,8) }}</view>
  </view>
</template>

<script>
import { getDomainEntries, getMeta, AUTHORITY_MAP, isStale } from '../../utils/kb.js'
export default {
  data() {
    return {
      domain: '', kw: '', entries: [], loading: true,
      meta: getMeta()
    }
  },
  computed: {
    filtered() {
      const k = this.kw.trim().toLowerCase()
      if (!k) return this.entries
      return this.entries.filter(e =>
        (e.name || '').toLowerCase().includes(k) ||
        (e.ola || '').toLowerCase().includes(k) ||
        (Array.isArray(e.alias) && e.alias.some(a => String(a).toLowerCase().includes(k)))
      )
    }
  },
  methods: {
    au(a) { return AUTHORITY_MAP[a] || AUTHORITY_MAP[''] },
    stale(v) { return isStale(v) },
    goDetail(id) { uni.navigateTo({ url: '/pages/knowledge/detail?id=' + encodeURIComponent(id) }) }
  },
  async onLoad(opt) {
    this.domain = decodeURIComponent(opt.domain || '')
    uni.setNavigationBarTitle({ title: this.domain || '词条列表' })
    this.entries = await getDomainEntries(this.domain)
    this.loading = false
  }
}
</script>

<style scoped>
.ls-head { background:#fff; border:1px solid var(--border); border-radius:12px; padding:14px; margin-bottom:12px; }
.ls-title { font-size:18px; font-weight:800; color:#2b2b2b; }
.ls-meta { font-size:11px; color:#999; margin-top:4px; }
.ls-search { position:relative; margin-top:10px; }
/* 移动端硬约束：输入框 16px 不触发 iOS 聚焦放大；点按区 ≥44px */
.ls-search input { background:#f7f4ef; border:1px solid var(--border); border-radius:8px; padding:11px 44px 11px 12px; font-size:16px; width:100%; min-height:44px; box-sizing:border-box; }
.ls-search :deep(uni-input) { display:flex; align-items:center; min-height:44px; }
.ls-clear { position:absolute; right:0; top:0; bottom:0; width:44px; display:flex; align-items:center; justify-content:center; color:#999; font-size:16px; }
.ls-tip { text-align:center; color:#999; font-size:13px; padding:30px 0; }
.ls-list { display:flex; flex-direction:column; gap:10px; }
.ls-item { background:#fff; border:1px solid var(--border); border-radius:12px; padding:13px; }
.ls-item-top { display:flex; align-items:baseline; gap:8px; }
.ls-name { font-size:15px; font-weight:700; color:#2b2b2b; flex:1; }
.ls-auth { font-size:10px; font-weight:800; padding:2px 7px; border-radius:5px; flex-shrink:0; }
.ls-auth.A { background:#eaf5ec; color:#2f8f4e; }
.ls-auth.B { background:#eaf2fb; color:#3a72b0; }
.ls-auth.C { background:#f4f1ea; color:#9a7440; }
.ls-auth.X { background:#f0f0f0; color:#999; }
.ls-ola { font-size:12.5px; color:#666; line-height:1.6; margin-top:6px; }
.ls-tags { display:flex; gap:6px; margin-top:7px; }
.ls-tag { font-size:10px; color:#888; background:#f0ece2; border-radius:5px; padding:2px 7px; }
.ls-tag.warn { background:#fff1e5; color:#c46a3a; }
.ls-foot { text-align:center; font-size:10.5px; color:#b0a99d; margin:16px 0; }
</style>
