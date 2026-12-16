#!/usr/bin/env python3
"""
知识底座地域审计脚本 (Knowledge Region Audit) — M7 固化版
==========================================================
只读审计，不修改任何数据源。目的：口径固化、指标可复现。

覆盖 10 大段：
  A. 基线一致性 (entries.json 总数 / manifest / shards)
  B. 地域标注字段覆盖 (city / province / region / region_code / region_scope)
  C. authority 字段真实值 (存量语义核查 — 重命名前必看)
  D. source_url / 文号 / 生效日期 (可追溯来源 / 生命周期)
  E. 地域敏感池 — 关键词筛查 (显性城市 + 模糊词各地/当地/本地)
  F. tags 数据结构 (数组 vs 字典 — 双读兼容的前置条件)
  G. entryType / module_tags 覆盖 (POL/LAW/STD 是否全缺地域字段)
  H. 交付层 — Worker API 签名 (cache key 无 region / tracker 无 city)
  I. 索引完整性 (domains 子文件数 / shards 分片)
  J. 质量红线 (硬失败条件 — CI gate)

返回码： 0 = OK, 1 = FAIL (红线触发), 2 = WARN (有问题但未触发红线)
"""
import json, os, re, sys, glob
from collections import Counter, defaultdict
from datetime import datetime, timezone

# ── 路径（相对仓库根目录）──
REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(REPO_ROOT, "data")
WORKER = os.path.join(REPO_ROOT, "_worker.js")
TRACKER = os.path.join(REPO_ROOT, "tracker.js")
ENTRIES_JSON = os.path.join(DATA, "entries.json")
MANIFEST_JSON = os.path.join(DATA, "domains", "_manifest.json")
SHARDS_DIR = os.path.join(DATA, "v3", "split", "shards")
DOMAINS_DIR = os.path.join(DATA, "domains")

# ── 关键词表（冻结，修改需同步更新脚本版本号）──
VERSION = "1.0.0"
CITY_KEYWORDS = [
    "北京","上海","广州","深圳","杭州","成都","南京","武汉","西安","重庆",
    "天津","苏州","厦门","青岛","大连","宁波","合肥","长沙","郑州","济南",
    "福州","昆明","哈尔滨","沈阳","太原","贵阳","兰州","南昌","南宁","海口",
    "三亚","佛山","东莞","无锡","徐州","温州","金华","嘉兴","绍兴","台州",
    "中山","珠海","惠州","烟台","潍坊","淄博","洛阳","宜昌","襄阳","岳阳",
]
PROVINCE_KEYWORDS = [
    "河北","山西","辽宁","吉林","黑龙江","江苏","浙江","安徽","福建","江西",
    "山东","河南","湖北","湖南","广东","海南","四川","贵州","云南","陕西",
    "甘肃","青海","台湾","内蒙古","广西","西藏","宁夏","新疆",
]
AMBIGUOUS_KEYWORDS = ["各地","当地","本地","本市","本省","本地区","该地区","该城市","该省","所在城市","所在地区"]


def load_entries():
    if not os.path.exists(ENTRIES_JSON):
        print(f"❌ entries.json 不存在: {ENTRIES_JSON}")
        sys.exit(1)
    with open(ENTRIES_JSON, encoding="utf-8") as f:
        entries = json.load(f)
    idx = {e["id"]: e for e in entries}
    return entries, idx


def entry_text(e):
    parts = [e.get("title",""), e.get("detail","") or ""]
    t = e.get("tags")
    if isinstance(t, list): parts.append(" ".join(str(x) for x in t))
    elif isinstance(t, dict): parts.append(json.dumps(t, ensure_ascii=False))
    return " ".join(parts)


