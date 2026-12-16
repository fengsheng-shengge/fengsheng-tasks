<template>
  <view class="pc-wrap">
    <view class="pc-card">
      <view class="pc-top">
        <view>
          <view class="pc-name">{{ brokerName }} · 认证服务者</view>
          <view class="pc-sub">从业资质已核验 · 风声循证服务</view>
        </view>
        <view class="pc-seal">✓</view>
      </view>
      <view class="pc-quote">「我对每一次服务负责：信息真实、不利因素主动告知、流程透明、证据留痕。可回放、可证伪。」</view>
      <view class="pc-row" v-for="f in credit" :key="f.key"><text>{{ f.label }}</text><text class="pc-b">{{ f.value }}</text></view>
      <view class="pc-scan">扫码看循证档案 · 每项可核验</view>
    </view>

    <view class="pc-tip">⚠️ 对外获客物料，文案须过品牌合规 + 法律复核。数字示意。</view>
    <button class="pc-btn" @tap="goDossier">查看循证档案 →</button>
    <button class="pc-btn line" open-type="share">转发承诺卡给客户</button>
  </view>
</template>

<script>
import { useUserStore } from '../../store/user'
import { CREDIT_FIELDS } from '../../utils/evidence.js'
export default {
  computed: {
    userStore() { return useUserStore() },
    brokerName() { return this.userStore.nickname || '风声用户' },
    credit() { return CREDIT_FIELDS }
  },
  methods: {
    goDossier() { uni.navigateTo({ url: '/pages/dossier/index' }) }
  },
  onShareAppMessage() {
    return { title: this.brokerName + ' · 风声循证服务承诺卡', path: '/pages/pledge/card' }
  }
}
</script>

<style scoped>
.pc-wrap { padding:16px; }
.pc-card { background:linear-gradient(140deg,#456845,#2f4730); color:#fff; border-radius:18px; padding:18px; position:relative; overflow:hidden; box-shadow:0 8px 22px rgba(44,70,48,.28); }
.pc-top { display:flex; justify-content:space-between; align-items:flex-start; }
.pc-name { font-size:14px; font-weight:800; }
.pc-sub { font-size:10px; color:#cfe0cd; margin-top:3px; }
.pc-seal { width:46px; height:46px; border-radius:50%; border:2px dashed rgba(255,255,255,.55); display:flex; align-items:center; justify-content:center; font-size:20px; font-weight:900; color:#fff; }
.pc-quote { font-size:11.5px; line-height:1.75; margin:14px 0; color:#f3f7f1; }
.pc-row { display:flex; justify-content:space-between; font-size:10.5px; color:#cfe0cd; padding:6px 0; border-top:1px solid rgba(255,255,255,.13); }
.pc-b { color:#fff; font-weight:800; }
.pc-scan { text-align:center; font-size:10px; color:#cfe0cd; margin-top:12px; }
.pc-tip { font-size:11px; color:#8a6a3a; background:#fff8e9; border-radius:9px; padding:10px 12px; line-height:1.6; margin:14px 0; }
.pc-btn { background:#3d5a3e; color:#fff; border:none; border-radius:999px; padding:12px; font-size:14px; font-weight:700; margin-bottom:10px; }
.pc-btn.line { background:#fff; color:#3d5a3e; border:1px solid #3d5a3e; }
</style>
