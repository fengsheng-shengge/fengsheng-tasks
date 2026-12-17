#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""数据契约漂移反例测试：有漂移必须失败，干净必须通过。

三层证据：
1. 用真实数据的子集搭临时仓库根，逐类注入漂移，断言 check_data_contract.main() 返回非 0
   且报错信息点名到 id/字段。
2. 回放仓库历史里真实存在过的漂移（commit a5451a8：main 上 48 条字段漂移，
   当时旧版脚本只比 id 集合与条数，48 条漂移照样“通过”）。这条用例锁住同类事故。
3. v3 分片层（PR #472 漏网点）：只改 entries.json + data/domains、不重建
   data/v3/split/shards 时必须报错——旧闸门不覆盖这层，会全绿放过。
"""
import contextlib
import hashlib
import importlib.util
import io
import json
import pathlib
import shutil
import subprocess
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location(
    "check_data_contract", ROOT / "scripts" / "check_data_contract.py"
)
contract = importlib.util.module_from_spec(spec)
spec.loader.exec_module(contract)

failures = []


def check(name, ok, detail=""):
    print(f"  {'✅' if ok else '❌'} {name}: {detail}")
    if not ok:
        failures.append(name)


def load_json(path):
    return json.loads(pathlib.Path(path).read_text(encoding="utf-8"))


def dump_json(path, payload):
    pathlib.Path(path).write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def write_shard(path, data):
    """分片按 rebuild_all 的落盘格式写（无末尾换行），md5/大小按真实字节算。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def refresh_split_manifest(dst):
    """按磁盘真实分片重算两个 v3 manifest（模拟 rebuild_all 的派生键刷新）。"""
    split = dst / "data/v3/split"
    records = {}
    for path in sorted((split / "shards").glob("*.json")):
        raw = path.read_bytes()
        records[path.stem] = {
            "file": f"shards/{path.name}",
            "count": len(json.loads(raw.decode("utf-8"))),
            "size_bytes": len(raw),
            "md5": hashlib.md5(raw).hexdigest(),
        }
    entries = load_json(dst / "data/entries.json")
    dump_json(
        split / "manifest.json",
        {
            "version": "v1.2",
            "source": "entries.json",
            "source_md5": hashlib.md5(
                json.dumps(entries, sort_keys=True, ensure_ascii=False).encode("utf-8")
            ).hexdigest(),
            "total_entries": len(entries),
            "split_strategy": "by_entryType",
            "shards": records,
        },
    )
    dump_json(
        split / "_manifest.json",
        {
            "total": len(entries),
            "shard_count": len(records),
            "shards": {k: {"count": v["count"], "md5": v["md5"]} for k, v in records.items()},
        },
    )


def build_fixture(dst, per_domain=2):
    """按真实 manifest 每个域取前 N 条，搭一个结构完整、内容一致的临时仓库根。"""
    manifest = load_json(ROOT / "data/domains/_manifest.json")
    files = dict(manifest["files"])
    counts = {}
    entries = []
    shards = {}
    for name, filename in files.items():
        data = load_json(ROOT / "data/domains" / filename)[:per_domain]
        shards[filename] = data
        counts[name] = len(data)
        entries.extend(data)
    (dst / "data/domains").mkdir(parents=True, exist_ok=True)
    for filename, data in shards.items():
        dump_json(dst / "data/domains" / filename, data)
    dump_json(
        dst / "data/domains/_manifest.json",
        dict(manifest, total=len(entries), domains=len(counts), counts=counts, files=files),
    )
    dump_json(dst / "data/entries.json", entries)
    # v3 分片层：按 entryType 分桶，与 rebuild_all.py 的落盘口径保持一致
    buckets = {}
    for e in entries:
        buckets.setdefault(e.get("entryType") or "OTHER", []).append(e)
    for et, items in buckets.items():
        write_shard(dst / "data/v3/split/shards" / f"{et}.json", items)
    refresh_split_manifest(dst)
    shutil.copyfile(ROOT / "_worker.js", dst / "_worker.js")


def run_contract(root):
    contract.set_root(root)
    contract.errors.clear()
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        code = contract.main()
    return code, buf.getvalue()


def sorted_shard_names():
    manifest = load_json(ROOT / "data/domains/_manifest.json")
    return list(manifest["files"].items())


def run_case(name, mutate, expect_fail=True, expect_in=()):
    """在干净副本上注入一处漂移，断言闸门行为。"""
    with tempfile.TemporaryDirectory() as tmp:
        dst = pathlib.Path(tmp)
        build_fixture(dst)
        if mutate is not None:
            mutate(dst)
        code, out = run_contract(dst)
    ok = (code != 0) if expect_fail else (code == 0)
    missing = [t for t in expect_in if t not in out]
    detail = f"exit={code}"
    if missing:
        detail += f" 缺少报错关键字={missing}"
        ok = False
    check(name, ok, detail)


def first_shard():
    return sorted_shard_names()[0]


