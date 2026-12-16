#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""第 23 批：POL.json source_url 回填（4 条）
核验源：
  A. 建房〔2023〕52号《关于优化个人住房贷款中住房套数认定标准的通知》
     https://www.gov.cn/zhengce/zhengceku/202308/content_6900164.htm （本轮已核验）
  B. 《中华人民共和国民法典》全文（全国人大常委会公报 2020年第6号 PDF）
     http://www.npc.gov.cn/wxzlhgb/c27214/gb2020/202006/P020230313538731037747.pdf
     已核验：第七百零三条（租赁合同定义）、第七百三十四条（租赁期限届满承租人继续使用、优先承租权）
  C. 《中华人民共和国社会保险法》
     https://www.gov.cn/guoqing/2021-10/29/content_5647616.htm
     已核验：第五十八条（用人单位30日内登记；无雇工个体工商户、非全日制及其他灵活就业人员自行申请登记）
"""
import json, io

SHARD = "data/v3/split/shards/POL.json"
MOHURD52 = "https://www.gov.cn/zhengce/zhengceku/202308/content_6900164.htm"
CIVIL = "http://www.npc.gov.cn/wxzlhgb/c27214/gb2020/202006/P020230313538731037747.pdf"
SOCIAL = "https://www.gov.cn/guoqing/2021-10/29/content_5647616.htm"
VERIFIED = "2026-12-16"

PLAN = {
    "P3-A2-009": {
        "source_url": MOHURD52,
        "legalRef": "住房城乡建设部、中国人民银行、金融监管总局《关于优化个人住房贷款中住房套数认定标准的通知》（建房〔2023〕52号）第一条",
        "dataRef": "建房〔2023〕52号；城市政府指定住房套数查询/认定部门出具的认定证明；各城市一城一策细则",
        "source_note": "已核验官方源（中国政府网国务院部门文件）：建房〔2023〕52号第一条规定家庭成员在当地名下无成套住房的，"
                       "不论是否已利用贷款购买过住房，银行业金融机构均按首套住房执行住房信贷政策，即“认房不认贷”；"
                       "第三条明确该政策纳入“一城一策”工具箱，各城市落地时间与口径可能不同，以贷款银行属地执行为准。",
    },
    "P3-A2-019": {
        "source_url": MOHURD52,
        "legalRef": "住房城乡建设部、中国人民银行、金融监管总局《关于优化个人住房贷款中住房套数认定标准的通知》（建房〔2023〕52号）第一、二条",
        "dataRef": "建房〔2023〕52号；城市政府指定部门出具的家庭住房套数查询结果或认定证明",
        "source_note": "已核验官方源（中国政府网国务院部门文件）：首套认定以“家庭成员在当地名下无成套住房”为标准，"
                       "家庭成员含借款人、配偶及未成年子女；套数由城市政府指定责任部门依申请查询并出具认定证明，"
                       "银行据此执行首套或二套信贷政策。",
    },
    "P3-A1-038": {
        "source_url": CIVIL,
        "legalRef": "《中华人民共和国民法典》第三编合同·第十四章租赁合同（第七百零三条至第七百三十四条）",
        "dataRef": "《中华人民共和国民法典》租赁合同章；最高人民法院关于审理城镇房屋租赁合同纠纷案件的相关司法解释",
        "source_note": "已核验官方源（全国人大常委会公报2020年第6号民法典全文 PDF）：第七百零三条界定租赁合同，"
                       "第七百零五条租赁期限不得超过二十年，第七百三十四条明确租赁期限届满承租人继续使用且出租人未提出异议的"
                       "原租赁合同继续有效、承租人有以同等条件优先承租的权利；写字楼租赁纠纷的处理规则依该章及司法解释适用。",
    },
    "RENT-085": {
        "source_url": SOCIAL,
        "legalRef": "《中华人民共和国社会保险法》第五十八条（用人单位30日内办理参保登记；灵活就业人员可自行申请登记）",
        "dataRef": "《中华人民共和国社会保险法》；各省灵活就业人员参加企业职工基本养老保险/职工医保的属地实施细则",
        "source_note": "已核验官方源（中国政府网）：社会保险法第五十八条规定用人单位应当自用工之日起三十日内为职工办理社会保险登记，"
                       "无雇工个体工商户、非全日制从业人员及其他灵活就业人员可自行向社保经办机构申请登记；"
                       "是否允许在非户籍地以灵活就业身份参保、以及租房与参保的关联，由各省属地细则确定，"
                       "多数省份已放开就业地参保的户籍限制，具体以当地社保经办机构口径为准。",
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
