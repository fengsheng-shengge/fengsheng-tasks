#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""第 27 批：POL.json source_url 回填（2 条·难溯源类攻坚）
核验源：
  A. 中国房地产经纪人网（中国房地产估价师与房地产经纪人学会官网）刊载
     《房地产经纪专业人员职业资格制度暂行规定》《房地产经纪专业人员职业资格考试实施办法》
     https://www.agents.org.cn/content/1116
     已核验：第六条规定人社部、住建部共同负责制度政策；第七条「实行全国统一大纲、统一命题、统一组织的考试制度，原则上每年举行1次考试」；
             考试实施办法第二条规定学会具体负责考试实施
  B. 《商业银行房地产贷款风险管理指引》（银监发〔2004〕57号）全文（中国经济网金融证券频道转载银监会发布稿）
     https://finance.ce.cn/sub/yjhzc/gz/201208/10/t20120810_298727.shtml
     已核验：第三十五条 所有住房贷款贷款成数不超过80%；第三十六条 月房产支出与收入比控制在50%以下（含50%）、
             月所有债务支出与收入比控制在55%以下（含55%）及两项计算公式
"""
import json, io

SHARD = "data/v3/split/shards/POL.json"
AGENTS = "https://www.agents.org.cn/content/1116"
CE_YJ57 = "https://finance.ce.cn/sub/yjhzc/gz/201208/10/t20120810_298727.shtml"
VERIFIED = "2026-12-16"

PLAN = {
    "CAR-EXAM-006": {
        "source_url": AGENTS,
        "legalRef": "《房地产经纪专业人员职业资格制度暂行规定》第六条、第七条；《房地产经纪专业人员职业资格考试实施办法》第二条",
        "dataRef": "人社部、住建部《房地产经纪专业人员职业资格制度暂行规定》及考试实施办法；中国人事考试网当年度考试计划与报考公告",
        "source_note": "已核验官方行业管理网站（中国房地产估价师与房地产经纪人学会）刊载全文：第七条规定房地产经纪人协理、房地产经纪人职业资格实行"
                       "全国统一大纲、统一命题、统一组织的考试制度，原则上每年举行1次，考试实施由学会具体负责。"
                       "具体年度考试日期、报名起止时间、缴费与准考证打印节点以中国人事考试网当年度考试计划及各省住建部门通知为准，非固定日期。",
    },
    "PRE-FINA-054": {
        "source_url": CE_YJ57,
        "legalRef": "《商业银行房地产贷款风险管理指引》（银监发〔2004〕57号）第三十五条、第三十六条",
        "dataRef": "银监发〔2004〕57号；各商业银行个人住房贷款审查办法与地方差别化信贷政策",
        "source_note": "已核验全文（中国经济网转载银监会2004年发布稿，原银监会网站发布页已随机构改革下线）：第三十五条要求所有住房贷款贷款成数不超过80%；"
                       "第三十六条要求月房产支出与收入比控制在50%以下（含50%）、月所有债务支出与收入比控制在55%以下（含55%），"
                       "口径为（本次贷款月还款额+月物业管理费）/月均收入 与 （本次贷款月还款额+月物业管理费+其他债务月均偿付额）/月均收入。"
                       "该指引为监管口径，家庭财务建议的30%—40%属经验区间而非监管规定。",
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
