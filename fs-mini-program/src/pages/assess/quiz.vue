<template>
  <view class="page">
    <view class="qz-head">
      <view class="qz-title">{{ mode === 'service' ? '服务者能力测评' : '住得好品质测评' }} <text class="pending">示意</text></view>
      <view class="qz-progress"><view class="qz-fill" :style="{ width: pct + '%' }"></view></view>
      <view class="qz-meta">第 {{ idx + 1 }} / {{ questions.length }} 题 · {{ mode === 'service' ? '7硬+5软双域待拍板' : '居住7维' }}</view>
    </view>

    <view class="qz-card">
      <view class="qz-q">{{ cur.q }}</view>
      <view class="qz-opt" v-for="(o, i) in cur.opts" :key="i" :class="{ on: picked === i }" @tap="pick(i)">
        <text class="qz-ok">{{ 'ABCD'[i] }}</text><text class="qz-ot">{{ o }}</text>
      </view>
      <button class="qz-btn" :class="{ dis: picked < 0 }" :disabled="picked < 0" @tap="next">{{ isLast ? '提交，看报告 →' : '下一题 →' }}</button>
    </view>

    <view class="qz-foot">题库接网站 care-test · 题量/数值示意 · 叠加式升级新增</view>
  </view>
</template>

<script>
import { useUserStore } from '../../store/user'
// 示意题库：service=服务者能力（7硬+5软待拍板），quality=居住品质7维
const BANK = {
  service: [
    { q: '带看谈判时客户压价，你先？', opts: ['立刻让利促成', '摆事实讲依据', '转介上级处理', '沉默等客户松口'] },
    { q: '发现房源有已知不利因素，你会？', opts: ['成交后再说', '主动书面告知', '口头轻描淡写', '让客户自己发现'] },
    { q: '委托当天你首先做什么？', opts: ['先出书面定价报告', '发朋友圈造势', '约下次带看', '等客户联系'] }
  ],
  quality: [
    { q: '评估居住安全，你最关注？', opts: ['小区安保与门禁', '楼层与朝向', '装修风格', '家电品牌'] },
    { q: '判断通勤便利，关键依据是？', opts: ['地图上直线距离', '实测通勤时长+换乘', '房东描述', '中介推荐'] },
    { q: '核验学区口径，可靠来源是？', opts: ['口头承诺', '教育局当年公示', '朋友圈传闻', '历史惯例'] }
  ]
}
export default {
  data() { return { mode: 'service', idx: 0, picked: -1, questions: [] } },
  computed: {
    userStore() { return useUserStore() },
    cur() { return this.questions[this.idx] || { q: '', opts: [] } },
    isLast() { return this.idx >= this.questions.length - 1 },
    pct() { return Math.round((this.idx / this.questions.length) * 100) }
  },
  onLoad(opt) {
    this.mode = opt.mode === 'quality' ? 'quality' : 'service'
    this.questions = BANK[this.mode]
  },
  methods: {
    pick(i) { this.picked = i },
    next() {
      if (this.picked < 0) return
      if (this.isLast) {
        this.userStore.recordAnswer(this.picked === 1)
        this.userStore.addAssessment()
        uni.showToast({ title: '测评完成（示意）', icon: 'none' })
        setTimeout(() => uni.navigateTo({ url: '/pages/assess/report?mode=' + this.mode }), 500)
      } else {
        this.idx++; this.picked = -1
      }
    }
  }
}
</script>

<style scoped>
.qz-head { background:#fff; border:1px solid #e7e0d4; border-radius:12px; padding:14px; margin-bottom:12px; }
.qz-title { font-size:16px; font-weight:700; color:#2b2b2b; }
.pending { font-size:10px; color:#c46a3a; background:#fff1e5; border-radius:5px; padding:1px 6px; }
.qz-progress { height:7px; background:#f0ede4; border-radius:7px; overflow:hidden; margin:12px 0 6px; }
.qz-fill { height:100%; background:linear-gradient(90deg,#4f7550,#3d5a3e); border-radius:7px; transition:width .2s; }
.qz-meta { font-size:11px; color:#999; }
.qz-card { background:#fff; border:1px solid #e7e0d4; border-radius:12px; padding:16px; }
.qz-q { font-size:15px; font-weight:700; color:#2b2b2b; line-height:1.6; margin-bottom:14px; }
.qz-opt { display:flex; gap:10px; align-items:center; border:1px solid #ece8de; border-radius:10px; padding:11px; margin-bottom:9px; }
.qz-opt.on { border-color:#3d5a3e; background:#f4f9f3; }
.qz-ok { width:22px; height:22px; border-radius:50%; background:#edf3eb; color:#3d5a3e; font-size:11px; font-weight:800; display:flex; align-items:center; justify-content:center; flex-shrink:0; }
.qz-opt.on .qz-ok { background:#3d5a3e; color:#fff; }
.qz-ot { font-size:12.5px; color:#444; }
.qz-btn { background:#3d5a3e; color:#fff; border:none; border-radius:999px; padding:12px; font-size:14px; font-weight:700; margin-top:6px; }
.qz-btn.dis { background:#ece9e1; color:#b5b5ad; }
.qz-foot { font-size:10.5px; color:#b0a99d; text-align:center; margin:16px 0; }
</style>
