#!/usr/bin/env node
/**
 * 知识库及时更新机制 · 同步引擎
 * 权威源 fengsheng-tasks/data/entries.json → 小程序数据包
 *
 * 触发信号：权威源 md5/条数变化 = 小酒窝儿审过 + 合权威 + 双推的物证
 * 门禁：只认权威源，不直改小程序本地数据；diff 校验通过后产出
 *
 * 产物结构（主包 ≤2MB 硬约束）：
 *   src/data/kb/index.json      主包索引（id/name/domain）
 *   src/data/kb/manifest.json   主包清单（md5/count/domains[].pack/packs）
 *   src/package-kbN/data/dNN.json 分包正文分片（按体积装箱，每包 ≤ PACK_LIMIT）
 *   src/package-kbN/data/index.js 分包数据入口（SHARDS 静态映射，自动生成）
 *   src/package-kbN/pages/list.vue / detail.vue 分包页面壳（自动生成，转发主包组件）
 *
 * 用法：
 *   node kb_sync.js --check   仅检测权威源是否变化（不产出，供定时巡检）
 *   node kb_sync.js --sync    检测变化→产出数据包+基线（无变化则幂等跳过）
 *   node kb_sync.js --force   忽略基线强制产出
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '../../..');        // fengsheng-tasks
const SRC = path.join(ROOT, 'data/entries.json');        // 唯一真源
const APP_SRC = path.join(ROOT, 'fs-mini-program/src');
const OUT_DIR = path.join(APP_SRC, 'data/kb');
const BASELINE = path.join(__dirname, 'baseline.json');
const LOG = path.join(__dirname, 'sync.log');

// 小程序展示核心字段（精简，控制体积）
const CORE = [
  'id', 'domain', 'sceneDomain', 'subScene', 'name', 'alias',
  'ola', 'consumerQ', 'consumerBenefit', 'ownerBenefit', 'cp', 'detail',
  'legalRef', 'authority', 'severity', 'lastVerified', 'entryType',
  'module_tags', 'consumer_tags', 'verified', 'pendingVerify'
];

// 单分包体积阈值：微信单分包上限 2MB（含页面代码/配置），数据留 1.7MB 余量
const PACK_LIMIT = Math.floor(1.7 * 1024 * 1024);
const PACK_PREFIX = 'package-kb';
// pages.json 里登记的分包数须与产出包数一致（数据增长换包数时提示同步更新）
function pagesPackCount() {
  try {
    const pj = JSON.parse(fs.readFileSync(path.join(APP_SRC, 'pages.json'), 'utf8'));
    return (pj.subPackages || []).filter(s => String(s.root).startsWith(PACK_PREFIX)).length;
  } catch { return -1; }
}

const md5 = s => crypto.createHash('md5').update(s).digest('hex');
const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const log = msg => { const l = `[${now()}] ${msg}`; console.log(l); fs.appendFileSync(LOG, l + '\n'); };
const slim = e => CORE.reduce((o, k) => { if (e[k] !== undefined && e[k] !== null && e[k] !== '') o[k] = e[k]; return o; }, {});

function readBaseline() {
  try { return JSON.parse(fs.readFileSync(BASELINE, 'utf8')); } catch { return null; }
}
function readSource() {
  const raw = fs.readFileSync(SRC, 'utf8');
  const data = JSON.parse(raw);
  const hash = md5(raw);
  return { data, hash };
}

function check() {
  const { data, hash } = readSource();
  const base = readBaseline();
  const changed = !base || base.md5 !== hash || base.count !== data.length;
  console.log(JSON.stringify({
    source_md5: hash,
    source_count: data.length,
    baseline_md5: base ? base.md5 : null,
    baseline_count: base ? base.count : null,
    changed,
    last_sync: base ? base.synced_at : null
  }, null, 2));
  return { changed, data, hash };
}

// —— 分包壳页模板（自动生成，勿手改；暴露给主包组件 props）——
const listShell = (pack) => `<template>
  <kb-list-body v-if="ready" :domain="domain" :entries="entries" :meta="meta" detail-path="/${pack}/pages/detail" />
  <view v-else class="kb-loading">加载中…</view>
</template>

<script>
// 自动生成：${pack} 词条列表壳页（tools/kb_sync/kb_sync.js）。数据在本分包 data/，不落主包。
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
`;

const detailShell = (pack) => `<template>
  <kb-detail-body v-if="ready" :vm="vm" :meta="meta" />
  <view v-else class="kb-loading">加载中…</view>
</template>

<script>
// 自动生成：${pack} 词条详情壳页（tools/kb_sync/kb_sync.js）。按 id 在本分包 data/ 内查找。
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
`;

function shardsIndexJs(files) {
  const imports = files.map((f, i) => `import s${i} from './${f}'`).join('\n');
  const map = files.map((f, i) => `  '${f}': s${i}`).join(',\n');
  return `// 自动生成：分包数据入口（tools/kb_sync/kb_sync.js），勿手改
${imports}

export const SHARDS = {
${map}
}
`;
}

function cleanPacks() {
  for (const name of fs.readdirSync(APP_SRC)) {
    if (name.startsWith(PACK_PREFIX)) fs.rmSync(path.join(APP_SRC, name), { recursive: true, force: true });
  }
}

function sync(force) {
  const { data, hash } = readSource();
  const base = readBaseline();
  if (!force && base && base.md5 === hash && base.count === data.length) {
    log(`幂等跳过：权威源未变化（md5=${hash.slice(0, 8)}, count=${data.length}）`);
    return;
  }

  log(`检测到权威源变化：${base ? base.count : 0} → ${data.length} 条，md5 ${base ? base.md5.slice(0, 8) : 'nil'} → ${hash.slice(0, 8)}`);

  // 门禁1：条数不为 0、id 唯一
  const ids = data.map(e => e.id);
  const uniq = new Set(ids);
  if (data.length === 0 || uniq.size !== ids.length) {
    throw new Error(`门禁失败：条数=${data.length} 唯一id=${uniq.size}，拒绝产出`);
  }

  // 门禁2：必备字段完整率
  const withName = data.filter(e => e.name && e.domain).length;
  const nameRate = (withName / data.length * 100).toFixed(2);
  if (Number(nameRate) < 95) throw new Error(`门禁失败：name/domain 完整率 ${nameRate}% < 95%`);
  log(`门禁通过：唯一id ${uniq.size}/${data.length}，字段完整率 ${nameRate}%`);

  // 按域分组
  const byDomain = {};
  data.forEach(e => { const d = e.domain || '其他'; (byDomain[d] ||= []).push(slim(e)); });

  // 主包目录：只留 index + manifest
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.readdirSync(OUT_DIR).filter(f => f.endsWith('.json')).forEach(f => fs.unlinkSync(path.join(OUT_DIR, f)));

  const index = data.map(e => ({ id: e.id, n: e.name, d: e.domain }));
  fs.writeFileSync(path.join(OUT_DIR, 'index.json'), JSON.stringify(index));

  // 按域体积装箱（域名字典序 → 顺序贪心，每包 ≤ PACK_LIMIT）
  cleanPacks();
  const domainNames = Object.keys(byDomain).sort();
  const packs = [];
  let cur = null;
  domainNames.forEach((d, i) => {
    const file = `d${String(i).padStart(2, '0')}.json`;
    const json = JSON.stringify(byDomain[d]);
    const bytes = Buffer.byteLength(json, 'utf8');
    if (bytes > PACK_LIMIT) throw new Error(`门禁失败：域「${d}」分片 ${(bytes / 1024).toFixed(0)}KB 超过单分包阈值`);
    if (!cur || cur.bytes + bytes > PACK_LIMIT) {
      cur = { root: `${PACK_PREFIX}${packs.length}`, bytes: 0, files: [], domains: [] };
      packs.push(cur);
    }
    cur.files.push({ file, json, bytes, domain: d });
    cur.domains.push(d);
    cur.bytes += bytes;
  });

  const manifest = { md5: hash, count: data.length, synced_at: now(), fields: CORE, pack_limit: PACK_LIMIT, packs: [], domains: {} };

  packs.forEach(p => {
    const dir = path.join(APP_SRC, p.root);
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'pages'), { recursive: true });
    p.files.forEach(f => fs.writeFileSync(path.join(dir, 'data', f.file), f.json));
    fs.writeFileSync(path.join(dir, 'data/index.js'), shardsIndexJs(p.files.map(f => f.file)));
    fs.writeFileSync(path.join(dir, 'pages/list.vue'), listShell(p.root));
    fs.writeFileSync(path.join(dir, 'pages/detail.vue'), detailShell(p.root));
    manifest.packs.push({ root: p.root, domains: p.domains.length, count: p.domains.reduce((s, d) => s + byDomain[d].length, 0), bytes: p.bytes });
    p.files.forEach(f => {
      manifest.domains[f.domain] = { file: f.file, count: byDomain[f.domain].length, main: false, pack: p.root };
    });
  });

  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));

  // 基线（下次变更检测依据）
  fs.writeFileSync(BASELINE, JSON.stringify({
    md5: hash, count: data.length, unique_ids: uniq.size,
    field_rate: nameRate, synced_at: now(), domains: domainNames.length, packs: packs.length
  }, null, 2));

  const indexSize = fs.statSync(path.join(OUT_DIR, 'index.json')).size;
  log(`产出完成：${domainNames.length} 域分片 → ${packs.length} 个分包（每包 ≤ ${(PACK_LIMIT / 1024 / 1024).toFixed(1)}MB）+ index(${index.length} 条, ${(indexSize / 1024).toFixed(0)}KB 入主包）`);
  packs.forEach(p => log(`  ${p.root}: ${p.domains.length} 域 / ${p.bytes} bytes (${(p.bytes / 1024).toFixed(0)}KB)`));
  const declared = pagesPackCount();
  if (packs.length !== declared) {
    log(`⚠️ 包数 ${packs.length} 与 pages.json 登记的 ${declared} 个不一致，请同步更新 pages.json subPackages`);
  }
  log(`落盘目录：${OUT_DIR} + ${APP_SRC}/${PACK_PREFIX}0..${packs.length - 1}`);
}

const cmd = process.argv[2] || '--check';
if (cmd === '--check') check();
else if (cmd === '--sync') sync(false);
else if (cmd === '--force') sync(true);
else { console.error('用法: --check | --sync | --force'); process.exit(1); }
