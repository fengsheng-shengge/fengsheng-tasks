#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""第 26 批：POL.json source_url 回填（2 条·教育入学）
核验源：《中华人民共和国义务教育法》（2018年修正）第十二条
  https://www.gov.cn/guoqing/2021-10/29/content_5647617.htm
  已核验：适龄儿童少年免试入学，地方政府保障在户籍所在地学校就近入学；父母在非户籍地工作或居住的，
          在流入地接受义务教育由当地政府提供平等条件，具体办法由省、自治区、直辖市规定。
"""
import json, io

SHARD = "data/v3/split/shards/POL.json"
YWJY = "https://www.gov.cn/guoqing/2021-10/29/content_5647617.htm"
VERIFIED = "2026-12-16"

PLAN = {
    "P2-C1-004": {
        "source_url": YWJY,
        "legalRef": "《中华人民共和国义务教育法》（2018年修正）第十二条",
        "dataRef": "义务教育法第十二条；各省（市）随迁子女接受义务教育实施办法与义务教育招生入学细则",
        "source_note": "已核验官方源（中国政府网）：第十二条规定免试入学、户籍所在地就近入学，非户籍地工作居住的子女在流入地接受义务教育由当地政府提供平等条件，"
                       "但「具体办法由省、自治区、直辖市规定」。因此租房能否对口入学、需满足的租赁备案与居住证年限，均取决于属地招生细则，无全国统一口径。",
    },
    "P2-C1-015": {
        "source_url": YWJY,
        "legalRef": "《中华人民共和国义务教育法》（2018年修正）第十二条",
        "dataRef": "义务教育法第十二条；各城市义务教育招生入学实施细则与学位锁定（六年一学位）政策",
        "source_note": "已核验官方源（中国政府网）：第十二条仅确立就近入学与流入地平等受教育条件的原则，未规定租房入学是否占用房东学位；"
                       "学位占用规则属地方招生细则（学位锁定/六年一学位/多校划片等），需按城市文件核实。",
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