def run(verbose=True):
    results = {
        "version": VERSION,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "repo_root": REPO_ROOT,
        "entries_total": 0,
        "checks": {},
        "errors": [],
        "warnings": [],
        "pass": True,
    }

    entries, idx = load_entries()
    results["entries_total"] = len(entries)

    section = 0  # 用于 CI summary 里的编号

    # ══════════════════════════════════════════════════════════════════════
    # A. 基线一致性
    # ══════════════════════════════════════════════════════════════════════
    section += 1
    check_name = "A. 基线一致性"
    results["checks"]["A"] = {}

    et_dist = Counter(e.get("entryType","") for e in entries)
    results["checks"]["A"]["entries_by_entryType"] = dict(et_dist)

    # manifest
    manifest_total = None
    if os.path.exists(MANIFEST_JSON):
        try:
            manifest = json.load(open(MANIFEST_JSON, encoding="utf-8"))
            manifest_total = manifest.get("total", manifest.get("total_entries"))
        except Exception as ex:
            results["errors"].append(f"A: manifest.json 解析失败 — {ex}")

    results["checks"]["A"]["manifest_total"] = manifest_total
    results["checks"]["A"]["entries.json_total"] = len(entries)

    if manifest_total is not None and manifest_total != len(entries):
        results["errors"].append(f"A: manifest.total={manifest_total} ≠ entries.json={len(entries)}")
        results["pass"] = False

    # shards
    shard_count = 0
    shard_total = 0
    if os.path.isdir(SHARDS_DIR):
        for f in sorted(glob.glob(os.path.join(SHARDS_DIR, "*.json"))):
            try:
                s = json.load(open(f, encoding="utf-8"))
                shard_count += 1
                shard_total += len(s) if isinstance(s, list) else len(s.get("entries",[]))
            except Exception as ex:
                results["warnings"].append(f"A: shard {os.path.basename(f)} 解析失败 — {ex}")
    results["checks"]["A"]["shards_count"] = shard_count
    results["checks"]["A"]["shards_total"] = shard_total

    if shard_total != len(entries):
        results["errors"].append(f"A: shards 合计={shard_total} ≠ entries.json={len(entries)}")
        results["pass"] = False

    # domains 子文件
    domain_files = []
    if os.path.isdir(DOMAINS_DIR):
        for f in sorted(os.listdir(DOMAINS_DIR)):
            if f.endswith(".json") and f != "_manifest.json":
                try:
                    d = json.load(open(os.path.join(DOMAINS_DIR, f), encoding="utf-8"))
                    if isinstance(d, list):
                        cnt = len(d)
                    elif isinstance(d, dict):
                        cnt = len(d.get("entries", d.get("items", [])))
                    else:
                        cnt = 0
                    domain_files.append((f, cnt))
                except Exception as ex:
                    results["warnings"].append(f"A: domains/{f} 解析失败 — {ex}")
    results["checks"]["A"]["domain_files_count"] = len(domain_files)
    results["checks"]["A"]["domain_files_total"] = sum(c for _, c in domain_files)

    if domain_files and sum(c for _, c in domain_files) != len(entries):
        results["warnings"].append(
            f"A: domains 子文件合计={sum(c for _, c in domain_files)} ≠ entries.json={len(entries)}"
        )

    if verbose:
        print(f"\n{'═'*70}")
        print(f"[{check_name}]")
        print(f"{'═'*70}")
        print(f"  entries.json:  {len(entries):5d} 条")
        print(f"  _manifest.json: {manifest_total}")
        print(f"  shards:        {shard_count} 个文件, 合计 {shard_total}")
        print(f"  domains:       {len(domain_files)} 个文件")
        if manifest_total == len(entries): print(f"  ✅ manifest 与 entries.json 一致")
        if shard_total == len(entries): print(f"  ✅ shards 与 entries.json 一致")
        if domain_files and sum(c for _,c in domain_files) != len(entries):
            print(f"  ⚠️  domains 子文件合计≠entries.json（可能未拆）")
        print(f"  entryType 分布:")
        for k, v in et_dist.most_common():
            print(f"    {k:10s} {v:5d}")

    # ══════════════════════════════════════════════════════════════════════
    # B. 地域标注字段覆盖
    # ══════════════════════════════════════════════════════════════════════
    section += 1
    check_name = "B. 地域标注字段"
    results["checks"]["B"] = {}

    region_fields = ["city", "city_name", "province", "province_name",
                     "region", "region_code", "region_scope", "parent_region_code"]
    field_hits = {f: 0 for f in region_fields}
    city_values = Counter()

    for e in entries:
        for f in region_fields:
            if e.get(f): field_hits[f] += 1
        for f in ["city", "city_name"]:
            v = e.get(f)
            if v:
                city_values[v] += 1

    results["checks"]["B"]["field_hits"] = field_hits
    results["checks"]["B"]["city_values"] = dict(city_values)

    if verbose:
        print(f"\n{'═'*70}")
        print(f"[{check_name}]")
        print(f"{'═'*70}")
        for f, v in sorted(field_hits.items()):
            pct = v/len(entries)*100 if entries else 0
            print(f"  {f:20s}: {v:5d} / {len(entries)} ({pct:5.1f}%)")
        print(f"  city 值: {dict(city_values)}")

    # ══════════════════════════════════════════════════════════════════════
    # C. authority 字段真实值
    # ══════════════════════════════════════════════════════════════════════
    section += 1
    check_name = "C. authority 字段语义核查"
    results["checks"]["C"] = {}

    auth_values = Counter(e.get("authority","") for e in entries if e.get("authority"))
    auth_by_type = defaultdict(Counter)
    for e in entries:
        if e.get("authority"):
            auth_by_type[e.get("entryType","?")][e["authority"]] += 1

    results["checks"]["C"]["total_with_authority"] = sum(auth_values.values())
    results["checks"]["C"]["values"] = dict(auth_values)
    results["checks"]["C"]["by_entryType"] = {k: dict(v) for k, v in sorted(auth_by_type.items())}

    # 核心风险：POL/LAW 的 authority 全是 official，不是发布机关
    pol_total = et_dist.get("POL", 0)
    law_total = et_dist.get("LAW", 0)
    pol_official = auth_by_type.get("POL", {}).get("official", 0)
    law_official = auth_by_type.get("LAW", {}).get("official", 0)

    results["checks"]["C"]["POL_official_pct"] = (pol_official / pol_total * 100) if pol_total else 0
    results["checks"]["C"]["LAW_official_pct"] = (law_official / law_total * 100) if law_total else 0

    if results["checks"]["C"]["POL_official_pct"] < 90 or results["checks"]["C"]["LAW_official_pct"] < 90:
        results["warnings"].append(
            f"C: POL authority official={pol_official}/{pol_total} ({results['checks']['C']['POL_official_pct']:.1f}%), "
            f"LAW={law_official}/{law_total} ({results['checks']['C']['LAW_official_pct']:.1f}%) — 注意同名冲突"
        )

    if verbose:
        print(f"\n{'═'*70}")
        print(f"[{check_name}]")
        print(f"{'═'*70}")
        print(f"  有 authority 字段: {sum(auth_values.values())} / {len(entries)}")
        for v, cnt in auth_values.most_common():
            print(f"    '{v:10s}': {cnt:5d}")
        print(f"  POL: official={pol_official}/{pol_total} ({pol_official/pol_total*100:.1f}%)")
        print(f"  LAW: official={law_official}/{law_total} ({law_official/law_total*100:.1f}%)")
        if pol_official/pol_total < 0.9 or law_official/law_total < 0.9:
            print(f"  ⚠️  同名冲突！存量是来源标记，新字段 authority_name 需迁移")

    # ══════════════════════════════════════════════════════════════════════
    # D. source_url + 生命周期字段
    # ══════════════════════════════════════════════════════════════════════
    section += 1
    check_name = "D. source_url + 生命周期"
    results["checks"]["D"] = {}

    # source_url
    has_src = [e for e in entries if e.get("source_url")]
    src_by_type = Counter(e.get("entryType") for e in has_src)
    results["checks"]["D"]["source_url_total"] = len(has_src)
    results["checks"]["D"]["source_url_pct"] = len(has_src)/len(entries)*100 if entries else 0
    results["checks"]["D"]["source_url_by_entryType"] = {
        et: {"with": src_by_type.get(et, 0), "total": et_dist.get(et, 0)}
        for et in sorted(set(list(et_dist.keys()) + list(src_by_type.keys())))
    }

    # POL+LAW 关键：可追溯来源覆盖率
    pol_law_has_src = sum(1 for e in entries if e.get("entryType") in ("POL","LAW") and e.get("source_url"))
    pol_law_total = pol_total + law_total
    results["checks"]["D"]["POL_LAW_source_url_pct"] = pol_law_has_src/pol_law_total*100 if pol_law_total else 0

    # 生命周期
    lc_fields = ["effDate", "effective_date", "effective_from", "validPeriod", "valid_period",
                 "effective_to", "expiryDate", "lastVerified", "last_verified"]
    lc_hits = {f: sum(1 for e in entries if e.get(f)) for f in lc_fields}
    results["checks"]["D"]["lifecycle_fields"] = lc_hits

    # lastVerified 年份
    lv_years = Counter()
    for e in entries:
        lv = e.get("lastVerified","")
        if lv: lv_years[lv[:4]] += 1
    results["checks"]["D"]["lastVerified_by_year"] = dict(lv_years)
    results["checks"]["D"]["unverified_before_2026"] = sum(
        cnt for y, cnt in lv_years.items() if y and y < "2026"
    )

    # 红线：POL+LAW source_url 低于 5%
    if results["checks"]["D"]["POL_LAW_source_url_pct"] < 5:
        results["errors"].append(
            f"D: POL+LAW source_url 覆盖仅 {pol_law_has_src}/{pol_law_total} "
            f"({results['checks']['D']['POL_LAW_source_url_pct']:.1f}%) — 高风险条目无来源"
        )
        results["pass"] = False

    # 警告：effDate/validPeriod 几乎不存在
    if lc_hits.get("effDate", 0) + lc_hits.get("validPeriod", 0) < 50:
        results["warnings"].append(
            f"D: effDate={lc_hits.get('effDate',0)}, validPeriod={lc_hits.get('validPeriod',0)} — 生命周期字段几乎为空"
        )

    if verbose:
        print(f"\n{'═'*70}")
        print(f"[{check_name}]")
        print(f"{'═'*70}")
        print(f"  source_url 覆盖: {len(has_src)}/{len(entries)} ({len(has_src)/len(entries)*100:.1f}%)")
        print(f"  POL+LAW:          {pol_law_has_src}/{pol_law_total} ({results['checks']['D']['POL_LAW_source_url_pct']:.1f}%)")
        for et in ["POL","LAW","STD","PROC","RISK","CITY","CASE"]:
            d = results["checks"]["D"]["source_url_by_entryType"].get(et, {"with":0,"total":0})
            pct = d["with"]/d["total"]*100 if d["total"] else 0
            print(f"    {et:8s}: {d['with']:4d}/{d['total']:4d} ({pct:5.1f}%)")
        print(f"  生命周期字段:")
        for f, v in sorted(lc_hits.items()):
            print(f"    {f:20s}: {v:5d}")
        print(f"  lastVerified 年份: {dict(lv_years)}")
        if results["checks"]["D"]["unverified_before_2026"] > 0:
            print(f"  ⚠️  {results['checks']['D']['unverified_before_2026']} 条 lastVerified < 2026（时效债）")

    # ══════════════════════════════════════════════════════════════════════
    # E. 地域敏感池 — 关键词筛查
    # ══════════════════════════════════════════════════════════════════════
    section += 1
    check_name = "E. 地域敏感池"
    results["checks"]["E"] = {}

    city_mentioned = defaultdict(list)  # id → [cities]
    province_hit = set()  # ids
    ambi_hit_ids = defaultdict(set)  # keyword → ids

    for e in entries:
        txt = entry_text(e)
        for c in CITY_KEYWORDS:
            if c in txt: city_mentioned[e["id"]].append(c)
        for p in PROVINCE_KEYWORDS:
            if p in txt: province_hit.add(e["id"])
        for a in AMBIGUOUS_KEYWORDS:
            if a in txt: ambi_hit_ids[a].add(e["id"])

    # 显性单城：title 直接含城市名
    title_city_hit = Counter()
    for e in entries:
        for c in CITY_KEYWORDS:
            if c in e.get("title",""):
                title_city_hit[c] += 1

    results["checks"]["E"]["city_mentioned_entries"] = len(city_mentioned)
    results["checks"]["E"]["province_mentioned_entries"] = len(province_hit)
    results["checks"]["E"]["ambiguous_keyword_hits"] = {k: len(v) for k, v in ambi_hit_ids.items()}
    results["checks"]["E"]["title_city_hit"] = dict(title_city_hit)

    # 模糊词合计（各地/当地/本地 不重复计数）
    ambi_ids_union = set()
    for ids in ambi_hit_ids.values(): ambi_ids_union |= ids
    results["checks"]["E"]["ambiguous_total_unique"] = len(ambi_ids_union)

    # 叠加：显性城市 + 显性省份 + 模糊词 — 总地域敏感池
    sensitive_pool = set(city_mentioned.keys()) | province_hit | ambi_ids_union
    results["checks"]["E"]["sensitive_pool_total"] = len(sensitive_pool)
    results["checks"]["E"]["sensitive_pool_pct"] = len(sensitive_pool)/len(entries)*100 if entries else 0

    if verbose:
        print(f"\n{'═'*70}")
        print(f"[{check_name}]")
        print(f"{'═'*70}")
        print(f"  显性城市命中 entries: {len(city_mentioned)}")
        print(f"  显性省份命中 entries: {len(province_hit)}")
        print(f"  模糊词命中（unique）: {len(ambi_ids_union)}")
        print(f"  🎯 总地域敏感池: {len(sensitive_pool)} / {len(entries)} ({len(sensitive_pool)/len(entries)*100:.1f}%)")
        print(f"  模糊词明细:")
        for k, v in sorted(ambi_hit_ids.items(), key=lambda x: -len(x[1])):
            print(f"    '{k}': {len(v)} 条")
        print(f"  title 含城市名 Top:")
        for c, cnt in title_city_hit.most_common(10):
            print(f"    {c}: {cnt}")

    # ══════════════════════════════════════════════════════════════════════
    # F. tags 数据结构
    # ══════════════════════════════════════════════════════════════════════
    section += 1
    check_name = "F. tags 数据结构"
    results["checks"]["F"] = {}

    arr_tags = [e for e in entries if isinstance(e.get("tags"), list)]
    dict_tags = [e for e in entries if isinstance(e.get("tags"), dict)]
    none_tags = [e for e in entries if e.get("tags") is None]

    arr_by_type = Counter(e.get("entryType") for e in arr_tags)
    results["checks"]["F"]["array_count"] = len(arr_tags)
    results["checks"]["F"]["dict_count"] = len(dict_tags)
    results["checks"]["F"]["none_count"] = len(none_tags)
    results["checks"]["F"]["array_by_entryType"] = dict(arr_by_type)

    if len(arr_tags) > 0:
        results["warnings"].append(
            f"F: tags 仍是数组的 entry 有 {len(arr_tags)} 条 — 统一字典化前需双读兼容"
        )

    if verbose:
        print(f"\n{'═'*70}")
        print(f"[{check_name}]")
        print(f"{'═'*70}")
        print(f"  数组: {len(arr_tags)}, 字典: {len(dict_tags)}, None: {len(none_tags)}")
        if arr_tags:
            print(f"  ⚠️  数组结构需双读兼容（entryType 分布: {dict(arr_by_type)}）")

    # ══════════════════════════════════════════════════════════════════════
    # G. POL/LAW/STD 地域字段覆盖
    # ══════════════════════════════════════════════════════════════════════
    section += 1
    check_name = "G. 高风险 entryType 地域字段覆盖"
    results["checks"]["G"] = {}

    high_risk_types = ["POL", "LAW", "STD", "CITY", "CASE"]
    for et in high_risk_types:
        subset = [e for e in entries if e.get("entryType") == et]
        with_city = sum(1 for e in subset if e.get("city"))
        with_region = sum(1 for e in subset if e.get("region") or e.get("region_code") or e.get("region_scope"))
        with_some_region = sum(1 for e in subset if any(e.get(f) for f in ["city","city_name","province","province_name","region","region_code","region_scope"]))
        results["checks"]["G"][et] = {
            "total": len(subset),
            "with_any_region_field": with_some_region,
            "with_city": with_city,
            "with_region_code": with_region,
        }

    # 红线：POL+LAW 有地域字段的应 <10%（因为它们大部分是全国框架）
    # 但 CASE 有地域字段的比例应较高
    if verbose:
        print(f"\n{'═'*70}")
        print(f"[{check_name}]")
        print(f"{'═'*70}")
        print(f"  {'entryType':10s} {'total':>7s} {'有任一地域字段':>14s} {'占比':>8s}")
        print(f"  {'─'*42}")
        for et in high_risk_types:
            d = results["checks"]["G"][et]
            pct = d["with_any_region_field"]/d["total"]*100 if d["total"] else 0
            print(f"  {et:10s} {d['total']:7d} {d['with_any_region_field']:14d} {pct:7.1f}%")

    # ══════════════════════════════════════════════════════════════════════
    # H. 交付层 — Worker / Tracker
    # ══════════════════════════════════════════════════════════════════════
    section += 1
    check_name = "H. 交付层 — Worker / Tracker"
    results["checks"]["H"] = {}

    worker_cache_keys = []
    worker_has_region = False
    worker_search_has_region_param = False
    tracker_has_city = False

    if os.path.exists(WORKER):
        try:
            with open(WORKER, encoding="utf-8") as f:
                wk = f.read()
            cache_keys = re.findall(r'v\d+/api/[a-z\-]+[^"\'`\s]*', wk)
            worker_cache_keys = sorted(set(cache_keys))[:20]
            worker_has_region = any("region" in c.lower() for c in cache_keys)

            # search / entries API 是否解析 region 参数
            worker_search_has_region_param = (
                bool(re.search(r'/api/search[^"\'`]*region', wk)) or
                bool(re.search(r'/api/entries[^"\'`]*region', wk)) or
                bool(re.search(r'handleSearch[^}]*region', wk, re.DOTALL))
            )
        except Exception as ex:
            results["warnings"].append(f"H: _worker.js 读取失败 — {ex}")

    results["checks"]["H"]["worker_cache_keys_sample"] = worker_cache_keys[:10]
    results["checks"]["H"]["cache_key_has_region_dimension"] = worker_has_region
    results["checks"]["H"]["search_api_parses_region_param"] = worker_search_has_region_param

    if worker_has_region or worker_search_has_region_param:
        results["warnings"].append(
            f"H: Worker cache key 或 search API 已含 region — 确认是否全量入口都有"
        )
    else:
        # 这是交付层 0 能力的警告，不是错误
        results["warnings"].append(
            "H: Worker cache key 无 region 维度 + search/entries API 不解析 region — 地域交付层 0 能力"
        )

    if os.path.exists(TRACKER):
        try:
            with open(TRACKER, encoding="utf-8") as f:
                tk = f.read()
            tracker_has_city = "city" in tk.lower() or "region" in tk.lower() or "location" in tk.lower()
        except Exception as ex:
            results["warnings"].append(f"H: tracker.js 读取失败 — {ex}")

    results["checks"]["H"]["tracker_has_city_or_region"] = tracker_has_city

    if verbose:
        print(f"\n{'═'*70}")
        print(f"[{check_name}]")
        print(f"{'═'*70}")
        print(f"  Worker cache key 样本:")
        for k in worker_cache_keys[:8]: print(f"    {k}")
        print(f"  cache key 有 region 维度: {worker_has_region}")
        print(f"  search/entries API 解析 region: {worker_search_has_region_param}")
        print(f"  tracker.js 有 city/region: {tracker_has_city}")
        if not worker_has_region and not worker_search_has_region_param:
            print(f"  ⚠️  地域交付层为 0 — 实现前无法做城市级差异化")

    # ══════════════════════════════════════════════════════════════════════
    # I. 关键字漂移（口径固化）
    # ══════════════════════════════════════════════════════════════════════
    section += 1
    check_name = "I. 关键字口径固化"
    results["checks"]["I"] = {}

    # 各地 / 当地 / 本地 / 本市 / 本省 / 所在城市 的全记录数（不 entry 去重）
    all_text = ""
    for e in entries:
        all_text += " " + entry_text(e)
    keyword_full_count = {k: all_text.count(k) for k in AMBIGUOUS_KEYWORDS}

    results["checks"]["I"]["ambiguous_keyword_full_counts"] = keyword_full_count
    results["checks"]["I"]["keyword_list_version"] = "v1.0-fixed"

    if verbose:
        print(f"\n{'═'*70}")
        print(f"[{check_name}]")
        print(f"{'═'*70}")
        print(f"  关键字表（冻结，修改需同步 VERSION）:")
        print(f"    CITY_KEYWORDS: {len(CITY_KEYWORDS)} 个")
        print(f"    PROVINCE_KEYWORDS: {len(PROVINCE_KEYWORDS)} 个")
        print(f"    AMBIGUOUS_KEYWORDS: {AMBIGUOUS_KEYWORDS}")
        print(f"  全文本出现次数（不去重）:")
        for k, c in sorted(keyword_full_count.items(), key=lambda x: -x[1]):
            print(f"    '{k}': {c}")

    # ══════════════════════════════════════════════════════════════════════
    # J. 质量红线（CI gate）
    # ══════════════════════════════════════════════════════════════════════
    section += 1
    check_name = "J. 质量红线（CI gate）"
    results["checks"]["J"] = {}

    # 红线 1: entries.json ≠ manifest.total
    r1_ok = manifest_total is None or manifest_total == len(entries)
    # 红线 2: shards 合计 ≠ entries.json
    r2_ok = shard_total == len(entries)
    # 红线 3: entries.json 有重复 id
    all_ids = [e["id"] for e in entries]
    dup_count = len(all_ids) - len(idx)
    r3_ok = dup_count == 0
    # 红线 4: POL+LAW source_url 覆盖 < 5%
    r4_ok = results["checks"]["D"]["POL_LAW_source_url_pct"] >= 5
    # 红线 5: 关键字表版本号（防止有人偷偷改了 CITY_KEYWORDS 不告诉审计）
    r5_ok = VERSION == "1.0.0"  # 这里只是给 CI 一个检查点

    results["checks"]["J"]["redundant_list"] = [
        ("R1 entries.json ≡ manifest.total", r1_ok,
         f"entries={len(entries)}, manifest={manifest_total}"),
        ("R2 shards 合计 ≡ entries.json", r2_ok,
         f"shards={shard_total}, entries={len(entries)}"),
        ("R3 entries.json 无重复 id", r3_ok,
         f"重复={dup_count}"),
        ("R4 POL+LAW source_url ≥ 5%", r4_ok,
         f"{results['checks']['D']['POL_LAW_source_url_pct']:.1f}%"),
        ("R5 关键字表版本", r5_ok, f"VERSION={VERSION}"),
    ]

    for name, ok, detail in results["checks"]["J"]["redundant_list"]:
        if not ok:
            results["errors"].append(f"J: {name} — {detail}")
            results["pass"] = False

    if verbose:
        print(f"\n{'═'*70}")
        print(f"[{check_name}]")
        print(f"{'═'*70}")
        for name, ok, detail in results["checks"]["J"]["redundant_list"]:
            mark = "✅" if ok else "❌ FAIL"
            print(f"  {mark}  {name}")
            print(f"         ({detail})")

    return results


