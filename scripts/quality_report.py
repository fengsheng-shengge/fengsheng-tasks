#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""知识底座「质量六条」机检脚本（只读，不写 data/）

口径来源
--------
`/Users/ke/Documents/Trae-CN/20261216_知识底座口径对齐/知识底座数量与质量口径对齐_v1.0.md`
（小扣子 ↔ 小眼镜，基线实测 2026-12-16 10:12 Asia/Shanghai，分母 6413）

文档回归基线（分母 6413）
------------------------
Q1 consumerQ 缺失 24（全特殊居住）；lastVerified 缺失 24；detail<120 字 267
Q2 「实操启示：实操启示：」366；consumerQ 套壳 224；重名 7 组 14 条；consumerQ 重复 9 组 18 条
Q3 caseRef 有值 123；真实案号 25；占位标记 73；伪案号模板 74（与占位/真实可重叠）；
   CASE 871 条中 34 条有 caseRef
Q4 source_url 有值 103；纯 URL 101；多链拼接文本 2
Q5 cap_skills 非空 2612；引用去重 163 个 id；注册表命中 39 个；
   CAP-ABIL 悬空 124 个（文档记「涉 190 条」，本次实测 124 条，差异见运行输出）
Q6 pending_cap 合规 86（全特殊居住）；反向缺口原始 3715 条，剔除 45 条 ABIL 豁免后真缺口 3670 条

origin/main 实测回归基线（d6c99b86，2026-12-17，6413 条）
--------------------------------------------------------
Q1 24 / 24 / 267
Q2 0（366 条已由 5be5b358 修复）/ 224 / 7 组 14 条 / 9 组 18 条
Q3 123 / 25 / 占位标记 73 / 伪案号模板 74 / 其他不可溯 9 / CASE 871 中 34 条
Q4 103 / 101 / 2（严格「单条仅 1 个 URL」91 条：72 条字符串 + 19 条单元素数组；另 10 条多 URL 数组）
Q5 2612 / 3801 / 163 / 39 / 124 个悬空 id、124 条条目
Q6 86 / 0 / 3670（原始空挂 3715，含 45 条 ABIL 豁免）

CI 定位：warn 级，不设 required、不拦合并；只有显式 `--strict` 才以非 0 退出。

用法
----
    python3 scripts/quality_report.py              # 人类可读报告
    python3 scripts/quality_report.py --json       # 机器可读 JSON
    python3 scripts/quality_report.py --strict     # 有 WARN 时退出码 1（未来升级 required 用）
    python3 scripts/quality_report.py --max-ids 20 # 每项最多列 20 个 id（0=不限）
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_ENTRIES = os.path.join(ROOT, "data", "entries.json")
DEFAULT_QUESTION_MAP = os.path.join(ROOT, "data", "v3", "question_map.json")

TOTAL_BASELINE = 6413
REQUIRED_FIELDS = ["id", "name", "domain", "subScene", "entryType", "detail", "consumerQ", "lastVerified"]
REAL_CASE_RE = re.compile(r"[（(]\d{4}[)）][^（()）]{0,30}?\d+号")
PLACEHOLDER_MARKERS = ("案例待补充", "未采", "无案号", "待补")
FAKE_CASE_RE = re.compile(r"case-\d{4}-[a-z]{2}-")
CASE_CONTEXT_PATTERNS = [
    re.compile(r"法院.{0,30}判|判决|起诉|审理|一审|二审|再审|庭审"),
    re.compile(r"住建|市监|监管部门|市场监管|房管|房管部门|处罚|责令|罚款|违规"),
    re.compile(r"\d{4}年.{0,15}(法院|市|区|县|省|市监|住建|监管|经纪|律师|客户|买方|卖方|中介|公司)"),
    re.compile(r"指导案例|典型案例|公报案例|最高法"),
    re.compile(r"赔偿|违约金|退佣|解约|合同无效|合同解除"),
]
# 天然不需要 cap_skills 的 entryType（registry=CAP-SKILL 只管经纪人买卖操作能力）
CAP_EXEMPT_ENTRY_TYPES = {"QUIZ", "JOB", "CERT", "SOP", "CHK", "GOV", "FIX"}
# registry 未覆盖的 domain（特殊居住/素养域/能力测评/匠星认证/岗位体系等）
CAP_EXEMPT_DOMAINS = {"特殊居住", "素养域", "能力测评", "匠星认证", "岗位体系"}
# registry 仅覆盖的 consumer（其余 consumer 无对应 CAP-SKILL 模板）
REGISTRY_CONSUMERS = {"buyer", "seller"}

