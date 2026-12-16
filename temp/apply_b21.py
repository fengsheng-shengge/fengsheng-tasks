#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""第 21 批：POL.json source_url 回填（5 条）
核验源：
  A. 《中华人民共和国契税法》— 国家税务总局政策法规库
     https://fgk.chinatax.gov.cn/zcfgk/c100009/c5193053/content.html
     已核验：第一条（承受方为纳税人）、第三条（税率3%-5%，省级确定差别税率并报备）、施行2021-09-01
  B. 《中华人民共和国老年人权益保障法》（主席令第七十二号）— 中国政府网
     https://www.gov.cn/flfg/2012-12/28/content_2305570.htm
     已核验：第三十二条（住房保障/危旧房屋改造优先照顾老年人）、自2013-07-01施行
"""
import json, io, sys

SHARD = "data/v3/split/shards/POL.json"
QSF = "https://fgk.chinatax.gov.cn/zcfgk/c100009/c5193053/content.html"
ELDER = "https://www.gov.cn/flfg/2012-12/28/content_2305570.htm"
VERIFIED = "2026-12-16"

PLAN = {
    "BUY-003": {
        "source_url": QSF,
        "legalRef": "《中华人民共和国契税法》第一条、第三条（税率幅度与省级差别税率）；住房套数认定规则由属地住建/税务部门文件确定",
        "dataRef": "《中华人民共和国契税法》；财政部、税务总局及各地契税优惠政策公告；住建部门住房套数认定规则",
        "source_note": "已核验官方源（国家税务总局政策法规库）：《中华人民共和国契税法》第三条明确契税税率3%-5%，"
                       "省级政府可在幅度内提出具体适用税率并可就不同主体、不同地区、不同类型住房确定差别税率；"
                       "二套房认定标准（套数核定口径）属属地住建/税务执行规则，不在本法条文内。",
    },
    "SNG-CONT-015": {
        "source_url": QSF,
        "legalRef": "《中华人民共和国契税法》第一条（承受方为法定纳税人）、第三条（税率框架）；税费实际承担以合同约定为准",
        "dataRef": "《中华人民共和国契税法》；各地不动产交易办税指南；买卖合同关于税费承担的约定条款",
        "source_note": "已核验官方源（国家税务总局政策法规库）：《中华人民共和国契税法》第一条规定转移土地、房屋权属的"
                       "承受方为纳税人，第三条明确税率幅度；法律仅规定法定纳税人，政策调整导致税费差额由谁承担属合同约定事项，"
                       "条文未作强制分配，故本条目以契税法作为法定纳税义务来源、以合同约定作为承担依据。",
    },
    "SNG-TAX-053": {
        "source_url": QSF,
        "legalRef": "《中华人民共和国契税法》第三条（税率幅度与省级差别税率）；《中华人民共和国个人所得税法》及其实施条例",
        "dataRef": "《中华人民共和国契税法》《中华人民共和国个人所得税法》及其实施条例；财政部、税务总局关于房地产交易环节税费的现行政策公告；各地税务部门不动产交易办税指南",
        "source_note": "已核验官方源（国家税务总局政策法规库）：《中华人民共和国契税法》第三条确立3%-5%税率幅度及省级差别税率机制，"
                       "构成房地产交易税费的稳定法律框架；个税及附加税费的具体口径随财政部、税务总局公告调整，"
                       "故本条目 source_url 指向契税法，其余税费以现行公告与属地办税指南为准。",
    },
    "SNG-TAX-054": {
        "source_url": QSF,
        "legalRef": "《中华人民共和国契税法》第三条（省、自治区、直辖市可对不同地区、不同类型住房确定差别税率）",
        "dataRef": "《中华人民共和国契税法》；各省契税具体适用税率决定；各地税务部门不动产交易办税指南",
        "source_note": "已核验官方源（国家税务总局政策法规库）：《中华人民共和国契税法》第三条明确契税具体适用税率由省级政府"
                       "在3%-5%幅度内提出、报同级人大常委会决定并备案，且可对不同主体、不同地区、不同类型住房确定差别税率，"
                       "正是各城市税费标准存在差异的法律依据。",
    },
    "TS-STD-ELDR-004": {
        "source_url": ELDER,
        "legalRef": ["《中华人民共和国老年人权益保障法》第三十二条（住房保障与危旧房屋改造优先照顾老年人）",
                     "各地居家适老改造补贴政策（2024-2025）"],
        "dataRef": "各地民政、住建部门居家适老化改造补贴实施细则",
        "source_note": "已核验官方源（中国政府网，主席令第七十二号）：《老年人权益保障法》第三十二条规定地方各级人民政府"
                       "实施廉租住房、公共租赁住房等住房保障制度或进行危旧房屋改造时应当优先照顾符合条件的老年人；"
                       "该条为原则性规定，各地居家适老改造的具体补贴对象、标准、申领流程由属地民政、住建部门文件确定。",
    },
}


def main():
    with io.open(SHARD, encoding="utf-8") as f:
        data = json.load(f)

    hit, miss = [], []
    for e in data:
        p = PLAN.get(e.get("id"))
        if not p:
            continue
        if e.get("source_url"):
            print("SKIP(已有源):", e["id"])
            continue
        for k, v in p.items():
            e[k] = v
        e["lastVerified"] = VERIFIED
        hit.append(e["id"])

    for k in PLAN:
        if k not in hit:
            miss.append(k)

    with io.open(SHARD, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")

    total = len(data)
    filled = sum(1 for e in data if e.get("source_url"))
    print("回填:", hit)
    if miss:
        print("未命中/跳过:", miss)
    print("coverage %d/%d = %.1f%%" % (filled, total, filled / total * 100))


if __name__ == "__main__":
    main()
