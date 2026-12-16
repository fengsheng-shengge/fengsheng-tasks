#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""第 28 批：POL.json source_url 回填（1 条·法源名纠错）
核验源：
  A. 《建设工程质量管理条例》（国务院令第279号，2019年修订）第十六条
     https://www.gov.cn/gongbao/content/2019/content_5468867.htm
     已核验：建设单位组织竣工验收的五项条件，及「建设工程经验收合格的，方可交付使用」
  B. 《公共租赁住房管理办法》（住房和城乡建设部令第11号）第二十四条（已于本日第25批核验同一页面）
     保障房与商品房均须竣工验收合格方可交付；公租房维修养护由所有权人及运营单位负责
说明：原 legalRef「《保障性住房管理办法》」为不存在的泛称法规名（国家层面无此统一规章），
      本次一并纠正为具体可核验法规，属法源名硬错。
"""
import json, io

SHARD = "data/v3/split/shards/POL.json"
JSGC = "https://www.gov.cn/gongbao/content/2019/content_5468867.htm"
VERIFIED = "2026-12-16"

PLAN = {
    "PST-KEY-010": {
        "source_url": JSGC,
        "legalRef": "《建设工程质量管理条例》（国务院令第279号，2019年修订）第十六条；《公共租赁住房管理办法》（住房和城乡建设部令第11号）第二十四条",
        "dataRef": "国务院令第279号第十六条（竣工验收条件与交付前提）；住建部令第11号第二十四条（维修养护责任）；《住宅项目规范》GB 55038-2025；各城市保障性住房建设与交付标准细则",
        "source_note": "法源名纠错：原引「《保障性住房管理办法》」在国家层面不存在该统一规章名称，已改为可核验的具体法规。"
                       "已核验官方源（中国政府网国务院公报）：《建设工程质量管理条例》第十六条规定竣工验收五项条件，并明确「建设工程经验收合格的，方可交付使用」；"
                       "《公共租赁住房管理办法》（住建部令第11号）第二十四条规定所有权人及其委托运营单位负责公租房及配套设施维修养护。"
                       "保障房与商品房适用同一法定交付前提（验收合格），差异体现在装修与配套标准，具体标准按属地保障房建设细则及GB 55038-2025执行。",
    },
}


def main():
    with io.open(SHARD, encoding="utf-8") as f:
        data = json.load(f)

    hit = []
    for e in data:
        p = PLAN.get(e.get("id"))
        if not p:
            continue
        if e.get("source_url"):
            print("SKIP(已有源):", e["id"])
            continue
        e.update(p)
        e["lastVerified"] = VERIFIED
        hit.append(e["id"])

    with io.open(SHARD, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")

    total = len(data)
    filled = sum(1 for e in data if e.get("source_url"))
    print("回填:", hit)
    print("coverage %d/%d = %.1f%%" % (filled, total, filled / total * 100))


if __name__ == "__main__":
    main()
