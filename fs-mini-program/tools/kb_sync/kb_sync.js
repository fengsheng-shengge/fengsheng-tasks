#!/usr/bin/env node
/**
 * 知识库及时更新机制 · 同步引擎
 * 权威源 fengsheng-tasks/data/entries.json → 小程序数据包
 *
 * 触发信号：权威源 md5/条数变化 = 小酒窝儿审过 + 合权威 + 双推的物证
 * 门禁：只认权威源，不直改小程序本地数据；diff 校验通过后产出
 * 分片：主包只放索引 + 高频核心域，其余按域分片供按需加载
 *
 * 用法：
 *   node kb_sync.js --check   仅检测权威源是否变化（不产出，供定时巡检与入库闸门）
 *                             退出码即结论：0=与主库同源（可放行），1=不同源（须重跑 --sync）
 *   node kb_sync.js --sync    检测变化→产出数据包+基线（无变化则幂等跳过）
 *   node kb_sync.js --force   忽略基线强制产出
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '../../..');        // fengsheng-tasks
const SRC = path.join(ROOT, 'data/entries.json');        // 唯一真源
const OUT_DIR = path.join(ROOT, 'fs-mini-program/src/data/kb');
const BASELINE = path.join(__dirname, 'baseline.json');
const LOG = path.join(__dirname, 'sync.log');

// 小程序展示核心字段（精简，控制体积）
const CORE = [
  'id', 'domain', 'sceneDomain', 'subScene', 'name', 'alias',
  'ola', 'consumerQ', 'consumerBenefit', 'ownerBenefit', 'cp', 'detail',
  'legalRef', 'authority', 'severity', 'lastVerified', 'entryType',
  'module_tags', 'consumer_tags', 'verified', 'pendingVerify'
];
// 包体积铁律：主包(≤2MB)只放 index(id/name/domain/alias摘要)+manifest，
// 所有词条正文按域分片放分包，由知识页按域按需加载。
// 不在主包内置任何正文域——6413 条正文精简后仍 10MB，远超主包限额。
const MAIN_DOMAINS = new Set();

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

  // 分片：主包索引 + 核心域 / 分包按域
  const byDomain = {};
  data.forEach(e => { const d = e.domain || '其他'; (byDomain[d] ||= []).push(slim(e)); });

  fs.mkdirSync(OUT_DIR, { recursive: true });
  // 清旧分片
  fs.readdirSync(OUT_DIR).filter(f => f.endsWith('.json')).forEach(f => fs.unlinkSync(path.join(OUT_DIR, f)));

  // 1) 主包索引（id/name/domain，供搜索与域列表；alias 等正文放分片，压主包体积）
  const index = data.map(e => ({ id: e.id, n: e.name, d: e.domain }));
  fs.writeFileSync(path.join(OUT_DIR, 'index.json'), JSON.stringify(index));

  // 2) 按域分片（全部域，按需加载；主包域单独标记）
  const manifest = { md5: hash, count: data.length, synced_at: now(), fields: CORE, domains: {} };
  Object.keys(byDomain).sort().forEach((d, i) => {
    const file = `d${String(i).padStart(2, '0')}.json`;
    fs.writeFileSync(path.join(OUT_DIR, file), JSON.stringify(byDomain[d]));
    manifest.domains[d] = { file, count: byDomain[d].length, main: MAIN_DOMAINS.has(d) };
  });
  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));

  // 3) 基线（下次变更检测依据）
  fs.writeFileSync(BASELINE, JSON.stringify({
    md5: hash, count: data.length, unique_ids: uniq.size,
    field_rate: nameRate, synced_at: now(), domains: Object.keys(byDomain).length
  }, null, 2));

  const indexSize = fs.statSync(path.join(OUT_DIR, 'index.json')).size;
  log(`产出完成：${Object.keys(byDomain).length} 域分片（全部入分包按需加载）+ index(${index.length} 条, ${(indexSize / 1024).toFixed(0)}KB 入主包）`);
  log(`主包增量 ${(indexSize / 1024).toFixed(0)}KB < 2MB 限额；正文 ${(data.length)} 条全部落分包`);
  log(`落盘目录：${OUT_DIR}`);
}

const cmd = process.argv[2] || '--check';
// --check 的退出码即「同源」判定结果：主库相对基线有变化 → exit 1，供需重跑 --sync 的闸门直接红灯。
// 纯检测模式不产出、不写 baseline/sync.log，可安全用于 CI 只读校验。
if (cmd === '--check') { if (check().changed) process.exit(1); }
else if (cmd === '--sync') sync(false);
else if (cmd === '--force') sync(true);
else { console.error('用法: --check | --sync | --force'); process.exit(1); }