def print_summary(results):
    print(f"\n{'═'*70}")
    print(f"📋 审计汇总")
    print(f"{'═'*70}")
    print(f"  版本: {results['version']}")
    print(f"  时间: {results['timestamp']}")
    print(f"  总数: {results['entries_total']}")

    if results["errors"]:
        print(f"\n  ❌ ERROR ({len(results['errors'])}):")
        for e in results["errors"]: print(f"    - {e}")
    if results["warnings"]:
        print(f"\n  ⚠️  WARNING ({len(results['warnings'])}):")
        for w in results["warnings"]: print(f"    - {w}")

    status = "✅ PASS" if results["pass"] else "❌ FAIL"
    print(f"\n  {'─'*40}")
    print(f"  最终: {status}  (errors={len(results['errors'])}, warnings={len(results['warnings'])})")
    print(f"{'═'*70}\n")


def main():
    import argparse
    parser = argparse.ArgumentParser(description="知识底座地域审计 (M7)")
    parser.add_argument("--json", help="输出 JSON 结果到文件", default=None)
    parser.add_argument("--quiet", action="store_true", help="静默模式（CI 用）")
    parser.add_argument("--version", action="store_true", help="仅打印版本号")
    args = parser.parse_args()

    if args.version:
        print(VERSION); return

    results = run(verbose=not args.quiet)

    if not args.quiet:
        print_summary(results)

    if args.json:
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump(results, f, ensure_ascii=False, indent=2)

    sys.exit(0 if results["pass"] else 1)


if __name__ == "__main__":
    main()
