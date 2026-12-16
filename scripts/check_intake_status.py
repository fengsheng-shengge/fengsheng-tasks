#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""PR 闸门：待审批次不得与数据生产区变更同 PR 合并。

触发集合与 content-intake.yml 的审核标签闸门同源：改主库 / 域分片 / v3 题库与衍生物 /
truth 数字源，都算「数据生产区变更」。此前只看 data/entries.json 与 data/domains/，
于是只改 data/v3/qbank/* 或 data/truth.json 的 PR 能绕过批次检查（同源盲区）。

判定：
  1. 未改数据生产区 → 跳过（普通页面 / 脚本改动不受影响）
  2. 改了数据生产区，但同 PR 没带任何交接区批次 → 失败（变更无法追溯到批次）
  3. 带了批次，但其中任一批次/条目仍是待审 → 失败（待审内容不得与主库同 PR 合并）
  4. 其余 → 通过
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


def changed_files(base):
    out = subprocess.check_output(
        ["git", "-c", "core.quotepath=false", "diff", "--name-only", "-z", f"{base}...HEAD"]
    )
    return [x for x in out.decode("utf-8").split("\0") if x.strip()]


def touches_data(files):
    for f in files:
        for p in DATA_PATHS:
            if f == p or (p.endswith("/") and f.startswith(p)):
                return True
    return False


def is_pending(path):
    try:
        d = json.load(open(path, encoding="utf-8"))
    except Exception as e:
        return f"JSON 解析失败: {e}"
    status = str(d.get("status", "")) if isinstance(d, dict) else ""
    items = d if isinstance(d, list) else (d.get("breakdown") or d.get("entries") or [])
    if "待审" in status:
        return f"批次状态={status}"
    for e in items:
        if not isinstance(e, dict):
            continue
        rs = str(e.get("reviewStatus") or e.get("review_status") or "")
        if "待审" in rs:
            return f"条目 {e.get('id', '?')} reviewStatus={rs}"
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default=os.environ.get("BASE_REF", "origin/main"))
    args = ap.parse_args()

    files = changed_files(args.base)
    if not touches_data(files):
        print("未改数据生产区（主库/分片/题库/数字源），跳过批次状态检查")
        return 0

    batch_files = [
        f for f in files if f.startswith("小马丫交接区/") and f.endswith(".json")
    ]
    if not batch_files:
        print("❌ 数据生产区变更必须同 PR 附带交接区批次（小马丫交接区/*.json）：")
        for f in files:
            if any(f == p or (p.endswith("/") and f.startswith(p)) for p in DATA_PATHS):
                print(f"  - {f}")
        print("请把对应批次文件一并提交（审核通过后由审核人加 review-approved 标签），再重新推送。")
        return 1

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


if __name__ == "__main__":
    sys.exit(main())
