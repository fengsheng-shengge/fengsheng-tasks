#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""POL.json 缺 source_url 条目分类盘点
分类：
  A_LOCAL      属地化政策（各城市/各地/属地/按城市/地方）
  B_NOLAW      无直接法条 / 行业惯例 / 实务经验（P0-* 心法类）
  C_LAW_PENDING 立法未定（房地产税等）
  D_TRACEABLE  可溯源到国家级法律法规/部门文件（优先回填）
"""
import json, io, re, collections

SHARD = "data/v3/split/shards/POL.json"

LOCAL_KW = ["各城市", "各地", "属地", "地方", "按城市", "城市政府", "各省", "各区", "当地"]
NOLAW_KW = ["无直接法条", "行业惯例", "行业通行做法", "实务", "惯例", "经验"]
PENDING_KW = ["立法中", "立法未定", "房地产税", "尚未出台", "待出台"]
TRACE_KW = ["法", "条例", "办法", "通知", "规定", "规范", "标准", "意见", "公告", "指引"]

data = json.load(io.open(SHARD, encoding="utf-8"))
miss = [e for e in data if not e.get("source_url")]

def text(e):
    return " ".join([json.dumps(e.get("legalRef"), ensure_ascii=False),
                     json.dumps(e.get("dataRef"), ensure_ascii=False),
                     str(e.get("name") or "")])

def classify(e):
    t = text(e)
    if e.get("id", "").startswith("P0-"):
        return "B_NOLAW"
    if any(k in t for k in PENDING_KW):
        return "C_LAW_PENDING"
    if any(k in t for k in NOLAW_KW):
        return "B_NOLAW"
    if any(k in t for k in LOCAL_KW):
        return "A_LOCAL"
    if any(k in t for k in TRACE_KW):
        return "D_TRACEABLE"
    return "B_NOLAW"

groups = collections.defaultdict(list)
for e in miss:
    groups[classify(e)].append(e)

print("缺源合计:", len(miss))
for k in ["D_TRACEABLE", "A_LOCAL", "B_NOLAW", "C_LAW_PENDING"]:
    print("  %-14s %d" % (k, len(groups[k])))

lines = ["# POL 缺 source_url 条目分类盘点（%d 条）" % len(miss), "",
         "生成时间：2026-12-16　数据：data/v3/split/shards/POL.json", "",
         "## 分类统计", "", "| 分类 | 含义 | 条数 | 处理策略 |", "|---|---|---|---|",
         "| D_TRACEABLE | 可溯源国家级法律法规/部门文件 | %d | 优先补源回填 |" % len(groups["D_TRACEABLE"]),
         "| A_LOCAL | 属地化政策集合 | %d | 仅补国家级上位法或标注需查属地文件 |" % len(groups["A_LOCAL"]),
         "| B_NOLAW | 无直接法条/实务经验 | %d | 维持缺源，标注不可溯源 |" % len(groups["B_NOLAW"]),
         "| C_LAW_PENDING | 立法未定 | %d | 维持缺源，标注立法状态 |" % len(groups["C_LAW_PENDING"]),
         ""]

for k, title in [("D_TRACEABLE", "D 可溯源（优先推进）"), ("A_LOCAL", "A 属地化"),
                 ("B_NOLAW", "B 无直接法条"), ("C_LAW_PENDING", "C 立法未定")]:
    lines.append("## %s（%d）" % (title, len(groups[k])))
    lines.append("")
    lines.append("| ID | 条目 | legalRef |")
    lines.append("|---|---|---|")
    for e in groups[k]:
        lr = e.get("legalRef")
        lr = "；".join(lr) if isinstance(lr, list) else str(lr or "")
        lines.append("| %s | %s | %s |" % (e["id"], (e.get("name") or "")[:28], lr.replace("|", "/")[:90]))
    lines.append("")

out = "output/POL缺源分类盘点_20261216.md"
io.open(out, "w", encoding="utf-8").write("\n".join(lines))
print("已写:", out)
