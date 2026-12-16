#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""第 25 批：POL.json source_url 回填（2 条）
核验源：
  A. 住房和城乡建设部等六部门《关于加强轻资产住房租赁企业监管的意见》（建房规〔2021〕2号）
     https://www.mohurd.gov.cn/gongkai/zc/wjk/art/2021/art_17339_249947.html
     已核验：三、开展住房租赁资金监管——须设1个资金监管账户并备案公示；单次收租金超3个月或单次收押金超1个月的须纳入监管账户
  B. 《公共租赁住房管理办法》（住房和城乡建设部令第11号）
     https://www.mohurd.gov.cn/gongkai/zc/wjk/art/2023/art_17339_775489.html
     已核验：第二十六条 承租人不得擅自装修，确需装修应取得所有权人或运营单位同意；第二十七条第（三）项 破坏或擅自装修拒不恢复原状应退回
"""
import json, io

SHARD = "data/v3/split/shards/POL.json"
MOHURD_ZJ = "https://www.mohurd.gov.cn/gongkai/zc/wjk/art/2021/art_17339_249947.html"
MOHURD_GZF = "https://www.mohurd.gov.cn/gongkai/zc/wjk/art/2023/art_17339_775489.html"
VERIFIED = "2026-12-16"

PLAN = {
    "P3-A1-044": {
        "source_url": MOHURD_ZJ,
        "legalRef": "住房和城乡建设部等六部门《关于加强轻资产住房租赁企业监管的意见》（建房规〔2021〕2号）第三部分「开展住房租赁资金监管」",
        "dataRef": "建房规〔2021〕2号；各城市住房租赁资金监管实施细则（监管银行名单、专户开立与拨付规则）",
        "source_note": "已核验官方源（住房和城乡建设部官网）：建房规〔2021〕2号要求住房租赁企业在商业银行设立1个住房租赁资金监管账户并向住建部门备案、"
                       "通过住房租赁管理服务平台公示；单次收取租金超过3个月、或单次收取押金超过1个月的，租金押金应纳入监管账户。"
                       "各城市落地执行的监管银行、专户开立流程与拨付比例另见属地住建部门实施细则。",
    },
    "PST-DEC-013": {
        "source_url": MOHURD_GZF,
        "legalRef": "《公共租赁住房管理办法》（住房和城乡建设部令第11号）第二十六条、第二十七条第（三）项",
        "dataRef": "住房和城乡建设部令第11号；各城市保障性住房（公租房/保障性租赁住房）装修与退出管理细则",
        "source_note": "已核验官方源（住房和城乡建设部官网）：第二十六条规定承租人不得擅自装修所承租公共租赁住房，确需装修应取得所有权人或其委托运营单位同意；"
                       "第二十七条第（三）项规定破坏或擅自装修拒不恢复原状的应当退回住房。保障性租赁住房、配售型保障房的具体装修标准由属地文件规定。",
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
