#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""重生成 POL 缺源治理清单（可复用于后续批次）"""
import json
import io
import collections

SHARD = "data/v3/split/shards/POL.json"
OUT = "output/POL缺源治理清单_20261216.md"
ORDER = ["A_LOCAL", "B_NOLAW", "C_LAW_PENDING", "D_TRACEABLE"]
NAME = {
    "A_LOCAL": "A 属地政策类",
    "B_NOLAW": "B 无直接法条类",
    "C_LAW_PENDING": "C 立法未定类",
    "D_TRACEABLE": "D 暂不可溯源类",
}
DESC = {
    "A_LOCAL": "保留缺源，标注属地政策口径，按城市核实",
    "B_NOLAW": "保留缺源，标注无直接法条/行业惯例",
    "C_LAW_PENDING": "保留缺源，标注立法未定，落地后回填",
    "D_TRACEABLE": "保留缺源，标注文件未公开/发布页下线",
}

BACKFILL = [
    ("第30批", "P2-C1-011", "六年一学位", "海淀区人民政府《关于2026年义务教育阶段入学工作的实施意见》（2026-04-30）", "A_LOCAL→已回填"),
    ("第30批", "PRE-SCH-002", "六年一学位影响", "同上（并完成法源名纠错：原引京教基二〔2017〕9号有误）", "A_LOCAL→已回填"),
    ("第30批", "PRE-SCH-020", "深圳积分入学怎么算", "《深圳市教育局关于做好2026年普通中小学招生入学工作的通知》", "A_LOCAL→已回填"),
    ("反向对照", "P2-C1-020", "信息采集是什么时候开始", "市/区文件仅要求“按期”采集，具体起止时间由入学服务平台年度公告发布，未取得公告页", "维持缺源"),
    ("第31批", "BUY-002", "北京离婚后多久可以买房", "京建发〔2025〕565号（现行）；京建发〔2021〕243号已废止", "D_TRACEABLE→已回填+纠错"),
    ("第31批", "PRE-QUAL-062（STD）", "离婚后买房资格怎么算", "同上（跨分片同步纠错：删去“北京离婚3年内仍按二套”旧口径）", "缺源→已回填"),
    ("第32批", "BUY-001", "外地户口在北京买房需要什么条件", "京建发〔2025〕565号（五环内2年/五环外1年）、京建发〔2024〕400号（通州按全市统一）、243号已废止", "B_NOLAW→已回填+纠错"),
    ("第32批", "PRE-QUAL-001", "北京限购政策具体怎么规定", "同上（ola 原写“60个月社保、离婚1年内按原家庭算”已删除）", "ola 纠错"),
    ("第32批", "PRE-QUAL-031", "外地户口在当地买房要什么条件", "同上（删去“北京5年、上海5年+已婚”过期年数）", "ola 纠错"),
    ("第32批", "PRE-QUAL-036", "社保和个税哪个更容易满足购房条件", "同上（删去“连续5年”普适表述）", "正文纠错，维持缺源"),
    ("第32批", "PRE-QUAL-047（STD）", "外地户口在这能买房吗", "同上（删去“一线统一5年”）", "正文纠错，维持缺源"),
    ("反向对照", "BUY-089 / PRE-QUAL-043", "购房资格怎么查 / 军人购房优惠", "查询渠道无统一文件；军人公积金由军队系统规定不公开发布，仅各地实施细则", "维持缺源"),
]


def main():
    data = json.load(io.open(SHARD, encoding="utf-8"))
    total = len(data)
    filled = [e for e in data if (e.get("source_url") or "").strip()]
    missing = [e for e in data if not (e.get("source_url") or "").strip()]
    by = collections.defaultdict(list)
    for e in missing:
        by[e.get("missing_class") or "未分类"].append(e)

    L = []
    L.append("# POL 分片缺源治理清单（第 23–31 批）\n")
    L.append("- 生成日期：2026-12-16")
    L.append("- 数据文件：data/v3/split/shards/POL.json")
    L.append("- 分支：fix/r4-source-url\n")
    L.append("## 一、覆盖率\n")
    L.append("| 指标 | 数值 |\n|---|---|")
    L.append("| POL 总条目 | %d |" % total)
    L.append("| 已有 source_url | %d |" % len(filled))
    L.append("| 缺源 | %d |" % len(missing))
    L.append("| 覆盖率 | %.1f%% |" % (len(filled) / total * 100))
    L.append("| 本轮起点覆盖率 | 76.0%（374/492）|\n")
    L.append("## 二、缺源分类统计\n")
    L.append("| 类别 | 条数 | 处置口径 |\n|---|---|---|")
    for k in ORDER:
        L.append("| %s | %d | %s |" % (NAME[k], len(by.get(k, [])), DESC[k]))
    if by.get("未分类"):
        L.append("| 未分类 | %d | 待补分类 |" % len(by["未分类"]))
    L.append("")
    for k in ORDER:
        rows = sorted(by.get(k, []), key=lambda x: x["id"])
        if not rows:
            continue
        L.append("## %s（%d 条）\n" % (NAME[k], len(rows)))
        L.append("| ID | 名称 | 所引法源/口径 |\n|---|---|---|")
        for e in rows:
            L.append("| %s | %s | %s |" % (e["id"], e.get("name", ""), (e.get("legalRef") or "").replace("|", "／")))
        L.append("")
    L.append("## 三、第 30–31 批回填与纠错记录（含反向对照）\n")
    L.append("| 批次 | ID | 名称 | 官方源/核验结论 | 状态 |\n|---|---|---|---|---|")
    for b in BACKFILL:
        L.append("| %s | %s | %s | %s | %s |" % b)
    L.append("")
    L.append("*（内容由AI生成，仅供参考）*")
    io.open(OUT, "w", encoding="utf-8").write("\n".join(L) + "\n")
    print("written", OUT, "missing", len(missing))


if __name__ == "__main__":
    main()
