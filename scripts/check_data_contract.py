#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""数据契约校验：manifest / entries / 域分片 / Worker 读取逻辑必须一致。部署前 gate。"""
import hashlib
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
MANIFEST = ROOT / "data/domains/_manifest.json"
ENTRIES = ROOT / "data/entries.json"
WORKER = ROOT / "_worker.js"
ALIAS = ROOT / "data/alias/customer_type.v0.9.json"

MISSING = object()
errors = []


def canon(value):
    """稳定序列化，用于字段级内容比对；缺失字段用独立标记表示。"""
    if value is MISSING:
        return "<missing>"
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def digest(entry):
    return hashlib.sha256(canon(entry).encode("utf-8")).hexdigest()


def fail(msg):
    errors.append(msg)


def load_alias():
    """读取同义对表；缺失视为未启用，损坏直接判失败（部署前闸门）。"""
    if not ALIAS.exists():
        return {"active": False, "members": {}, "groups": []}
    try:
        raw = json.loads(ALIAS.read_text(encoding="utf-8"))
    except Exception as e:
        fail(f"alias 表解析失败: {ALIAS.relative_to(ROOT)}: {e}")
        return {"active": False, "members": {}, "groups": []}

    if not isinstance(raw, dict):
        fail("alias 表顶层必须是对象")
        return {"active": False, "members": {}, "groups": []}

    members_map = {}
    groups = []
    for group in raw.get("groups") or []:
        if not isinstance(group, dict):
            fail(f"alias 组必须是对象: {group!r}")
            continue
        gid = group.get("id")
        members = [m for m in (group.get("members") or []) if isinstance(m, str) and m]
        if len(set(members)) < 2:
            fail(f"alias 组 members 至少需要 2 个不同值: {gid!r}")
            continue
        canonical = group.get("canonical")
        if canonical not in members:
            fail(f"alias 组 canonical 必须是 members 之一: {gid!r}")
            continue
        if {"owner", "landlord"} <= set(members):
            fail(f"alias 组不得合并 owner 与 landlord（产权人 vs 出租人）: {gid!r}")
            continue
        for m in members:
            prev = members_map.get(m)
            if prev is not None and prev != canonical:
                fail(f"alias 成员 {m} 同时收敛到 {prev} 与 {canonical}")
            members_map[m] = canonical
        groups.append({"id": gid, "canonical": canonical, "members": set(members)})

    active = raw.get("dual_write") is True and bool(members_map)
    return {"active": active, "members": members_map, "groups": groups}


def alias_values(value, alias):
    """把同义组内的值归一到收敛目标后比较，顺序/重复不影响结果。"""
    vals = value if isinstance(value, list) else ([] if value is None else [value])
    return sorted({alias["members"].get(v, v) for v in vals}, key=str)


def alias_tags(value, alias):
    """只归一 tags.clientType，其余标签字段仍按原值严格比较。"""
    if alias["active"] and isinstance(value, dict):
        normalized = dict(value)
        if "clientType" in normalized:
            normalized["clientType"] = alias_values(normalized["clientType"], alias)
        return canon(normalized)
    return canon(value)


def domain_names(m):
    d = m.get("domains")
    if isinstance(d, list):
        out = []
        for x in d:
            if isinstance(x, str):
                out.append(x)
            elif isinstance(x, dict) and x.get("domain"):
                out.append(x["domain"])
        return out
    return list((m.get("files") or m.get("counts") or {}).keys())


