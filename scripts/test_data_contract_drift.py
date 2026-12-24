#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""数据契约漂移反例测试：有漂移必须失败，干净必须通过。

两层证据：
1. 用真实数据的子集搭临时仓库根，逐类注入漂移，断言 check_data_contract.main() 返回非 0
   且报错信息点名到 id/字段。
2. 回放仓库历史里真实存在过的漂移（commit a5451a8：main 上 48 条字段漂移，
   当时旧版脚本只比 id 集合与条数，48 条漂移照样“通过”）。这条用例锁住同类事故。
"""
import contextlib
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


# ---------- 已注销域名残留（#675 场景配置漏改复现）----------
def legacy_residue(dst):
    (dst / "data/dictionaries").mkdir(parents=True, exist_ok=True)
    dump_json(
        dst / "data/dictionaries/domains.v1.json",
        {"legacy_aliases": {"OWN": "资产持有与运营"}},
    )
    dump_json(
        dst / "data/knowledge-scenes.json",
        {"lines": [{"code": "owner", "domains": ["OWN"]}]},
    )


def legacy_carrier_only(dst):
    (dst / "data/dictionaries").mkdir(parents=True, exist_ok=True)
    dump_json(
        dst / "data/dictionaries/domains.v1.json",
        {"legacy_aliases": {"OWN": "资产持有与运营"}},
    )
    dump_json(
        dst / "data/knowledge-scenes.json",
        {"lines": [{"code": "owner", "domains": ["资产持有与运营"]}]},
    )


run_case(
    "已注销域名残留在配置里必失败",
    legacy_residue,
    expect_in=("已注销域名", "knowledge-scenes.json", "OWN→资产持有与运营"),
)
run_case("域名只作别名载体不告警", legacy_carrier_only, expect_fail=False)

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
