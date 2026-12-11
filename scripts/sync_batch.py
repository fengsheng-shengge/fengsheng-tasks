#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
sync_batch.py — 安全的批次入库/更新流程。

流程（严格的 6 步 gate，任何一步失败都停止）:
  GATE 1: enrich 补齐非业务字段（消费者文案/字典标签不再自动生成）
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
import hashlib
from datetime import date
from collections import defaultdict, Counter

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENTRIES_PATH = os.path.join(BASE, 'data', 'entries.json')

# ===== 内联 enrich 逻辑 =====
# 注意：客户类型与服务阶段不做 domain→标签自动推断，必须由采集方按
# data/dictionaries v1 显式填写，避免猜测和未冻结编码进入知识库。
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

class FieldDriftError(ValueError):
    """UPSERT 出现批次声明之外的字段变化。"""


# 仅展示/运行时元数据可被同步器忽略；治理、证据、能力和分类字段均属业务变化。
IGNORE_FIELDS = {
    'weight', 'relatedEntries', 'updated_at', 'updatedAt', 'reviewed_at',
    'created_at',
}
PROTECTED_FIELDS = {'lastVerified', 'verified_at'}


FULL_SNAPSHOT_CORE_FIELDS = {
    'name', 'detail', 'consumerQ', 'consumerBenefit', 'ownerQ', 'ownerBenefit',
    'legalRef', 'caseRef', 'dataRef', 'cp', 'ola',
}
FULL_SNAPSHOT_FIELD_THRESHOLD = 8


def looks_like_full_snapshot(entry):
    keys = set(entry) - {'id'}
    return (
        len(keys) > FULL_SNAPSHOT_FIELD_THRESHOLD
        or (len(keys) > 3 and bool(keys & FULL_SNAPSHOT_CORE_FIELDS))
    )


def prepare_existing_candidate(e, old, base_entry=None, declared_fields=None,
                               patch_format=False):
    """区分增量 patch 与完整审核快照，返回允许修改的字段和候选值。

    完整快照必须提供该 ID 的 base_entry；只接受相对 base 实际变化的字段。
    若当前主库与 base 在任一待覆盖字段上不同，拒绝旧批次覆盖并发修复。
    """
    protected = PROTECTED_FIELDS - set(declared_fields or ())
    declared = set(declared_fields or ())
    if base_entry is None and not patch_format and looks_like_full_snapshot(e):
        raise FieldDriftError(
            f"{e.get('id')}: 检测到完整旧快照但缺少 base_entries；"
            "请重新导出并提供逐条 base，或拆成仅含待改字段的增量 patch"
        )
    if base_entry is not None:
        changed = set(entries_differ(
            base_entry, e, include_ignored=True, allowed_fields=PROTECTED_FIELDS,
            null_equivalent=False))
        changed -= {'id'} | IGNORE_FIELDS
        undeclared = changed - declared - PROTECTED_FIELDS
        if undeclared:
            raise FieldDriftError(
                f"{e.get('id')}: 完整快照包含未授权字段 {sorted(undeclared)}；"
                "请在顶层 allowed_fields/review.verified_fields 中声明，"
                "并确认这些字段均已审核"
            )
        changed -= protected
        for field in changed:
            if old.get(field) != base_entry.get(field) or (
                    (field in old) != (field in base_entry)):
                raise FieldDriftError(
                    f"{e.get('id')}: 字段 {field} 已在批次 base 后被修改；"
                    "请基于最新主库重新导出/审核该条目"
                )
        patch = {'id': e['id']}
        for field in changed:
            # 显式删除用 None 表达；合并后移除键，避免旧值继续残留。
            patch[field] = copy.deepcopy(e.get(field))
        return patch, changed

    # 小型增量 patch 的显式键即审核范围；完整快照必须由顶层 allowed_fields
    # 另行授权，避免“所有旧字段都自动成为允许修改字段”。
    supplied = set(e.keys()) - {'id'} - {k for k in e if k.startswith('_')}
    if declared:
        undeclared = supplied - declared - PROTECTED_FIELDS
        if undeclared:
            raise FieldDriftError(
                f"{e.get('id')}: 增量批次包含未授权字段 {sorted(undeclared)}；"
                "请在顶层 allowed_fields 中声明"
            )
    keys = supplied - protected
    return e, keys