def main():
    for p in (MANIFEST, ENTRIES, WORKER):
        if not p.exists():
            fail(f"缺少文件: {p.relative_to(ROOT)}")
    if errors:
        return report()

    try:
        manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
        entries = json.loads(ENTRIES.read_text(encoding="utf-8"))
    except Exception as e:
        fail(f"JSON 解析失败: {e}")
        return report()

    if not isinstance(entries, list):
        fail("data/entries.json 顶层必须是数组")
        return report()

    total = manifest.get("total")
    if not isinstance(total, int) or total <= 0:
        fail(f"manifest.total 非法: {total!r}")
        return report()

    names = domain_names(manifest)
    if not names:
        fail("manifest 解析不出任何域名")
    counts = manifest.get("counts") or {}
    files = manifest.get("files") or {}

    if isinstance(manifest.get("domains"), int) and not files:
        fail("v2.0 manifest 的 domains 是数量，但缺少 files 映射")

    if counts:
        count_sum = sum(int(v) for v in counts.values())
        if count_sum != total:
            fail(f"manifest.counts 合计 {count_sum} != total {total}")

    shard_total = 0
    shard_ids = set()
    shard_by_id = {}
    shard_source = {}
    for name in names:
        filename = files.get(name) or f"{name}.json"
        path = ROOT / "data/domains" / filename
        if not path.exists():
            fail(f"域分片缺失: {name} -> {filename}")
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception as e:
            fail(f"域分片解析失败: {filename}: {e}")
            continue
        if not isinstance(data, list):
            fail(f"域分片顶层不是数组: {filename}")
            continue
        shard_total += len(data)
        if counts and int(counts.get(name, -1)) != len(data):
            fail(f"域计数不一致: {name} manifest={counts.get(name)} 分片={len(data)}")
        ids = [e.get("id") for e in data if isinstance(e, dict)]
        if len(ids) != len(data):
            fail(f"域分片存在非对象条目: {filename}")
        if any(not i for i in ids):
            fail(f"域分片存在空 id: {filename}")
        if len(ids) != len(set(ids)):
            fail(f"域分片存在重复 id: {filename}")
        for e in data:
            if isinstance(e, dict) and e.get("id"):
                shard_by_id[e["id"]] = e
                shard_source[e["id"]] = filename
        shard_ids.update(i for i in ids if i)

    if shard_total != total:
        fail(f"分片条目合计 {shard_total} != manifest.total {total}")

    entry_ids = {e.get("id") for e in entries if isinstance(e, dict) and e.get("id")}
    if len(entries) != total:
        fail(f"entries 条数 {len(entries)} != manifest.total {total}")
    if entry_ids != shard_ids:
        fail(
            "entries 与域分片 id 集不一致: "
            f"仅 entries {len(entry_ids - shard_ids)} 条，仅分片 {len(shard_ids - entry_ids)} 条"
        )

    alias = load_alias()
    alias_equivalent = 0
    main_by_id = {e["id"]: e for e in entries if isinstance(e, dict) and e.get("id")}
    mismatches = []
    for eid in sorted(main_by_id.keys() & shard_by_id.keys()):
        a, b = main_by_id[eid], shard_by_id[eid]
        if digest(a) == digest(b):
            continue
        fields = [
            key
            for key in sorted(set(a) | set(b))
            if canon(a.get(key, MISSING)) != canon(b.get(key, MISSING))
        ]
        if alias["active"] and fields:
            real_fields = []
            for key in fields:
                av, bv = a.get(key), b.get(key)
                if key == "consumer_tags" and isinstance(av, list) and isinstance(bv, list):
                    if alias_values(av, alias) == alias_values(bv, alias):
                        continue
                elif key == "tags" and isinstance(av, dict) and isinstance(bv, dict):
                    if alias_tags(av, alias) == alias_tags(bv, alias):
                        continue
                real_fields.append(key)
            if not real_fields:
                # 仅同义对差异（如 tenant vs renter），双写期视为一致。
                alias_equivalent += 1
                continue
            fields = real_fields
        mismatches.append((eid, shard_source.get(eid, "?"), fields, a, b))

    if mismatches:
        fail(f"entries 与域分片字段内容不一致: {len(mismatches)} 条")
        for eid, filename, fields, a, b in mismatches[:20]:
            detail = []
            for key in fields[:3]:
                detail.append(
                    f"{key} 主库={canon(a.get(key, MISSING))[:80]} "
                    f"分片={canon(b.get(key, MISSING))[:80]}"
                )
            fail(
                f"  id={eid} 分片={filename} "
                f"字段={','.join(fields) or '(序列化差异)'} | " + " | ".join(detail)
            )
        if len(mismatches) > 20:
            fail(f"  ... 另有 {len(mismatches) - 20} 条未显示")

    src = WORKER.read_text(encoding="utf-8")
    helper = re.search(r"function manifestDomainNames\(manifest\) \{.*?\n\}\n", src, re.S)
    if not helper:
        fail("Worker 缺少 manifestDomainNames() 兼容函数")
    else:
        rest = src[: helper.start()] + src[helper.end():]
        for pat in (
            r"manifest\.domains\s*\|\|",
            r"manifest\.domains\.map",
            r"\.\.\.manifest\.domains",
            r"manifest\.domains\.length",
        ):
            if re.search(pat, rest):
                fail(f"Worker 仍在旧 schema 直接使用 manifest.domains: {pat}")
        body = helper.group(0)
        for token in ("Array.isArray(manifest.domains)", "manifest.files", "manifest.counts"):
            if token not in body:
                fail(f"Worker manifestDomainNames() 缺少兼容分支: {token}")

    return report(total, names, shard_total, len(entries), alias_equivalent)


def report(total=None, names=None, shard_total=None, entry_count=None, alias_equivalent=0):
    if total is not None:
        print(
            f"manifest: total={total} domains={len(names or [])} "
            f"shards={shard_total} entries={entry_count}"
        )
    if alias_equivalent:
        print(f"同义对等价差异: {alias_equivalent} 条（按 alias 表归一后一致，不判失败）")
    if errors:
        print("\n❌ 数据契约校验失败：")
        for e in errors:
            print(f"  - {e}")
        print("\n修复后再部署。")
        return 1
    print("✅ 数据契约校验通过")
    return 0


if __name__ == "__main__":
    sys.exit(main())
