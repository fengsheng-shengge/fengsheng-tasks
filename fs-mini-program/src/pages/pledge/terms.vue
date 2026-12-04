<template>
  <view class="page">
    <view class="tm-head">
      <view style="font-size:16px;font-weight:700">签署服务承诺</view>
      <view style="font-size:12px;color:#888;margin-top:6px">逐条读过后勾选，签署后生成承诺卡。</view>
    </view>

    <view class="tm-card">
      <view class="tm-clause" v-for="(c, i) in clauses" :key="i">
        <text class="tm-no">{{ i + 1 }}</text>
        <text class="tm-ct">{{ c }}</text>
      </view>
    </view>

    <view class="tm-agree" :class="{ on: agreed }" @tap="toggleAgree">
      <view class="tm-box">{{ agreed ? '✓' : '' }}</view>
      <view class="tm-at">我已逐条阅读并认可上述承诺，愿意为每一次服务负责。<text class="pending">文案待法律复核</text></view>
    </view>

    <button class="tm-btn" :class="{ dis: !agreed }" :disabled="!agreed" @tap="commit">确认签署 →</button>
    <view class="tm-foot">签署为本地示意流程，无真实法律效力 · 叠加式升级新增</view>
  </view>
</template>

<script>
import { PLEDGE_CLAUSES } from '../../utils/evidence.js'
export default {
  data() { return { agreed: false, clauses: PLEDGE_CLAUSES } },
  methods: {
    toggleAgree() { this.agreed = !this.agreed },
    commit() {
      if (!this.agreed) return
      uni.showToast({ title: '已签署（示意）', icon: 'none' })
      setTimeout(() => uni.navigateTo({ url: '/pages/pledge/card' }), 500)
    }
  }
}
</script>

<style scoped>
.tm-head { background:#fff; border:1px solid #e7e0d4; border-radius:12px; padding:14px; margin-bottom:12px; }
.tm-card { background:#fff; border:1px solid #e7e0d4; border-radius:12px; padding:6px 14px; margin-bottom:12px; }
.tm-clause { display:flex; gap:9px; padding:11px 0; border-bottom:1px dashed #ece8de; }
.tm-clause:last-child { border-bottom:none; }
.tm-no { width:20px; height:20px; border-radius:50%; background:#edf3eb; color:#3d5a3e; font-size:11px; font-weight:800; display:flex; align-items:center; justify-content:center; flex-shrink:0; }
.tm-ct { font-size:12px; line-height:1.6; color:#3a4239; }
.tm-agree { display:flex; align-items:flex-start; gap:9px; background:#fff; border:1.5px solid #ece8de; border-radius:12px; padding:12px; margin-bottom:12px; }
.tm-agree.on { border-color:#3d5a3e; background:#f4f9f3; }
.tm-box { width:18px; height:18px; border-radius:5px; border:1.5px solid #bcc2b8; flex-shrink:0; display:flex; align-items:center; justify-content:center; color:#fff; font-size:11px; font-weight:900; margin-top:1px; }
.tm-agree.on .tm-box { background:#3d5a3e; border-color:#3d5a3e; }
.tm-at { font-size:11.5px; line-height:1.6; color:#444; }
.pending { font-size:10px; color:#c46a3a; background:#fff1e5; border-radius:5px; padding:1px 6px; margin-left:4px; }
.tm-btn { background:#3d5a3e; color:#fff; border:none; border-radius:999px; padding:12px; font-size:14px; font-weight:700; }
.tm-btn.dis { background:#ece9e1; color:#b5b5ad; }
.tm-foot { font-size:10.5px; color:#b0a99d; text-align:center; margin:16px 0; }
</style>
