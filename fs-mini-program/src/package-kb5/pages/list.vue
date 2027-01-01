<template>
  <kb-list-body v-if="ready" :domain="domain" :entries="entries" :meta="meta" detail-path="/package-kb5/pages/detail" />
  <view v-else class="kb-loading">加载中…</view>
</template>

<script>
// 自动生成：package-kb5 词条列表壳页（tools/kb_sync/kb_sync.js）。数据在本分包 data/，不落主包。
import kbListBody from '../../components/kb-list-body.vue'
import { SHARDS } from '../data/index.js'
import { getMeta, shardFileOfDomain } from '../../utils/kb.js'
export default {
  components: { 'kb-list-body': kbListBody },
  data() {
    return { ready: false, domain: '', entries: [], meta: getMeta() }
  },
  onLoad(opt) {
    this.domain = decodeURIComponent((opt && opt.domain) || '')
    uni.setNavigationBarTitle({ title: this.domain || '词条列表' })
    const file = shardFileOfDomain(this.domain)
    this.entries = (file && SHARDS[file]) || []
    this.ready = true
  }
}
</script>

<style scoped>
.kb-loading { text-align: center; color: #999; font-size: 13px; padding: 40px 0; }
</style>
