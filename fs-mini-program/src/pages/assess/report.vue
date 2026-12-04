<template>
  <view class="page">
    <view class="rp-head">
      <view style="font-size:17px;font-weight:700">能力报告 <text class="pending">示意</text></view>
      <view style="font-size:12px;color:#888;margin-top:6px">{{ mode === 'service' ? '7 硬技能分布（5 软待拍板）' : '居住 7 维分布' }}</view>
    </view>

    <view class="rp-card">
      <view class="rp-dim" v-for="d in dims" :key="d.name">
        <view class="rp-dt">{{ d.name }} <text class="rp-score">{{ d.score }}</text><text v-if="d.weak" class="rp-weak">弱项</text></view>
        <view class="rp-bar"><view class="rp-fill" :style="{ width: d.score + '%' }"></view></view>
      </view>
    </view>

    <view class="rp-gift">弱项自动标记 → 课程 / 工具推荐，构成「测评 → 诊断 → 推荐」闭环。双轨雷达图属 P2。</view>
    <button class="rp-btn" @tap="goToolbox">去看对应工具 →</button>
    <view class="rp-foot">⚠️ 维度范围 / 分值算法待拍板 · 叠加式升级新增</view>
  </view>
</template>

<script>
const DIM_S = [
  { name: '带看谈判', score: 69, weak: true }, { name: '交易履约', score: 91, weak: false },
  { name: '产权核验', score: 84, weak: false }, { name: '需求洞察', score: 76, weak: false },
  { name: '书面化呈现', score: 72, weak: false }
]
const DIM_Q = [
  { name: '安全', score: 80, weak: false }, { name: '健康', score: 74, weak: false },
  { name: '便利', score: 88, weak: false }, { name: '经济', score: 69, weak: true },
  { name: '舒适', score: 82, weak: false }
]
export default {
  data() { return { mode: 'service' } },
  computed: {
    dims() { return this.mode === 'service' ? DIM_S : DIM_Q }
  },
  onLoad(opt) { this.mode = opt.mode === 'quality' ? 'quality' : 'service' },
  methods: {
    goToolbox() { uni.switchTab({ url: '/pages/knowledge/index' }) }
  }
}
</script>

<style scoped>
.rp-head { background:#fff; border:1px solid #e7e0d4; border-radius:12px; padding:14px; margin-bottom:12px; }
.pending { font-size:10px; color:#c46a3a; background:#fff1e5; border-radius:5px; padding:1px 6px; }
.rp-card { background:#fff; border:1px solid #e7e0d4; border-radius:12px; padding:14px; margin-bottom:12px; }
.rp-dim { margin-bottom:12px; }
.rp-dim:last-child { margin-bottom:0; }
.rp-dt { font-size:12px; color:#444; margin-bottom:5px; }
.rp-score { font-weight:800; color:#3d5a3e; margin-left:4px; }
.rp-weak { font-size:10px; color:#c0392b; background:#fff0f0; border-radius:5px; padding:1px 6px; margin-left:6px; }
.rp-bar { height:7px; background:#f0ede4; border-radius:7px; overflow:hidden; }
.rp-fill { height:100%; background:linear-gradient(90deg,#4f7550,#3d5a3e); border-radius:7px; }
.rp-gift { font-size:12px; color:#6b5a3e; background:#fff8e9; border-radius:9px; padding:11px 12px; line-height:1.7; margin-bottom:12px; }
.rp-btn { background:#3d5a3e; color:#fff; border:none; border-radius:999px; padding:12px; font-size:14px; font-weight:700; }
.rp-foot { font-size:10.5px; color:#b0a99d; text-align:center; margin:16px 0; }
</style>