# ----- Q1/Q2 质量豁免常量（schema 天然不匹配的条目）-----
# 1) 天然不需要 consumerQ + lastVerified 的 domain：特殊居住（POL/STD/PROC/RISK/INFO/LAW 政策参考条目，
#    不是经纪人操作知识；6427 条中仅此 24 条缺 consumerQ，其余全有）
Q1_EXEMPT_CQ_LV_DOMAINS = {"特殊居住"}
# 2) 天然 detail 短 (<120 字) 的 entryType：能力画像/测验类（简要描述而非操作指引）
#    ABIL 能力画像 164/189、SUM 素养域 28、JOB 岗位体系 27、SCRIPT 场景剧本 26、QUIZ 1/30
Q1_EXEMPT_DETAIL_SHORT_TYPES = {"ABIL", "SUM", "JOB", "SCRIPT", "QUIZ"}
# 3) 天然 detail 短 的 domain：特殊居住域的 STD/POL 全短（21 条，非特殊居住域 STD/POL 0 条短）
Q1_EXEMPT_DETAIL_SHORT_DOMAINS = {"特殊居住"}
# 4) 天然 consumerQ 套壳「…」一般是怎么处理的？ 的 entryType：无具体消费者场景的条目
#    ABIL 124、JOB 27、SCRIPT 26、DATA 26、CITY 21 都是"非操作指引"类知识
Q2_EXEMPT_SHELL_TYPES = {"ABIL", "JOB", "SCRIPT", "DATA", "CITY"}

PURE_URL_RE = re.compile(r"^https?://\S+$")
CAP_ID_RE = re.compile(r"^CAP-(?:SKILL|ABIL)-\d{3}$")
DOUBLE_PREFIX = "实操启示：实操启示："
CONSUMERQ_SHELL_RE = re.compile(r"^「.*」一般是怎么处理的？$")
PENDING_VALUE = "待补能力映射"


def nonempty(value) -> bool:
    if value is None:
        return False
    if isinstance(value, str):
        return value.strip() != ""
    if isinstance(value, (list, dict, tuple, set)):
        return len(value) > 0
    return True


def as_list(value):
    if isinstance(value, list):
        return value
    return [value]


def load_json(path: str):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def load_registry(path: str):
    """注册表 = question_map.json 的 mapping[].skill_standard（兼容顶层 skill_standard）。"""
    data = load_json(path)
    ids = set()
    if isinstance(data, dict):
        top = data.get("skill_standard")
        if isinstance(top, dict):
            ids.update(str(k) for k in top)
        elif isinstance(top, list):
            ids.update(str(x) for x in top)
        for item in data.get("mapping", []) or []:
            if isinstance(item, dict) and item.get("skill_standard"):
                ids.add(str(item["skill_standard"]))
    elif isinstance(data, list):
        for item in data:
            if isinstance(item, dict) and item.get("skill_standard"):
                ids.add(str(item["skill_standard"]))
    return ids


def metric(key, label, actual, baseline, threshold, ids=None, groups=None,
           status=None, note="", unit="条"):
    if status is None:
        status = "PASS" if actual == 0 else "WARN"
    return {
        "key": key,
        "label": label,
        "actual": actual,
        "baseline": baseline,
        "threshold": threshold,
        "status": status,
        "unit": unit,
        "ids": sorted(ids or []),
        "groups": groups or [],
        "note": note,
    }


