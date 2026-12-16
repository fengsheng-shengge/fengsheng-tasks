<template>
  <view class="page">
    <view class="ds-hero">
      <view class="ds-avatar">{{ brokerInitial }}</view>
      <view class="ds-who">
        <view class="ds-name">{{ brokerName }} · 服务者</view>
        <view class="ds-sub">风声认证 · 循证档案 <text class="ro">只读</text></view>
      </view>
    </view>

    <view class="ds-card">
      <view class="ds-h">证据链概览 <text class="pending">示意·待口径</text></view>
      <view class="ds-metrics">
        <view class="ds-metric" v-for="f in credit" :key="f.key">
          <view class="ds-mv">{{ f.value }}</view>
          <view class="ds-ml">{{ f.label }}</view>
        </view>
      </view>
      <view class="ds-gift">这是你的信用资产——每履约一次数字涨一次，也印在承诺卡上帮你获客。</view>
      <view class="ds-disclaim">只标注证据链存在且可核验，证明力留消费者。<text v-if="creditPending"> 三字段算法待 #253，数值示意。</text></view>
      <button class="ds-btn pri" @tap="goEvidence">查看证据链 →</button>
      <button class="ds-btn line" @tap="goFalsify">敢证伪公示</button>
      <button class="ds-btn line" @tap="goPledge">我的承诺卡</button>
    </view>

    <view class="ds-card">
      <view class="ds-h">四层循证 <text class="lv">默认 L4 依据置顶</text></view>
      <view class="ds-layer" v-for="l in layers" :key="l.key">
        <text class="ds-lk">{{ l.key }}</text>
        <text class="ds-ln">{{ l.name }}</text>
        <text class="ds-ld">{{ l.desc }}</text>
      </view>
    </view>

    <view class="ds-foot">叠加式升级新增 · 由「我的 → 职业档案」进入，不新增 tab</view>
  </view>
</template>

<script>
import { useUserStore } from '../../store/user'
import { CREDIT_FIELDS, EVIDENCE_LAYERS } from '../../utils/evidence.js'
export default {
  computed: {
    userStore() { return useUserStore() },
    brokerName() { return this.userStore.nickname || '风声用户' },
    brokerInitial() { return (this.userStore.nickname || '风')[0] || '风' },
    credit() { return CREDIT_FIELDS },
    creditPending() { return CREDIT_FIELDS.some(f => f.pending) },
    layers() { return EVIDENCE_LAYERS }
  },
  methods: {
    goEvidence() { uni.navigateTo({ url: '/pages/dossier/evidence' }) },
    goFalsify() { uni.navigateTo({ url: '/pages/dossier/falsify' }) },
    goPledge() { uni.navigateTo({ url: '/pages/pledge/card' }) }
  }
}
</script>

<style scoped>
.ds-hero { display:flex; align-items:center; gap:12px; background:linear-gradient(135deg,#3d5a3e,#2f4730); border-radius:14px; padding:16px; margin-bottom:12px; }
.ds-avatar { width:52px; height:52px; border-radius:50%; background:rgba(255,255,255,.16); color:#fff; font-size:20px; font-weight:800; display:flex; align-items:center; justify-content:center; }
.ds-name { color:#fff; font-size:16px; font-weight:700; }
.ds-sub { color:#cfe0cd; font-size:11.5px; margin-top:4px; }
.ro { background:rgba(255,255,255,.16); border-radius:5px; padding:1px 6px; }
.ds-card { background:#fff; border:1px solid #e7e0d4; border-radius:12px; padding:14px; margin-bottom:12px; }
.ds-h { font-size:14px; font-weight:700; color:#3d5a3e; margin-bottom:12px; }
.pending { font-size:10px; color:#c46a3a; background:#fff1e5; border-radius:5px; padding:2px 6px; font-weight:600; }
.ds-metrics { display:flex; gap:8px; margin-bottom:12px; }
.ds-metric { flex:1; background:#f2f8f1; border:1px solid #dbe9da; border-radius:10px; padding:12px 4px; text-align:center; }
.ds-mv { font-size:22px; font-weight:800; color:#3d5a3e; }
.ds-ml { font-size:10.5px; color:#888; margin-top:4px; }
.ds-gift { font-size:12px; color:#6b5a3e; background:#fff8e9; border-radius:9px; padding:10px 12px; line-height:1.6; }
.ds-disclaim { font-size:11px; color:#999; line-height:1.6; margin:10px 0; }
.ds-btn { border-radius:999px; padding:11px; font-size:14px; font-weight:700; margin-top:8px; }
.ds-btn.pri { background:#3d5a3e; color:#fff; }
.ds-btn.line { background:#fff; color:#3d5a3e; border:1px solid #3d5a3e; }
.ds-layer { display:flex; align-items:baseline; gap:8px; padding:9px 0; border-bottom:1px dashed #ece8de; }
.ds-layer:last-child { border-bottom:none; }
.ds-lk { font-size:11px; font-weight:800; color:#fff; background:#3d5a3e; border-radius:5px; padding:2px 6px; }
.ds-ln { font-size:13px; font-weight:700; color:#2b2b2b; }
.ds-ld { font-size:11px; color:#999; }
.ds-foot { font-size:10.5px; color:#b0a99d; text-align:center; margin:16px 0; }
</style>
