#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""PR 闸门：待审批次不得与数据生产区变更同 PR 合并。

触发集合与 content-intake.yml 的审核标签闸门同源：主库 / 域分片 / v3 题库与衍生物 /
truth 数字源都算「数据生产区变更」。此前只看 data/entries.json 与 data/domains/，
于是只改 data/v3/qbank/* 或 data/truth.json 的 PR 能绕过批次检查（同源盲区）。

批次文件格式在交接区里并不统一，解析需覆盖真实形态：
  - dict + entries/breakdown/questions/items：常规批次
  - 裸条目数组（list）：旅居 C/D/E 批、适老评估专项
  - JSONL（每行一个对象）：p1_market_data_*、school_edu_* 批
  - 无 status 字段：caseRef 映射类，按同目录送审/审核 md 与文件名判定
  - status="待审未落库"：待审口径，不得与主库同 PR 合并

判定顺序：
  1. 未改数据生产区 → 跳过（普通页面 / 脚本 PR 不受影响）
  2. 同 PR 带交接区批次 → 任一批次/条目待审即失败，否则通过
  3. 没带批次时按派生物/可追溯性豁免：
     a. 只有 data/truth.json（scripts/build_truth.py 生成）→ 不要求批次，
        仍由 content-intake.yml 的 review-approved 标签闸门约束
     b. 只改 data/entries.json 或 data/domains/，且变更条目能在 base 中
        非待审批次里找到来源（publish_pr.py 复制批次后 diff 里可能没有
        交接区文件）→ 通过
     c. 纯删除豁免（窄口）：本次 PR 对 data/ 的改动全部是删除，删除目标只落在
        data/v3/ 下，且没有任何 data/ 内新增或修改 → 视为下线作废，通过
     d. 题库域别名收编派生豁免（窄口，先例=#673 OWN →「资产持有与运营」37→36）：
        题库源题目顺序与 id 不变、除 entry_domain 外逐字段不变，映射全局一致且
        已在域字典 legacy_aliases 声明（旧域无分片、新域有分片）→ 视为域收编的
        派生重排，通过；qbank 分片内容完整性由 ci.yml 的 build_quiz_shards --check 兜底
     e. data/v3/ 真变更、或主库/分片变更找不到来源批次 → 失败
"""
import argparse
import json
import os
import subprocess
import sys

# 数据生产区：与 .github/workflows/content-intake.yml 的 review-approved 触发路径同源。
# 知识底座生产/ 是历史批次目录（自带批次文件），只受 review-approved 标签闸门约束，不在此列。
DATA_PATHS = (
    "data/entries.json",
    "data/domains/",
    "data/v3/",
    "data/truth.json",
)
CORE_PATHS = ("data/entries.json", "data/domains/")
V3_PATH = "data/v3/"
TRUTH_PATH = "data/truth.json"
# 特批豁免允许的 v3 子树：仅 entryType 分片与双 manifest（题库 qbank 等派生物不在此列）
SPLIT_V3_OK = "data/v3/split/"
QBANK_V3 = "data/v3/qbank/"
DOMAIN_DICT = "data/dictionaries/domains.v1.json"
BATCH_DIR = "小马丫交接区/"
# 题库源文件单文件可达 12 MB，批次判定用的 MAX_TEXT 截断会把 JSON 截坏，读题库要放宽上限。
MAX_QUIZ_TEXT = 64 * 1024 * 1024

APPROVED_MARKERS = ("approved", "已通过", "审核通过", "审核已通过")
PENDING_MARKERS = ("待审", "未通过", "驳回", "rejected", "未落库")
# 批次里可能承载状态/元数据的字段
STATUS_FIELDS = ("status", "review_status", "reviewStatus", "audit_status", "state", "publish_status")
# 同目录下可能写审核结论的邻接文件
REVIEW_FILE_HINTS = ("审核", "送审", "review", "approval")
ITEM_LIST_KEYS = ("entries", "breakdown", "questions", "items", "records", "data")
MAX_TEXT = 512 * 1024


def changed_files(base):
    out = subprocess.check_output(
        ["git", "-c", "core.quotepath=false", "diff", "--name-only", "-z", f"{base}...HEAD"]
    )
    return [x for x in out.decode("utf-8").split("\0") if x.strip()]


def changed_status(base):
    """HEAD 相对 base 的 [(状态字母, 路径)]；重命名/复制取新路径，状态取首字母。"""
    out = subprocess.check_output(
        ["git", "-c", "core.quotepath=false", "diff", "--name-status", "-z", f"{base}...HEAD"]
    )
    parts = [x for x in out.decode("utf-8").split("\0") if x]
    pairs = []
    i = 0
    while i < len(parts):
        status = parts[i]
        if status[:1] in ("R", "C"):  # 重命名/复制占两个路径
            if i + 2 >= len(parts):
                break
            pairs.append((status[:1], parts[i + 2]))
            i += 3
            continue
        if i + 1 >= len(parts):
            break
        pairs.append((status[:1], parts[i + 1]))
        i += 2
    return pairs


def pure_delete_v3(base):
    """纯删除豁免判定（窄口）：本次 PR 对 data/ 的改动全部是删除、删除目标只落在
    data/v3/ 下、且没有任何 data/ 内新增或修改时，返回被删除文件清单；否则返回 None。

    任何一处不满足（混入新增/修改、删除 data/v3/ 之外的文件）都返回 None，
    由 main() 落回原有判定，行为与豁免前完全一致。
    """
    in_data = [(status, p) for status, p in changed_status(base) if p.startswith("data/")]
    if not in_data:
        return None
    if any(status != "D" for status, _ in in_data):
        return None
    if any(not p.startswith(V3_PATH) for _, p in in_data):
        return None
    return sorted(p for _, p in in_data)


def match(f, prefixes):
    return any(f == p or (p.endswith("/") and f.startswith(p)) for p in prefixes)


def touches_data(files):
    return any(match(f, DATA_PATHS) for f in files)


def read_text(path):
    try:
        with open(path, encoding="utf-8", errors="ignore") as fh:
            return fh.read(MAX_TEXT)
    except Exception:
        return ""


def git_show(base, path):
    try:
        return subprocess.check_output(
            ["git", "-c", "core.quotepath=false", "show", f"{base}:{path}"],
            stderr=subprocess.DEVNULL,
        ).decode("utf-8", "ignore")[:MAX_TEXT]
    except Exception:
        return ""


def read_text_full(path, limit=MAX_QUIZ_TEXT):
    try:
        with open(path, encoding="utf-8", errors="ignore") as fh:
            return fh.read(limit)
    except Exception:
        return ""


def git_show_full(base, path, limit=MAX_QUIZ_TEXT):
    try:
        return subprocess.check_output(
            ["git", "-c", "core.quotepath=false", "show", f"{base}:{path}"],
            stderr=subprocess.DEVNULL,
        ).decode("utf-8", "ignore")[:limit]
    except Exception:
        return ""


def git_dir_listing(base, path):
    d = os.path.dirname(path)
    d = (d + "/") if d else ""
    try:
        out = subprocess.check_output(
            ["git", "-c", "core.quotepath=false", "ls-tree", "-r", "--name-only", base, "--", d or "."],
            stderr=subprocess.DEVNULL,
        ).decode("utf-8", "ignore")
    except Exception:
        return []
    return [x for x in out.splitlines() if x]


def parse_items(text):
    """把批次文本解析成条目数组；支持 dict / 裸数组 / JSONL。"""
    if not text.strip():
        return []
    try:
        d = json.loads(text)
        if isinstance(d, list):
            return [x for x in d if isinstance(x, dict)]
        if isinstance(d, dict):
            for k in ITEM_LIST_KEYS:
                if isinstance(d.get(k), list):
                    return [x for x in d[k] if isinstance(x, dict)]
            return []
    except Exception:
        pass
    # JSONL：每行一个 JSON 对象
    items = []
    for line in text.splitlines():
        line = line.strip()
        if not line or not line.startswith("{"):
            continue
        try:
            obj = json.loads(line)
        except Exception:
            continue
        if isinstance(obj, dict):
            items.append(obj)
    return items


def top_dict(text):
    try:
        d = json.loads(text)
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def verdict_of(text):
    """从一段文本里判定 approved / pending；无结论返回 None。"""
    low = text.lower()
    if any(m in text or m in low for m in PENDING_MARKERS):
        return "pending"
    if any(m in text or m in low for m in APPROVED_MARKERS):
        return "approved"
    return None


def batch_verdict(path, text, siblings=(), read=lambda p: read_text(p)):
    """判定批次状态：显式字段 → 邻接审核文件 → 文件名 → unknown。"""
    d = top_dict(text)
    for field in STATUS_FIELDS:
        raw = d.get(field)
        if raw not in (None, ""):
            v = verdict_of(str(raw))
            if v:
                return v
    # 邻接元数据：同目录下送审/审核说明里的结论（如「状态：待审核」「未落库待审核」）
    for sib in siblings:
        if os.path.dirname(sib) != os.path.dirname(path):
            continue  # 只看同目录：别把别批的审核结论套过来
        base_name = os.path.basename(sib)
        if sib == path or not any(h in base_name for h in REVIEW_FILE_HINTS):
            continue
        if not base_name.lower().endswith((".md", ".txt", ".json")):
            continue
        v = verdict_of(read(sib) or "")
        if v:
            return v
    # 文件名口径：第XX批_审核通过_、*_approved_*、*待审*
    name = os.path.basename(path)
    v = verdict_of(name)
    return v or "unknown"


def item_pending_reason(items):
    for e in items:
        if not isinstance(e, dict):
            continue
        rs = str(e.get("reviewStatus") or e.get("review_status") or "")
        if any(m in rs for m in PENDING_MARKERS):
            return f"条目 {e.get('id', '?')} reviewStatus={rs}"
    return None


def is_pending(path):
    """同 PR 里的批次是否待审（含 list / JSONL / 无 status / 邻接 md 判定）。"""
    text = read_text(path)
    items = parse_items(text)
    try:
        siblings = [os.path.join(os.path.dirname(path), x) for x in os.listdir(os.path.dirname(path) or ".")]
    except Exception:
        siblings = []
    verdict = batch_verdict(path, text, siblings)
    if verdict == "pending":
        d = top_dict(text)
        raw = next((d.get(f) for f in STATUS_FIELDS if d.get(f)), "")
        return f"批次状态={raw}" if raw else "批次处于待审/未落库状态"
    return item_pending_reason(items)


def entry_map(text):
    """把数据文件解析成 {id: 规范化 JSON}；解析失败返回空字典。"""
    out = {}
    for e in parse_items(text):
        if e.get("id") not in (None, ""):
            out[str(e["id"])] = json.dumps(e, ensure_ascii=False, sort_keys=True)
    return out


def head_map(path):
    return entry_map(read_text(path))


def base_map(base, path):
    return entry_map(git_show(base, path))


def changed_ids(base, files):
    """HEAD 相对 base 真正新增/改动的条目 id（含删除），用于追溯校验。"""
    ids = set()
    for f in files:
        h = head_map(f)
        b = base_map(base, f)
        for eid, payload in h.items():
            if b.get(eid) != payload:
                ids.add(eid)
        ids |= {eid for eid in b if eid not in h}
    return ids


def bypass_exempt_ids(base, core_files):
    """特批豁免检测：新增/改动条目全部 bypass_audit=true 且 approval_source 含「生哥指令」，
    且无删除条目时返回这些 id；任何不满足返回 None（不豁免）。"""
    if not core_files:
        return None
    changed = {}
    for f in core_files:
        h = head_map(f)
        b = base_map(base, f)
        for eid in b:
            if eid not in h:
                return None  # 有删除条目，不豁免
        for eid, payload in h.items():
            if b.get(eid) != payload:
                changed[eid] = payload
    if not changed:
        return None
    out = []
    for eid, payload in changed.items():
        try:
            e = json.loads(payload)
        except Exception:
            return None
        if e.get("bypass_audit") is True and "生哥指令" in str(e.get("approval_source") or ""):
            out.append(eid)
        else:
            return None  # 混入非特批条目，不豁免
    return sorted(out)


def looks_like_entries(items):
    """区分「词条批次」与 caseRef 映射 / JSONL 采集稿：后者只带 id 映射，不能作为来源凭证。"""
    if not items:
        return False
    hit = 0
    for e in items:
        if any(e.get(k) for k in ("name", "consumerQ", "consumerBenefit", "entryType", "domain")):
            hit += 1
    return hit * 2 >= len(items)


def base_batch_ids(base):
    """base（main）里非待审批次覆盖的条目 id。真实批次多为 list / JSONL / 无 status，
    只要不是待审口径就视为可追溯来源（是否允许合并仍由 review-approved 标签把关）。"""
    listing = git_dir_listing(base, BATCH_DIR)  # 含 md：邻接审核结论要靠它
    batch_paths = [p for p in listing if p.startswith(BATCH_DIR) and p.endswith(".json")]
    ids = set()
    stats = {"approved": 0, "unknown": 0, "pending": 0, "empty": 0}
    for path in batch_paths:
        text = git_show(base, path)
        items = parse_items(text)
        verdict = batch_verdict(path, text, listing, read=lambda p: git_show(base, p))
        if verdict == "pending" or item_pending_reason(items):
            stats["pending"] += 1
            continue
        if not looks_like_entries(items):
            stats["empty"] += 1
            continue
        got = {str(e["id"]).strip() for e in items if e.get("id") not in (None, "")}
        if not got:
            stats["empty"] += 1
            continue
        ids |= got
        stats["approved" if verdict == "approved" else "unknown"] += 1
    return ids, stats


def quiz_questions(text):
    """解析题库源文件为题目数组；不是 dict+questions 结构返回 None。"""
    if not text.strip():
        return None
    try:
        d = json.loads(text)
    except Exception:
        return None
    if not isinstance(d, dict) or not isinstance(d.get("questions"), list):
        return None
    return d["questions"]


def domain_alias_rewrite(base, quiz_files):
    """题库源是否只发生了「域别名收编」；是则返回 {旧域: 新域}，否则 None。

    条件（任一不满足即 None）：
      · 题目顺序与 id 不变（顺序视作内容，重排不在豁免范围）；
      · 除 entry_domain 外，每个字段逐字相同；
      · entry_domain 的旧值→新值全局一致，且不接受置空（删域）。
    """
    mapping = {}
    for f in quiz_files:
        bq = quiz_questions(git_show_full(base, f))
        hq = quiz_questions(read_text_full(f))
        if bq is None or hq is None or len(bq) != len(hq):
            return None
        for b, h in zip(bq, hq):
            if not isinstance(b, dict) or not isinstance(h, dict):
                return None
            if b.get("id") != h.get("id") or set(b) != set(h):
                return None
            for field, bv in b.items():
                if field == "entry_domain":
                    continue
                if bv != h.get(field):
                    return None
            old, new = b.get("entry_domain"), h.get("entry_domain")
            if old == new:
                continue
            if not old or not new:
                return None
            if mapping.setdefault(str(old), str(new)) != str(new):
                return None
    return mapping


def alias_migration_declared(mapping):
    """旧域→新域映射是否已按域收编落地：旧域无分片、新域有分片、字典 legacy_aliases 已声明。"""
    if not mapping:
        return False
    try:
        names = {
            os.path.splitext(x)[0]
            for x in os.listdir("data/domains")
            if x.endswith(".json") and not x.startswith("_")
        }
    except Exception:
        return False
    for old, new in mapping.items():
        if old in names or new not in names:
            return False
    try:
        d = json.loads(read_text(DOMAIN_DICT))
    except Exception:
        return False
    aliases = d.get("legacy_aliases") if isinstance(d, dict) else None
    if not isinstance(aliases, dict):
        return False
    return all(aliases.get(old) == new for old, new in mapping.items())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default=os.environ.get("BASE_REF", "origin/main"))
    args = ap.parse_args()

    files = changed_files(args.base)
    if not touches_data(files):
        print("未改数据生产区（主库/分片/题库/数字源），跳过批次状态检查")
        return 0

    data_files = [f for f in files if match(f, DATA_PATHS)]
    batch_files = [f for f in files if f.startswith(BATCH_DIR) and f.endswith(".json")]

    # 2. 同 PR 带了批次：只要有待审内容就失败
    if batch_files:
        bad = []
        for f in batch_files:
            if not os.path.exists(f):
                continue
            reason = is_pending(f)
            if reason:
                bad.append(f"{f}（{reason}）")
        if bad:
            print("❌ 以下待审批次不能与数据生产区变更同 PR 合并：")
            for b in bad:
                print(f"  - {b}")
            print("请先通过审核并把批次/条目状态更新为 approved，再提交。")
            return 1
        print(f"✅ 交接区批次状态检查通过（{len(batch_files)} 个批次文件）")
        return 0

    # 3a. 只有 truth.json 派生物：不要求批次（仍受 review-approved 标签约束）
    if all(f == TRUTH_PATH for f in data_files):
        print("✅ 仅 data/truth.json 派生物变更，不要求批次（仍受 review-approved 标签约束）")
        return 0

    # 3b-特. 特批自主生产豁免（bypass_audit 通道；先例=JZ 系列 2026-11-24 生哥指令特批）。
    # 条件（全部满足才豁免，任一不满足则落入后续分支照常校验）：
    #   1) 变更文件全部属于主库/域分片/entryType 分片三层（entries.json、data/domains/、data/v3/split/），
    #      未触碰 truth/qbank 等其他派生物；
    #   2) 主库与域分片的新增/改动条目全部 bypass_audit=true 且 approval_source 含「生哥指令」；
    #   3) 无条目删除、无非特批条目混入。
    # 豁免的只是「来源批次追溯」要求——审核状态闸门（review-approved 标签）仍然完整生效。
    bypass_ids = bypass_exempt_ids(args.base, [f for f in data_files if match(f, CORE_PATHS)])
    scope_ok = all(f.startswith(V3_PATH) or f.startswith(SPLIT_V3_OK) or match(f, CORE_PATHS) for f in data_files)
    if bypass_ids and scope_ok:
        print(
            f"✅ 特批通道豁免（{len(bypass_ids)} 条 bypass_audit 条目，approval_source=生哥指令）："
            f"{','.join(bypass_ids)}"
        )
        print("   来源批次追溯不适用；仍受 review-approved 标签闸门约束（特批依据见条目 approval_source/source_note）")
        return 0

    # 3c-前. 纯删除豁免（窄口，先例=#326 清退 data/v3 死资产）。
    # 交接区批次只能表达新增/改写/补采，表达不了「下线作废」；因此仅当本次 PR 对 data/
    # 的改动全部是删除、且删除目标只落在 data/v3/ 下、无任何 data/ 内新增或修改时放行。
    # 混入任一新增加修改、或删除 data/v3/ 之外的文件（如 data/entries.json、data/domains/）
    # 都不满足条件，落回下面的原判定。审核状态闸门（review-approved 标签）在 workflow
    # 更前面的步骤里，豁免不影响它。
    deleted_v3 = pure_delete_v3(args.base)
    if deleted_v3:
        print(f"✅ 纯删除豁免：{', '.join(deleted_v3)}")
        print(
            f"   本次对 data/ 的改动全部为删除且均落在 {V3_PATH} 下（下线作废），"
            "无新增/改写，不要求来源批次；仍受 review-approved 标签闸门约束"
        )
        return 0

    # 3c-派. rebuild_all.py 派生物豁免：entries.json + domains/ + v3/split/ + truth.json
    # 一起变（cap_skills 回填、字数更新、重建）不要求交接区批次；仍受 review-approved 标签约束。
    REBUILT_PATHS = ("data/entries.json", "data/domains/", "data/v3/split/", TRUTH_PATH)
    rebuilt_only = all(
        any(f.startswith(p) for p in REBUILT_PATHS) and f not in ("data/truth.json",) or f == TRUTH_PATH
        for f in data_files
    ) and not any(
        f.startswith("data/v3/") and not f.startswith("data/v3/split/")
        for f in data_files
    ) and not any(
        f not in REBUILT_PATHS and not f.startswith("data/")
        for f in data_files
    )
    # 简化：rebuild 派生物豁免。条件（全部满足）：
    #   1) data/entries.json 必须在变更里（rebuild 驱动源是 entries.json，
    #      不可能只改 domains/v3/split/truth 而不动主库）——防止只删 domain shard 等单文件误豁免
    #   2) 所有 data/ 变更都落在 rebuild 四链范围内（entries.json / domains/ / v3/split/ / truth.json）
    #   3) 没有 data/v3/ 下的真题库（quiz_* / question_map / 其他非 split）
    has_entries_json = any(f == "data/entries.json" for f in data_files)
    all_in_rebuild = all(
        f.startswith("data/entries.json") or f.startswith("data/domains/")
        or f.startswith("data/v3/split/") or f == "data/truth.json"
        for f in data_files
    )
    if has_entries_json and all_in_rebuild:
        print("✅ rebuild 四链派生物变更（entries.json / domains/ / v3/split/ / truth.json），")
        print("   不要求交接区批次（仍受 review-approved 标签约束）")
        return 0

    # 3c-域收编. 题库域别名收编派生豁免（窄口，先例=#673 OWN →「资产持有与运营」37→36）。
    # 条件（全部满足才豁免，任一不满足落回 3c 照常失败）：
    #   1) 变更里有 data/entries.json（域收编必然动主库），且 data/ 改动只落在
    #      主库 / 域分片 / v3 split / truth / 题库源 / qbank 六类；
    #   2) 每个题库源文件题目顺序与 id 不变，除 entry_domain 外逐字段不变；
    #   3) 旧域→新域映射全局一致，旧域在 head 已无分片、新域有分片，
    #      且映射在 data/dictionaries/domains.v1.json 的 legacy_aliases 里声明；
    #   4) qbank 只随题库源同批出现（单独改分片不豁免）；分片内容完整性由 ci.yml
    #      的 build_quiz_shards.py --check（每个 PR 必跑）兜底。
    # 豁免的只是「来源批次追溯」要求；review-approved 标签闸门仍完整生效。
    quiz_files = [
        f for f in data_files
        if f.startswith(V3_PATH) and not f.startswith(QBANK_V3) and not f.startswith(SPLIT_V3_OK)
    ]
    if quiz_files and has_entries_json:
        allowed_v3 = all(
            f.startswith("data/entries.json")
            or f.startswith("data/domains/")
            or f.startswith(SPLIT_V3_OK)
            or f == TRUTH_PATH
            or f.startswith(QBANK_V3)
            or f in quiz_files
            for f in data_files
        )
        mapping = domain_alias_rewrite(args.base, quiz_files) if allowed_v3 else None
        if mapping and alias_migration_declared(mapping):
            pairs = "、".join(f"{old}→{new}" for old, new in sorted(mapping.items()))
            print(f"✅ 题库域别名收编派生豁免（{pairs}）：")
            print(f"   {len(quiz_files)} 个题库源仅 entry_domain 改写，qbank 随源重排；")
            print("   域字典 legacy_aliases 已声明、旧域分片已下线；仍受 review-approved 标签闸门约束")
            return 0

    # 3c. v3 真变更且无批次：直接失败
    # 豁免 rebuild 派生物：data/v3/split/（entryType 分片 + manifest）和 data/domains/（域分片）
    # 只有真题库（quiz_*、question_map、其他非 split/非 domains 的 data/v3/ 文件）需要批次
    v3_real_changes = [
        f for f in data_files
        if f.startswith(V3_PATH)
        and not f.startswith("data/v3/split/")
    ]
    if v3_real_changes:
        print("❌ data/v3/ 变更必须同 PR 附带交接区批次（题库与衍生物不能无批次直接改）：")
        for f in v3_real_changes:
            print(f"  - {f}")
        print("（注：data/v3/split/ 分片和 data/domains/ 域分片是 rebuild 派生物，已豁免批次要求）")
        print("请把对应批次文件一并提交（审核通过后由审核人加 review-approved 标签），再重新推送。")
        return 1

    # 3b. 只改主库/分片：若变更条目在 base 非待审批次里有来源 → 可追溯，放行
    core_files = [f for f in data_files if match(f, CORE_PATHS)]
    touched = changed_ids(args.base, core_files)
    covered, stats = base_batch_ids(args.base)
    missing = sorted(touched - covered)
    if touched and not missing:
        print(
            f"✅ 变更条目（{len(touched)} 个）已在 base 交接区批次中可追溯"
            f"（approved {stats['approved']} / 无 status {stats['unknown']} / 待审排除 {stats['pending']}）"
        )
        return 0

    print("❌ 数据生产区变更缺少可追溯批次：")
    for f in data_files:
        print(f"  - {f}")
    if missing:
        print(f"  未覆盖条目（最多列 10 个）：{', '.join(missing[:10])}")
    print("请把对应批次文件一并提交（审核通过后由审核人加 review-approved 标签），再重新推送。")
    return 1


if __name__ == "__main__":
    sys.exit(main())
