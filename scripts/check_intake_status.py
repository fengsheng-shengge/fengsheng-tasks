#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""PR 闸门：待审批次不得与数据生产区变更同 PR 合并。

触发集合与 content-intake.yml 的审核标签闸门同源：主库 / 域分片 / v3 题库与衍生物 /
truth 数字源都算「数据生产区变更」。此前只看 data/entries.json 与 data/domains/，
于是只改 data/v3/qbank/* 或 data/truth.json 的 PR 能绕过批次检查（同源盲区）。

判定顺序：
  1. 未改数据生产区 → 跳过（普通页面 / 脚本 PR 不受影响）
  2. 同 PR 带了交接区批次 → 任一批次/条目待审即失败，否则通过
  3. 没带批次时按派生物/可追溯性豁免：
     a. 只有 data/truth.json（由 scripts/build_truth.py 生成）→ 不要求批次，
        仍由 content-intake.yml 的 review-approved 标签闸门约束
     b. 只改 data/entries.json 或 data/domains/，且变更条目已被 base 中
        已通过的交接区批次完整覆盖（publish_pr.py 复制批次后 diff 里可能没有
        交接区文件）→ 通过
     c. data/v3/ 真变更、或主库/分片变更无法被 base 批次覆盖 → 失败
"""
import argparse
import json
import os
import subprocess
import sys

# 数据生产区：与 .github/workflows/content-intake.yml 的 review-approved 触发路径同源。
# 知识底座生产/ 是历史批次目录（自带批次文件），只受 review-approved 标签闸门约束，不在此列。
DATA_PATHS = (
    "data/entries.json",
    "data/domains/",
    "data/v3/",
    "data/truth.json",
)
CORE_PATHS = ("data/entries.json", "data/domains/")
V3_PATH = "data/v3/"
TRUTH_PATH = "data/truth.json"
BATCH_DIR = "小马丫交接区/"

APPROVED_MARKERS = ("approved", "已通过", "审核通过", "审核已通过")
PENDING_MARKERS = ("待审", "未通过", "rejected", "驳回")


def changed_files(base):
    out = subprocess.check_output(
        ["git", "-c", "core.quotepath=false", "diff", "--name-only", "-z", f"{base}...HEAD"]
    )
    return [x for x in out.decode("utf-8").split("\0") if x.strip()]


def match(f, prefixes):
    return any(f == p or (p.endswith("/") and f.startswith(p)) for p in prefixes)


def touches_data(files):
    return any(match(f, DATA_PATHS) for f in files)


def is_pending(path):
    try:
        d = json.load(open(path, encoding="utf-8"))
    except Exception as e:
        return f"JSON 解析失败: {e}"
    status = str(d.get("status", "")) if isinstance(d, dict) else ""
    items = d if isinstance(d, list) else (d.get("breakdown") or d.get("entries") or [])
    if any(m in status for m in PENDING_MARKERS):
        return f"批次状态={status}"
    for e in items:
        if not isinstance(e, dict):
            continue
        rs = str(e.get("reviewStatus") or e.get("review_status") or "")
        if any(m in rs for m in PENDING_MARKERS):
            return f"条目 {e.get('id', '?')} reviewStatus={rs}"
    return None


def entry_map(text):
    """把数据文件解析成 {id: 规范化 JSON}；解析失败返回空字典。"""
    try:
        d = json.loads(text)
    except Exception:
        return {}
    items = d if isinstance(d, list) else (
        d.get("entries") or d.get("breakdown") or d.get("questions") or []
    )
    out = {}
    for e in items:
        if isinstance(e, dict) and e.get("id") not in (None, ""):
            out[str(e["id"])] = json.dumps(e, ensure_ascii=False, sort_keys=True)
    return out


def head_map(path):
    try:
        return entry_map(open(path, encoding="utf-8").read())
    except Exception:
        return {}


def base_map(base, path):
    try:
        text = subprocess.check_output(
            ["git", "-c", "core.quotepath=false", "show", f"{base}:{path}"]
        ).decode("utf-8")
    except Exception:
        return {}
    return entry_map(text)


def changed_ids(base, files):
    """HEAD 相对 base 真正新增/改动的条目 id（含删除），用于追溯校验。"""
    ids = set()
    for f in files:
        h = head_map(f)
        b = base_map(base, f)
        for eid, payload in h.items():
            if b.get(eid) != payload:
                ids.add(eid)
        ids |= {eid for eid in b if eid not in h}
    return ids


def is_approved(batch):
    if not isinstance(batch, dict):
        return False
    status = str(batch.get("status", ""))
    if not any(m in status for m in APPROVED_MARKERS):
        return False
    if any(m in status for m in PENDING_MARKERS):
        return False
    for e in batch.get("entries") or []:
        if not isinstance(e, dict):
            continue
        rs = str(e.get("reviewStatus") or e.get("review_status") or "")
        if any(m in rs for m in PENDING_MARKERS):
            return False
    return True


def base_approved_ids(base):
    """base（main）里已通过的交接区批次覆盖的条目 id —— 用于「批次已在主干」的可追溯豁免。"""
    try:
        listing = subprocess.check_output(
            ["git", "-c", "core.quotepath=false", "ls-tree", "-r", "--name-only", base, "--", BATCH_DIR]
        ).decode("utf-8")
    except subprocess.CalledProcessError:
        return set()
    ids = set()
    for path in [x for x in listing.splitlines() if x.endswith(".json")]:
        try:
            text = subprocess.check_output(
                ["git", "-c", "core.quotepath=false", "show", f"{base}:{path}"]
            ).decode("utf-8")
            batch = json.loads(text)
        except Exception:
            continue
        if not is_approved(batch):
            continue
        for e in batch.get("entries") or []:
            if isinstance(e, dict) and str(e.get("id") or "").strip():
                ids.add(str(e["id"]).strip())
    return ids


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default=os.environ.get("BASE_REF", "origin/main"))
    args = ap.parse_args()

    files = changed_files(args.base)
    if not touches_data(files):
        print("未改数据生产区（主库/分片/题库/数字源），跳过批次状态检查")
        return 0

    data_files = [f for f in files if match(f, DATA_PATHS)]
    batch_files = [f for f in files if f.startswith(BATCH_DIR) and f.endswith(".json")]

    # 2. 同 PR 带了批次：只要有待审内容就失败
    if batch_files:
        bad = []
        for f in batch_files:
            if not os.path.exists(f):
                continue
            reason = is_pending(f)
            if reason:
                bad.append(f"{f}（{reason}）")
        if bad:
            print("❌ 以下待审批次不能与数据生产区变更同 PR 合并：")
            for b in bad:
                print(f"  - {b}")
            print("请先通过审核并把批次/条目状态更新为 approved，再提交。")
            return 1
        print(f"✅ 交接区批次状态检查通过（{len(batch_files)} 个批次文件）")
        return 0

    # 3a. 只有 truth.json 派生物：不要求批次（仍受 review-approved 标签约束）
    if all(f == TRUTH_PATH for f in data_files):
        print("✅ 仅 data/truth.json 派生物变更，不要求批次（仍受 review-approved 标签约束）")
        return 0

    # 3c. v3 真变更且无批次：直接失败
    if any(f.startswith(V3_PATH) for f in data_files):
        print("❌ data/v3/ 变更必须同 PR 附带交接区批次（题库与衍生物不能无批次直接改）：")
        for f in data_files:
            if f.startswith(V3_PATH):
                print(f"  - {f}")
        print("请把对应批次文件一并提交（审核通过后由审核人加 review-approved 标签），再重新推送。")
        return 1

    # 3b. 只改主库/分片：若变更条目已被 base 中已通过批次覆盖 → 可追溯，放行
    core_files = [f for f in data_files if match(f, CORE_PATHS)]
    touched = changed_ids(args.base, core_files)
    covered = base_approved_ids(args.base)
    missing = sorted(touched - covered)
    if touched and not missing:
        print(f"✅ 变更条目（{len(touched)} 个）已被 base 中已通过批次覆盖，可追溯")
        return 0

    print("❌ 数据生产区变更缺少可追溯批次：")
    for f in data_files:
        print(f"  - {f}")
    if missing:
        print(f"  未覆盖条目（最多列 10 个）：{', '.join(missing[:10])}")
    print("请把对应批次文件一并提交（审核通过后由审核人加 review-approved 标签），再重新推送。")
    return 1


if __name__ == "__main__":
    sys.exit(main())
