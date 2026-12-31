<template>
  <kb-detail-body v-if="ready" :vm="vm" :meta="meta" />
  <view v-else class="kb-loading">加载中…</view>
</template>

<script>
// 自动生成：package-kb7 词条详情壳页（tools/kb_sync/kb_sync.js）。按 id 在本分包 data/ 内查找。
import kbDetailBody from '../../components/kb-detail-body.vue'
import { SHARDS } from '../data/index.js'
import { getMeta, toDetailVM, shardFileOfId } from '../../utils/kb.js'
import indexData from '../../data/kb/index.json'
const EMPTY_VM = {
  name: '未找到词条', authority: '', authorityLabel: '', authorityCls: 'X', one: '未找到该词条（未标权威级别）',
  basis: '无明确法规引用', lastVerified: '未标核验日期', severity: '', stale: false, cp: '',
  consumerQ: '', consumerBenefit: '', ownerBenefit: '', entryType: '', sources: []
}
export default {
  components: { 'kb-detail-body': kbDetailBody },
  data() {
    return { ready: false, vm: EMPTY_VM, meta: getMeta() }
  },
  onLoad(opt) {
    let id = decodeURIComponent((opt && opt.id) || '')
    // 兼容旧入口 ?name=：按名在 index 反查 id
    if (!id && opt && opt.name) {
      const hit = indexData.find(x => x.n === decodeURIComponent(opt.name))
      if (hit) id = hit.id
    }
    const file = shardFileOfId(id)
    const arr = (file && SHARDS[file]) || []
    const e = arr.find(x => x.id === id) || null
    this.vm = toDetailVM(e) || EMPTY_VM
    this.ready = true
  }
}
</script>

<style scoped>
.kb-loading { text-align: center; color: #999; font-size: 13px; padding: 40px 0; }
</style>
