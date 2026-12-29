#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""发布库 ↔ 主库 只读一致性闸门。

比对 `知识底座生产/entries_5000.json`（发布库/交接区副本）与 `data/entries.json`（主库），
按 id + 字段级全量比，并把差异分成两类：

FAIL（拦合并，exit 1）——真正的"发布库是对的、主库不知道"：
  1. 发布库有、主库没有的 id（发布库可能已对外，主库缺失等于凭空条目）；
  2. 同 id 字段真冲突：两侧都有实值，且互不为可归约变体（见 WARN 第 3、4 条）。

WARN（不拦合并，exit 0）——主库领先 / 待补 / 可归约修订：
  1. 仅主库有的 id（主库新增未回写发布库，如 T8 批量）；
  2. 一侧缺字段或为空（主库后补字段，发布库未跟进）；
  3. 任一侧带待补/占位/脱敏标记（如 pending_cap=待补能力映射、示例人物）；
  4. 可归约变体：一侧是另一侧的子串（裁剪/追加），或去掉重复相邻片段后相等
     （如「实操启示：实操启示：」这类重复前缀）。

只读：本脚本不写任何文件。发布库可能触发对外发布，回写必须由生哥单独点头。
"""
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
PUBLISH = ROOT / "知识底座生产/entries_5000.json"
ENTRIES = ROOT / "data/entries.json"

MISSING = object()
EMPTY = (None, "", [], {})
# 待补/占位/脱敏标记：出现即视为"还没写实"，不算终态值
PLACEHOLDER_RE = re.compile(r"待补|占位|示例人物|TODO|TBD|PLACEHOLDER", re.I)
# 重复相邻片段，如 "实操启示：实操启示：" → "实操启示："
DUP_SEGMENT_RE = re.compile(r"([^\s。！？；\n]{1,12}：)\1+")

errors = []


def set_root(root):
    global ROOT, PUBLISH, ENTRIES
    ROOT = pathlib.Path(root).resolve()
    PUBLISH = ROOT / "知识底座生产/entries_5000.json"
    ENTRIES = ROOT / "data/entries.json"


def canon(value):
    if value is MISSING:
        return "<missing>"
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def fail(msg):
    errors.append(msg)


def index(rows, where):
    """id -> entry；同时拦住重复 id（dict 化会掩盖漂移）。"""
    if not isinstance(rows, list):
        fail(f"{where} 顶层必须是数组")
        return {}
    out = {}
    dup = []
    for row in rows:
        if not isinstance(row, dict) or not row.get("id"):
            fail(f"{where} 存在非对象或缺 id 的条目")
            continue
        if row["id"] in out:
            dup.append(row["id"])
        out[row["id"]] = row
    if dup:
        fail(f"{where} 存在重复 id {len(dup)} 个: {', '.join(map(str, dup[:10]))}")
    return out


def is_empty(value):
    return value is MISSING or value in EMPTY


def reducible(a, b):
    """一侧是另一侧的可归约变体（同一份内容的不同修订），不算冲突。

    只对较长的正文生效：太短的值（编号、枚举、个位数）一旦互相包含多半是真冲突，
    不能被"包含关系"掩盖。
    """
    shorter = a if len(a) <= len(b) else b
    if len(shorter) < 6:
        return False
    if a in b or b in a:
        return True
    return DUP_SEGMENT_RE.sub(r"\1", a) == DUP_SEGMENT_RE.sub(r"\1", b)


def compare_field(pub, mst):
    """同 id 单字段差异归类：返回 (kind, label)。kind ∈ {warn, conflict}。"""
    if is_empty(mst):
        return "warn", "发布库领先（主库缺该字段）"
    if is_empty(pub):
        return "warn", "主库领先（发布库缺该字段）"
    sp, sm = canon(pub), canon(mst)
    if PLACEHOLDER_RE.search(sp) or PLACEHOLDER_RE.search(sm):
        return "warn", "待补/脱敏占位"
    if isinstance(pub, str) and isinstance(mst, str) and reducible(pub, mst):
        return "warn", "可归约变体（裁剪/追加/重复片段）"
    return "conflict", "终态值冲突"


def top(counter, limit=10):
    items = sorted(counter.items(), key=lambda kv: (-kv[1], str(kv[0])))
    return ", ".join(f"{k}={v}" for k, v in items[:limit])


def main():
    errors.clear()
    for path in (PUBLISH, ENTRIES):
        if not path.exists():
            fail(f"缺少文件: {path.relative_to(ROOT)}")
    if errors:
        return report()

    try:
        publish_rows = json.loads(PUBLISH.read_text(encoding="utf-8"))
        main_rows = json.loads(ENTRIES.read_text(encoding="utf-8"))
    except Exception as e:
        fail(f"JSON 解析失败: {e}")
        return report()

    publish = index(publish_rows, "发布库")
    master = index(main_rows, "主库")
    if errors:
        return report(len(publish), len(master))

    only_publish = sorted(set(publish) - set(master))
    only_master = sorted(set(master) - set(publish))

    # 同 id 字段级比对：conflicts 拦合并，warnings 只提示
    conflicts = []
    warnings = []
    warn_by_domain = {}
    warn_by_field = {}
    warn_by_kind = {}
    conflict_by_domain = {}
    conflict_by_field = {}
    for eid in sorted(set(publish) & set(master)):
        pub, mst = publish[eid], master[eid]
        if pub == mst:
            continue
        domain = mst.get("domain") or pub.get("domain") or "(无域)"
        for key in sorted(set(pub) | set(mst)):
            pv, mv = pub.get(key, MISSING), mst.get(key, MISSING)
            if pv is MISSING and mv is MISSING:
                continue
            if canon(pv) == canon(mv):
                continue
            kind, label = compare_field(
                MISSING if pv is MISSING else pv, MISSING if mv is MISSING else mv
            )
            if kind == "conflict":
                conflicts.append((eid, key, domain, canon(pv), canon(mv)))
                conflict_by_domain[domain] = conflict_by_domain.get(domain, 0) + 1
                conflict_by_field[key] = conflict_by_field.get(key, 0) + 1
            else:
                warnings.append((label, eid, key, domain))
                warn_by_domain[domain] = warn_by_domain.get(domain, 0) + 1
                warn_by_field[key] = warn_by_field.get(key, 0) + 1
                warn_by_kind[label] = warn_by_kind.get(label, 0) + 1

    # 发布库有、主库没有：真 FAIL
    if only_publish:
        fail(f"发布库有 {len(only_publish)} 条主库缺失的条目：{', '.join(map(str, only_publish[:10]))}")
    if conflicts:
        fail(
            f"同 id 终态值冲突 {len(conflicts)} 处（按域 {top(conflict_by_domain)}；"
            f"按字段 {top(conflict_by_field)}）"
        )

    return report(
        len(publish),
        len(master),
        only_publish,
        only_master,
        conflicts,
        warnings,
        warn_by_domain,
        warn_by_field,
        warn_by_kind,
        conflict_by_domain,
        conflict_by_field,
    )


def report(
    publish_count=None,
    master_count=None,
    only_publish=None,
    only_master=None,
    conflicts=None,
    warnings=None,
    warn_by_domain=None,
    warn_by_field=None,
    warn_by_kind=None,
    conflict_by_domain=None,
    conflict_by_field=None,
):
    conflicts = conflicts or []
    warnings = warnings or []
    only_publish = only_publish or []
    only_master = only_master or []
    if publish_count is not None:
        print(f"发布库: 知识底座生产/entries_5000.json = {publish_count} 条")
        print(f"主库:   data/entries.json = {master_count} 条")
        print(f"id 集:  仅发布库 {len(only_publish)} 条，仅主库 {len(only_master)} 条")

        print(f"\nFAIL（拦合并）: 仅发布库 {len(only_publish)} 条 / 终态值冲突 {len(conflicts)} 处")
        if only_publish:
            print(f"  发布库有、主库没有: {', '.join(map(str, only_publish[:10]))}")
        if conflicts:
            print(f"  按域: {top(conflict_by_domain)}")
            print(f"  按字段: {top(conflict_by_field)}")
            for cid, key, domain, pv, mv in conflicts[:10]:
                print(f"  - {cid} [{domain}] {key}: 发布库={pv[:120]} / 主库={mv[:120]}")

        print(f"\nWARN（主库领先/待补/可归约，不拦合并）: {len(warnings)} 处")
        if only_master:
            print(f"  仅主库条目（发布库未跟进）: {len(only_master)} 条")
            print(f"    样例: {', '.join(map(str, only_master[:10]))}")
        if warn_by_domain:
            print(f"  按域: {top(warn_by_domain)}")
            print(f"  按字段: {top(warn_by_field)}")
            print(f"  按类型: {top(warn_by_kind)}")

    if errors:
        print("\n❌ 发布库 ↔ 主库 一致性校验失败：")
        for e in errors:
            print(f"  - {e}")
        print("\n只做比对，不改发布库。同步需生哥单独确认。")
        return 1
    if warnings or only_master:
        print("\n⚠️  发布库落后主库，但无真冲突（不拦合并）。回写发布库需生哥单独确认。")
    else:
        print("\n✅ 发布库 ↔ 主库 一致（0 漂移）")
    return 0


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--root":
        set_root(sys.argv[2])
    sys.exit(main())