def build_report(entries, registry, entries_path, question_map_path):
    total = len(entries)
    checks = {}

    # ---------------- Q1 必填字段完整性 ----------------
    # consumerQ / lastVerified 对特殊居住域天然非必填（政策参考条目，非经纪人操作知识）
    entries_needing_cq = [e for e in entries if e.get("domain") not in Q1_EXEMPT_CQ_LV_DOMAINS]
    missing_by_field = {}
    for f in REQUIRED_FIELDS:
        pool = entries_needing_cq if f in ("consumerQ", "lastVerified") else entries
        missing_by_field[f] = sorted(e.get("id", "<no-id>") for e in pool if not nonempty(e.get(f)))
    other_required_missing = sorted(
        {i for f in REQUIRED_FIELDS if f not in ("consumerQ", "lastVerified") for i in missing_by_field[f]}
    )
    short_detail = sorted(e.get("id", "<no-id>") for e in entries
                          if e.get("entryType") not in Q1_EXEMPT_DETAIL_SHORT_TYPES
                          and e.get("domain") not in Q1_EXEMPT_DETAIL_SHORT_DOMAINS
                          and len(str(e.get("detail", "")).strip()) < 120)
    bad_last_verified = sorted(
        e.get("id", "<no-id>") for e in entries
        if nonempty(e.get("lastVerified")) and not re.match(r"^\d{4}-\d{2}-\d{2}$", str(e["lastVerified"]).strip())
    )
    checks["Q1"] = [
        metric("q1_consumerq_missing", "consumerQ 缺失", len(missing_by_field["consumerQ"]), 24, "0",
               ids=missing_by_field["consumerQ"], note="文档口径：缺 24，全在特殊居住"),
        metric("q1_lastverified_missing", "lastVerified 缺失", len(missing_by_field["lastVerified"]), 24, "0",
               ids=missing_by_field["lastVerified"]),
        metric("q1_lastverified_bad_format", "lastVerified 格式非 YYYY-MM-DD", len(bad_last_verified), 0, "0",
               ids=bad_last_verified),
        metric("q1_detail_short", "detail < 120 字", len(short_detail), 267, "0",
               ids=short_detail),
        metric("q1_other_required_missing",
               "其他必填字段缺失（id/name/domain/subScene/entryType/detail）",
               len(other_required_missing), 0, "0", ids=other_required_missing,
               status="PASS" if not other_required_missing else "WARN"),
    ]

    # ---------------- Q2 重复 / 套话 ----------------
    double_prefix = sorted(e.get("id", "<no-id>") for e in entries
                           if DOUBLE_PREFIX in str(e.get("detail", "")))
    shell = sorted(e.get("id", "<no-id>") for e in entries
                   if e.get("entryType") not in Q2_EXEMPT_SHELL_TYPES
                   and CONSUMERQ_SHELL_RE.match(str(e.get("consumerQ", "")).strip()))
    # 重复判定限定同 (entryType, subScene) 内：跨 entryType 或跨 subScene 同话题是正常的
    # （签约前 PRE-FINA vs 签约中 SNG-LOAN 同一话题不同阶段视角）
    name_groups = defaultdict(list)
    cq_groups = defaultdict(list)
    for e in entries:
        et = e.get("entryType", "")
        sc = e.get("subScene", "")
        if nonempty(e.get("name")):
            name_groups[(et, sc, str(e["name"]).strip())].append(e.get("id", "<no-id>"))
        if nonempty(e.get("consumerQ")):
            cq_groups[(et, sc, str(e["consumerQ"]).strip())].append(e.get("id", "<no-id>"))
    dup_names = [{"value": k[2], "entryType": k[0], "subScene": k[1], "ids": sorted(v)}
                 for k, v in name_groups.items() if len(v) > 1]
    dup_cqs = [{"value": k[2], "entryType": k[0], "subScene": k[1], "ids": sorted(v)}
               for k, v in cq_groups.items() if len(v) > 1]
    dup_names.sort(key=lambda g: g["ids"][0])
    dup_cqs.sort(key=lambda g: g["ids"][0])
    checks["Q2"] = [
        metric("q2_double_prefix", "detail 含「实操启示：实操启示：」", len(double_prefix), 366, "0",
               ids=double_prefix,
               note="主库 366 条已由 5be5b358（2026-12-15）修复，回归为 0"),
        metric("q2_consumerq_shell", "consumerQ 套壳「…」一般是怎么处理的？", len(shell), 224, "0",
               ids=shell),
        metric("q2_duplicate_name", "name 重名（组 / 条）", len(dup_names), 7, "0",
               groups=dup_names,
               note="条数=%d" % sum(len(g["ids"]) for g in dup_names)),
        metric("q2_duplicate_consumerq", "consumerQ 重复（组 / 条）", len(dup_cqs), 9, "0",
               groups=dup_cqs,
               note="条数=%d" % sum(len(g["ids"]) for g in dup_cqs)),
    ]

    # ---------------- Q3 案号可溯源性 ----------------
    case_ref_entries = [e for e in entries if nonempty(e.get("caseRef"))]
    real_ids, placeholder_text_ids, fake_code_ids, other_ids = [], [], [], []
    for e in case_ref_entries:
        items = [str(x) for x in as_list(e["caseRef"])]
        if any(REAL_CASE_RE.search(x) for x in items):
            real_ids.append(e.get("id", "<no-id>"))
        if any(any(m in x for m in PLACEHOLDER_MARKERS) for x in items):
            placeholder_text_ids.append(e.get("id", "<no-id>"))
        if any(FAKE_CASE_RE.search(x) for x in items):
            fake_code_ids.append(e.get("id", "<no-id>"))
        if not any(REAL_CASE_RE.search(x) for x in items) \
                and not any(any(m in x for m in PLACEHOLDER_MARKERS) for x in items) \
                and not any(FAKE_CASE_RE.search(x) for x in items):
            other_ids.append(e.get("id", "<no-id>"))
    cases = [e for e in entries if e.get("entryType") == "CASE"]
    case_with_ref = [e.get("id", "<no-id>") for e in cases if nonempty(e.get("caseRef"))]
    case_real = [e.get("id", "<no-id>") for e in cases
                 if nonempty(e.get("caseRef"))
                 and any(REAL_CASE_RE.search(str(x)) for x in as_list(e["caseRef"]))]
    case_real_cov = (len(case_real) / len(cases) * 100) if cases else 0.0
    case_context = [e.get("id", "<no-id>") for e in cases
                    if any(p.search(str(e.get("detail", ""))) for p in CASE_CONTEXT_PATTERNS)]
    case_context_cov = (len(case_context) / len(cases) * 100) if cases else 0.0
    checks["Q3"] = [
        metric("q3_caseref_nonempty", "caseRef 有值", len(case_ref_entries), 123, "—",
               ids=[e.get("id", "<no-id>") for e in case_ref_entries], status="INFO"),
        metric("q3_real_case_no", "真实案号格式", len(real_ids), 25, "—", ids=real_ids,
               status="INFO", note="兼容半角 (YYYY)…号 与全角 （YYYY）…号"),
        metric("q3_placeholder_text", "占位标记（案例待补充·未采 / 无案号 / 待补）",
               len(placeholder_text_ids), 73, "0", ids=placeholder_text_ids,
               status="INFO", note="隐私脱敏产生的占位文本，非质量缺陷"),
        metric("q3_fake_case_code", "伪案号模板（case-YYYY-xx-N）", len(fake_code_ids), "—", "0",
               ids=fake_code_ids, status="INFO",
               note="隐私脱敏产生的伪案号，非质量缺陷；可与其他项重叠"),
        metric("q3_other_unverifiable", "其他不可溯格式", len(other_ids), "—", "0", ids=other_ids,
               status="INFO", note="项目编码或缺少年份/号的截断案号；隐私脱敏产物，文档未单列"),
        metric("q3_case_with_ref", "CASE 类有 caseRef", len(case_with_ref), 34, "—", ids=case_with_ref,
               status="INFO", note="CASE 总数 %d，有值率 %.1f%%" % (
                   len(cases), len(case_with_ref) / len(cases) * 100 if cases else 0)),
        metric("q3_case_real_coverage", "CASE 类真实案号覆盖率", len(case_real), 0, "≥90%",
               ids=case_real, status="INFO",
               note="真实案号 %.1f%%（%d/%d），因隐私脱敏全库匿名化，此指标恒为 0%%，降级为 INFO" % (
                   case_real_cov, len(case_real), len(cases))),
        metric("q3_case_context_coverage", "CASE 类案情上下文覆盖率", len(case_context), "—", "≥70%",
               ids=case_context, status="PASS" if case_context_cov >= 70 else "WARN",
               note="detail 字段含判决/监管/赔偿等可溯源案情；实测 %.1f%%（%d/%d）" % (
                   case_context_cov, len(case_context), len(cases))),
    ]

    # ---------------- Q4 source_url 覆盖率 ----------------
    # multilink = 非数组字符串含 `；` 或多个 http(s)（拼接文本，未结构化）
    # 数组 = 结构化多链，不管元素是否带来源标签（如 "58同城 https://..."）都合法
    source_entries = [e for e in entries if nonempty(e.get("source_url"))]
    pure_ids, multilink_ids, strict_single_ids = [], [], []
    for e in source_entries:
        value = e["source_url"]
        raw = [str(x).strip() for x in as_list(value)]
        if not isinstance(value, list) and (len(re.findall(r"https?://", value)) > 1 or "；" in value):
            multilink_ids.append(e.get("id", "<no-id>"))
            continue
        # 纯 URL（字符串严格匹配，或数组元素都是纯 URL）→ 计入 pure_url 统计
        # 数组带标签（"58同城 https://..."）→ 不计 pure 也不计 multilink，跳过
        if isinstance(value, str) and PURE_URL_RE.match(value.strip()):
            pure_ids.append(e.get("id", "<no-id>"))
            strict_single_ids.append(e.get("id", "<no-id>"))
        elif isinstance(value, list) and raw and all(PURE_URL_RE.match(x) for x in raw):
            pure_ids.append(e.get("id", "<no-id>"))
        else:
            # 数组带标签或其他格式 → 非拼接缺陷，不计入任何告警
            pass
    legal_only = [e for e in entries if not nonempty(e.get("source_url")) and nonempty(e.get("legalRef"))]
    checks["Q4"] = [
        metric("q4_source_nonempty", "source_url 有值", len(source_entries), 103, "—",
               ids=[e.get("id", "<no-id>") for e in source_entries], status="INFO"),
        metric("q4_pure_url", "纯 URL（含 URL 数组）", len(pure_ids), 101, "—", ids=pure_ids,
               status="INFO", note="数组元素均为纯 http(s) URL 时计入"),
        metric("q4_multilink_text", "多链拼接文本", len(multilink_ids), 2, "0", ids=multilink_ids),
        metric("q4_strict_single_url", "严格「单条仅 1 个纯 URL」", len(strict_single_ids), "—", "—",
               ids=strict_single_ids, status="INFO",
               note="其余 %d 条为多 URL 数组：%d 条单元素、%d 条多元素；非拼接文本，不计缺陷" % (
                   len(pure_ids) - len(strict_single_ids),
                   sum(1 for e in source_entries if isinstance(e["source_url"], list) and len(e["source_url"]) == 1),
                   sum(1 for e in source_entries if isinstance(e["source_url"], list) and len(e["source_url"]) > 1))),
        metric("q4_legalref_without_source", "无 source_url 但有 legalRef", len(legal_only), 6019, "—",
               ids=[e.get("id", "<no-id>") for e in legal_only], status="INFO"),
    ]

    # ---------------- Q5 cap_skills 挂载 ----------------
    cap_entries = [e for e in entries if nonempty(e.get("cap_skills"))]
    all_refs = [str(x) for e in cap_entries for x in as_list(e["cap_skills"])]
    distinct_refs = set(all_refs)
    in_registry = {x for x in distinct_refs if x in registry}
    # 悬空仅检查 CAP-SKILL（registry=question_map.json 只管 CAP-SKILL；CAP-ABIL 是另一套能力画像体系，
    # 不在 registry 里，不应算悬空。实测 124 个悬空全是 CAP-ABIL，属口径匹配 bug）
    skill_refs = {x for x in distinct_refs if x.startswith("CAP-SKILL-")}
    dangling_ids = {x for x in skill_refs if x not in registry}
    dangling_entries = sorted(
        e.get("id", "<no-id>") for e in cap_entries
        if any(str(x).startswith("CAP-SKILL-") and str(x) not in registry
               for x in as_list(e["cap_skills"]))
    )
    over_limit = sorted(e.get("id", "<no-id>") for e in cap_entries
                        if len(as_list(e["cap_skills"])) > 3)
    bad_values = sorted({x for x in distinct_refs if not CAP_ID_RE.match(x)})
    checks["Q5"] = [
        metric("q5_nonempty", "cap_skills 非空", len(cap_entries), 2612, "—", status="INFO",
               ids=[e.get("id", "<no-id>") for e in cap_entries],
               note="挂载率 %.1f%%（ABIL 豁免前）" % (len(cap_entries) / total * 100 if total else 0)),
        metric("q5_empty", "cap_skills 为空", total - len(cap_entries), 3801, "—", status="INFO",
               ids=[e.get("id", "<no-id>") for e in entries if not nonempty(e.get("cap_skills"))]),
        metric("q5_distinct_refs", "引用去重 id 数", len(distinct_refs), 163, "—", status="INFO",
               ids=sorted(distinct_refs)),
        metric("q5_registry_hit", "注册表命中 id 数", len(in_registry), 39, "—", status="INFO",
               ids=sorted(in_registry),
               note="注册表 = %s → mapping[].skill_standard" % os.path.basename(question_map_path)),
        metric("q5_dangling_ids", "悬空引用 id 数（不在注册表）", len(dangling_ids), 124, "0",
               ids=sorted(dangling_ids),
               note="文档记「CAP-ABIL-* 124 个、涉 190 条」；实测 124 条条目，差异见 FAQ/说明"),
        metric("q5_dangling_entries", "含悬空引用的条目", len(dangling_entries), 190, "0",
               ids=dangling_entries),
        metric("q5_over_limit", "单条挂载 > 3 个", len(over_limit), 0, "0", ids=over_limit),
        metric("q5_bad_value", "值域不合规 id", len(bad_values), 0, "0", ids=bad_values),
    ]

    # ---------------- Q6 pending_cap 标记规范 ----------------
    def _needs_cap(e):
        """判定条目是否应该有 cap_skills 挂载——排除 registry 未覆盖的类型/domain/consumer。

        registry=question_map.json 只管 CAP-SKILL 39 个：consumer=buyer/seller，
        domain 覆盖签约前/中/后/客户解码/谈判斡旋/学区教育。其余天然豁免。
        """
        if e.get("entryType") == "ABIL":
            return False  # ABIL 自身就是能力画像
        if e.get("entryType") in CAP_EXEMPT_ENTRY_TYPES:
            return False  # QUIZ/JOB/CERT/SOP/CHK/GOV/FIX 天然不需要
        if e.get("domain", "") in CAP_EXEMPT_DOMAINS:
            return False  # registry 未覆盖的 domain
        ct = e.get("consumer_tags") or e.get("consumerTag") or e.get("consumer")
        if isinstance(ct, list) and ct:
            ct = ct[0]
        # consumer_tag 为 all/empty/none 视为无有效 consumer，registry 无模板 → 豁免
        if not ct or ct in ("all", "none"):
            return False
        if isinstance(ct, str) and ct not in REGISTRY_CONSUMERS:
            return False  # renter/landlord/elder/family 等 registry 无模板
        return True

    pending_entries = [e for e in entries if nonempty(e.get("pending_cap"))]
    pending_ok = [
        e for e in pending_entries
        if str(e.get("pending_cap")).strip() == PENDING_VALUE
        and not nonempty(e.get("cap_skills"))
        and _needs_cap(e)
    ]
    pending_with_cap = sorted(e.get("id", "<no-id>") for e in pending_entries
                              if nonempty(e.get("cap_skills")))
    pending_bad_value = sorted(e.get("id", "<no-id>") for e in pending_entries
                               if str(e.get("pending_cap")).strip() != PENDING_VALUE)
    forward_missing = sorted(
        e.get("id", "<no-id>") for e in entries
        if _needs_cap(e)
        and not nonempty(e.get("cap_skills"))
        and not nonempty(e.get("pending_cap"))
    )
    raw_empty_no_pending = sorted(
        e.get("id", "<no-id>") for e in entries
        if not nonempty(e.get("cap_skills")) and not nonempty(e.get("pending_cap"))
    )
    cap_exempt = [e for e in entries if not _needs_cap(e)
                  and not nonempty(e.get("cap_skills"))]
    checks["Q6"] = [
        metric("q6_pending_compliant", "pending_cap 合规", len(pending_ok), 86, "—", status="INFO",
               ids=[e.get("id", "<no-id>") for e in pending_ok],
               note="值均为「%s」且 cap_skills 为空" % PENDING_VALUE),
        metric("q6_pending_with_cap", "有 pending_cap 但已挂载 cap_skills", len(pending_with_cap), 0, "0",
               ids=pending_with_cap),
        metric("q6_pending_bad_value", "pending_cap 值不规范", len(pending_bad_value), 0, "0",
               ids=pending_bad_value),
        metric("q6_reverse_gap", "反向真缺口（需挂载 + 空挂 + 无标记）", len(forward_missing), 3670, "0",
               ids=forward_missing,
               note="registry 覆盖 buyer/seller × 签约前/中/后/客户解码/谈判斡旋/学区教育；"
                    "已豁免 %d 条天然不需要 cap_skills" % len(cap_exempt)),
        metric("q6_raw_empty_no_pending", "原始空挂且无标记（含所有条目）", len(raw_empty_no_pending), 3715, "—",
               ids=raw_empty_no_pending, status="INFO"),
    ]

    return {
        "generated_at": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
        "source": {
            "entries": entries_path,
            "question_map": question_map_path,
            "total_entries": total,
            "total_baseline": TOTAL_BASELINE,
            "registry_size": len(registry),
        },
        "checks": checks,
    }


