#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""第 29 批：对剩余缺源条目统一补 source_note 治理标注（不写 source_url）

原则：宁可缺不可假——不虚构法源、不用不贴切的上位法硬凑覆盖，
      仅如实说明「为何缺源」与「应向何处核实」，使缺源状态可审计、可交接。
分类文案：
  A_LOCAL        属地政策口径，国家层面无统一规定
  B_NOLAW        无直接法条，属行业惯例/实务经验
  C_LAW_PENDING  立法或政策制定中，尚无生效法规可引
  D_TRACEABLE    文件未公开出版/原发布页已下线，暂不可溯源
"""
import json, io, collections

SHARD = "data/v3/split/shards/POL.json"
NOTE_DATE = "2026-12-16"
MARK = "【缺源治理标注 2026-12-16】"

TEXT = {
    "A_LOCAL": "本条结论依据属地（城市/省级）政策口径，国家层面无统一法律条文可引，"
               "且本轮未取得可核验的官方发布页，故保留缺源；使用时应按城市查询属地主管部门现行文件。",
    "B_NOLAW": "本条为实务经验或行业通行做法，无直接对应的法律条文，不构成可溯源的规范性依据，"
               "故保留缺源；如需引用应改引具体城市办事指南或行业规范。",
    "C_LAW_PENDING": "本条所涉规则尚处立法或政策制定过程中，当前无可引用的生效法规，"
                     "故保留缺源；政策落地后应重新核验并回填。",
    "D_TRACEABLE": "本条应可溯源，但所引文件未公开发布或原发布页已下线，本轮未能取得可核验官方全文，"
                   "故保留缺源；待官方文本公开后重新核验回填。",
}


def cls(e):
    ref = (e.get("legalRef") or "") + (e.get("detail") or "")
    i = e.get("id", "")
    if i.startswith("P0-"):
        return "B_NOLAW"
    if any(k in ref for k in ["立法中", "立法未定", "房地产税", "尚未出台"]):
        return "C_LAW_PENDING"
    if any(k in ref for k in ["无直接法条", "行业惯例", "行业通行做法", "实务", "惯例", "经验"]):
        return "B_NOLAW"
    if any(k in ref for k in ["各城市", "各地", "属地", "地方", "按城市", "各省", "各区", "当地"]):
        return "A_LOCAL"
    if any(k in ref for k in ["法", "条例", "办法", "通知", "规定", "规范", "标准", "意见", "公告", "指引"]):
        return "D_TRACEABLE"
    return "B_NOLAW"


def main():
    with io.open(SHARD, encoding="utf-8") as f:
        data = json.load(f)

    stat = collections.Counter()
    hit = []
    for e in data:
        if e.get("source_url"):
            continue
        c = cls(e)
        stat[c] += 1
        if (e.get("source_note") or "").startswith(MARK):
            continue
        e["source_note"] = "%s%s%s" % (MARK, TEXT[c], ("" if not e.get("source_note") else "（原注：" + e["source_note"] + "）"))
        e["source_status"] = "missing"
        e["missing_class"] = c
        e["noteVerified"] = NOTE_DATE
        hit.append(e["id"])

    with io.open(SHARD, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")

    total = len(data)
    filled = sum(1 for e in data if e.get("source_url"))
    print("标注:", len(hit), "条")
    print("缺源分类:", dict(stat))
    print("coverage %d/%d = %.1f%%" % (filled, total, filled / total * 100))


if __name__ == "__main__":
    main()