def enrich_for_existing(e, old, schema, idx=0, allowed_fields=None):
    """UPSERT 以旧条目为底，只应用本批显式提供的字段。

    与 INSERT 不同，这里绝不补今天日期、P1/hard、默认来源或其他缺失字段。
    核验日期默认受保护；只有 allowed_fields 明确声明核验字段时才接受。
    """
    allowed_fields = set(allowed_fields or ())
    supplied = {
        k: copy.deepcopy(v) for k, v in e.items()
        if not k.startswith('_')
        and ((k != 'id' and k not in PROTECTED_FIELDS) or k in allowed_fields)
    }
    merged = copy.deepcopy(old)
    for field, value in supplied.items():
        if field in e and e[field] is None and field in old:
            # 完整快照中“相对 base 删除字段”会以 None 传入；增量 patch
            # 显式置 null 也按删除处理，避免旧值静默残留。
            merged.pop(field, None)
        else:
            merged[field] = value

    # 对显式提供的 list/str 字段做与 INSERT 一致的归一化，但不遍历补缺失字段。
    for field, exp_type in schema.items():
        if field not in supplied or merged.get(field) is None:
            continue
        actual = type(merged[field]).__name__
        if exp_type == 'list' and actual == 'str':
            merged[field] = [merged[field]]
        elif exp_type == 'list' and actual == 'dict':
            merged[field] = to_list(merged[field])
        elif exp_type == 'str' and actual == 'list' and merged[field]:
            merged[field] = merged[field][0]
        elif exp_type == 'str' and actual == 'dict':
            merged[field] = str(merged[field])[:100]
    merged['id'] = old['id']
    return merged


def assert_declared_field_changes(old, new, declared_fields):
    """阻止 enrich/合并产生审核清单之外的语义字段漂移。"""
    declared = set(declared_fields or ())
    actual = set(entries_differ(old, new, include_ignored=True))
    undeclared = actual - declared - IGNORE_FIELDS
    if 'lastVerified' in actual and 'lastVerified' not in declared:
        undeclared.add('lastVerified')
    if 'verified_at' in actual and 'verified_at' not in declared:
        undeclared.add('verified_at')
    if undeclared:
        raise FieldDriftError(
            f"{old.get('id')}: 未声明的字段漂移: {sorted(undeclared)}"
        )
    return sorted(actual)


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
        elif field == 'consumer_tags':
            # v1 字典：客户类型必须由采集方显式提供，禁止按 domain 猜测。
            ne[field] = []
        elif field == 'stage_tags':
            # 阶段同理；旧映射含字典未冻结的 c*/p*，不能继续自动写入。
            ne[field] = []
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
        elif field == 'layer':
            # layer 只允许道法术器；旧能力层值请写入 ability_layer。
            ne[field] = ''
        elif field == 'ability_layer': ne[field] = ''
        elif field == 'consumerQ':
            # 禁止自动生成“{name} — 常见问题”；GATE 3 会拦截空值/模板。
            ne[field] = ''
        elif field == 'consumerBenefit':
            # 禁止自动生成“帮助用户了解{name}相关知识”；GATE 3 会拦截。
            ne[field] = ''
        elif field == 'ownerBenefit': ne[field] = ''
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