# ---------- 基线：干净副本必须通过 ----------
run_case("干净副本通过", None, expect_fail=False)

# ---------- 字段级漂移（133/48 这类事故的最小形态）----------


def drift_one_field(dst):
    _, filename = first_shard()
    entries = load_json(dst / "data/entries.json")
    entries[0]["consumerQ"] = entries[0].get("consumerQ", "") + "（分片侧旧文案）"
    dump_json(dst / "data/entries.json", entries)


run_case(
    "单条字段漂移必失败",
    drift_one_field,
    expect_in=("字段内容不一致: 1 条", "consumerQ"),
)

# ---------- 只在一侧存在的 id（必须点名，不能只报条数）----------


def only_in_shards(dst):
    manifest = load_json(dst / "data/domains/_manifest.json")
    entries = load_json(dst / "data/entries.json")
    drop = entries.pop(0)
    manifest["total"] -= 1
    manifest["counts"][drop["domain"]] -= 1
    dump_json(dst / "data/entries.json", entries)
    dump_json(dst / "data/domains/_manifest.json", manifest)


run_case(
    "只在分片存在的 id 必失败",
    only_in_shards,
    expect_in=("仅分片 1 条",),
)


def only_in_entries(dst):
    manifest = load_json(dst / "data/domains/_manifest.json")
    _, filename = first_shard()
    data = load_json(dst / "data/domains" / filename)
    drop = data.pop(0)
    manifest["total"] -= 1
    manifest["counts"][drop["domain"]] -= 1
    dump_json(dst / "data/domains" / filename, data)
    dump_json(dst / "data/domains/_manifest.json", manifest)


run_case(
    "只在主库存在的 id 必失败",
    only_in_entries,
    expect_in=("仅 entries 1 条",),
)

# ---------- entries.json 内部结构问题（dict 化会掩盖漂移）----------


def duplicate_id(dst):
    entries = load_json(dst / "data/entries.json")
    entries.append(dict(entries[0]))
    dump_json(dst / "data/entries.json", entries)


run_case("entries.json 重复 id 必失败", duplicate_id, expect_in=("重复 id",))


def empty_id(dst):
    entries = load_json(dst / "data/entries.json")
    entries[0]["id"] = "  "
    dump_json(dst / "data/entries.json", entries)


run_case("entries.json 空 id 必失败", empty_id, expect_in=("缺 id",))

# ---------- 逃出比对范围的分片 ----------


def orphan_shard(dst):
    dump_json(dst / "data/domains/已下线域.json", [])


run_case("未被 manifest 引用的游离分片必失败", orphan_shard, expect_in=("未被 manifest.files 引用",))

# ---------- 域归属串域 ----------


def wrong_domain(dst):
    _, filename = first_shard()
    data = load_json(dst / "data/domains" / filename)
    data[0]["domain"] = "别的域"
    dump_json(dst / "data/domains" / filename, data)


run_case("分片内 domain 与所属域不一致必失败", wrong_domain, expect_in=("归属不一致",))

# ---------- v3 分片层：PR #472 的漏网点（只改主库 + domains，没重建分片）----------

NEW_SOURCE_URL = "https://fengsheng.tech/knowledge?src=contract-drift-test"


def fixture_entries(per_domain=2):
    """与 build_fixture 同一取数顺序，用来提前算出会被改到的 id / 分片名。"""
    manifest = load_json(ROOT / "data/domains/_manifest.json")
    out = []
    for filename in manifest["files"].values():
        out.extend(load_json(ROOT / "data/domains" / filename)[:per_domain])
    return out


FIRST_FIXTURE_ENTRY = fixture_entries()[0]


def first_split_shard(dst):
    return sorted(p.stem for p in (dst / "data/v3/split/shards").glob("*.json"))[0]


def main_and_domains_only(dst):
    """复刻 PR #472：entries.json 与 data/domains 都改了，v3 分片没重建。"""
    entries = load_json(dst / "data/entries.json")
    eid = FIRST_FIXTURE_ENTRY["id"]
    for e in entries:
        if e.get("id") == eid:
            e["source_url"] = NEW_SOURCE_URL
    dump_json(dst / "data/entries.json", entries)
    for path in (dst / "data/domains").glob("*.json"):
        if path.name == "_manifest.json":
            continue
        data = load_json(path)
        touched = False
        for e in data:
            if isinstance(e, dict) and e.get("id") == eid:
                e["source_url"] = NEW_SOURCE_URL
                touched = True
        if touched:
            dump_json(path, data)


run_case(
    "只改主库和 domains、不重建 v3 分片必失败",
    main_and_domains_only,
    expect_in=(
        "v3 分片与主库字段内容不一致: 1 条",
        f"id={FIRST_FIXTURE_ENTRY['id']}",
        f"分片={FIRST_FIXTURE_ENTRY.get('entryType')}.json",
        "source_url",
        NEW_SOURCE_URL,
    ),
)


