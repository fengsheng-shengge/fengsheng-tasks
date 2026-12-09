#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
rebuild_all.py — 一键重建四链：entries.json → domains/ → manifest → shards/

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
  data/domains/*.json (38 个子域文件)
    ↓ 汇总
  data/domains/_manifest.json (总数 + 子域数 + 各域计数)
    ↓ 按 entryType 分桶
  data/v3/split/shards/*.json (按 entryType 分片)
    ↓ 汇总
  data/v3/split/_manifest.json (总数 + 分片数)
"""
import json
import os
import sys
from collections import defaultdict, Counter

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENTRIES_PATH = os.path.join(BASE, 'data', 'entries.json')
DOMAINS_DIR = os.path.join(BASE, 'data', 'domains')
V3_SPLIT_DIR = os.path.join(BASE, 'data', 'v3', 'split')
SHARDS_DIR = os.path.join(V3_SPLIT_DIR, 'shards')

def load_entries():
    return json.load(open(ENTRIES_PATH))

def rebuild_domains(entries):
    """按 domain 分桶 → 写入 data/domains/*.json + _manifest.json"""
    print("  📁 重建 domains/*.json ...")
    domains = defaultdict(list)
    for e in entries:
        d = e.get('domain', '?')
        domains[d].append(e)

    for dname, dlist in domains.items():
        # 文件名安全化
        fname = dname.replace('/', '_').replace('\\', '_') + '.json'
        fpath = os.path.join(DOMAINS_DIR, fname)
        json.dump(dlist, open(fpath, 'w'), ensure_ascii=False, indent=2)

    print(f"    → {len(domains)} 个子域文件")

    # manifest
    counts = {d: len(lst) for d, lst in sorted(domains.items())}
    manifest = {
        "total": len(entries),
        "domains": len(domains),
        "counts": counts,
    }
    json.dump(manifest, open(os.path.join(DOMAINS_DIR, '_manifest.json'), 'w'),
              ensure_ascii=False, indent=2)
    print(f"  📋 重建 domains/_manifest.json: total={manifest['total']} domains={manifest['domains']}")
    return manifest

def rebuild_shards(entries):
    """按 entryType 分桶 → 写入 data/v3/split/shards/*.json + _manifest.json"""
    print("  📦 重建 v3/split/shards/*.json ...")
    os.makedirs(SHARDS_DIR, exist_ok=True)

    shards = defaultdict(list)
    for e in entries:
        et = e.get('entryType', 'OTHER')
        shards[et].append(e)

    for et, slist in shards.items():
        fname = et.replace('/', '_') + '.json'
        fpath = os.path.join(SHARDS_DIR, fname)
        json.dump(slist, open(fpath, 'w'), ensure_ascii=False, indent=2)

    print(f"    → {len(shards)} 个分片文件")

    # manifest
    shard_counts = {et: len(slist) for et, slist in sorted(shards.items())}
    manifest = {
        "total": len(entries),
        "shards": len(shards),
        "counts": shard_counts,
    }
    json.dump(manifest, open(os.path.join(V3_SPLIT_DIR, '_manifest.json'), 'w'),
              ensure_ascii=False, indent=2)
    print(f"  📋 重建 v3/split/_manifest.json: total={manifest['total']} shards={manifest['shards']}")
    return manifest

def check_alignment(entries, domains_manifest, v3_manifest):
    """四链对齐检查"""
    e_total = len(entries)
    d_total = domains_manifest.get('total', -1) if domains_manifest else -1
    v_total = v3_manifest.get('total', -1) if v3_manifest else -1

    print(f"\n🔗 四链对齐检查:")
    print(f"  entries.json:         {e_total}")
    print(f"  domains/_manifest:    {d_total}")
    print(f"  v3/split/_manifest:   {v_total}")

    # 检查 domains 文件内容总和
    domain_sum = sum(domains_manifest.get('counts', {}).values())
    print(f"  domains 文件总和:      {domain_sum}")

    # 检查 shards 文件内容总和
    shard_sum = sum(v3_manifest.get('counts', {}).values())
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

    # 额外：检查 consumer_tags / stage_tags 的覆盖
    ct_all = Counter()
    for e in entries:
        for ct in (e.get('consumer_tags') or []):
            ct_all[ct] += 1
    st_all = Counter()
    for e in entries:
        for st in (e.get('stage_tags') or []):
            st_all[st] += 1

    print(f"\n📊 consumer_tags 覆盖 ({len(ct_all)} 个): {dict(sorted(ct_all.items()))}")
    print(f"📊 stage_tags 覆盖 ({len(st_all)} 个)")
    return all_ok

def main():
    import argparse
    parser = argparse.ArgumentParser(description='一键重建 entries.json 四链')
    parser.add_argument('--check', action='store_true', help='只检查对齐')
    parser.add_argument('--skip-domains', action='store_true', help='跳过重建 domains')
    parser.add_argument('--skip-shards', action='store_true', help='跳过重建 shards')
    args = parser.parse_args()

    print(f"🔄 rebuild_all.py — 四链重建")
    print(f"   数据源: {ENTRIES_PATH}")

    entries = load_entries()
    print(f"\n📥 加载 entries.json: {len(entries)} 条")

    if args.check:
        d_manifest = json.load(open(os.path.join(DOMAINS_DIR, '_manifest.json')))
        v_manifest = json.load(open(os.path.join(V3_SPLIT_DIR, '_manifest.json')))
        ok = check_alignment(entries, d_manifest, v_manifest)
        sys.exit(0 if ok else 1)

    # 重建
    d_manifest = None
    v_manifest = None

    if not args.skip_domains:
        d_manifest = rebuild_domains(entries)
    else:
        print("  ⏭ 跳过 domains 重建")
        d_manifest = json.load(open(os.path.join(DOMAINS_DIR, '_manifest.json')))

    if not args.skip_shards:
        v_manifest = rebuild_shards(entries)
    else:
        print("  ⏭ 跳过 shards 重建")
        v_manifest = json.load(open(os.path.join(V3_SPLIT_DIR, '_manifest.json')))

    # 对齐检查
    ok = check_alignment(entries, d_manifest, v_manifest)

    # 最终检查
    if not ok:
        print(f"\n❌ 重建后仍不对齐！请检查 entries.json 是否有重复 id 或损坏。")
        sys.exit(1)
    else:
        print(f"\n✅ 四链重建完成！")

    # 🔗 自动更新 truth.json 单一事实源
    truth_script = os.path.join(BASE, 'scripts', 'build_truth.py')
    if os.path.exists(truth_script):
        import subprocess
        print(f"\n🔄 同步更新 truth.json ...")
        result = subprocess.run([sys.executable, truth_script], cwd=BASE)
        if result.returncode == 0:
            print(f"✅ truth.json 已更新，所有页面下次 fetch 即拿到最新数字")
        else:
            print(f"⚠️ truth.json 更新失败（exit {result.returncode}），请手动跑: python3 scripts/build_truth.py")
    else:
        print(f"⚠️ 未找到 build_truth.py，跳过 truth.json 更新")

    print(f"\n📦 提交建议:")
    print(f"   git add data/domains/ data/v3/split/ data/truth.json")
    print(f"   git commit -m 'fix(data): 重建四链 + 更新 truth.json 口径'")

if __name__ == '__main__':
    main()
