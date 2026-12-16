<template>
  <view class="page">
    <view class="pl-head">
      <view class="pl-avatar">{{ brokerInitial }}</view>
      <view><view class="pl-name">{{ brokerName }} · 服务者</view><view class="pl-sub">从业资质已核验 <text class="pending">示意</text></view></view>
    </view>

    <view class="pl-card">
      <view class="pl-title">把你的专业，变成客户看得见的承诺</view>
      <view class="pl-desc">签一次承诺，立刻得到一张可转发的承诺卡——客户扫码看署名与证据链。</view>
      <view class="pl-gift">
        <view class="pl-gt">签字 3 个好处：</view>
        <view class="pl-gi">① 承诺卡发朋友圈获客</view>
        <view class="pl-gi">② 守约累积信用</view>
        <view class="pl-gi">③ 被质疑可回放自证清白</view>
      </view>
      <button class="pl-btn" @tap="goTerms">开始确认 →</button>
    </view>

    <view class="pl-foot">⚠️ 承诺文案待法律复核 + 品牌合规 · 叠加式升级新增</view>
  </view>
</template>

<script>
import { useUserStore } from '../../store/user'
export default {
  computed: {
    userStore() { return useUserStore() },
    brokerName() { return this.userStore.nickname || '风声用户' },
    brokerInitial() { return (this.userStore.nickname || '风')[0] || '风' }
  },
  methods: {
    goTerms() { uni.navigateTo({ url: '/pages/pledge/terms' }) }
  }
}
</script>

<style scoped>
.pl-head { display:flex; align-items:center; gap:12px; background:#fff; border:1px solid #e7e0d4; border-radius:12px; padding:14px; margin-bottom:12px; }
.pl-avatar { width:48px; height:48px; border-radius:50%; background:linear-gradient(135deg,#4d704b,#345238); color:#fff; font-weight:800; font-size:18px; display:flex; align-items:center; justify-content:center; }
.pl-name { font-size:15px; font-weight:700; color:#2b2b2b; }
.pl-sub { font-size:11px; color:#888; margin-top:3px; }
.pending { font-size:10px; color:#c46a3a; background:#fff1e5; border-radius:5px; padding:1px 6px; }
.pl-card { background:#fff; border:1px solid #e7e0d4; border-radius:12px; padding:16px; }
.pl-title { font-size:16px; font-weight:700; color:#2b2b2b; line-height:1.5; }
.pl-desc { font-size:12px; color:#666; line-height:1.7; margin:10px 0 14px; }
.pl-gift { background:#fff8e9; border:1px solid #f0dfb8; border-radius:10px; padding:12px; margin-bottom:14px; }
.pl-gt { font-size:12px; font-weight:700; color:#7a5a20; margin-bottom:6px; }
.pl-gi { font-size:11.5px; color:#8a6a3a; line-height:1.9; }
.pl-btn { background:#c46a3a; color:#fff; border:none; border-radius:999px; padding:12px; font-size:14px; font-weight:700; }
.pl-foot { font-size:10.5px; color:#b0a99d; text-align:center; margin:16px 0; }
</style>