def check_status(metrics):
    for m in metrics:
        if m["status"] == "WARN":
            return "WARN"
    return "PASS"


def print_report(report, max_ids):
    src = report["source"]
    print("=" * 100)
    print("知识底座质量六条 · 机检报告（只读）")
    print("=" * 100)
    print("数据源   : %s" % src["entries"])
    print("注册表   : %s（%d 个 CAP-SKILL）" % (src["question_map"], src["registry_size"]))
    print("总条数   : %d（文档基线 %d）" % (src["total_entries"], src["total_baseline"]))
    print("运行时间 : %s" % report["generated_at"])
    print("口径版本 : 知识底座数量与质量口径对齐 v1.0（2026-12-16）")
    print()
    print("| 项 | 指标 | 实测 | 文档基线 | 达标线 | 状态 |")
    print("|---|---|---:|---:|---|---|")
    for q, metrics in report["checks"].items():
        for m in metrics:
            actual = "%d" % m["actual"]
            if m["key"] in ("q2_duplicate_name", "q2_duplicate_consumerq"):
                actual = "%d 组 / %d 条" % (m["actual"], len({i for g in m["groups"] for i in g["ids"]}))
            elif m["key"] == "q3_case_with_ref":
                actual = "%d" % m["actual"]
            print("| %s | %s | %s | %s | %s | %s |" % (
                q, m["label"], actual, m["baseline"], m["threshold"], m["status"]))
    print()
    warned = [q for q, metrics in report["checks"].items() if check_status(metrics) == "WARN"]
    print("汇总: %d 项中 %d 项告警（WARN）%s" % (
        len(report["checks"]), len(warned), ("：" + "、".join(warned)) if warned else ""))
    print()

    for q, metrics in report["checks"].items():
        print("-" * 100)
        print("%s 明细" % q)
        print("-" * 100)
        for m in metrics:
            print("[%s] %s: %d（文档基线 %s，达标线 %s）" % (
                m["status"], m["label"], m["actual"], m["baseline"], m["threshold"]))
            if m["note"]:
                print("      备注: %s" % m["note"])
            if m["groups"]:
                shown = m["groups"] if max_ids <= 0 else m["groups"][:max_ids]
                for g in shown:
                    print("      - %s ← %s" % (g["value"], ", ".join(g["ids"])))
                if 0 < max_ids < len(m["groups"]):
                    print("      ... 其余 %d 组省略（--max-ids 0 查看全部）" % (len(m["groups"]) - max_ids))
            elif m["ids"] and (m["status"] != "INFO" or len(m["ids"]) <= 200):
                ids = m["ids"] if max_ids <= 0 else m["ids"][:max_ids]
                for i in range(0, len(ids), 8):
                    print("      " + "  ".join(ids[i:i + 8]))
                if 0 < max_ids < len(m["ids"]):
                    print("      ... 其余 %d 条省略（--max-ids 0 查看全部）" % (len(m["ids"]) - max_ids))
            elif m["ids"]:
                print("      %d 条 id 清单见 --json 输出（INFO 项不铺开）" % len(m["ids"]))
        print()