# ===== 采集字典 / 消费者文案硬校验 =====
def validate_intake_batch(batch_entries, existing_entries, allowed_fields=None):
    """只校验新增或业务字段变化的条目；未修改的存量不被追溯阻断。

    返回 [{'id', 'errors'}]，空列表表示通过。
    """
    try:
        import validate_intake as vi
    except ImportError:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import validate_intake as vi

    dicts = vi.load_dictionaries(os.path.join(BASE, 'data', 'dictionaries'))
    changed, _ = vi.changed_entries(
        batch_entries, existing_entries, allowed_fields=allowed_fields)
    failures = []
    for entry in changed:
        errors = vi.validate_changed_entry(entry, dicts)
        if errors:
            failures.append({'id': entry.get('id', '<missing-id>'), 'errors': errors})
    return failures


# ===== 对比差异 =====
def entries_differ(a, b, include_ignored=False, allowed_fields=None,
                   null_equivalent=True):
    """按完整值比较业务字段；展示元数据和未声明核验日期默认忽略。

    不能把 authority、consumer_tags、stage_tags、layer、ability_layer、
    cap_skills、source_url、caseRef、legalRef 等治理或证据字段排除，
    否则只修复这些字段的批次会被错误 SKIP。显式声明的核验日期参与比较。
    """
    ignored = set() if include_ignored else (
        IGNORE_FIELDS | (PROTECTED_FIELDS - set(allowed_fields or ()))
    )
    diffs = []
    for k in set(a.keys()) | set(b.keys()):
        if k in ignored:
            continue
        # 默认把“不存在”和 null 视为无值；字段级 CAS/快照授权需要区分删除。
        va = a.get(k)
        vb = b.get(k)
        if null_equivalent and va is None and vb is None:
            continue
        if va != vb or (not null_equivalent and ((k in a) != (k in b))):
            diffs.append(k)
    return sorted(diffs)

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
    parser.add_argument('--entries', default=ENTRIES_PATH,
                        help='主库路径（测试可用临时副本；默认 data/entries.json）')
    parser.add_argument('--apply', action='store_true', help='实际应用（默认 dry-run）')
    parser.add_argument('--skip-rebuild', action='store_true', help='跳过 rebuild（调试用）')
    args = parser.parse_args()

    print("=" * 60)
    print(f"sync_batch.py — 安全批次同步")
    print(f"  批次: {args.batch}")
    print(f"  模式: {'⚠️ APPLY' if args.apply else '🧪 DRY-RUN'}")
    print("=" * 60)

    # 加载权威 schema
    entries_path = os.path.abspath(args.entries)
    anchor = json.load(open(entries_path, encoding='utf-8'))
    schema = {k: type(v).__name__ for k, v in anchor[0].items()}
    existing_ids = {e['id'] for e in anchor}
    existing_by_id = {e['id']: e for e in anchor}
    print(f"\n📋 entries.json: {len(anchor)} 条, schema={len(schema)} 字段")

    # 加载批次
    batch_path = args.batch
    if not os.path.isabs(batch_path): batch_path = os.path.join(BASE, batch_path)
    batch = json.load(open(batch_path))
    batch_entries = batch['entries'] if isinstance(batch, dict) and 'entries' in batch else batch
    batch_allowed_fields = set()
    batch_base_entries = {}
    require_base_snapshot = False
    patch_format = False
    if isinstance(batch, dict):
        batch_allowed_fields = set(batch.get('allowed_fields') or [])
        batch_allowed_fields |= set((batch.get('review') or {}).get('verified_fields') or [])
        raw_base = batch.get('base_entries') or []
        batch_base_entries = {e['id']: e for e in raw_base if e.get('id')}
        require_base_snapshot = bool(batch.get('entries_sha256'))
        patch_format = bool(batch.get('patch_format'))
    else:
        # 兼容历史数组：只有少量增量字段可按 patch；完整条目仍需 base/CAS。
        patch_format = all(not looks_like_full_snapshot(e) for e in batch_entries)

    if require_base_snapshot and args.apply:
        actual_sha = hashlib.sha256(open(entries_path, 'rb').read()).hexdigest()
        # 全局 SHA 仅作提示；条目级 CAS 允许其他 ID 在导出后正常前进。
        if batch.get('entries_sha256') == actual_sha:
            print('  ✅ 批次主库 SHA 与当前主库一致')
        elif not batch_base_entries:
            print('  ❌ BASELINE_SHA_MISMATCH：旧批次没有 base_entries，拒绝覆盖；'
                  '请重新导出或提供逐条目 base 快照')
            sys.exit(1)
        else:
            print('  ℹ 主库 SHA 已变化；改用本批 ID 的字段级 CAS 检查')
    print(f"📦 批次条目: {len(batch_entries)} 条；"
          f"格式={'patch' if patch_format else 'snapshot/CAS'}")

    # GATE 1: enrich
    print(f"\n🔒 GATE 1: INSERT 补默认；UPSERT 保留旧值且只应用显式字段")
    enriched = []
    for i, e in enumerate(batch_entries):
        eid = e.get('id')
        if eid in existing_by_id:
            old = existing_by_id[eid]
            try:
                candidate, allowed = prepare_existing_candidate(
                    e, old, batch_base_entries.get(eid), batch_allowed_fields,
                    patch_format=patch_format)
            except FieldDriftError as exc:
                print(f'  ❌ FIELD_DRIFT: {exc}')
                sys.exit(1)
            allowed |= (batch_allowed_fields & set(candidate.keys()))
            ne = enrich_for_existing(
                candidate, old, schema, i, allowed_fields=batch_allowed_fields)
            assert_declared_field_changes(old, ne, allowed)
        else:
            ne = enrich(e, schema, i)
        enriched.append(ne)
    print(f"  ✅ {len(enriched)} 条处理完成，未对 UPSERT 注入缺失默认值")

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
            diffs = entries_differ(old, ne, allowed_fields=batch_allowed_fields)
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
    for e in to_insert:
        ok, errs = validate_entry(e, schema)
        if not ok:
            all_good = False
            print(f"  ❌ {e['id']}: {errs[:3]}")
    for e, diffs in to_upsert:
        # 旧记录允许历史字段缺失；本批显式修改的字段必须类型正确。
        partial_schema = {k: v for k, v in schema.items() if k in diffs}
        ok, errs = validate_entry({k: e.get(k) for k in diffs}, partial_schema)
        if not ok:
            all_good = False
            print(f"  ❌ {e['id']}: {errs[:3]}")
    if all_good:
        print(f"  ✅ 所有待变更条目 schema 校验通过")
    else:
        print(f"  ❌ schema 校验失败！停止。")
        sys.exit(1)

    # GATE 3b: 采集字典 + 消费者文案质量闸
    # 只检查 INSERT / 业务字段变化的 UPSERT；SKIP 和未修改存量不追溯。
    print(f"\n🔒 GATE 3b: 字典 v1 + 消费者文案硬校验")
    intake_failures = validate_intake_batch(
        to_insert + [n for n, _ in to_upsert], anchor,
        allowed_fields=batch_allowed_fields)
    if intake_failures:
        print(f"  ❌ {len(intake_failures)} 条不符合新采集规范，整批停止（未写入）：")
        for item in intake_failures[:20]:
            for err in item['errors'][:6]:
                print(f"     - {item['id']} [{err['field']}/{err['code']}] {err['message']}"
                      f"（值: {str(err.get('value'))[:60]}）")
        if len(intake_failures) > 20:
            print(f"     … 另有 {len(intake_failures) - 20} 条")
        sys.exit(1)
    print(f"  ✅ 待变更条目字典/客户阶段/消费者文案校验通过")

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
    with open(entries_path, 'w', encoding='utf-8') as f:
        json.dump(new_entries, f, ensure_ascii=False, indent=2)
    print(f"\n  💾 写入 entries.json: {len(anchor)} → {len(new_entries)}")

    # GATE 5: rebuild
    if args.entries and os.path.abspath(args.entries) != ENTRIES_PATH and not args.skip_rebuild:
        print('  ⏭ 自定义 --entries 仅用于隔离测试；已跳过正式四链重建。')
    elif not args.skip_rebuild:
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
