<template>
  <view class="page">
    <view class="fs-head">
      <view style="font-size:16px;font-weight:700">敢证伪公示</view>
      <view style="font-size:12px;color:#888;margin-top:6px;line-height:1.6">守约被质疑时，回放证据链自证清白。公示时效待拍板，此处示意。</view>
    </view>

    <view class="fs-card" v-for="r in records" :key="r.id">
      <view class="fs-top">
        <text class="fs-kind" :class="r.kindCls">{{ r.kindText }}</text>
        <text class="fs-date">{{ r.date }}</text>
      </view>
      <view class="fs-row">{{ r.text }}</view>
      <view class="fs-res"><text class="fs-ok">✓ 已核销</text> · {{ r.result }}</view>
    </view>

    <view class="fs-gift">这套机制的意义：做实事的人，被质疑时有据可回放——付出终有回报，不是靠嘴说。</view>
    <view class="fs-foot">⚠️ 公示时效 / 文案待拍板 · 数值示意 · 叠加式升级新增</view>
  </view>
</template>

<script>
export default {
  data() {
    return {
      records: [
        { id: 'r1', kind: 'reject', kindText: '驳回', kindCls: 'k-reject', date: '2026-10-08', text: '客户质疑学区口径「与官方不符」', result: '回放当日书面同步记录 + 教育局公示链接，口径一致' },
        { id: 'r2', kind: 'down', kindText: '降级', kindCls: 'k-down', date: '2026-09-15', text: '一条带看信息被指「未主动告知不利因素」', result: '回放带看清单签收记录，不利因素已书面告知' },
        { id: 'r3', kind: 'recall', kindText: '撤回', kindCls: 'k-recall', date: '2026-08-22', text: '某房源亮点卡口径被质疑夸大', result: '主动撤回旧版 + 附核验依据，更新为可核验版本' }
      ]
    }
  }
}
</script>

<style scoped>
.fs-head { background:#fff; border:1px solid #e7e0d4; border-radius:12px; padding:14px; margin-bottom:12px; }
.fs-card { background:#fff; border:1px solid #e7e0d4; border-radius:12px; padding:13px; margin-bottom:10px; }
.fs-top { display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; }
.fs-kind { font-size:10px; font-weight:800; padding:3px 9px; border-radius:7px; }
.k-reject { background:#fff0f0; color:#c0392b; }
.k-down { background:#fff4ec; color:#c46a3a; }
.k-recall { background:#f3f0ea; color:#8a7250; }
.fs-date { font-size:10.5px; color:#999; }
.fs-row { font-size:12.5px; color:#444; line-height:1.6; }
.fs-res { font-size:11.5px; color:#666; margin-top:7px; line-height:1.6; }
.fs-ok { color:#2f9e5e; font-weight:700; }
.fs-gift { font-size:12px; color:#6b5a3e; background:#fff8e9; border-radius:9px; padding:11px 12px; line-height:1.7; margin-top:12px; }
.fs-foot { font-size:10.5px; color:#b0a99d; text-align:center; margin:16px 0; }
</style>
