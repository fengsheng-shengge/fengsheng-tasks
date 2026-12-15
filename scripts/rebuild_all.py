#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
rebuild_all.py — 一键重建四链：entries.json → domains/ → manifest → v3/split 分片 → manifest

在 entries.json 被修改后（加条目、改标签、删条目），必须跑这个脚本重建所有派生文件，
否则 workspace/index.html fetch 的 domains/*.json 和 shards/*.json 会和 entries.json 不一致，
用户看到的数据会错位或缺失。

用法:
  python3 scripts/rebuild_all.py           # 全量重建 + 对齐检查
  python3 scripts/rebuild_all.py --check   # 只检查对齐，不重建
  python3 scripts/rebuild_all.py --skip-domains   # 跳过重建 domains（仅重建 shards）
  python3 scripts/rebuild_all.py --skip-shards    # 跳过重建 shards

重建链:
  data/entries.json (权威源)
    ↓ 按 domain 分桶
  data/domains/*.json (37 个子域文件) + data/domains/_manifest.json
    ↓ 按 entryType 分桶
  data/v3/split/shards/*.json (按 entryType 分片)
    ↓ 汇总
  data/v3/split/_manifest.json（运行期/md5 索引）+ data/v3/split/manifest.json（页面索引）

字段策略（2026-12-15 修复：重建必须可重复，且不得吞掉分片独有数据）:
  · 派生字段（允许重写，来源 entries.json）：
      - domains/*.json 与 v3/split/shards/*.json 里条目的普通字段（domain / name / detail …）
      - 两个 manifest 的 total / domains / counts / files / shard_count / total_entries /
        source_md5 / shards[].count / size_bytes / md5
  · 分片独有（永不覆盖）：
      - module_tags / stage_tags / consumer_tags 的既有取值 → 与 entries 取并集，
        分片里手工补的标签（如 CASE 的 c3/c4/c5、COMMERCIAL、enterprise）不会被重建冲掉；
      - 分片条目里 entries 完全没有的字段 → 原样带出。
  · manifest 独有（永不覆盖）：
      - version / updated_at / generated_at / note / role_preference_map / 其它未知键。
  · 格式保真：
      - 沿用目标文件既有末尾换行习惯（13 个域文件带 "\n"、其余不带），内容一致则不落盘，
        因此「同一份 entries 连续重建两次」第二次 git diff 必为空。
"""
import argparse
import hashlib
import json
import os
import subprocess
import sys
from collections import defaultdict

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENTRIES_PATH = os.path.join(BASE, 'data', 'entries.json')
DOMAINS_DIR = os.path.join(BASE, 'data', 'domains')
V3_SPLIT_DIR = os.path.join(BASE, 'data', 'v3', 'split')
SHARDS_DIR = os.path.join(V3_SPLIT_DIR, 'shards')

# 这三层标签是「派生 + 人工分片补丁」的混合字段：分片侧既有取值优先级更高。
TAG_MERGE_FIELDS = ('module_tags', 'stage_tags', 'consumer_tags')

# 本次重建真正落盘的文件（内容变化才算）；用于决定是否要顺带刷新 truth.json。
CHANGED_PATHS = []


def set_base(root):
    """把重建目标切到指定仓库根（回归测试用临时目录，CI/本地用仓库根）。"""
    global BASE, ENTRIES_PATH, DOMAINS_DIR, V3_SPLIT_DIR, SHARDS_DIR
    BASE = os.path.abspath(root)
    ENTRIES_PATH = os.path.join(BASE, 'data', 'entries.json')
    DOMAINS_DIR = os.path.join(BASE, 'data', 'domains')
    V3_SPLIT_DIR = os.path.join(BASE, 'data', 'v3', 'split')
    SHARDS_DIR = os.path.join(V3_SPLIT_DIR, 'shards')


def read_json(path, default=None):
    if not os.path.exists(path):
        return default
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def write_json(path, obj):
    """按目标文件已有换行习惯写 JSON；内容一致则不落盘。返回是否发生改动。"""
    text = json.dumps(obj, ensure_ascii=False, indent=2)
    old = None
    if os.path.exists(path):
        with open(path, 'rb') as f:
            raw = f.read()
        old = raw.decode('utf-8')
        if raw.endswith(b'\n'):
            text += '\n'
    if old == text:
        return False
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)
    CHANGED_PATHS.append(path)
    return True


def entry_type(entry):
    return entry.get('entryType') or entry.get('entry_type') or 'OTHER'


def domain_filename(dname):
    return dname.replace('/', '_').replace('\\', '_') + '.json'


def merge_tags(prev, cur):
    """分片既有标签在前、entries 新增在后；顺序稳定 → 二次重建不再变化。"""
    out = []
    for value in (prev, cur):
        if isinstance(value, str):
            value = [value]
        if not isinstance(value, (list, tuple)):
            continue
        for item in value:
            if item not in out:
                out.append(item)
    return out


def merge_entry(entry, prev):
    """以 entries 为准生成分片条目；分片独有字段与三层标签取值保留。"""
    if not isinstance(prev, dict):
        return dict(entry)
    merged = dict(entry)
    for key, value in prev.items():
        if key not in merged:
            merged[key] = value            # 分片独有字段：entries 没有 → 原样保留
        elif key in TAG_MERGE_FIELDS:
            merged[key] = merge_tags(value, merged[key])
    return merged


def load_shard_entries():
    """读出现存分片，用于保留分片独有字段/标签。"""
    existing = {}
    if not os.path.isdir(SHARDS_DIR):
        return existing
    for name in sorted(os.listdir(SHARDS_DIR)):
        if not name.endswith('.json'):
            continue
        data = read_json(os.path.join(SHARDS_DIR, name), default=[])
        if not isinstance(data, list):
            continue
        for item in data:
            if isinstance(item, dict) and item.get('id'):
                existing[item['id']] = item
    return existing


def rebuild_domains(entries):
    """按 domain 分桶 → 写入 data/domains/*.json + _manifest.json"""
    print("  📁 重建 domains/*.json ...")
    domains = defaultdict(list)
    for e in entries:
        domains[e.get('domain', '?')].append(e)

    changed = 0
    for dname, dlist in domains.items():
        if write_json(os.path.join(DOMAINS_DIR, domain_filename(dname)), dlist):
            changed += 1
    print(f"    → {len(domains)} 个子域文件（{changed} 个有变化）")

    expected = {domain_filename(d) for d in domains}
    on_disk = {n for n in os.listdir(DOMAINS_DIR) if n.endswith('.json')} - {'_manifest.json'}
    orphan = sorted(on_disk - expected)
    if orphan:
        print(f"    ⚠️ domains 下存在 entries 已无对应域的旧文件（未删除，请人工确认）：{', '.join(orphan)}")

    # manifest：version / updated_at / files 等既有键原样保留，只刷新派生键
    path = os.path.join(DOMAINS_DIR, '_manifest.json')
    old = read_json(path, default={}) or {}
    old_counts = old.get('counts') if isinstance(old.get('counts'), dict) else {}
    order = [d for d in old_counts if d in domains]
    order += [d for d in sorted(domains) if d not in order]
    counts = {d: len(domains[d]) for d in order}

    manifest = dict(old)
    manifest['total'] = sum(counts.values())
    manifest['domains'] = len(counts)
    manifest['counts'] = counts
    manifest['files'] = {d: domain_filename(d) for d in order}
    if write_json(path, manifest):
        print(f"    📋 domains/_manifest.json 已刷新: total={manifest['total']} domains={manifest['domains']}")
    else:
        print(f"    📋 domains/_manifest.json 无变化: total={manifest['total']} domains={manifest['domains']}")
    return manifest


def shard_stats(buckets):
    """按落盘文件真实字节算 count / size / md5（md5 是派生值，必须跟着文件走）。"""
    stats = {}
    for et, items in buckets.items():
        path = os.path.join(SHARDS_DIR, f"{et}.json")
        with open(path, 'rb') as f:
            raw = f.read()
        stats[et] = {
            'file': f"shards/{et}.json",
            'count': len(items),
            'size_bytes': len(raw),
            'md5': hashlib.md5(raw).hexdigest(),
        }
    return stats


def update_split_manifest(stats, entries_count):
    """data/v3/split/_manifest.json：total / shard_count / shards{count,md5} 是派生键。"""
    path = os.path.join(V3_SPLIT_DIR, '_manifest.json')
    old = read_json(path, default=None)
    manifest = dict(old) if isinstance(old, dict) else {}
    old_shards = old.get('shards') if isinstance(old, dict) and isinstance(old.get('shards'), dict) else {}
    order = [et for et in old_shards if et in stats]
    order += [et for et in sorted(stats) if et not in order]
    # 旧版脚本曾把 shards 写成数字、并塞进 counts 键，这里顺手清掉残留的错 schema。
    manifest.pop('counts', None)
    manifest['total'] = entries_count
    manifest['shard_count'] = len(stats)
    manifest['shards'] = {et: {'count': stats[et]['count'], 'md5': stats[et]['md5']} for et in order}
    changed = write_json(path, manifest)
    print(f"    📋 v3/split/_manifest.json {'已刷新' if changed else '无变化'}: "
          f"total={manifest['total']} shards={manifest['shard_count']}")
    return manifest


def update_rich_manifest(stats, entries_md5, entries_count):
    """data/v3/split/manifest.json（页面读取的索引）：只刷新派生键，元数据原样保留。"""
    path = os.path.join(V3_SPLIT_DIR, 'manifest.json')
    old = read_json(path, default=None)
    manifest = dict(old) if isinstance(old, dict) else {}
    old_shards = manifest.get('shards') if isinstance(manifest.get('shards'), dict) else {}
    order = [et for et in old_shards if et in stats]
    order += [et for et in sorted(stats) if et not in order]
    manifest['total_entries'] = entries_count
    manifest['source_md5'] = entries_md5
    manifest['shards'] = {et: dict(stats[et]) for et in order}
    if write_json(path, manifest):
        print(f"    📋 v3/split/manifest.json 已刷新: total_entries={entries_count}")
    else:
        print(f"    📋 v3/split/manifest.json 无变化: total_entries={entries_count}")
    return manifest


def rebuild_shards(entries):
    """按 entryType 分桶 → 写入 data/v3/split/shards/*.json + 两个 manifest"""
    print("  📦 重建 v3/split/shards/*.json ...")
    os.makedirs(SHARDS_DIR, exist_ok=True)

    prev_entries = load_shard_entries()
    entry_ids = {e.get('id') for e in entries}

    buckets = defaultdict(list)
    merged_from_shard = 0
    for e in entries:
        et = entry_type(e)
        merged = merge_entry(e, prev_entries.get(e.get('id')))
        if merged != e:
            merged_from_shard += 1
        buckets[et].append(merged)

    dropped = sorted(set(prev_entries) - entry_ids)
    changed = 0
    for et, items in buckets.items():
        if write_json(os.path.join(SHARDS_DIR, f"{et}.json"), items):
            changed += 1
    print(f"    → {len(buckets)} 个分片文件（{changed} 个有变化，{merged_from_shard} 条保留了分片独有字段/标签）")
    if dropped:
        print(f"    ⚠️ 分片内有 {len(dropped)} 条 id 已不在 entries.json，本次不写入: "
              f"{', '.join(dropped[:10])}{' …' if len(dropped) > 10 else ''}")

    on_disk = {n[:-5] for n in os.listdir(SHARDS_DIR) if n.endswith('.json')}
    orphan = sorted(on_disk - set(buckets))
    if orphan:
        print(f"    ⚠️ 分片目录里存在 entries 已无对应 entryType 的旧文件（未删除，请人工确认）：{', '.join(orphan)}")

    stats = shard_stats(buckets)
    entries_md5 = hashlib.md5(
        json.dumps(entries, sort_keys=True, ensure_ascii=False).encode('utf-8')).hexdigest()
    update_split_manifest(stats, len(entries))
    update_rich_manifest(stats, entries_md5, len(entries))
    return read_json(os.path.join(V3_SPLIT_DIR, '_manifest.json'))


def scan_shard_files():
    """--check 用：按磁盘真实分片算 count / md5，用于暴露出 manifest 是否过期。"""
    stats = {}
    if not os.path.isdir(SHARDS_DIR):
        return stats
    for name in sorted(os.listdir(SHARDS_DIR)):
        if not name.endswith('.json'):
            continue
        path = os.path.join(SHARDS_DIR, name)
        data = read_json(path, default=[])
        with open(path, 'rb') as f:
            raw = f.read()
        stats[name[:-5]] = {
            'count': len(data) if isinstance(data, list) else -1,
            'md5': hashlib.md5(raw).hexdigest(),
        }
    return stats


def check_alignment(entries, domains_manifest, v3_manifest, disk_stats=None):
    """四链对齐检查"""
    e_total = len(entries)
    d_total = domains_manifest.get('total', -1) if domains_manifest else -1
    v_total = v3_manifest.get('total', -1) if v3_manifest else -1
    manifest_shards = (v3_manifest or {}).get('shards')
    if not isinstance(manifest_shards, dict):
        # 旧版脚本写坏 schema 时 shards 是数字，退回读 counts
        manifest_shards = (v3_manifest or {}).get('counts')
    if not isinstance(manifest_shards, dict):
        manifest_shards = {}

    print(f"\n🔗 四链对齐检查:")
    print(f"  entries.json:         {e_total}")
    print(f"  domains/_manifest:    {d_total}")
    print(f"  v3/split/_manifest:   {v_total}")

    # 检查 domains 文件内容总和
    domain_sum = sum((domains_manifest or {}).get('counts', {}).values())
    print(f"  domains 文件总和:      {domain_sum}")

    # 检查 shards 文件内容总和
    shard_sum = sum(v.get('count', 0) for v in manifest_shards.values() if isinstance(v, dict))
    print(f"  shards 文件总和:       {shard_sum}")

    all_ok = (e_total == d_total == v_total == domain_sum == shard_sum)
    if all_ok:
        print(f"  ✅ 四链完全对齐！")
    else:
        print(f"  ❌ 对齐失败！差异：")
        print(f"     entries - domains/manifest = {e_total - d_total}")
        print(f"     entries - v3/manifest = {e_total - v_total}")
        print(f"     domains/manifest - domains sum = {d_total - domain_sum}")
        print(f"     v3/manifest - shards sum = {v_total - shard_sum}")

    # 逐分片比对 manifest 记录 vs 磁盘实际，定位差异来自哪个分片、md5 是否过期
    if disk_stats is None:
        disk_stats = scan_shard_files()
    drift = []
    md5_stale = []
    for et in sorted(set(manifest_shards) | set(disk_stats)):
        recorded = manifest_shards.get(et) if isinstance(manifest_shards.get(et), dict) else {}
        actual = disk_stats.get(et) or {}
        rec_count = recorded.get('count')
        act_count = actual.get('count')
        if rec_count != act_count:
            drift.append(f"{et}: manifest={rec_count} 分片实际={act_count}"
                         f"（差 {(act_count or 0) - (rec_count or 0):+d}）")
        elif recorded.get('md5') and actual.get('md5') and recorded['md5'] != actual['md5']:
            md5_stale.append(f"{et}: count 一致但 md5 变了（分片内容被改过，manifest 未跟进）")
    disk_total = sum(v.get('count', 0) for v in disk_stats.values())
    print(f"\n  🗂 磁盘分片实际合计:   {disk_total}（{len(disk_stats)} 个文件）")
    if drift:
        print(f"  ❌ 分片计数漂移 {len(drift)} 个：")
        for line in drift:
            print(f"     - {line}")
    if md5_stale:
        print(f"  ❌ manifest md5 过期 {len(md5_stale)} 个：")
        for line in md5_stale[:5]:
            print(f"     - {line}")
        if len(md5_stale) > 5:
            print(f"     ... 另有 {len(md5_stale) - 5} 个")
    if drift or md5_stale:
        print(f"  💡 说明：这是 manifest 过期，不是条目丢失。跑一次 python3 scripts/rebuild_all.py 即可对齐。")

    # 额外：检查 consumer_tags / stage_tags 的覆盖
    ct_all = defaultdict(int)
    st_all = defaultdict(int)
    for e in entries:
        for ct in (e.get('consumer_tags') or []):
            ct_all[ct] += 1
        for st in (e.get('stage_tags') or []):
            st_all[st] += 1

    print(f"\n📊 consumer_tags 覆盖 ({len(ct_all)} 个): {dict(sorted(ct_all.items()))}")
    print(f"📊 stage_tags 覆盖 ({len(st_all)} 个)")
    return all_ok and not drift and not md5_stale


def sync_truth():
    """entries.json 变化后同步 truth.json；重建本身没改动就不碰它，保证二次重建零 diff。"""
    truth_script = os.path.join(BASE, 'scripts', 'build_truth.py')
    if not os.path.exists(truth_script):
        print(f"⚠️ 未找到 build_truth.py，跳过 truth.json 更新")
        return
    print(f"\n🔄 同步更新 truth.json ...")
    result = subprocess.run([sys.executable, truth_script], cwd=BASE)
    if result.returncode == 0:
        print(f"✅ truth.json 已同步")
    else:
        print(f"⚠️ truth.json 更新失败（exit {result.returncode}），请手动跑: python3 scripts/build_truth.py")


def main():
    parser = argparse.ArgumentParser(description='一键重建 entries.json 四链')
    parser.add_argument('--check', action='store_true', help='只检查对齐')
    parser.add_argument('--skip-domains', action='store_true', help='跳过重建 domains')
    parser.add_argument('--skip-shards', action='store_true', help='跳过重建 shards')
    args = parser.parse_args()

    print(f"🔄 rebuild_all.py — 四链重建")
    print(f"   数据源: {ENTRIES_PATH}")
    CHANGED_PATHS.clear()

    entries = json.load(open(ENTRIES_PATH, encoding='utf-8'))
    print(f"\n📥 加载 entries.json: {len(entries)} 条")

    if args.check:
        d_manifest = read_json(os.path.join(DOMAINS_DIR, '_manifest.json'))
        v_manifest = read_json(os.path.join(V3_SPLIT_DIR, '_manifest.json'))
        ok = check_alignment(entries, d_manifest, v_manifest)
        sys.exit(0 if ok else 1)

    # 重建
    d_manifest = None
    v_manifest = None

    if not args.skip_domains:
        d_manifest = rebuild_domains(entries)
    else:
        print("  ⏭ 跳过 domains 重建")
        d_manifest = read_json(os.path.join(DOMAINS_DIR, '_manifest.json'))

    if not args.skip_shards:
        v_manifest = rebuild_shards(entries)
    else:
        print("  ⏭ 跳过 shards 重建")
        v_manifest = read_json(os.path.join(V3_SPLIT_DIR, '_manifest.json'))

    # 对齐检查
    ok = check_alignment(entries, d_manifest, v_manifest)
    if not ok:
        print(f"\n❌ 重建后仍不对齐！请检查 entries.json 是否有重复 id 或损坏。")
        sys.exit(1)

    print(f"\n✅ 四链重建完成！")

    if CHANGED_PATHS:
        print(f"\n📝 本次落盘 {len(CHANGED_PATHS)} 个文件")
        sync_truth()
    else:
        print(f"\n📝 本次无文件变化（重建幂等），跳过 truth.json 同步")

    print(f"\n📦 提交建议:")
    print(f"   git add data/domains/ data/v3/split/ data/truth.json")
    print(f"   git commit -m 'fix(data): 重建四链 + 更新 truth.json 口径'")


if __name__ == '__main__':
    main()