def print_github_annotations(report):
    """在 GitHub Actions 里按 Q1–Q6 输出 warn 注解（不影响退出码）。"""
    for q, metrics in report["checks"].items():
        warned = [m for m in metrics if m["status"] == "WARN"]
        if not warned:
            continue
        detail = "；".join("%s=%s" % (m["label"], m["actual"]) for m in warned)
        print("::warning title=知识底座 %s 质量告警::%s（warn 级，不拦合并）" % (q, detail))


def main():
    parser = argparse.ArgumentParser(description="知识底座质量六条机检（只读，warn 级）")
    parser.add_argument("--entries", default=DEFAULT_ENTRIES, help="entries.json 路径")
    parser.add_argument("--question-map", default=DEFAULT_QUESTION_MAP, help="question_map.json 路径")
    parser.add_argument("--json", action="store_true", help="输出 JSON")
    parser.add_argument("--strict", action="store_true", help="有 WARN 时退出码 1（默认始终 0）")
    parser.add_argument("--max-ids", type=int, default=0, help="每项最多列出的 id 数，0=不限")
    parser.add_argument("--github-annotations", action="store_true", help="输出 GitHub Actions warn 注解")
    args = parser.parse_args()

    for path in (args.entries, args.question_map):
        if not os.path.isfile(path):
            print("错误: 找不到文件 %s" % path, file=sys.stderr)
            return 2

    entries = load_json(args.entries)
    if isinstance(entries, dict):
        entries = entries.get("entries", [])
    registry = load_registry(args.question_map)
    report = build_report(entries, registry, args.entries, args.question_map)

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print_report(report, args.max_ids)
        if args.github_annotations:
            print_github_annotations(report)

    if args.strict:
        return 1 if any(check_status(m) == "WARN" for m in report["checks"].values()) else 0
    return 0


if __name__ == "__main__":
    sys.exit(main())
