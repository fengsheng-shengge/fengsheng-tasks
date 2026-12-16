<template>
  <view class="page">
    <view class="kd-head">
      <view class="kd-title">{{ entry.name }} <text class="auth" :class="entry.authority">{{ authorityText }}</text></view>
      <view class="kd-sub">{{ entry.one }}</view>
    </view>

    <view class="kd-card">
      <view class="kd-h">证据四件套 <text class="pending">示意·待口径</text></view>
      <view class="kd-four">
        <view class="kd-row"><text class="kd-k">依据</text><text class="kd-v">{{ entry.basis }}</text></view>
        <view class="kd-row"><text class="kd-k">有效期</text><text class="kd-v">as_of {{ entry.asOf }} · {{ entry.validDays }}天软提醒</text></view>
        <view class="kd-row"><text class="kd-k">立场</text><text class="kd-v">{{ entry.position }}</text></view>
        <view class="kd-row"><text class="kd-k">证据包</text><text class="kd-v">{{ entry.pack }}</text></view>
      </view>
    </view>

    <view class="kd-filter">🛡 过期过滤：l3_blocked 或 as_of 过期不展示，对齐网站三页阻断。本例拦截 1 条。</view>

    <view class="kd-card">
      <view class="kd-h">可核验来源</view>
      <view class="kd-src" v-for="(s, i) in entry.sources" :key="i">
        <text class="kd-badge" :class="s.cls">{{ s.tag }}</text>
        <text class="kd-st">{{ s.text }}</text>
      </view>
    </view>

    <view class="kd-disclaim">免责：只标证据链存在且可核验，证明力留消费者。<text class="pending">三字段算法待 #253</text></view>
    <view class="kd-foot">叠加式升级新增 · 由知识页词条卡点击进入，不进 tabBar</view>
  </view>
</template>

<script>
import { AUTHORITY_LABEL } from '../../utils/evidence.js'
// 词条详情：字段为示意，接真时由网站 evidence 出口按 entryId 灌入
const DETAIL = {
  '满五唯一': {
    name: '满五唯一', authority: 'A',
    one: '满五唯一房可享个税免征，认定以产权证登记时间与家庭唯一住房为准。',
    basis: '个人所得税法 + 不动产权证登记时间', asOf: '2026-11-10', validDays: 180,
    position: '仅陈述可核验事实，不构成税务建议', pack: '可导出供客户核验',
    sources: [
      { tag: 'A · official', cls: 'A', text: '个人所得税法 · 满五唯一免征条款' },
      { tag: 'A · official', cls: 'A', text: '不动产权证 · 登记时间核验' }
    ]
  }
}
export default {
  data() { return { entryId: '' } },
  computed: {
    entry() {
      const id = this.entryId || '满五唯一'
      return DETAIL[id] || {
        name: id, authority: 'B',
        one: '词条正文接网站 evidence 出口（示意占位）。',
        basis: '待接网站 evidence 出口', asOf: '—', validDays: 180,
        position: '仅陈述可核验事实', pack: '待生成',
        sources: [{ tag: 'B · industry', cls: 'B', text: '行业口径 · 待核验' }]
      }
    },
    authorityText() { return (AUTHORITY_LABEL[this.entry.authority] || {}).text || this.entry.authority }
  },
  onLoad(opt) { this.entryId = decodeURIComponent(opt.name || '') }
}
</script>

<style scoped>
.kd-head { background:#fff; border:1px solid #e7e0d4; border-radius:12px; padding:14px; margin-bottom:12px; }
.kd-title { font-size:17px; font-weight:800; color:#2b2b2b; }
.auth { font-size:10px; font-weight:800; padding:2px 7px; border-radius:5px; vertical-align:middle; }
.auth.A { background:#eaf5ec; color:#2f8f4e; }
.auth.B { background:#eaf2fb; color:#3a72b0; }
.auth.C { background:#f4f1ea; color:#9a7440; }
.kd-sub { font-size:12px; color:#666; line-height:1.7; margin-top:8px; }
.kd-card { background:#fff; border:1px solid #e7e0d4; border-radius:12px; padding:14px; margin-bottom:12px; }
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
