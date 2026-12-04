<template>
  <view class="page">
    <view class="ev-head">
      <view style="font-size:16px;font-weight:700">证据链（只读）</view>
      <view style="font-size:12px;color:#888;margin-top:6px;line-height:1.6">仅展示可核验的证据链存在，不含证明力判断。<text style="color:#c46a3a">数值与条目示意·待口径。</text></view>
    </view>

    <view class="ev-filter">🛡 过期过滤：l3_blocked 或 as_of 过期不展示，对齐网站三页阻断。本例拦截 {{ blockedCount }} 条。</view>

    <view class="ev-card" v-for="e in validList" :key="e.id">
      <view class="ev-t">{{ e.title }}</view>
      <view class="ev-m">
        <text class="auth" :class="e.authority">{{ authorityText(e.authority) }}</text>
        <text class="src">{{ e.source }}</text>
        <text class="date">as_of {{ e.asOf }}</text>
      </view>
      <view class="ev-four">
        <view class="ev-row"><text class="ev-k">依据</text><text class="ev-v">{{ e.basis }}</text></view>
        <view class="ev-row"><text class="ev-k">立场</text><text class="ev-v">{{ e.position }}</text></view>
        <view class="ev-row"><text class="ev-k">证据包</text><text class="ev-v">{{ e.pack }}</text></view>
      </view>
    </view>

    <view class="ev-blocked" v-for="e in blockedList" :key="e.id">
      <view class="ev-t">{{ e.title }}</view>
      <view class="ev-why">as_of 已过期 · 不展示（对齐网站阻断口径）</view>
    </view>

    <view class="ev-foot">叠加式升级新增 · 证据四件套对齐网站 evidence 出口</view>
  </view>
</template>

<script>
import { SAMPLE_EVIDENCE, filterValid, AUTHORITY_LABEL } from '../../utils/evidence.js'
export default {
  computed: {
    validList() { return filterValid(SAMPLE_EVIDENCE) },
    blockedList() { return SAMPLE_EVIDENCE.filter(e => e.blocked) },
    blockedCount() { return this.blockedList.length }
  },
  methods: {
    authorityText(a) { return (AUTHORITY_LABEL[a] || {}).text || a }
  }
}
</script>

<style scoped>
.ev-head { background:#fff; border:1px solid #e7e0d4; border-radius:12px; padding:14px; margin-bottom:12px; }
.ev-filter { background:#edf6ee; border:1px solid #dbe9da; border-radius:10px; padding:10px 12px; font-size:11.5px; color:#3a8f5b; line-height:1.6; margin-bottom:12px; }
.ev-card { background:#fff; border:1px solid #e7e0d4; border-radius:12px; padding:13px; margin-bottom:10px; }
.ev-t { font-size:13.5px; font-weight:700; color:#2b2b2b; line-height:1.5; }
.ev-m { display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin:8px 0; }
.auth { font-size:10px; font-weight:800; padding:2px 7px; border-radius:5px; }
.auth.A { background:#eaf5ec; color:#2f8f4e; }
.auth.B { background:#eaf2fb; color:#3a72b0; }
.auth.C { background:#f4f1ea; color:#9a7440; }
.src,.date { font-size:10.5px; color:#999; }
.ev-four { border-top:1px dashed #ece8de; padding-top:8px; }
.ev-row { display:flex; gap:8px; font-size:11.5px; line-height:1.6; padding:3px 0; }
.ev-k { flex-shrink:0; font-weight:700; color:#b98258; }
.ev-v { color:#555; }
.ev-blocked { background:#faf8f3; border:1px dashed #d8d2c6; border-radius:12px; padding:12px; margin-bottom:10px; opacity:.7; }
.ev-blocked .ev-t { color:#9a948a; text-decoration:line-through; }
.ev-why { font-size:11px; color:#c0392b; margin-top:4px; }
.ev-foot { font-size:10.5px; color:#b0a99d; text-align:center; margin:16px 0; }
</style>
