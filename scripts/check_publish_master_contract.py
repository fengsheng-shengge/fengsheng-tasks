#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""发布库 ↔ 主库 只读一致性闸门。

比对 `知识底座生产/entries_5000.json`（发布库/交接区权威副本）与 `data/entries.json`（主库），
按 id + 字段级 SHA-256 全量比；有漂移即失败，并给出条数、按域分布、按字段分布。

只读：本脚本不写任何文件。发布库可能触发对外发布，漂移必须由生哥单独点头后再同步。
"""
import hashlib
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
PUBLISH = ROOT / "知识底座生产/entries_5000.json"
ENTRIES = ROOT / "data/entries.json"

MISSING = object()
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


def digest(entry):
    return hashlib.sha256(canon(entry).encode("utf-8")).hexdigest()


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

    by_domain = {}
    by_field = {}
    drifted = []
    for eid in sorted(set(publish) & set(master)):
        if digest(publish[eid]) == digest(master[eid]):
            continue
        drifted.append(eid)
        domain = master[eid].get("domain") or publish[eid].get("domain") or "(无域)"
        by_domain[domain] = by_domain.get(domain, 0) + 1
        for key in set(publish[eid]) | set(master[eid]):
            if canon(master[eid].get(key, MISSING)) != canon(publish[eid].get(key, MISSING)):
                by_field[key] = by_field.get(key, 0) + 1

    if only_publish or only_master or drifted:
        fail(
            f"发布库与主库不一致：仅发布库 {len(only_publish)} 条 / 仅主库 {len(only_master)} 条 / "
            f"字段漂移 {len(drifted)} 条（按域 {top(by_domain)}；按字段 {top(by_field)}）"
        )

    return report(
        len(publish), len(master), only_publish, only_master, drifted, by_domain, by_field
    )

def top(counter, limit=10):
    items = sorted(counter.items(), key=lambda kv: (-kv[1], str(kv[0])))
    return ", ".join(f"{k}={v}" for k, v in items[:limit])


def report(
    publish_count=None,
    master_count=None,
    only_publish=None,
    only_master=None,
    drifted=None,
    by_domain=None,
    by_field=None,
):
    if publish_count is not None:
        print(f"发布库: 知识底座生产/entries_5000.json = {publish_count} 条")
        print(f"主库:   data/entries.json = {master_count} 条")
        print(f"id 集:  仅发布库 {len(only_publish)} 条，仅主库 {len(only_master)} 条")
        if only_publish:
            print(f"  仅发布库（主库缺失）: {', '.join(map(str, only_publish[:10]))}")
        if only_master:
            print(f"  仅主库（发布库缺失）: {', '.join(map(str, only_master[:10]))}")
        print(f"字段漂移: {len(drifted)} 条")
        if by_domain:
            print(f"  按域: {top(by_domain)}")
        if by_field:
            print(f"  按字段: {top(by_field)}")
    if errors:
        print("\n❌ 发布库 ↔ 主库 一致性校验失败：")
        for e in errors:
            print(f"  - {e}")
        print("\n只做比对，不改发布库。同步需生哥单独确认。")
        return 1
    print("✅ 发布库 ↔ 主库 一致（0 漂移）")
    return 0


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--root":
        set_root(sys.argv[2])
    sys.exit(main())
