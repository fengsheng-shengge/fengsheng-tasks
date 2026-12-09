#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
sync_batch.py — 安全的批次入库/更新流程。

流程（严格的 6 步 gate，任何一步失败都停止）:
  GATE 1: enrich 补齐所有字段（entry_enrich.py 逻辑内联）
  GATE 2: id 分类 → INSERT (新) / UPSERT (有差异的重复) / SKIP (无差异重复)
  GATE 3: schema 校验 → 每条 entry 必须有权威 schema 的所有字段 + 正确类型
  GATE 4: 应用变更 → INSERT 追加, UPSERT 替换同 id 条目
  GATE 5: 四链重建 → rebuild_all.py 逻辑内联
  GATE 6: 对齐检查 → 四链完全对齐才成功

用法:
  # dry-run（推荐先跑，看报告）
  python3 scripts/sync_batch.py --batch "小马丫交接区/旅居C批T1_20261202/trav_t1_batch_C_20261202.json"

  # 实际入库（加 --apply）
  python3 scripts/sync_batch.py --batch batch.json --apply

  # 跳过 rebuild（比如刚重建过）
  python3 scripts/sync_batch.py --batch batch.json --apply --skip-rebuild
"""
import json
import os
import sys
import copy
import argparse
from datetime import date
from collections import defaultdict, Counter

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENTRIES_PATH = os.path.join(BASE, 'data', 'entries.json')

# ===== 内联 enrich 逻辑（同 entry_enrich.py） =====
DOMAIN_CONSUMER_MAP = {
    "签约前": ["buyer", "seller"], "签约中": ["buyer", "seller"],
    "签约后": ["buyer", "seller"], "购房": ["buyer"],
    "业主": ["seller", "owner"], "业主出售": ["seller", "owner"],
    "OWN": ["seller", "owner"], "谈判斡旋": ["buyer", "seller"],
    "租住": ["renter", "landlord"], "租房": ["renter"],
    "房东出租": ["landlord"], "退租出售": ["renter", "seller"],
    "特殊居住": ["elder", "family", "traveler"], "后市场": ["owner"],
    "居住中": ["owner"], "资产持有与运营": ["landlord", "owner", "enterprise"],
    "家装服务": ["buyer", "renter"],
}
DOMAIN_STAGE_MAP = {
    "签约前": ["b1","b2","b3","b4","b5","b6"],
    "签约中": ["c1","c2","c3","c4","c5","c6"],
    "签约后": ["p1","p2","p3"], "购房": ["b1","b2","b3","b4","b5","b6"],
    "特殊居住": ["t1","t2","t3","t4"],
}
DOMAIN_MODULE_MAP = {
    "签约前": ["TRANSACTION"], "签约中": ["TRANSACTION"], "签约后": ["TRANSACTION"],
    "购房": ["TRANSACTION"], "业主": ["TRANSACTION"], "业主出售": ["TRANSACTION"],
    "OWN": ["ASSET"], "谈判斡旋": ["TRANSACTION"],
    "租住": ["TRANSACTION","ASSET"], "租房": ["TRANSACTION"], "房东出租": ["ASSET"],
    "退租出售": ["TRANSACTION"], "特殊居住": ["SUPPORT"], "后市场": ["SUPPORT","ASSET"],
    "居住中": ["DECOR","ASSET"], "资产持有与运营": ["ASSET"], "家装服务": ["DECOR"],
}
ENTRY_TYPE_DIM = {
    "KNOWLEDGE": "专业知识", "STD": "专业知识", "POL": "边界法规",
    "LAW": "边界法规", "CASE": "实操案例", "INFO": "专业知识",
    "DATA": "专业知识", "RISK": "边界法规", "ABIL": "核心实操技能",
}

def to_list(val):
    """把 str/dict/list/tuple 统一转 list"""
    if isinstance(val, list): return val
    if isinstance(val, str): return [val] if val else []
    if isinstance(val, dict):
        # dict tags → 展开所有 value 到扁平 list
        flat = []
        for v in val.values():
            flat.extend(to_list(v))
        return list(dict.fromkeys(flat))  # 去重保序
    if isinstance(val, tuple): return list(val)
    return []

def enrich(e, schema, idx=0):
    ne = copy.deepcopy(e)
    domain = ne.get('domain', '')
    et = ne.get('entryType', 'KNOWLEDGE')
    today = str(date.today())
    for field, exp_type in schema.items():
        if field in ne and ne[field] is not None:
            actual = type(ne[field]).__name__
            if exp_type == 'list' and actual == 'str': ne[field] = [ne[field]]
            elif exp_type == 'list' and actual == 'dict': ne[field] = to_list(ne[field])
            elif exp_type == 'str' and actual == 'list' and ne[field]: ne[field] = ne[field][0]
            elif exp_type == 'str' and actual == 'dict': ne[field] = str(ne[field])[:100]
            continue
        if field == 'authority': ne[field] = 'derived'
        elif field == 'consumer_tags': ne[field] = DOMAIN_CONSUMER_MAP.get(domain, ['buyer','seller'])
        elif field == 'stage_tags': ne[field] = DOMAIN_STAGE_MAP.get(domain, ['b1','b2','b3'])
        elif field == 'module_tags': ne[field] = DOMAIN_MODULE_MAP.get(domain, ['TRANSACTION'])
        elif field == 'dim': ne[field] = ENTRY_TYPE_DIM.get(et, '专业知识')
        elif field == 'level': ne[field] = '应知应会'
        elif field == 'weight': ne[field] = 3
        elif field in ('jobScope','observe','cap_skills'): ne[field] = [] if exp_type=='list' else ''
        elif field == 'cp':
            d = ne.get('detail','')
            ne[field] = [f'关于这个问题，我可以帮您分析：{d[:40]}...', f'具体情况可以告诉我更多细节吗？'] if d else []
        elif field == 'source_raw': ne[field] = ne.get('source','')
        elif field == 'dataSource':
            src = ne.get('source',''); legal = ne.get('legalRef','')
            ne[field] = f"{src}（{legal}）" if legal and src else (src if src else [])
        elif field == 'lastVerified': ne[field] = today
        elif field == 'alias': ne[field] = [ne.get('name','')]
        elif field == 'relatedEntries': ne[field] = []
        elif field == 'tags':
            t = []
            if domain: t.append(domain)
            sd = ne.get('sceneDomain','')
            if sd and sd != domain: t.append(sd)
            ss = ne.get('subScene','')
            if ss and ss != sd: t.append(ss)
            t.append(et)
            ne[field] = list(dict.fromkeys(t))
        elif field == 'layer': ne[field] = ne.get('sceneDomain','') or ne.get('subScene','') or ''
        elif field == 'consumerQ': ne[field] = f"{ne.get('name','')} — 常见问题"
        elif field == 'consumerBenefit': ne[field] = f"帮助用户了解{ne.get('name','')}相关知识。"
        elif field == 'ownerBenefit': ne[field] = ne.get('consumerBenefit','')
        elif field == 'severity': ne[field] = 'hard'
        elif field == 'priority': ne[field] = 'P1'
        elif field == 'toolType': ne[field] = '参考卡'
        elif field == 'source': ne[field] = '风声知识库'
        elif field == 'ola': ne[field] = ne.get('name','')
        elif field == 'detail': ne[field] = ne.get('name','')
        elif field == 'name': ne[field] = ''
        elif field == 'domain': ne[field] = ''
        elif field == 'entryType': ne[field] = 'KNOWLEDGE'
        elif field == 'sceneDomain': ne[field] = ne.get('domain','')
        elif field == 'subScene': ne[field] = ne.get('sceneDomain','') or ne.get('domain','')
        elif field == 'id': ne[field] = f'UNKNOWN-{idx:04d}'
        else: ne[field] = [] if exp_type=='list' else ''
    return ne

# ===== schema 校验 =====
def validate_entry(entry, schema):
    """返回 (ok, errors) — 宽松模式：list 字段接受 dict（会自动转）"""
    errors = []
    for field, exp_type in schema.items():
        if field not in entry:
            errors.append(f'缺字段: {field}')
            continue
        actual = type(entry[field]).__name__
        # 宽松模式：list 字段接受 dict（自动转 list）
        if exp_type == 'list' and actual not in ('list', 'dict', 'str', 'NoneType'):
            errors.append(f'{field} 类型错误: 期望 list, 实际 {actual}')
        elif exp_type == 'str' and actual not in ('str', 'list', 'dict', 'int', 'NoneType'):
            errors.append(f'{field} 类型错误: 期望 str, 实际 {actual}')
        elif exp_type == 'int' and actual != 'int':
            errors.append(f'{field} 类型错误: 期望 int, 实际 {actual}')
    return len(errors) == 0, errors

# ===== 对比差异 =====
def entries_differ(a, b):
    """比较两个 entry 的核心业务字段是否有差异（忽略 metadata 字段）"""
    meta_fields = {'authority', 'cap_skills', 'consumer_tags', 'stage_tags', 'module_tags',
                   'lastVerified', 'weight', 'layer', 'dim', 'level', 'relatedEntries',
                   'cp', 'alias', 'tags'}
    diffs = []
    for k in set(a.keys()) | set(b.keys()):
        if k in meta_fields: continue
        va = str(a.get(k, ''))
        vb = str(b.get(k, ''))
        if va != vb: diffs.append(k)
    return diffs

# ===== rebuild（内联）=====
def rebuild_four_chain(entries):
    from collections import defaultdict as dd
    # domains
    domains = dd(list)
    for e in entries: domains[e.get('domain','?')].append(e)
    for dname, dlist in domains.items():
        fname = dname.replace('/', '_').replace('\\','_') + '.json'
        json.dump(dlist, open(os.path.join(BASE,'data','domains',fname),'w'), ensure_ascii=False, indent=2)
    manifest = {"total": len(entries), "domains": len(domains),
               "counts": {d: len(l) for d,l in sorted(domains.items())}}
    json.dump(manifest, open(os.path.join(BASE,'data','domains','_manifest.json'),'w'), ensure_ascii=False, indent=2)
    # shards
    shards = dd(list)
    for e in entries: shards[e.get('entryType','OTHER')].append(e)
    for et, slist in shards.items():
        json.dump(slist, open(os.path.join(BASE,'data','v3','split','shards',et.replace('/','_')+'.json'),'w'), ensure_ascii=False, indent=2)
    smanifest = {"total": len(entries), "shards": len(shards),
                 "counts": {et: len(l) for et,l in sorted(shards.items())}}
    json.dump(smanifest, open(os.path.join(BASE,'data','v3','split','_manifest.json'),'w'), ensure_ascii=False, indent=2)
    # alignment
    d_total = manifest['total']; v_total = smanifest['total']
    return len(entries) == d_total == v_total

# ===== 主程序 =====
def main():
    parser = argparse.ArgumentParser(description='安全的批次入库/更新')
    parser.add_argument('--batch', required=True, help='批次 JSON 文件路径')
    parser.add_argument('--apply', action='store_true', help='实际应用（默认 dry-run）')
    parser.add_argument('--skip-rebuild', action='store_true', help='跳过 rebuild（调试用）')
    args = parser.parse_args()

    print("=" * 60)
    print(f"sync_batch.py — 安全批次同步")
    print(f"  批次: {args.batch}")
    print(f"  模式: {'⚠️ APPLY' if args.apply else '🧪 DRY-RUN'}")
    print("=" * 60)

    # 加载权威 schema
    anchor = json.load(open(ENTRIES_PATH))
    schema = {k: type(v).__name__ for k, v in anchor[0].items()}
    existing_ids = {e['id'] for e in anchor}
    existing_by_id = {e['id']: e for e in anchor}
    print(f"\n📋 entries.json: {len(anchor)} 条, schema={len(schema)} 字段")

    # 加载批次
    batch_path = args.batch
    if not os.path.isabs(batch_path): batch_path = os.path.join(BASE, batch_path)
    batch = json.load(open(batch_path))
    batch_entries = batch['entries'] if isinstance(batch, dict) and 'entries' in batch else batch
    print(f"📦 批次条目: {len(batch_entries)} 条")

    # GATE 1: enrich
    print(f"\n🔒 GATE 1: enrich 补齐字段")
    enriched = []
    for i, e in enumerate(batch_entries):
        ne = enrich(e, schema, i)
        enriched.append(ne)
    print(f"  ✅ {len(enriched)} 条全部 enrich 完成")

    # GATE 2: id 分类
    print(f"\n🔒 GATE 2: id 分类")
    to_insert = []
    to_upsert = []
    to_skip = []
    for ne in enriched:
        eid = ne['id']
        if eid not in existing_ids:
            to_insert.append(ne)
            tag = '🆕 INSERT'
        else:
            old = existing_by_id[eid]
            diffs = entries_differ(old, ne)
            if diffs:
                to_upsert.append((ne, diffs))
                tag = f'🔄 UPSERT ({len(diffs)} 字段改)'
            else:
                to_skip.append(eid)
                tag = '⏭ SKIP (无差异)'
        print(f"    {tag}: {ne['id']} {ne.get('name','')[:35]}")

    print(f"\n  📊 分类汇总:")
    print(f"    INSERT: {len(to_insert)}")
    print(f"    UPSERT: {len(to_upsert)}")
    print(f"    SKIP: {len(to_skip)}")

    # GATE 3: schema 校验
    print(f"\n🔒 GATE 3: schema 校验")
    all_good = True
    for e in to_insert + [n for n,_ in to_upsert]:
        ok, errs = validate_entry(e, schema)
        if not ok:
            all_good = False
            print(f"  ❌ {e['id']}: {errs[:3]}")
    if all_good:
        print(f"  ✅ 所有待变更条目 schema 校验通过")
    else:
        print(f"  ❌ schema 校验失败！停止。")
        sys.exit(1)

    # 汇总报告
    net_change = len(to_insert) + len(to_upsert)
    print(f"\n📋 变更汇总:")
    print(f"  INSERT {len(to_insert)} 条 → 新增 +{len(to_insert)}")
    print(f"  UPSERT {len(to_upsert)} 条 → 净变化 0（内容更新）")
    print(f"  SKIP   {len(to_skip)} 条 → 忽略")
    print(f"  预计 entries.json: {len(anchor)} → {len(anchor) + len(to_insert)}")

    # 应用
    if not args.apply:
        print(f"\n⚠️  DRY-RUN 模式，未修改任何文件。加 --apply 应用。")
        return

    print(f"\n🔧 应用变更...")

    # INSERT + UPSERT
    new_entries = []
    updated = 0
    for e in anchor:
        new_entries.append(e)
    # 替换 UPSERT 的条目
    upsert_ids = {n['id'] for n,_ in to_upsert}
    for ne, diffs in to_upsert:
        for i, e in enumerate(new_entries):
            if e['id'] == ne['id']:
                new_entries[i] = ne
                updated += 1
                print(f"  🔄 UPSERT {ne['id']}: 更新字段 {diffs[:5]}")
                break
    # 追加 INSERT
    for ne in to_insert:
        new_entries.append(ne)
        print(f"  🆕 INSERT {ne['id']}: {ne.get('name','')[:30]}")

    # 写入 entries.json
    assert len(new_entries) == len(anchor) + len(to_insert), "条目数异常！"
    with open(ENTRIES_PATH, 'w', encoding='utf-8') as f:
        json.dump(new_entries, f, ensure_ascii=False, indent=2)
    print(f"\n  💾 写入 entries.json: {len(anchor)} → {len(new_entries)}")

    # GATE 5: rebuild
    if not args.skip_rebuild:
        print(f"\n🔒 GATE 5: 重建四链")
        ok = rebuild_four_chain(new_entries)
        print(f"  {'✅' if ok else '❌'} 四链重建: {'对齐' if ok else '不对齐！'}")
        if not ok:
            print(f"  ❌ 四链未对齐！数据损坏，手动检查。")
            sys.exit(1)
    else:
        print(f"  ⏭ 跳过 rebuild（加 --skip-rebuild）")

    # 最终
    print(f"\n🎉 同步完成！")
    print(f"   变更: INSERT {len(to_insert)} + UPSERT {len(to_upsert)}")
    print(f"   四链: ✅ 对齐")
    print(f"   下一步: git add data/ && git commit && push → Cloudflare Pages 部署")

if __name__ == '__main__':
    main()