def split_drop_entry(dst):
    """分片少一条（manifest 同步刷新，只留并集条数/id 集差异）。"""
    et = first_split_shard(dst)
    path = dst / "data/v3/split/shards" / f"{et}.json"
    data = load_json(path)
    data.pop()
    write_shard(path, data)
    refresh_split_manifest(dst)


run_case(
    "v3 分片漏条必失败",
    split_drop_entry,
    expect_in=("v3 分片并集条数", "仅主库 1 条"),
)


def split_md5_stale(dst):
    """分片内容被改但 manifest 没重建 → md5/size 对不上。"""
    et = first_split_shard(dst)
    path = dst / "data/v3/split/shards" / f"{et}.json"
    data = load_json(path)
    data[0]["name"] = str(data[0].get("name", "")) + "（分片侧旧文案）"
    write_shard(path, data)


run_case(
    "v3 分片改了但 manifest md5/size 没刷新必失败",
    split_md5_stale,
    expect_in=("size_bytes 过期", "md5 过期"),
)


def split_tag_lost(dst):
    """主库标签值在分片里丢失（rebuild_all 合并策略要求分片是超集）。"""
    for path in sorted((dst / "data/v3/split/shards").glob("*.json")):
        data = load_json(path)
        for e in data:
            vals = e.get("consumer_tags")
            if isinstance(vals, list) and vals:
                e["consumer_tags"] = vals[1:]
                write_shard(path, data)
                refresh_split_manifest(dst)
                return
    raise AssertionError("fixture 里没有带 consumer_tags 的条目")


run_case(
    "v3 分片丢失主库标签取值必失败",
    split_tag_lost,
    expect_in=("consumer_tags", "分片缺少主库取值"),
)


def split_overlay_allowed(dst):
    """分片独有标签/字段是 rebuild_all 有意保留的，不能误判为漂移。"""
    et = first_split_shard(dst)
    path = dst / "data/v3/split/shards" / f"{et}.json"
    data = load_json(path)
    data[0]["consumer_tags"] = list(data[0].get("consumer_tags") or []) + ["enterprise"]
    data[0]["shard_note"] = "分片人工补的字段"
    write_shard(path, data)
    refresh_split_manifest(dst)


run_case(
    "分片独有标签/字段按合并策略放行",
    split_overlay_allowed,
    expect_fail=False,
)

# ---------- 真实事故回放：a5451a8 的 48 条字段漂移 ----------
HISTORY_REV = "a5451a8"


def git_show(rev, path):
    r = subprocess.run(
        ["git", "-C", str(ROOT), "show", f"{rev}:{path}"], capture_output=True
    )
    if r.returncode != 0:
        return None
    return json.loads(r.stdout.decode("utf-8"))


def build_history_tree(dst):
    files = subprocess.run(
        ["git", "-C", str(ROOT), "-c", "core.quotepath=false", "ls-tree", "--name-only", "-z",
         HISTORY_REV, "data/domains/"],
        capture_output=True, text=True,
    )
    if files.returncode != 0:
        return False
    shard_paths = [
        p for p in files.stdout.split("\x00") if p.endswith(".json") and not p.endswith("_manifest.json")
    ]
    manifest = git_show(HISTORY_REV, "data/domains/_manifest.json")
    entries = git_show(HISTORY_REV, "data/entries.json")
    if manifest is None or entries is None:
        return False
    (dst / "data/domains").mkdir(parents=True, exist_ok=True)
    dump_json(dst / "data/domains/_manifest.json", manifest)
    dump_json(dst / "data/entries.json", entries)
    # 回放只针对域分片漂移，v3 分片按同一份 entries 生成，避免无关报错干扰断言
    buckets = {}
    for e in entries:
        if isinstance(e, dict):
            buckets.setdefault(e.get("entryType") or "OTHER", []).append(e)
    for et, items in buckets.items():
        write_shard(dst / "data/v3/split/shards" / f"{et}.json", items)
    refresh_split_manifest(dst)
    for path in shard_paths:
        payload = git_show(HISTORY_REV, path)
        if payload is None:
            return False
        dump_json(dst / "data/domains" / pathlib.Path(path).name, payload)
    shutil.copyfile(ROOT / "_worker.js", dst / "_worker.js")
    return True


with tempfile.TemporaryDirectory() as tmp:
    hist_root = pathlib.Path(tmp)
    if build_history_tree(hist_root):
        code, out = run_contract(hist_root)
        check(
            f"真实事故回放 {HISTORY_REV}（48 条漂移）必失败",
            code != 0 and "字段内容不一致: 48 条" in out,
            f"exit={code}",
        )
    else:
        print(f"  ⚠ 跳过真实事故回放：本地没有 {HISTORY_REV} 的对象（浅克隆）")

if failures:
    print(f"\n❌ 漂移反例测试失败: {', '.join(failures)}")
    sys.exit(1)
print("\n✅ 漂移反例测试全部通过：有漂移必失败，干净副本必通过")
