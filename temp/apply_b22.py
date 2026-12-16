#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""第 22 批：POL.json source_url 回填（2 条：住房信贷政策）
核验源：
  A. 中国人民银行 国家金融监督管理总局《关于调整个人住房贷款最低首付款比例政策的通知》(2024-05-17)
     https://www.pbc.gov.cn/zhengwugongkai/4081330/4406346/4693549/5523559/index.html
     已核验：首套商贷最低首付不低于15%、二套不低于25%，省级分行/监管局按因城施策自主确定下限
  B. 住房城乡建设部 中国人民银行 金融监管总局《关于优化个人住房贷款中住房套数认定标准的通知》建房〔2023〕52号
     https://www.gov.cn/zhengce/zhengceku/202308/content_6900164.htm
     已核验：家庭成员在当地名下无成套住房的，不论是否已用贷款购房，均按首套执行（认房不认贷）；纳入一城一策工具箱
"""
import json, io

SHARD = "data/v3/split/shards/POL.json"
PBC = "https://www.pbc.gov.cn/zhengwugongkai/4081330/4406346/4693549/5523559/index.html"
MOHURD52 = "https://www.gov.cn/zhengce/zhengceku/202308/content_6900164.htm"
VERIFIED = "2026-12-16"

PLAN = {
    "BUY-007": {
        "source_url": PBC,
        "legalRef": "中国人民银行、国家金融监督管理总局《关于调整个人住房贷款最低首付款比例政策的通知》（2024年5月17日）",
        "dataRef": "人民银行、金融监管总局差别化住房信贷政策；各省级分行因城施策确定的最低首付比例下限；各银行个人住房贷款合同",
        "source_note": "已核验官方源（中国人民银行官网）：通知明确首套住房商业性个人住房贷款最低首付款比例不低于15%、"
                       "二套不低于25%，省级分行与监管局可在因城施策原则下自主确定辖区下限；具体执行成数以属地当期政策及银行审批为准，"
                       "公积金贷款首付比例另有规定。",
    },
    "OWN-POL-021": {
        "source_url": MOHURD52,
        "legalRef": "住房城乡建设部、中国人民银行、金融监管总局《关于优化个人住房贷款中住房套数认定标准的通知》（建房〔2023〕52号）",
        "dataRef": "建房〔2023〕52号；城市政府指定住房套数查询/认定部门出具的查询结果或认定证明；各城市一城一策执行细则",
        "source_note": "已核验官方源（中国政府网国务院部门文件）：建房〔2023〕52号第一条明确家庭成员在当地名下无成套住房的，"
                       "不论是否已利用贷款购买过住房，银行业金融机构均按首套住房执行住房信贷政策（即认房不认贷）；"
                       "第二条套数由城市政府指定部门查询认定，第三条纳入一城一策工具箱，故各城市执行口径存在差异。",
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
