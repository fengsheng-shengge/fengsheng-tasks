#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""第 30 批：A_LOCAL 属地类单例打样（北京海淀 / 深圳）——正例回填 + 反向对照

正向回填（取得可核验官方全文，条款关键词命中）：
  P2-C1-011 六年一学位            -> 海淀区人民政府《关于2026年义务教育阶段入学工作的实施意见》
  PRE-SCH-002 六年一学位影响大吗   -> 同上（含法源名纠错：原引京教基二〔2017〕9号有误且不含该条款）
  PRE-SCH-020 深圳积分入学怎么算   -> 深圳市教育局《关于做好2026年普通中小学招生入学工作的通知》

反向对照（核验后仍不落源，仅更新 source_note 留痕）：
  P2-C1-020 信息采集是什么时候开始 -> 市/区文件仅要求“按期”参加采集，具体采集起止时间由
                                     北京市义务教育入学服务平台年度公告发布，本轮未取得该公告页
"""
import json
import io

SHARD = "data/v3/split/shards/POL.json"
DATE = "2026-12-16"
MARK = "【缺源治理标注 2026-12-16】"

HD_URL = "https://zyk.bjhd.gov.cn/jbdt/auto4555_51851/auto4555_57653/auto4555/auto4555/202604/t20260430_4813596.shtml"
SZ_URL = "https://szeb.sz.gov.cn/home/zdyw/xwsq/xwsq_zcwj/content/post_12819486.html"

FILL = {
    "P2-C1-011": {
        "source_url": HD_URL,
        "source": "北京市海淀区人民政府（政府信息公开）",
        "source_raw": "地方政府规范性文件",
        "authority": "official",
        "source_note": (
            "已核验官方源：海淀区人民政府《关于2026年义务教育阶段入学工作的实施意见》（2026-04-30 发布）"
            "“持续完善入学方式”第2项载明：将适龄儿童入学登记地址、就读学校信息与2021年以来该登记地址入学信息比对，"
            "自该登记地址对应住房用于登记入学之年起，原则上六年内只提供一个登记入学学位；学位占用后不再对应登记入学划片学校，"
            "以多校划片方式入学（符合国家生育政策的适龄儿童除外）；同一文件另载“九年一贯制学校九年一学位”。"
            "注意：六年一学位由区级细则明确，北京市级入学意见未载该条，其他城市须按其属地文件核验，本条源为海淀区口径。"
        ),
    },
    "PRE-SCH-002": {
        "source_url": HD_URL,
        "source": "北京市海淀区人民政府（政府信息公开）",
        "source_raw": "地方政府规范性文件",
        "authority": "official",
        "source_note": (
            "已核验官方源：海淀区人民政府《关于2026年义务教育阶段入学工作的实施意见》明确“六年一学位”——"
            "登记入学学位六年内原则上只提供一个，占用后不再对应划片学校而以多校划片方式入学（符合国家生育政策除外）；"
            "并配套“九年一贯制学校九年一学位”“2019-01-01后新取得不动产权证书的住房电脑派位多校划片”。"
            "法源名纠错：原注引“京教基二〔2017〕9号”文号有误且该文不含本条款，本条改引上述区级实施意见官方页；"
            "该政策为区级细则，非全国统一规定，其他城市按其属地文件核验。"
        ),
    },
    "PRE-SCH-020": {
        "source_url": SZ_URL,
        "source": "深圳市教育局（深圳政府在线）",
        "source_raw": "地方政府规范性文件",
        "authority": "official",
        "source_note": (
            "已核验官方源：《深圳市教育局关于做好2026年普通中小学招生入学工作的通知》"
            "“坚持免试就近入学、积分入学”第2项载明：各区优化积分入学实施细则并在招生实施前报市教育局备案，"
            "积分项目包括户籍、居住时间、社会保险缴交时间、住房类别等，按积分情况和招生计划安排学位，"
            "实行积分标准、积分结果、学位安排“三公开”。市级文件仅规定积分项目构成，具体分值算法以各区细则为准，"
            "使用时须落到目标区现行细则。"
        ),
        "legalRef": "《深圳市教育局关于做好2026年普通中小学招生入学工作的通知》“坚持免试就近入学、积分入学”第2项；各区积分入学实施细则",
    },
}

KEEP = {
    "P2-C1-020": (
        "【反向对照｜2026-12-16】本轮已核验北京市教委《关于2026年义务教育阶段入学工作的意见》（京教基二〔2026〕7号）"
        "与海淀区2026年实施意见：两份文件仅要求适龄儿童“按期”登录北京市义务教育入学服务平台参加学龄人口信息采集，"
        "未载明具体采集起止日期，该时间由平台年度公告发布；本轮未取得可核验的采集时间公告官方页，"
        "故本条维持缺源（不落 source_url）。待取得官方公告后回填。"
    )
}


def main():
    with io.open(SHARD, encoding="utf-8") as f:
        data = json.load(f)

    hit = []
    for e in data:
        i = e.get("id")
        if i in FILL:
            e.update(FILL[i])
            e["lastVerified"] = DATE
            e.pop("source_status", None)
            e.pop("missing_class", None)
            e["noteVerified"] = DATE
            hit.append(i)
        elif i in KEEP:
            e["source_note"] = KEEP[i] + ("" if not e.get("source_note") else "（原注：" + e["source_note"] + "）")
            e["source_status"] = "missing"
            e["missing_class"] = "A_LOCAL"
            e["noteVerified"] = DATE
            hit.append(i)

    with io.open(SHARD, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")

    total = len(data)
    filled = sum(1 for e in data if (e.get("source_url") or "").strip())
    print("本批处理:", hit)
    print("coverage %d/%d = %.1f%%" % (filled, total, filled / total * 100))


if __name__ == "__main__":
    main()
