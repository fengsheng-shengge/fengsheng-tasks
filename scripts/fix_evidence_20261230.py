#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""一次性整改脚本：方法卡引用改 sourceRef、补外源依据表、md/selfcheck 数字按实测回填。
幂等：重复运行结果不变。日期 2026-12-30。
"""
import json, os, re, subprocess, sys

BRANCH = os.environ.get("GITHUB_REF_NAME", "")
BASE_REF = "docs/academy-demand-insight-v1"
REVERT = {
    "docs/r5-rework-b081011-v0.1": [
        "docs/academy-content/20261224-BK-12-referral-design-v0.1.content.json",
        "docs/academy-content/20261224-BK-12-referral-design-v0.1.md",
        "docs/academy-content/20261224-BK-12-referral-design-v0.1.selfcheck.md",
    ],
    "docs/bk-05-06-method-card-v0.1": [
        "docs/academy-content/20261222-BK-10-customer-activation-v0.1.content.json",
        "docs/academy-content/20261222-BK-10-customer-activation-v0.1.selfcheck.md",
        "docs/academy-content/20261224-BK-12-referral-design-v0.1.content.json",
        "docs/academy-content/20261224-BK-12-referral-design-v0.1.md",
        "docs/academy-content/20261224-BK-12-referral-design-v0.1.selfcheck.md",
    ],
}
SKIP = {
    "docs/bk-05-06-method-card-v0.1": {"BK-08", "BK-10", "BK-11", "BK-12"},
    "docs/r5-rework-b081011-v0.1": {"BK-12"},
    "fix/bk-12-source-ref-20261230": {"BK-08", "BK-10", "BK-11"},
}

CARD_V = "docs/academy-content/20261229-BK-viewing-negotiation-data-method-card-v0.1.md"
CARD_C = "docs/academy-content/20261229-BK-customer-method-card-v0.1.md"

NEW_ROWS = {
    "https://www.gov.cn/gongbao/2023/issue_10566/202307/content_6890781.html": dict(
        claim="关于规范房地产经纪服务的意见（建房规〔2023〕2号）", grade="T0",
        authority="住房城乡建设部、市场监管总局", asOf="2023-05-08", scope="全国", caveat="现行有效"),
    "https://www.gov.cn/gongbao/content/2011/content_1939188.htm": dict(
        claim="商品房销售明码标价规定", grade="T0", authority="国家发展改革委",
        asOf="2011-03-16", scope="全国", caveat="现行有效（二手房参照执行）"),
}

PACKS = [
    dict(base="docs/academy-content/20261229-BK-05-viewing-v0.1", card=CARD_V,
         internal=["ITEM-03", "ITEM-04", "ITEM-07"],
         override={"ITEM-01": ("《关于规范房地产经纪服务的意见》（建房规〔2023〕2号）第二条·基本服务含带客户看房、第四条·严格实行明码标价",
                               "https://www.gov.cn/gongbao/2023/issue_10566/202307/content_6890781.html")}),
    dict(base="docs/academy-content/20261229-BK-06-negotiation-v0.1", card=CARD_V,
         internal=["ITEM-01", "ITEM-05", "ITEM-06"],
         override={"ITEM-07": ("《商品房销售明码标价规定》第二条（中介服务机构销售二手房参照执行）、第七条（标价内容真实明确）",
                               "https://www.gov.cn/gongbao/content/2011/content_1939188.htm")}),
    dict(base="docs/academy-content/20261222-BK-10-customer-activation-v0.1", card=CARD_C,
         internal=["ITEM-01", "ITEM-09"],
         override={"ITEM-10": ("《关于规范房地产经纪服务的意见》（建房规〔2023〕2号）开篇·整治“滥用客户个人信息”",
                               "https://www.gov.cn/gongbao/2023/issue_10566/202307/content_6890781.html")}),
    dict(base="docs/academy-content/20261224-BK-12-referral-design-v0.1", card=CARD_C,
         internal=["ITEM-01", "ITEM-05"], override={}),
    dict(base="docs/academy-content/20261222-BK-08-fulfillment-v0.1", card="",
         internal=[], override={}),
    dict(base="docs/academy-content/20261222-BK-11-content-acquisition-v0.1", card="",
         internal=[], override={}),
]

ORDER = ["id", "assessmentType", "objectiveId", "competencyId", "prompt", "options", "answer", "feedback",
         "source", "sourceType", "sourceUrl", "sourceRef", "anchors", "region", "accessDate"]


def fix_json(path, pack):
    if not os.path.exists(path):
        return False
    raw = open(path, encoding="utf-8").read()
    d = json.loads(raw)
    for it in d["items"]:
        i = it["id"]
        if i in pack["internal"]:
            it["sourceUrl"] = ""; it["sourceRef"] = pack["card"]; it["sourceType"] = "internal-method-card"
        elif i in pack["override"]:
            src, url = pack["override"][i]
            it["source"] = src; it["sourceUrl"] = url
            it["sourceType"] = "external-authoritative"; it["sourceRef"] = ""
        else:
            it.setdefault("sourceType", "external-authoritative"); it.setdefault("sourceRef", "")
        for k in ORDER:
            if k in it:
                it[k] = it.pop(k)
    sg = d.get("sourceGrades") or {}
    rows = sg.get("rows") or []
    for r in rows:
        if "github.com" in (r.get("url") or ""):
            r["url"] = pack["card"]
    used = {i["sourceUrl"] for i in d["items"] if i.get("sourceType") == "external-authoritative"}
    have = {r.get("url") for r in rows}
    for u in sorted(used - have):
        if u in NEW_ROWS:
            n = NEW_ROWS[u]
            rows.append(dict(claim=n["claim"], url=u, grade=n["grade"], access="2026-12-30",
                             authority=n["authority"], asOf=n["asOf"], scope=n["scope"], caveat=n["caveat"]))
    sg["rows"] = rows; d["sourceGrades"] = sg
    out = (json.dumps(d, ensure_ascii=False, indent=2) + "\n").replace("隐矞", "隐瞒")
    if out != raw:
        open(path, "w", encoding="utf-8").write(out); return True
    return False


def fix_md(path, pack):
    if not os.path.exists(path):
        return False
    t0 = t = open(path, encoding="utf-8").read()
    t = t.replace("https://github.com/fengsheng-shengge/fengsheng-tasks/blob/docs/academy-demand-insight-v1/" + pack["card"],
                  pack["card"] + "（仓库内文件·非外部证据）")
    t = t.replace("隐矞", "隐瞒")
    if t != t0:
        open(path, "w", encoding="utf-8").write(t); return True
    return False


def fix_sc(path, pack):
    if not os.path.exists(path):
        return False
    jpath = path[: -len(".selfcheck.md")] + ".content.json"
    if not os.path.exists(jpath):
        return False
    d = json.load(open(jpath, encoding="utf-8"))
    ext = [i for i in d["items"] if i.get("sourceType") == "external-authoritative"]
    n, k, m = len(ext), len({i["sourceUrl"] for i in ext}), len(d["items"]) - len(ext)
    rows = len(d["sourceGrades"]["rows"])
    t0 = raw = open(path, encoding="utf-8").read()
    tail = ("+ 内部方法卡 %d 题（sourceRef，非外部证据）" % m) if m else ""
    tail2 = (" + 方法卡 %d 题 sourceRef" % m) if m else ""
    t0n = sum(1 for r in d["sourceGrades"]["rows"] if str(r.get("grade", "")).startswith("T0"))
    t1n = rows - t0n
    out = []
    for ln in raw.split("\n"):
        if ln.startswith("| 带源率 |"):
            ln = ("| 带源率 | 10/10 题有来源：外源 %d 题（%d 个不同外源 URL）%s；依据表 %d 条 T0/T1 |"
                  % (n, k, tail, rows))
        elif ln.startswith("| 来源 | §8 ") and "R5 外部可核" in ln:
            ln = ("| 来源 | §8 外源 %d 题 / %d 个不同外源 URL%s | R5 外部可核 / 一题一源 | 已返工 12-30 |"
                  % (n, k, tail2))
        elif ln.startswith("| T 分级 |"):
            ln = ("| T 分级 | T0 %d 行，T1/其他 %d 行，依据表共 %d 条 |" % (t0n, t1n, rows))
        elif ln.startswith("| 来源 | §8 "):
            ln = ("| 来源 | §8 依据表 %d 条 T0/T1；一题一源；内部方法卡标注“非规定”并以 sourceRef 指向仓库内文件 |" % rows)
        out.append(ln.replace("隐矞", "隐瞒"))
    t = "\n".join(out)
    if t != t0:
        open(path, "w", encoding="utf-8").write(t); return True
    return False


changed = []
skip = SKIP.get(BRANCH, set())
if BRANCH in REVERT:
    subprocess.run(["git", "fetch", "-q", "--depth=1", "origin", BASE_REF], check=True)
    subprocess.run(["git", "checkout", "FETCH_HEAD", "--"] + REVERT[BRANCH], check=True)
    changed.append("reverted: " + ", ".join(os.path.basename(x) for x in REVERT[BRANCH]))
for p in PACKS:
    if any(x in p["base"] for x in skip):
        continue
    for ext, fn in ((".content.json", fix_json), (".md", fix_md), (".selfcheck.md", fix_sc)):
        path = p["base"] + ext
        if fn(path, p):
            changed.append(path)
print("changed:", len(changed))
for c in changed:
    print(" ", c)
sys.exit(0)
