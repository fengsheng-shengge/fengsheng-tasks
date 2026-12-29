#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""rebuild_all.py 回归测试：重建必须可重复，且不得吞掉分片独有数据。

锁住三类真实事故（2026-12-15 修 detail 重复前缀时在 366 条批次上实测到）：
1. 用 entries 的 tags 覆盖分片既有标签 → CASE 的 stage_tags c3/c4/c5 丢失、
   consumer_tags 的 enterprise 变成 []、module_tags 的 COMMERCIAL 被删；
2. 用精简 manifest 覆盖 → data/v3/split/_manifest.json 的 md5 结构、
   data/domains/_manifest.json 的 version / updated_at / files 被抹掉；
3. 13 个本来带末尾换行的域文件被无换行重写 → 非目标域出现尾部换行 diff。

用临时目录搭一个最小四链（entries → domains → shards → manifest），
跑两遍重建，断言：分片独有标签/字段存活 + manifest 元数据存活 + 第二遍零 diff。
"""
import hashlib
import importlib.util
import json
import os
import pathlib
import tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("rebuild_all", ROOT / "scripts" / "rebuild_all.py")
rebuild_all = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rebuild_all)

failures = []


def check(name, ok, detail=""):
    print(f"  {'✅' if ok else '❌'} {name}{(': ' + detail) if detail else ''}")
    if not ok:
        failures.append(name)


def dump(path, payload, trailing_newline=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, ensure_ascii=False, indent=2)
    if trailing_newline:
        text += "\n"
    path.write_text(text, encoding="utf-8")


def load(path):
    return json.loads(pathlib.Path(path).read_text(encoding="utf-8"))


ENTRIES = [
    {"id": "CASE-1", "entryType": "CASE", "domain": "交易", "name": "甲",
     "consumer_tags": ["buyer"], "stage_tags": ["b1"], "module_tags": ["SUPPORT"]},
    # entries 侧标签是空的，分片侧是 enterprise —— 真实事故点：重建后不能变成 []
    {"id": "CASE-2", "entryType": "CASE", "domain": "交易", "name": "乙",
     "consumer_tags": [], "stage_tags": [], "module_tags": []},
    {"id": "LAW-1", "entryType": "LAW", "domain": "法规", "name": "丙",
     "consumer_tags": ["renter"], "stage_tags": ["s1"], "module_tags": ["TRANSACTION"]},
    # entries 新增条目 + 新增域：重建要能落出 LAW 以外的分片和新的域文件
    {"id": "ABIL-1", "entryType": "ABIL", "domain": "新域", "name": "丁", "pending_cap": True},
]

SHARD_CASE = [
    # 分片侧多出 c3/c4/c5、COMMERCIAL、enterprise，还有一个 entries 没有的字段
    {"id": "CASE-1", "entryType": "CASE", "domain": "交易", "name": "甲",
     "consumer_tags": ["buyer", "enterprise"], "stage_tags": ["b1", "c3", "c4", "c5"],
     "module_tags": ["SUPPORT", "COMMERCIAL"], "shard_note": "分片人工补的字段"},
    {"id": "CASE-2", "entryType": "CASE", "domain": "交易", "name": "乙",
     "consumer_tags": ["enterprise"], "stage_tags": ["c6"], "module_tags": []},
    # entries 里已删除的条目，重建后不应再出现
    {"id": "CASE-GONE", "entryType": "CASE", "domain": "交易", "name": "已删",
     "consumer_tags": [], "stage_tags": [], "module_tags": []},
]


def build_fixture(tmp):
    data = tmp / "data"
    dump(data / "entries.json", ENTRIES)
    # 交易.json 带末尾换行（仓库里 13 个域文件就是这种），重写必须保留
    dump(data / "domains" / "交易.json",
         [e for e in ENTRIES if e["domain"] == "交易"], trailing_newline=True)
    dump(data / "domains" / "法规.json", [ENTRIES[2]])  # 这个不带换行
    dump(data / "domains" / "_manifest.json", {
        "version": "2.0",
        "updated_at": "2026-12-10",
        "total": 3,
        "domains": 2,
        "counts": {"交易": 2, "法规": 1},
        "files": {"交易": "交易.json", "法规": "法规.json"},
        "note": "人工维护的元数据，不许被重建抹掉",
    })
    dump(data / "v3" / "split" / "shards" / "CASE.json", SHARD_CASE)
    dump(data / "v3" / "split" / "shards" / "LAW.json", [ENTRIES[2]])
    dump(data / "v3" / "split" / "_manifest.json", {
        "total": 99,
        "shard_count": 9,
        "shards": {"CASE": {"count": 3, "md5": "stale-md5-should-be-recomputed"}},
    })
    dump(data / "v3" / "split" / "manifest.json", {
        "version": "v1.2",
        "generated_at": "2026-11-26",
        "split_strategy": "by_entryType",
        "note": "页面索引元数据，不许被重建抹掉",
        "total_entries": 3,
        "source_md5": "deadbeef",
        "shards": {"CASE": {"file": "shards/CASE.json", "count": 3,
                            "size_bytes": 1, "md5": "stale-md5-should-be-recomputed"}},
        "role_preference_map": {"BROKER": ["LAW", "RISK", "CASE"]},
    })


def snapshot(root):
    """记录 data/ 下所有文件的字节指纹，用于断言二次重建零 diff。"""
    out = {}
    for path in sorted(pathlib.Path(root).rglob("*.json")):
        out[str(path.relative_to(root))] = hashlib.sha256(path.read_bytes()).hexdigest()
    return out


def shard_index(tmp, et):
    return {e["id"]: e for e in load(tmp / "data" / "v3" / "split" / "shards" / f"{et}.json")}


def run_rebuild(tmp):
    rebuild_all.set_base(tmp)
    rebuild_all.CHANGED_PATHS.clear()
    d_manifest = rebuild_all.rebuild_domains(load(tmp / "data" / "entries.json"))
    v_manifest = rebuild_all.rebuild_shards(load(tmp / "data" / "entries.json"))
    return d_manifest, v_manifest


def main():
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="rebuild_all_fixture_"))
    try:
        build_fixture(tmp)
        print("第一遍重建（含分片独有标签、manifest 元数据、换行约定）")
        d_manifest, v_manifest = run_rebuild(tmp)
        first = snapshot(tmp)

        print("\n[1] 分片独有标签必须存活")
        case = shard_index(tmp, "CASE")
        check("CASE-1 stage_tags 保留 c3/c4/c5",
              case["CASE-1"]["stage_tags"] == ["b1", "c3", "c4", "c5"],
              str(case["CASE-1"]["stage_tags"]))
        check("CASE-1 module_tags 保留 COMMERCIAL",
              case["CASE-1"]["module_tags"] == ["SUPPORT", "COMMERCIAL"],
              str(case["CASE-1"]["module_tags"]))
        check("CASE-1 consumer_tags 保留 enterprise",
              case["CASE-1"]["consumer_tags"] == ["buyer", "enterprise"],
              str(case["CASE-1"]["consumer_tags"]))
        check("CASE-2 consumer_tags 没被 entries 的空数组冲成 []",
              case["CASE-2"]["consumer_tags"] == ["enterprise"],
              str(case["CASE-2"]["consumer_tags"]))
        check("CASE-2 stage_tags 保留 c6",
              case["CASE-2"]["stage_tags"] == ["c6"], str(case["CASE-2"]["stage_tags"]))

        print("\n[2] 分片独有字段与 entries 新字段")
        check("shard_note 字段存活", case["CASE-1"].get("shard_note") == "分片人工补的字段")
        check("entries 已删条目 CASE-GONE 不再写入分片", "CASE-GONE" not in case)
        check("entries 新增条目 ABIL-1 落成新分片",
              set(shard_index(tmp, "ABIL")) == {"ABIL-1"})

        print("\n[3] manifest 元数据不许被抹，派生键必须刷新")
        dm = load(tmp / "data" / "domains" / "_manifest.json")
        check("domains/_manifest version 保留", dm.get("version") == "2.0", str(dm.get("version")))
        check("domains/_manifest updated_at 保留", dm.get("updated_at") == "2026-12-10", str(dm.get("updated_at")))
        check("domains/_manifest 自定义键保留", dm.get("note") == "人工维护的元数据，不许被重建抹掉")
        check("domains/_manifest files 覆盖到新域", dm.get("files", {}).get("新域") == "新域.json", str(dm.get("files")))
        check("domains/_manifest total/counts 已刷新",
              dm.get("total") == 4 and dm.get("counts") == {"交易": 2, "法规": 1, "新域": 1},
              f"total={dm.get('total')} counts={dm.get('counts')}")

        vm = load(tmp / "data" / "v3" / "split" / "_manifest.json")
        case_md5 = hashlib.md5((tmp / "data" / "v3" / "split" / "shards" / "CASE.json").read_bytes()).hexdigest()
        check("split/_manifest total 对齐 entries", vm.get("total") == 4, str(vm.get("total")))
        check("split/_manifest shard_count 是数字", vm.get("shard_count") == 3, str(vm.get("shard_count")))
        check("split/_manifest 保留 count+md5 结构",
              isinstance(vm.get("shards", {}).get("CASE"), dict) and "md5" in vm["shards"]["CASE"],
              str(vm.get("shards", {}).get("CASE")))
        check("split/_manifest md5 已重算", vm["shards"]["CASE"]["md5"] == case_md5)
        check("split/_manifest 不再有旧版坏键 counts", "counts" not in vm)

        rm = load(tmp / "data" / "v3" / "split" / "manifest.json")
        check("split/manifest version/generated_at 保留",
              rm.get("version") == "v1.2" and rm.get("generated_at") == "2026-11-26",
              f"{rm.get('version')}/{rm.get('generated_at')}")
        check("split/manifest 自定义键与 role_preference_map 保留",
              rm.get("note") == "页面索引元数据，不许被重建抹掉" and rm.get("role_preference_map") == {"BROKER": ["LAW", "RISK", "CASE"]})
        check("split/manifest total_entries/source_md5 已刷新",
              rm.get("total_entries") == 4 and rm.get("source_md5") != "deadbeef")
        check("split/manifest shards 带 file/count/size_bytes/md5",
              set(rm.get("shards", {}).get("CASE", {})) == {"file", "count", "size_bytes", "md5"},
              str(rm.get("shards", {}).get("CASE")))

        print("\n[4] 格式保真：末尾换行不被改写")
        trade_raw = (tmp / "data" / "domains" / "交易.json").read_bytes()
        law_raw = (tmp / "data" / "domains" / "法规.json").read_bytes()
        check("交易.json 仍以换行结尾（原来是带换行的）", trade_raw.endswith(b"\n"))
        check("法规.json 仍不带换行（原来是不带的）", not law_raw.endswith(b"\n"))

        print("\n[5] 幂等：同一份 entries 再重建一次，零 diff")
        run_rebuild(tmp)
        second = snapshot(tmp)
        diff = sorted(k for k in set(first) | set(second) if first.get(k) != second.get(k))
        check("二次重建零 diff", not diff, f"有变化: {diff[:5]}" if diff else "0 个文件变化")
        check("二次重建没有触发任何落盘", rebuild_all.CHANGED_PATHS == [],
              f"{len(rebuild_all.CHANGED_PATHS)} 个")

        print("\n[6] 标签仍然存活（二次重建后）")
        case2 = shard_index(tmp, "CASE")
        check("CASE-1 c3/c4/c5 仍在", case2["CASE-1"]["stage_tags"] == ["b1", "c3", "c4", "c5"])
        check("CASE-2 enterprise 仍在", case2["CASE-2"]["consumer_tags"] == ["enterprise"])
    finally:
        import shutil
        shutil.rmtree(tmp, ignore_errors=True)

    if failures:
        print(f"\n❌ rebuild_all 回归失败 {len(failures)} 项: {', '.join(failures)}")
        return 1
    print("\n✅ rebuild_all 回归全绿：分片独有数据存活 + 二次重建幂等")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
