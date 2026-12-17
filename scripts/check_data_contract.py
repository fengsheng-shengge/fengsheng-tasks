#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""数据契约校验：manifest / entries / 域分片 / v3 分片 / Worker 读取逻辑必须一致。部署前 gate。

覆盖的漂移类型：
- entries.json 与域分片 id 集不一致（只在一侧存在的 id，逐条列出）
- 同 id 字段级 SHA-256 不一致（逐字段给出两侧取值）
- entries.json 内部重复 id / 非对象条目（dict 化会掩盖漂移）
- data/domains 下未被 manifest.files 引用的游离分片（不参与比对也不会上线）
- 分片内 domain 字段与所属域不一致（Worker 按域取数会串域）
- 条数 / counts / total / Worker manifestDomainNames 兼容性
- data/v3/split/shards 与主库不一致（并集条数 / id 集 / 逐条字段级）
- data/v3/split 两个 manifest 的 count / size_bytes / md5 / source_md5 与实际文件不一致
  （2026-12 workspace 页面按 shards/*.json 取数，只改主库不重建分片会直接显示旧值）
"""
import collections
import hashlib
import json
import pathlib
import re
import sys

ROOT = MANIFEST = ENTRIES = WORKER = ALIAS = DOMAINS = None
SPLIT = SPLIT_SHARDS = SPLIT_MANIFEST = SPLIT_RUNTIME_MANIFEST = None

# 三层标签是「派生 + 人工分片补丁」的混合字段：rebuild_all.py 重建时以分片既有取值为准，
# 与 entries 取并集（见 scripts/rebuild_all.py 的 TAG_MERGE_FIELDS / merge_tags）。
# 因此这两层允许分片是主库的超集，但绝不允许丢失主库已有的取值。
SPLIT_TAG_FIELDS = ("module_tags", "stage_tags", "consumer_tags")


def set_root(root):
    """把校验目标切到指定仓库根；自测用临时目录，CI/本地用仓库根。"""
    global ROOT, MANIFEST, ENTRIES, WORKER, ALIAS, DOMAINS
    global SPLIT, SPLIT_SHARDS, SPLIT_MANIFEST, SPLIT_RUNTIME_MANIFEST
    ROOT = pathlib.Path(root).resolve()
    DOMAINS = ROOT / "data/domains"
    MANIFEST = DOMAINS / "_manifest.json"
    ENTRIES = ROOT / "data/entries.json"
    WORKER = ROOT / "_worker.js"
    ALIAS = ROOT / "data/alias/customer_type.v0.9.json"
    SPLIT = ROOT / "data/v3/split"
    SPLIT_SHARDS = SPLIT / "shards"
    SPLIT_MANIFEST = SPLIT / "manifest.json"
    SPLIT_RUNTIME_MANIFEST = SPLIT / "_manifest.json"


set_root(pathlib.Path(__file__).resolve().parent.parent)

MISSING = object()
errors = []

# 新域字典字段：迁移过渡期允许全库缺失；一旦某条目出现该字段，就必须合法。
SLUG_RE = re.compile(r"^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$")
OPTIONAL_FIELD_RULES = {
    "subScene": {"max_len": 128},
    "trade_class": {"max_len": 40, "slug": True},
    "trade_parent": {"max_len": 40, "slug": True},
    "domain_source": {"max_len": 64},
    "dispute_not_migrated": {"bool_or_str": True, "max_len": 500},
}


def validate_optional_fields(entry, where):
    """字段缺失不判失败；字段存在时校验类型/取值。"""
    eid = entry.get("id") or "?"
    for key, rule in OPTIONAL_FIELD_RULES.items():
        if key not in entry:
            continue
        value = entry[key]
        if value is None:
            fail(f"{where} id={eid} 字段 {key} 为 null（不允许空值占位）")
            continue
        if rule.get("bool_or_str"):
            if isinstance(value, bool):
                continue
            if not isinstance(value, str) or not value.strip():
                fail(f"{where} id={eid} 字段 {key} 必须是布尔值或非空原因字符串")
                continue
        else:
            if not isinstance(value, str) or not value.strip():
                fail(f"{where} id={eid} 字段 {key} 必须是非空字符串")
                continue
            if rule.get("slug") and not SLUG_RE.match(value):
                fail(f"{where} id={eid} 字段 {key} 必须是 snake_case 枚举值: {value!r}")
                continue
        if len(value) > rule["max_len"]:
            fail(f"{where} id={eid} 字段 {key} 超长（>{rule['max_len']}）")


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


def split_tag_values(value):
    """把标签字段归一成列表，用于「分片必须是主库超集」的比较。"""
    if value is MISSING or value is None:
        return []
    if isinstance(value, str):
        return [value]
    if isinstance(value, (list, tuple)):
        return list(value)
    return [value]


def entries_source_md5(entries):
    """与 rebuild_all.py 完全同口径的 entries 指纹，用于发现「主库改了分片没重建」。"""
    return hashlib.md5(
        json.dumps(entries, sort_keys=True, ensure_ascii=False).encode("utf-8")
    ).hexdigest()


def check_split_shards(entries, main_by_id):
    """data/v3/split 派生层：分片并集 / 逐条字段 / 两个 manifest 的派生键必须与主库、磁盘一致。

    workspace 页面直接 fetch /data/v3/split/shards/*.json（evidence 卡），
    所以这层漂移是用户可见的旧数据，不能只靠 entries 与 domains 的比对兜住。
    """
    summary = {"shards": 0, "entries": 0, "overlay": 0}
    for p in (SPLIT, SPLIT_SHARDS, SPLIT_MANIFEST, SPLIT_RUNTIME_MANIFEST):
        if not p.exists():
            fail(f"缺少文件: {p.relative_to(ROOT)}")
    if not SPLIT_SHARDS.is_dir():
        return summary

    disk = {}
    shard_by_id = {}
    shard_source = {}
    for path in sorted(SPLIT_SHARDS.glob("*.json")):
        name = path.stem
        raw = path.read_bytes()
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception as e:
            fail(f"v3 分片解析失败: {path.name}: {e}")
            continue
        if not isinstance(data, list):
            fail(f"v3 分片顶层不是数组: {path.name}")
            continue
        disk[name] = {
            "file": f"shards/{path.name}",
            "count": len(data),
            "size_bytes": len(raw),
            "md5": hashlib.md5(raw).hexdigest(),
        }
        for e in data:
            if not isinstance(e, dict) or not isinstance(e.get("id"), str) or not e["id"].strip():
                fail(f"v3 分片 {path.name} 存在非对象或缺 id 的条目")
                continue
            eid = e["id"]
            if eid in shard_by_id:
                fail(f"v3 分片 {path.name} 存在重复 id: {eid}")
                continue
            shard_by_id[eid] = e
            shard_source[eid] = path.name
            if e.get("entryType") != name:
                fail(
                    f"v3 分片 {path.name} 内 id={eid} entryType={e.get('entryType')!r} "
                    f"与文件名不符（按 entryType 分桶）"
                )
    summary["shards"] = len(disk)
    summary["entries"] = sum(v["count"] for v in disk.values())
    if not disk:
        fail("data/v3/split/shards 下没有任何分片")
        return summary

    # 1) 并集条数与 id 集：分片是主库的完整副本，不允许缺条/多条
    if summary["entries"] != len(entries):
        fail(f"v3 分片并集条数 {summary['entries']} != 主库 entries {len(entries)}")
    only_main = sorted(set(main_by_id) - set(shard_by_id))
    only_split = sorted(set(shard_by_id) - set(main_by_id))
    if only_main or only_split:
        fail(
            "v3 分片与主库 id 集不一致: "
            f"仅主库 {len(only_main)} 条 {only_main[:10]}，"
            f"仅分片 {len(only_split)} 条 {only_split[:10]}"
        )

    # 2) 逐条字段级：主库有值的字段分片必须一致（三层标签允许超集，见 SPLIT_TAG_FIELDS）
    mismatches = []
    for eid in sorted(set(main_by_id) & set(shard_by_id)):
        a, b = main_by_id[eid], shard_by_id[eid]
        problems = []
        for key in sorted(a):
            av = a[key]
            bv = b.get(key, MISSING)
            if key in SPLIT_TAG_FIELDS:
                main_vals = split_tag_values(av)
                shard_vals = split_tag_values(bv)
                lost = [v for v in main_vals if v not in shard_vals]
                if lost:
                    problems.append((key, av, bv, f"分片缺少主库取值 {lost}"))
            elif canon(av) != canon(bv):
                problems.append((key, av, bv, ""))
        if problems:
            mismatches.append((eid, shard_source.get(eid, "?"), problems))
        elif canon(a) != canon(b):
            # 分片独有标签/字段（rebuild_all 的合并策略会保留），不算漂移，只统计。
            summary["overlay"] += 1

    if mismatches:
        fail(
            f"v3 分片与主库字段内容不一致: {len(mismatches)} 条"
            "（分片是派生层，改完 entries.json 必须跑 scripts/rebuild_all.py）"
        )
        for eid, filename, problems in mismatches[:20]:
            detail = []
            for key, av, bv, note in problems[:3]:
                detail.append(
                    f"{key} 主库={canon(av)[:80]} 分片={canon(bv)[:80]}"
                    + (f" {note}" if note else "")
                )
            fail(
                f"  id={eid} 分片={filename} "
                f"字段={','.join(p[0] for p in problems)} | " + " | ".join(detail)
            )
        if len(mismatches) > 20:
            fail(f"  ... 另有 {len(mismatches) - 20} 条未显示")

    # 3) manifest.json（页面索引）：total_entries / source_md5 / 每个分片的 file+count+size+md5
    src_md5 = entries_source_md5(entries)
    rich = None
    try:
        rich = json.loads(SPLIT_MANIFEST.read_text(encoding="utf-8"))
    except Exception as e:
        fail(f"v3 split/manifest.json 解析失败: {e}")
    if isinstance(rich, dict):
        if rich.get("total_entries") != len(entries):
            fail(
                f"v3 split/manifest.json total_entries={rich.get('total_entries')} "
                f"!= 主库 {len(entries)}"
            )
        if rich.get("source_md5") != src_md5:
            fail(
                f"v3 split/manifest.json source_md5 过期: manifest={rich.get('source_md5')} "
                f"主库实际={src_md5}（entries.json 改过但没重建 v3 分片）"
            )
        recorded = rich.get("shards") if isinstance(rich.get("shards"), dict) else {}
        if not recorded:
            fail("v3 split/manifest.json 缺少 shards 映射")
        check_split_records("v3 split/manifest.json", recorded, disk, keys=("file", "count", "size_bytes", "md5"))

    # 4) _manifest.json（运行期 / md5 索引）：total / shard_count / 每个分片的 count+md5
    runtime = None
    try:
        runtime = json.loads(SPLIT_RUNTIME_MANIFEST.read_text(encoding="utf-8"))
    except Exception as e:
        fail(f"v3 split/_manifest.json 解析失败: {e}")
    if isinstance(runtime, dict):
        if runtime.get("total") != len(entries):
            fail(f"v3 split/_manifest.json total={runtime.get('total')} != 主库 {len(entries)}")
        if runtime.get("shard_count") != len(disk):
            fail(
                f"v3 split/_manifest.json shard_count={runtime.get('shard_count')} "
                f"!= 磁盘分片数 {len(disk)}"
            )
        recorded = runtime.get("shards") if isinstance(runtime.get("shards"), dict) else {}
        if not recorded:
            fail("v3 split/_manifest.json 缺少 shards 映射")
        check_split_records("v3 split/_manifest.json", recorded, disk, keys=("count", "md5"))

    return summary


def check_split_records(label, recorded, disk, keys):
    """逐个分片比对 manifest 记录与磁盘真实字节；报错点名分片名与两侧取值。"""
    for name in sorted(set(recorded) | set(disk)):
        rec = recorded.get(name)
        actual = disk.get(name)
        if actual is None:
            fail(f"{label} 记录了不存在的分片: {name}")
            continue
        if not isinstance(rec, dict) or not rec:
            fail(f"{label} 缺少分片记录: {name}（磁盘上有 shards/{name}.json）")
            continue
        if "file" in keys:
            want = f"shards/{name}.json"
            if rec.get("file") != want:
                fail(f"{label} 分片 {name} file={rec.get('file')!r} != {want!r}")
        for key in keys:
            if key == "file":
                continue
            if rec.get(key) != actual[key]:
                fail(
                    f"{label} 分片 {name} {key} 过期: manifest={rec.get(key)} "
                    f"磁盘实际={actual[key]}（分片被改过但 manifest 没重建）"
                )


def main():
    errors.clear()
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

    # 只有被 manifest 引用的分片才会被比对上；磁盘上多出来的分片会永久逃过校验，
    # 而且 Worker 也不会读到它，属于“没人认领的旧快照”，必须显式报错。
    if names:
        referenced = set(files.values()) or {f"{n}.json" for n in names}
        on_disk = {p.name for p in DOMAINS.glob("*.json")} - {"_manifest.json"}
        orphans = sorted(on_disk - referenced)
        if orphans:
            fail(
                "data/domains 存在未被 manifest.files 引用的分片（不会参与比对、也不会上线）: "
                + ", ".join(orphans)
            )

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
            if isinstance(e, dict):
                validate_optional_fields(e, f"域分片 {filename}")
        # 分片里 domain 字段必须与它所在的域一致，否则 Worker 按域取数会取到别的域的词条。
        wrong_domain = [
            e.get("id")
            for e in data
            if isinstance(e, dict)
            and isinstance(e.get("domain"), str)
            and e["domain"]
            and e["domain"] != name
        ]
        if wrong_domain:
            fail(
                f"域分片归属不一致: {filename} 属域 {name}，但有 {len(wrong_domain)} 条 domain 不符: "
                + ", ".join(str(i) for i in wrong_domain[:5])
            )
        shard_ids.update(i for i in ids if i)

    if shard_total != total:
        fail(f"分片条目合计 {shard_total} != manifest.total {total}")

    bad_shapes = [
        i
        for i, e in enumerate(entries)
        if not isinstance(e, dict) or not isinstance(e.get("id"), str) or not e["id"].strip()
    ]
    if bad_shapes:
        fail(f"entries.json 存在非对象或缺 id 的条目 {len(bad_shapes)} 条，索引: {bad_shapes[:5]}")
    entry_ids = {e.get("id") for e in entries if isinstance(e, dict) and e.get("id")}
    # 重复 id 在 dict 化时会被后者覆盖，字段漂移会被“看起来一致”掩盖，必须单独拦。
    dup_entry_ids = [i for i, c in collections.Counter(
        e.get("id") for e in entries if isinstance(e, dict) and e.get("id")
    ).items() if c > 1]
    if dup_entry_ids:
        fail(f"entries.json 存在重复 id {len(dup_entry_ids)} 个: {', '.join(map(str, dup_entry_ids[:10]))}")
    for e in entries:
        if isinstance(e, dict):
            validate_optional_fields(e, "entries.json")
    optional_presence = {
        key: sum(1 for e in entries if isinstance(e, dict) and key in e)
        for key in OPTIONAL_FIELD_RULES
    }
    if len(entries) != total:
        fail(f"entries 条数 {len(entries)} != manifest.total {total}")
    if entry_ids != shard_ids:
        only_entries = sorted(entry_ids - shard_ids)
        only_shards = sorted(shard_ids - entry_ids)
        fail(
            "entries 与域分片 id 集不一致: "
            f"仅 entries {len(only_entries)} 条 {only_entries[:10]}，"
            f"仅分片 {len(only_shards)} 条 {only_shards[:10]}"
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

    split_summary = check_split_shards(entries, main_by_id)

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

    return report(total, names, shard_total, len(entries), alias_equivalent, optional_presence, split_summary)


def report(total=None, names=None, shard_total=None, entry_count=None, alias_equivalent=0, optional_presence=None, split_summary=None):
    if total is not None:
        print(
            f"manifest: total={total} domains={len(names or [])} "
            f"shards={shard_total} entries={entry_count}"
        )
    if split_summary:
        print(
            f"v3 分片: shards={split_summary['shards']} entries={split_summary['entries']}"
            f"（分片独有标签/字段增量 {split_summary['overlay']} 条，按 rebuild_all 合并策略保留）"
        )
    if optional_presence is not None:
        detail = ", ".join(f"{k}={v}" for k, v in optional_presence.items())
        missing = [k for k, v in optional_presence.items() if v == 0]
        suffix = f"（缺失 {','.join(missing)}，迁移期允许）" if missing else ""
        print(f"新域字段: {detail}{suffix}")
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
    if len(sys.argv) == 3 and sys.argv[1] == "--root":
        set_root(sys.argv[2])
    sys.exit(main())
