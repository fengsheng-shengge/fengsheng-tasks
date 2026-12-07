#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""PR 闸门：待审批次不得与主库/分片变更同 PR 合并。"""
import argparse
import json
import os
import subprocess
import sys


def changed_files(base):
    out = subprocess.check_output(
        ["git", "-c", "core.quotepath=false", "diff", "--name-only", "-z", f"{base}...HEAD"]
    )
    return [x for x in out.decode("utf-8").split("\0") if x.strip()]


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
    if not any(f.startswith(("data/entries.json", "data/domains/")) for f in files):
        print("未改主库/分片，跳过批次状态检查")
        return 0

    batch_files = [
        f for f in files if f.startswith("小马丫交接区/") and f.endswith(".json")
    ]
    bad = []
    for f in batch_files:
        if not os.path.exists(f):
            continue
        reason = is_pending(f)
        if reason:
            bad.append(f"{f}（{reason}）")

    if bad:
        print("❌ 以下待审批次不能与主库/分片同 PR 合并：")
        for b in bad:
            print(f"  - {b}")
        print("请先通过审核并把批次/条目状态更新为 approved，再提交。")
        return 1

    print(f"✅ 交接区批次状态检查通过（{len(batch_files)} 个批次文件）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
