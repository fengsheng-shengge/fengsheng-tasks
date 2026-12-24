#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""数据契约校验：manifest / entries / 域分片 / Worker 读取逻辑必须一致。部署前 gate。

覆盖的漂移类型：
- entries.json 与域分片 id 集不一致（只在一侧存在的 id，逐条列出）
- 同 id 字段级 SHA-256 不一致（逐字段给出两侧取值）
- entries.json 内部重复 id / 非对象条目（dict 化会掩盖漂移）
- data/domains 下未被 manifest.files 引用的游离分片（不参与比对也不会上线）
- 分片内 domain 字段与所属域不一致（Worker 按域取数会串域）
- 条数 / counts / total / Worker manifestDomainNames 兼容性
"""
import collections
import hashlib
import json
import pathlib
import re
import sys

ROOT = MANIFEST = ENTRIES = WORKER = ALIAS = DOMAINS = None


def set_root(root):
    """把校验目标切到指定仓库根；自测用临时目录，CI/本地用仓库根。"""
    global ROOT, MANIFEST, ENTRIES, WORKER, ALIAS, DOMAINS
    ROOT = pathlib.Path(root).resolve()
    DOMAINS = ROOT / "data/domains"
    MANIFEST = DOMAINS / "_manifest.json"
    ENTRIES = ROOT / "data/entries.json"
    WORKER = ROOT / "_worker.js"
    ALIAS = ROOT / "data/alias/customer_type.v0.9.json"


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


# 已注销域名的残留扫描（#675 场景配置漏改复盘）：数据区 JSON 的字符串值里
# 不允许再出现 legacy_aliases 的旧域名。别名合法载体（域字典 / _worker.js /
# 页面兜底）不在扫描范围；词条本体、域分片、题库派生物由各自闸门负责。
LEGACY_SCAN_SKIP_FILES = {
    "data/entries.json",
    "data/scene_cards.json",      # 旧快照，线上消费 data/v3/scene_cards.json
    "data/broker_toolkit.json",   # 历史工具卡快照，无路由消费
    "data/case_library.json",     # 案例库快照（采集脚本产出，非线上消费）
    "data/trigger_words.json",    # 历史触发词快照，无消费方
}
LEGACY_SCAN_SKIP_DIRS = (
    "data/domains/",       # 分片文件名即现行域
    "data/dictionaries/",  # 域字典是别名合法载体
    "data/alias/",         # 同义表合法载体
    "data/v3/qbank/",      # 题库派生物，由题库源与闸门管
    "data/v3/split/",      # 词条分片派生物，与 entries.json 同源
)
LEGACY_SCAN_SKIP_GLOBS = ("data/v3/quiz*.json",)


def load_legacy_aliases():
    """读域字典 legacy_aliases：{旧域: 现行域}，缺失视为未启用。"""
    p = ROOT / "data/dictionaries/domains.v1.json"
    if not p.exists():
        return {}
    try:
        doc = json.loads(p.read_text(encoding="utf-8"))
    except Exception as e:
        fail(f"域字典解析失败: {p.relative_to(ROOT)}: {e}")
        return {}
    aliases = doc.get("legacy_aliases") if isinstance(doc, dict) else None
    if aliases is None:
        return {}
    if not isinstance(aliases, dict):
        fail("域字典 legacy_aliases 必须是对象")
        return {}
    return {str(k): str(v) for k, v in aliases.items() if k and v}


def scan_legacy_domain_literals(current):
    """扫数据区 JSON：值等于已注销域名即判失败，并给出映射与文件位置。"""
    legacy = load_legacy_aliases()
    if not legacy:
        return
    overlap = sorted(set(legacy) & set(current or []))
    if overlap:
        fail(f"已注销域名仍出现在现行域清单: {', '.join(overlap)}")
    hits = []
    for p in sorted((ROOT / "data").rglob("*.json")):
        rel = p.relative_to(ROOT).as_posix()
        if rel in LEGACY_SCAN_SKIP_FILES:
            continue
        if any(rel.startswith(d) for d in LEGACY_SCAN_SKIP_DIRS):
            continue
        if any(p.match(g) for g in LEGACY_SCAN_SKIP_GLOBS):
            continue
        try:
            doc = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            continue  # 解析失败由其它校验负责
        found = set()
        stack = [doc]
        while stack:
            node = stack.pop()
            if isinstance(node, dict):
                stack.extend(node.values())
            elif isinstance(node, list):
                stack.extend(node)
            elif isinstance(node, str) and node in legacy:
                found.add(node)
        if found:
            pairs = "、".join(f"{x}→{legacy[x]}" for x in sorted(found))
            hits.append(f"{rel}: {pairs}")
    if hits:
        fail(f"{len(hits)} 个数据文件仍引用已注销域名（域收编需同批清理）：")
        for h in hits[:10]:
            fail(f"  {h}")
        if len(hits) > 10:
            fail(f"  ... 另有 {len(hits) - 10} 个未显示")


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

    scan_legacy_domain_literals(names)

    return report(total, names, shard_total, len(entries), alias_equivalent, optional_presence)


def report(total=None, names=None, shard_total=None, entry_count=None, alias_equivalent=0, optional_presence=None):
    if total is not None:
        print(
            f"manifest: total={total} domains={len(names or [])} "
            f"shards={shard_total} entries={entry_count}"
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
