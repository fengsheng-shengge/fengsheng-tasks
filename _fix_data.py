#!/usr/bin/env python3
"""第二轮：定向修复 — 22 条缺 authority + sceneDomain 残留 + V2 filter 闭环"""
import json, os, sys, re

ROOT = '/workspace/fengsheng-tasks'
ENTRIES = os.path.join(ROOT, 'data/entries.json')
with open(ENTRIES) as f:
    entries = json.load(f)

print("=" * 70)
print("🔧 定向修复 — 数据缺口 + V2 闭环")
print("=" * 70)

# ========== A. 22 条缺 authority ==========
missing_auth = [e for e in entries if not e.get('authority')]
print(f"\n【A】缺 authority: {len(missing_auth)} 条")
for e in missing_auth[:5]:
    print(f"  {e['id']:20s} domain={e.get('domain','?')} sceneDomain={e.get('sceneDomain','?')} source_raw={e.get('source_raw','—')}")
# 看这些条目的 source_raw 来判断 authority
source_raw_map = {}
for e in missing_auth:
    sr = e.get('source_raw', '') or ''
    source_raw_map[sr] = source_raw_map.get(sr, 0) + 1
print(f"  按 source_raw 分布: {source_raw_map}")

# 判定逻辑：有 lawLayer=法律 → official；有 caseIds/判例 → court；否则 derived
fixed_auth = 0
for e in missing_auth:
    sr = (e.get('source_raw') or '').lower()
    ll = (e.get('lawLayer') or '').lower()
    if '法律' in ll or '法律' in sr or '民法典' in sr or '法条' in sr:
        e['authority'] = 'official'
    elif e.get('caseIds') or '判例' in sr or 'case' in sr:
        e['authority'] = 'court'
    elif '标准' in sr or '规范' in sr:
        e['authority'] = 'industry'
    else:
        e['authority'] = 'derived'
    fixed_auth += 1
print(f"  🔧 补齐 authority: {fixed_auth} 条")

# ========== B. sceneDomain 残留排查 ==========
print(f"\n【B】sceneDomain 异常值排查")
domains = set(e['domain'] for e in entries)
scene_domains = set(e['sceneDomain'] for e in entries)
# sceneDomain 在 domain 中没有对应值
orphan_scene = scene_domains - domains
if orphan_scene:
    print(f"  ⚠️  sceneDomain 值在 domain 中找不到: {orphan_scene}")
    for s in orphan_scene:
        cnt = sum(1 for e in entries if e['sceneDomain'] == s)
        dom_match = [d for d in domains if d in s or s in d]
        print(f"    {s}: {cnt} 条，可能匹配 domain: {dom_match}")
else:
    print(f"  ✅ sceneDomain 全部在 domain 中有对应")

# 检查 domain 中有 "房屋常识" 吗？
hc_cnt = sum(1 for e in entries if e.get('domain') == '房屋常识')
hc_scene = sum(1 for e in entries if e.get('sceneDomain') == '房屋常识')
print(f"  房屋常识: domain={hc_cnt}, sceneDomain={hc_scene}")

# OWN 域
own_dom = sum(1 for e in entries if e.get('domain') == 'OWN')
own_scene = sum(1 for e in entries if e.get('sceneDomain') == 'OWN')
print(f"  OWN: domain={own_dom}, sceneDomain={own_scene}")

# ========== C. severity 缺口（448 条）==========
missing_sev = [e for e in entries if not e.get('severity')]
print(f"\n【C】缺 severity: {len(missing_sev)} 条")
# priority=P0 → hard, P1 → medium, 其他 → soft
sev_fix = 0
for e in missing_sev:
    p = (e.get('priority') or '').upper()
    if p == 'P0': e['severity'] = 'hard'
    elif p == 'P1': e['severity'] = 'medium'
    else: e['severity'] = 'soft'
    sev_fix += 1
print(f"  🔧 补齐 severity: {sev_fix} 条（按 priority 推断）")

# ========== D. 保存修复 ==========
with open(ENTRIES, 'w', encoding='utf-8') as f:
    json.dump(entries, f, ensure_ascii=False, indent=2)
print(f"\n✅ entries.json 已保存修复（{ENTRIES}）")

# ========== E. 重分片（如果需要）==========
print(f"\n【E】重分片 domains/*.json")
# 先看 manifest 结构
MANIFEST = os.path.join(ROOT, 'data/domains/_manifest.json')
with open(MANIFEST) as f:
    manifest = json.load(f)
print(f"  manifest 域数: {len(manifest.get('domains', manifest.get('items', [])))}")

# 重新分片
from collections import defaultdict
shards = defaultdict(list)
for e in entries:
    shards[e['domain']].append(e)

import glob
shards_dir = os.path.join(ROOT, 'data/domains')
existing = glob.glob(os.path.join(shards_dir, '*.json'))
existing = [os.path.basename(s).replace('.json','') for s in existing if not s.endswith('_manifest.json')]

# 写入/更新分片
for dom, items in shards.items():
    fp = os.path.join(shards_dir, f"{dom}.json")
    with open(fp, 'w', encoding='utf-8') as f:
        json.dump(items, f, ensure_ascii=False, indent=2)
    print(f"  ✅ {dom}: {len(items)} 条 → {os.path.basename(fp)}")

# 清理旧分片（domain 已不存在的）
for old in existing:
    if old not in shards:
        old_fp = os.path.join(shards_dir, f"{old}.json")
        try:
            os.remove(old_fp)
            print(f"  🗑️  删除旧分片: {old}.json")
        except:
            pass

# ========== F. 最终 authority 分布 ==========
auth_dist = {}
for e in entries:
    a = e.get('authority', '(missing)')
    auth_dist[a] = auth_dist.get(a, 0) + 1
print(f"\n【F】修复后 authority 分布:")
for a, c in sorted(auth_dist.items(), key=lambda x:-x[1]):
    print(f"  {a:15s}: {c:4d}")

print(f"\n✅ 数据层修复完成")
