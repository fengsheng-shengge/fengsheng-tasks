<template>
  <view class="page">
    <view class="kd-head">
      <view class="kd-title">{{ entry.name }} <text class="auth" :class="entry.authorityCls">{{ entry.authorityLabel }}</text></view>
      <view class="kd-sub">{{ entry.one }}</view>
      <view class="kd-q" v-if="entry.consumerQ">客户常问：{{ entry.consumerQ }}</view>
    </view>

    <view class="kd-card">
      <view class="kd-h">核验四要素 <text class="pending" v-if="entry.stale">核验较久·请复核</text></view>
      <view class="kd-four">
        <view class="kd-row"><text class="kd-k">依据</text><text class="kd-v">{{ entry.basis }}</text></view>
        <view class="kd-row"><text class="kd-k">核验</text><text class="kd-v">{{ entry.lastVerified }}</text></view>
        <view class="kd-row" v-if="entry.severity"><text class="kd-k">约束</text><text class="kd-v">{{ entry.severity }}</text></view>
        <view class="kd-row" v-if="entry.entryType"><text class="kd-k">类型</text><text class="kd-v">{{ entry.entryType }}</text></view>
      </view>
    </view>

    <view class="kd-card" v-if="entry.cp">
      <view class="kd-h">陈述要点</view>
      <view class="kd-cp">{{ entry.cp }}</view>
    </view>

    <view class="kd-card" v-if="entry.consumerBenefit || entry.ownerBenefit">
      <view class="kd-h">对谁有价值</view>
      <view class="kd-row" v-if="entry.consumerBenefit"><text class="kd-k">客户</text><text class="kd-v">{{ entry.consumerBenefit }}</text></view>
      <view class="kd-row" v-if="entry.ownerBenefit"><text class="kd-k">服务者</text><text class="kd-v">{{ entry.ownerBenefit }}</text></view>
    </view>

    <view class="kd-card">
      <view class="kd-h">可核验来源</view>
      <view class="kd-src" v-for="(s, i) in entry.sources" :key="i">
        <text class="kd-badge" :class="s.cls">{{ s.tag }}</text>
        <text class="kd-st">{{ s.text }}</text>
      </view>
      <view class="kd-src" v-if="!entry.sources.length"><text class="kd-st">无可核验来源（未标权威级别）</text></view>
    </view>

    <view class="kd-disclaim">免责：只标证据链存在且可核验，证明力留消费者。本页为可核验事实陈述，不构成决策建议。</view>
    <view class="kd-foot">权威源真实数据 · md5 {{ meta.md5.slice(0,8) }} · 不进 tabBar</view>
  </view>
</template>

<script>
import { getEntry, getMeta, toDetailVM } from '../../utils/kb.js'
import indexData from '../../data/kb/index.json'
// 词条接真：按 id 从域分片加载真实词条，字段映射 + 空值降级（见 utils/kb.js）
export default {
  data() { return { entryId: '', nameParam: '', vm: null, loading: true, meta: getMeta() } },
  computed: {
    entry() { return this.vm || { name: '加载中', authority: '', authorityLabel: '', authorityCls: 'X', one: '', basis: '', lastVerified: '', severity: '', stale: false, cp: '', consumerQ: '', consumerBenefit: '', ownerBenefit: '', entryType: '', sources: [] } }
  },
  methods: {
    async load(id) {
      const e = await getEntry(id)
      // 兼容旧入口 ?name=：传的是词条名，按名在 index 反查 id
      if (!e && this.nameParam) {
        const hit = indexData.find(x => x.n === this.nameParam)
        if (hit) { this.entryId = hit.id; const e2 = await getEntry(hit.id); this.vm = toDetailVM(e2); this.loading = false; return }
      }
      this.vm = toDetailVM(e) || {
        ...this.vm, name: id || '未找到词条', one: '未找到该词条（未标权威级别）',
        basis: '无明确法规引用', lastVerified: '未标核验日期', sources: []
      }
      this.loading = false
    }
  },
  async onLoad(opt) {
    this.nameParam = opt.name ? decodeURIComponent(opt.name) : ''
    this.entryId = opt.id ? decodeURIComponent(opt.id) : ''
    await this.load(this.entryId)
  }
}
</script>

<style scoped>
.kd-head { background:#fff; border:1px solid var(--border); border-radius:12px; padding:14px; margin-bottom:12px; }
.kd-title { font-size:17px; font-weight:800; color:#2b2b2b; }
.auth { font-size:10px; font-weight:800; padding:2px 7px; border-radius:5px; vertical-align:middle; }
.auth.A { background:#eaf5ec; color:#2f8f4e; }
.auth.B { background:#eaf2fb; color:#3a72b0; }
.auth.C { background:#f4f1ea; color:#9a7440; }
.kd-sub { font-size:12px; color:#666; line-height:1.7; margin-top:8px; }
.kd-q { font-size:12px; color:#c46a3a; line-height:1.6; margin-top:8px; background:#fff8f2; border-radius:6px; padding:6px 9px; }
.kd-cp { font-size:12px; color:#4a5349; line-height:1.7; }
.auth.X { background:#f0f0f0; color:#999; }
.kd-card { background:#fff; border:1px solid var(--border); border-radius:12px; padding:14px; margin-bottom:12px; }
.kd-h { font-size:14px; font-weight:700; color:#3d5a3e; margin-bottom:10px; }
.pending { font-size:10px; color:#c46a3a; background:#fff1e5; border-radius:5px; padding:2px 6px; font-weight:600; }
.kd-row { display:flex; gap:8px; font-size:11.5px; line-height:1.6; padding:4px 0; }
.kd-k { flex-shrink:0; font-weight:800; color:#fff; background:linear-gradient(135deg,#cfa074,#b98258); border-radius:5px; padding:1px 7px; height:fit-content; }
.kd-v { color:#4a5349; }
.kd-filter { background:#edf6ee; border:1px solid #dbe9da; border-radius:10px; padding:10px 12px; font-size:11px; color:#3a8f5b; line-height:1.6; margin-bottom:12px; }
.kd-src { display:flex; gap:8px; align-items:baseline; padding:6px 0; }
.kd-badge { font-size:10px; font-weight:800; padding:2px 7px; border-radius:5px; flex-shrink:0; }
.kd-badge.A { background:#eaf5ec; color:#2f8f4e; }
.kd-badge.B { background:#eaf2fb; color:#3a72b0; }
.kd-badge.C { background:#f4f1ea; color:#9a7440; }
.kd-st { font-size:11.5px; color:#555; }
.kd-disclaim { font-size:11px; color:#999; line-height:1.6; margin:10px 2px; }
.kd-foot { font-size:10.5px; color:#b0a99d; text-align:center; margin:16px 0; }
</style>
