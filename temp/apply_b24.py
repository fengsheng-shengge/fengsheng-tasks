#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""第 24 批：POL.json source_url 回填（2 条）
核验源：
  A. 住房和城乡建设部《关于提升房屋网签备案服务效能的意见》（建房规〔2020〕4号）
     https://www.mohurd.gov.cn/gongkai/zc/wjk/art/2020/art_17339_244957.html
     已核验：（八）新建商品房由开发企业、存量房由经纪机构在签订买卖合同时办理网签备案；（九）实现网签即时备案、生成备案编码
  B. 中国人民银行《关于下调个人住房公积金贷款利率的通知》（2025-05-07，自2025-05-08起执行）
     https://www.gov.cn/zhengce/zhengceku/202505/content_7022708.htm
     已核验：首套5年以下2.1%、5年以上2.6%；二套5年以下不低于2.525%、5年以上不低于3.075%
"""
import json, io

SHARD = "data/v3/split/shards/POL.json"
MOHURD_WQ = "https://www.mohurd.gov.cn/gongkai/zc/wjk/art/2020/art_17339_244957.html"
PBC_GJJ = "https://www.gov.cn/zhengce/zhengceku/202505/content_7022708.htm"
VERIFIED = "2026-12-16"

PLAN = {
    "SNG-CONT-058": {
        "source_url": MOHURD_WQ,
        "legalRef": "住房和城乡建设部《关于提升房屋网签备案服务效能的意见》（建房规〔2020〕4号）第（八）（九）项",
        "dataRef": "建房规〔2020〕4号；住建部《关于进一步规范和加强房屋网签备案工作的指导意见》（建房〔2018〕128号）；各城市网签备案办事指南",
        "source_note": "已核验官方源（住房和城乡建设部官网）：建房规〔2020〕4号第（八）项要求新建商品房由开发企业在签订买卖合同时办理网签备案、"
                       "经经纪机构成交的存量房由经纪机构在签约时办理，第（九）项推行网上签约即时备案并生成备案编码；"
                       "该文件未设统一的天数期限，具体时限（如签约后若干日内完成备案）由各城市网签备案办事指南规定。",
    },
    "P3-A2-005": {
        "source_url": PBC_GJJ,
        "legalRef": "中国人民银行《关于下调个人住房公积金贷款利率的通知》（2025年5月7日，自2025年5月8日起执行）",
        "dataRef": "人民银行公积金贷款利率通知；住建部《住房公积金管理条例》；各城市住房公积金管理中心贷款额度与缴存要求细则",
        "source_note": "已核验官方源（中国政府网国务院部门文件）：自2025年5月8日起下调个人住房公积金贷款利率0.25个百分点，"
                       "首套5年以下（含5年）2.1%、5年以上2.6%，二套5年以下不低于2.525%、5年以上不低于3.075%；"
                       "贷款额度上限、缴存月数要求、最高可贷倍数由各城市公积金管委会按《住房公积金管理条例》授权确定，全国无统一额度。",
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
