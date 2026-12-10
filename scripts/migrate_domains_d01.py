#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""D-01 域字典迁移：37 个旧域值 → 12 个域值（v1.2 冻结稿口径）。

规则来源：
  /Users/ke/Documents/Trae-CN/20261210_域字典交叉验证/域映射判定表_20261210_v1.2_冻结稿.md

默认 dry-run：只计算并输出将要发生什么，不写任何文件。
--apply 才落盘，且同时重写：
  data/entries.json
  data/domains/<12 个新域>.json
  data/domains/_manifest.json
落盘前做完整自检；落盘后自动跑 scripts/check_data_contract.py，
失败自动回滚并打印恢复命令。

用法：
  python3 scripts/migrate_domains_d01.py                 # dry-run
  python3 scripts/migrate_domains_d01.py --apply         # 落盘（会先备份）
  python3 scripts/migrate_domains_d01.py --rollback .d01_backup_xxx
"""

import argparse
import collections
import datetime
import json
import os
import pathlib
import shutil
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
ENTRIES = "data/entries.json"
MANIFEST = "data/domains/_manifest.json"
DOMAINS_DIR = "data/domains"

EXPECTED_TOTAL = 6368

# 冻结稿 §2.1：12 个合法域值及目标条数（同时作为规则漂移闸门）
EXPECTED_DOMAIN_COUNTS = {
    "trade_buy": 2512,
    "trade_sell": 493,
    "living_service": 985,
    "professional": 921,
    "asset_ops": 415,
    "lease_landlord": 342,
    "lease_renter": 280,
    "regulation": 127,
    "cross_domain": 91,
    "special_living": 80,
    "customer_ops": 73,
    "market_data": 49,
}
NEW_DOMAINS = tuple(EXPECTED_DOMAIN_COUNTS)

TRADE_DOMAINS = ("trade_buy", "trade_sell")

# 冻结稿 §3：直接映射（21 值）。直接映射不写 domain_source。
DIRECT = {
    "签约前": "trade_buy",
    "职业成长": "professional",
    "签约中": "trade_buy",
    "居住中": "living_service",
    "购房": "trade_buy",
    "租住": "lease_renter",
    "谈判斡旋": "trade_buy",
    "能力画像": "professional",
    "法规政策": "regulation",
    "跨域通用": "cross_domain",
    "客户解码": "customer_ops",
    "学区教育": "trade_buy",
    "业主出售": "trade_sell",
    "后市场": "living_service",
    "带看服务": "trade_buy",
    "素养域": "professional",
    "能力测评": "professional",
    "场景剧本": "trade_buy",
    "岗位体系": "professional",
    "房东出租": "lease_landlord",
    "匠星认证": "professional",
}

# 冻结稿 §3：合并（9 值）。租房 20 并入 lease_renter，其余 8 值并入 market_data。
MERGE = {
    "租房": "lease_renter",
    "城市数据": "market_data",
    "市场数据-二手房": "market_data",
    "市场数据-租赁": "market_data",
    "市场数据-头部企业": "market_data",
    "市场数据-房贷": "market_data",
    "市场数据-宏观": "market_data",
    "市场数据-新兴赛道": "market_data",
    "市场数据-物业": "market_data",
}

# 冻结稿 §3：需拆分（7 值 / 2,546）
SIGNED_AFTER_LIVING = {"装修装饰", "保险", "维修维护", "安全保障"}
SIGNED_AFTER_TRADE = {
    "纠纷处理",
    "产权登记",
    "交房验房",
    "交房验收",
    "贷款还款",
    "维权",
    "税费缴纳",
    "售后服务",
    "交房流程",
}
ASSET_LEASE = {"租客纠纷应对", "出租管理"}
ASSET_SELL = {"出售决策", "出售管理"}
ASSET_KEEP = {"权属维护", "资产运营", "运营维护", "政策应对", "保值增值", "纠纷处置", "政策响应"}
PROPERTY_SELL = {"抵押贷款", "出售"}
OWNER_SUB = {
    "租赁管理": "lease_landlord",
    "房产改造": "living_service",
    "税务筹划": "trade_sell",
    "房产保值": "asset_ops",
}
OWN_SUB = {
    "出租": "lease_landlord",
    "保值": "asset_ops",
    "运营": "living_service",
    "出售": "trade_sell",
}

# 冻结稿 §4.3 / §9 附录：85 条 subScene=纠纷 的逐条判定（35 条 subScene=政策 单独按规则处理）。
# 标题取原库 name，已按冻结稿附录清洗“（OWN-DISPUTE）”后缀与句末问号。
DISPUTE_JUDGMENT = {
    # ---- 回 living_service（38 条）----
    "纠纷中跳过协商直接起诉会怎样": "living_service",
    "拒交物业费有什么法律后果": "living_service",
    "纠纷未及时取证会怎样": "living_service",
    "相邻纠纷怎么一步步处理": "living_service",
    "纠纷解决选协商还是诉讼": "living_service",
    "精装修标准不符怎么维权": "living_service",
    "房产纠纷要收集哪些证据": "living_service",
    "邻居噪音扰民怎么逐级处理": "living_service",
    "相邻权纠纷的法律依据是什么": "living_service",
    "物业纠纷业主有哪些法定权利": "living_service",
    "漏水致损相邻纠纷调解案例": "living_service",
    "精装修缩水业主维权胜诉案例": "living_service",
    "因物业不作为拒交费败诉案例": "living_service",
    "业主带看时房屋内发生物品损坏如何向买家索赔": "living_service",
    "业主因房屋漏水被买家要求降价赔偿的谈判流程": "living_service",
    "业主卖房时隐瞒房屋存在违章建筑被要求退房怎么规避风险": "living_service",
    "业主卖房后买家发现房屋漏水要求维修怎么界定责任": "living_service",
    "业主与买家因交房时屋内物品损坏怎么进行定损理赔": "living_service",
    "业主带看时未告知房屋外墙存在脱落风险砸伤路人被判担责的案例": "living_service",
    "邻居违建挡光我是该去城管举报还是直接法院起诉": "living_service",
    "楼上漏水把我天花板泡了，物业不管我该怎么起诉": "living_service",
    "小区电梯广告收益被物业私吞了，业主怎么要回来": "living_service",
    "举报邻居违建后，我的房子会被限制交易吗": "living_service",
    "和物业打官司，我是该去仲裁委还是去法院起诉": "living_service",
    "业委会私自签的物业合同，业主不认能起诉撤销吗": "living_service",
    "业委会成员不作为，业主怎么合法罢免他们": "living_service",
    "买二手房发现是违建，交房后能要求退房吗": "living_service",
    "民法典关于相邻权的具体规定和诉讼路径是什么": "living_service",
    "民法典关于小区共有部分收益归属的法条是怎么写的": "living_service",
    "业委会的法律地位和诉讼主体资格是怎么认定的": "living_service",
    "业主拒交物业费被物业起诉，法院一般怎么判": "living_service",
    "买二手房发现是违建被城管拆除，损失法院怎么判": "living_service",
    "房屋漏水找物业还是找楼上邻居": "living_service",
    "房屋面积缩水能要求退钱吗": "living_service",
    "精装修房质量不达标怎么维权": "living_service",
    "邻居装修破坏承重墙怎么办": "living_service",
    "物业乱收费业主怎么维权": "living_service",
    "邻居把住宅改成网约民宿我能起诉他吗": "living_service",
    # ---- 回 lease_landlord（9 条）----
    "自行清场驱逐租客有什么法律风险": "lease_landlord",
    "租客押金纠纷怎么处理": "lease_landlord",
    "租客擅自转租怎么解除合同": "lease_landlord",
    "租赁合同什么条件下可以解除": "lease_landlord",
    "押金退还纠纷协商成功案例": "lease_landlord",
    "业主卖房时房屋内有租客怎么避免买卖不破租赁纠纷": "lease_landlord",
    "业主在过户前将房屋出租给第三方导致无法交房怎么赔偿": "lease_landlord",
    "租客拖欠租金房东能直接断水断电吗": "lease_landlord",
    "租客未经同意私自转租我能解除合同吗": "lease_landlord",
    # ---- 回 asset_ops（6 条）----
    "以房抵债直接过户有效吗": "asset_ops",
    "继承房产被别人主张权利怎么办": "asset_ops",
    "业主房产纠纷起诉有没有时效限制": "asset_ops",
    "继承房产份额怎么确定": "asset_ops",
    "继承房产份额争议确权案例": "asset_ops",
    "业主在房屋内设立居住权后再卖房有什么风险": "asset_ops",
    # ---- 回 professional（1 条）----
    "经纪人能判断官司输赢吗": "professional",
    # ---- 进交易服务域（31 条，trade_sell + trade_class=dispute）----
    "一房二卖隐瞒另一方有什么后果": "trade_sell",
    "查封房产私下交易违法吗": "trade_sell",
    "流押条款为什么无效": "trade_sell",
    "学区房划片调整能撤销合同吗": "trade_sell",
    "业主隐瞒房屋内发生过非正常死亡事件导致合同被撤销的判例": "trade_sell",
    "业主在抵押期间未经银行同意卖房导致合同无效的判例": "trade_sell",
    "业主卖房时配偶未签字合同是否有效的法律依据": "trade_sell",
    "业主因限购政策无法过户要求解除合同的法定解除权": "trade_sell",
    "业主与买家因户口迁出时间产生违约金争议怎么处理": "trade_sell",
    "业主在签约后发现买家征信有问题如何终止交易": "trade_sell",
    "业主口头承诺赠送家具家电未写入合同有什么风险": "trade_sell",
    "业主配合买家做高房价骗贷有什么法律风险": "trade_sell",
    "业主委托亲属代签买卖合同未提供公证授权书的风险": "trade_sell",
    "业主隐瞒房屋曾发生过火灾导致买家拒收房怎么防范索赔风险": "trade_sell",
    "业主委托中介独家代理后私自卖房要承担什么违约责任": "trade_sell",
    "业主收取买家定金后反悔不卖要双倍返还定金吗": "trade_sell",
    "业主与买家因户口迁出逾期产生违约金怎么协商处理": "trade_sell",
    "买家贷款批不下来业主怎么配合解除合同并退还定金": "trade_sell",
    "业主因买家征信问题拒签合同怎么办理定金退还手续": "trade_sell",
    "业主卖房后买家因资金断裂无法付款怎么发函催告解约": "trade_sell",
    "业主卖房时配偶未签字买家主张合同无效法律依据是什么": "trade_sell",
    "业主在抵押期间未经银行同意卖房合同是否有效": "trade_sell",
    "业主因房屋被查封无法过户买家要求解除合同的法律依据": "trade_sell",
    "业主卖房时口头承诺送家具家电未写入合同有法律效力吗": "trade_sell",
    "业主因房价大涨拒绝过户被法院判决强制履行并赔偿的判例": "trade_sell",
    "业主因突发重病无法配合过户导致违约被法院判决免责的案例": "trade_sell",
    "业主卖房时隐瞒房屋存在严重结构安全隐患被判决退款的案例": "trade_sell",
    "买卖合同签了对方反悔怎么办": "trade_sell",
    "买完二手房原房东户口不迁走怎么办": "trade_sell",
    "买到发生过非正常死亡的凶宅能退房吗": "trade_sell",
    "二手房交房时卖家把约定的家具搬走了": "trade_sell",
}

DISPUTE_ORIGINS = ("业主", "OWN")
# 合规允许变更的旧字段；除此之外旧字段值必须原样保留。
MUTABLE_FIELDS = frozenset({
    "domain",
    "subScene",
    "domain_source",
    "trade_parent",
    "trade_class",
    "dispute_not_migrated",
    "dispute_origin",
    "dispute_not_migrated_reason",
})
REASON_BY_DOMAIN = {
    "lease_landlord": "lease",
    "regulation": "policy",
    "asset_ops": "inherit_title",
    "professional": "other",
}
LIVING_DECOR_KEYWORDS = ("装修", "精装", "承重墙", "缩水", "施工", "质量", "违建")


class Unresolved(Exception):
    """条目无法按冻结口径判定；不猜，进无法判定清单。"""


def norm_title(name):
    name = (name or "").strip()
    for suffix in ("（OWN-DISPUTE）", "(OWN-DISPUTE)"):
        if name.endswith(suffix):
            name = name[: -len(suffix)].strip()
    return name.rstrip("？?").strip()


def decide(entry):
    """返回字段改动 dict；无法判定抛 Unresolved。"""
    old = entry.get("domain")
    sub = (entry.get("subScene") or "").strip()
    entry_type = entry.get("entryType")

    def move(domain, kind="split", domain_source=True, sub_scene=None):
        fields = {"domain": domain}
        if domain_source:
            fields["domain_source"] = old
        if sub_scene:
            fields["subScene"] = sub_scene
        if domain in TRADE_DOMAINS:
            fields["trade_parent"] = "trade_service"
            if sub_scene == "transfer_gift":
                fields["trade_class"] = "transfer"
            elif sub_scene == "dispute":
                fields["trade_class"] = "dispute"
            else:
                fields["trade_class"] = "buy" if domain == "trade_buy" else "sell"
        return {"kind": kind, "fields": fields}

    def back_to_original(domain, reason):
        fields = {
            "domain": domain,
            "domain_source": old,
            "dispute_not_migrated": True,
            "dispute_origin": old,
            "dispute_not_migrated_reason": reason,
        }
        return {"kind": "split", "fields": fields}

    if old in DIRECT:
        target = DIRECT[old]
        return move(target, kind="direct", domain_source=False)
    if old in MERGE:
        return move(MERGE[old], kind="merge")
    if old == "签约后":
        if sub in SIGNED_AFTER_LIVING:
            return move("living_service")
        if sub in SIGNED_AFTER_TRADE:
            return move("trade_buy")
        raise Unresolved(f"签约后 subScene={sub!r} 不在冻结拆分表")
    if old == "资产持有与运营":
        if sub in ASSET_LEASE:
            return move("lease_landlord")
        if sub in ASSET_SELL:
            return move("trade_sell")
        if sub in ASSET_KEEP:
            return move("asset_ops")
        raise Unresolved(f"资产持有与运营 subScene={sub!r} 不在冻结拆分表")
    if old == "家装服务":
        return move("professional" if entry_type == "ABIL" else "living_service")
    if old == "特殊居住":
        return move("professional" if sub == "人才与人力" else "special_living")
    if old == "退租出售":
        if sub == "继承赠与":
            return move("trade_sell", sub_scene="transfer_gift")
        if sub == "退租":
            return move("lease_renter")
        if sub in PROPERTY_SELL:
            return move("trade_sell")
        raise Unresolved(f"退租出售 subScene={sub!r} 不在冻结拆分表")
    if old in DISPUTE_ORIGINS:
        # 35 条 subScene=政策 按口径 3 一并计入 120 条混合纠纷：回 regulation + dispute_not_migrated
        if sub == "政策":
            return back_to_original("regulation", "policy")
        table = OWNER_SUB if old == "业主" else OWN_SUB
        if sub in table:
            return move(table[sub])
        if sub == "纠纷":
            target = DISPUTE_JUDGMENT.get(norm_title(entry.get("name")))
            if not target:
                raise Unresolved("subScene=纠纷 不在 §9 附录逐条判定表")
            if target == "trade_sell":
                return move("trade_sell", sub_scene="dispute")
            reason = REASON_BY_DOMAIN.get(target)
            if reason is None:
                reason = (
                    "decor_quality"
                    if any(k in (entry.get("name") or "") for k in LIVING_DECOR_KEYWORDS)
                    else "neighbor_property"
                )
            return back_to_original(target, reason)
        raise Unresolved(f"{old} subScene={sub!r} 不在冻结判定表")
    raise Unresolved(f"未知旧域值 {old!r}")


def build_plan(entries):
    """计算迁移结果，不写文件。"""
    new_entries = []
    unresolved = []
    split_by_subscene = collections.Counter()
    changed = 0
    for entry in entries:
        try:
            decision = decide(entry)
        except Unresolved as exc:
            unresolved.append({
                "id": entry.get("id"),
                "domain": entry.get("domain"),
                "subScene": entry.get("subScene"),
                "name": entry.get("name"),
                "reason": str(exc),
            })
            new_entries.append(dict(entry))
            continue
        new = dict(entry)
        new.update(decision["fields"])
        new_entries.append(new)
        if new != entry:
            changed += 1
        if decision["kind"] == "split":
            split_by_subscene[(entry.get("domain"), (entry.get("subScene") or "").strip(), decision["fields"]["domain"])] += 1
    return {
        "entries": new_entries,
        "unresolved": unresolved,
        "split_by_subscene": split_by_subscene,
        "changed": changed,
    }


def build_manifest(new_entries, today=None):
    counts = collections.Counter(e["domain"] for e in new_entries)
    return {
        "version": "2.0",
        "updated_at": (today or datetime.date.today()).isoformat(),
        "total": len(new_entries),
        "domains": len(counts),
        "counts": {d: counts.get(d, 0) for d in NEW_DOMAINS if counts.get(d)},
        "files": {d: f"{d}.json" for d in NEW_DOMAINS if counts.get(d)},
    }


def build_shards(new_entries):
    shards = collections.OrderedDict((d, []) for d in NEW_DOMAINS)
    for entry in new_entries:
        shards[entry["domain"]].append(entry)
    return collections.OrderedDict((d, rows) for d, rows in shards.items() if rows)


def _canon(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def run_self_checks(old_entries, plan, manifest, expected_counts=None):
    """落盘前自检；返回错误列表（空表示通过）。"""
    errors = []
    new_entries = plan["entries"]

    # 1) 总数不变
    if len(old_entries) != EXPECTED_TOTAL:
        errors.append(f"源条目总数 {len(old_entries)} != 冻结快照 {EXPECTED_TOTAL}")
    if len(new_entries) != len(old_entries):
        errors.append(f"迁移后条目总数 {len(new_entries)} != 源 {len(old_entries)}")

    # 2) ID 集合零差异（且不允许重复）
    old_ids = [e.get("id") for e in old_entries]
    new_ids = [e.get("id") for e in new_entries]
    if len(set(new_ids)) != len(new_ids):
        errors.append("迁移后存在重复 id")
    if set(old_ids) != set(new_ids):
        errors.append(
            f"ID 集合不一致：仅旧 {len(set(old_ids) - set(new_ids))}，仅新 {len(set(new_ids) - set(old_ids))}"
        )

    # 3) 旧字段零丢失 + 4) 域合法 + 5) subScene 非空
    old_by_id = {e.get("id"): e for e in old_entries}
    for new in new_entries:
        old = old_by_id.get(new.get("id"))
        if old is None:
            continue
        for key, value in old.items():
            if key in MUTABLE_FIELDS:
                continue
            if _canon(new.get(key)) != _canon(value):
                errors.append(f"旧字段被改动: id={new.get('id')} field={key}")
                break
        if new.get("domain") not in EXPECTED_DOMAIN_COUNTS:
            errors.append(f"非法 domain: id={new.get('id')} domain={new.get('domain')!r}")
        if not (new.get("subScene") or "").strip():
            errors.append(f"subScene 为空: id={new.get('id')}")

    # 6) manifest 计数一致
    counts = collections.Counter(e["domain"] for e in new_entries)
    if manifest.get("total") != len(new_entries):
        errors.append(f"manifest.total {manifest.get('total')} != {len(new_entries)}")
    if sum(manifest.get("counts", {}).values()) != manifest.get("total"):
        errors.append("manifest.counts 合计与 total 不一致")
    if manifest.get("domains") != len(manifest.get("files", {})):
        errors.append("manifest.domains 与 files 数量不一致")
    for domain, count in counts.items():
        if manifest.get("counts", {}).get(domain) != count:
            errors.append(f"manifest 域计数不一致: {domain} {manifest.get('counts', {}).get(domain)} != {count}")
        if domain not in manifest.get("files", {}):
            errors.append(f"manifest 缺少域分片映射: {domain}")

    # 7) 无法判定必须清零
    if plan["unresolved"]:
        errors.append(f"存在无法判定条目 {len(plan['unresolved'])} 条")

    # 8) 目标分布必须与冻结稿一致（规则漂移闸门）
    if expected_counts:
        for domain, expected in expected_counts.items():
            if counts.get(domain, 0) != expected:
                errors.append(f"域分布与冻结稿不一致: {domain} 实际 {counts.get(domain, 0)} 期望 {expected}")

    return errors


def verify_shards(new_entries, manifest, root):
    """校验分片与主库同步：计数、ID 集合、字段内容。"""
    errors = []
    shard_ids = set()
    by_id = {e["id"]: e for e in new_entries}
    total = 0
    for domain, filename in manifest.get("files", {}).items():
        path = pathlib.Path(root) / DOMAINS_DIR / filename
        if not path.exists():
            errors.append(f"分片缺失: {filename}")
            continue
        try:
            rows = json.loads(path.read_text(encoding="utf-8"))
        except Exception as exc:
            errors.append(f"分片解析失败: {filename}: {exc}")
            continue
        if not isinstance(rows, list):
            errors.append(f"分片顶层不是数组: {filename}")
            continue
        total += len(rows)
        if manifest.get("counts", {}).get(domain) != len(rows):
            errors.append(f"分片计数与 manifest 不一致: {filename} {len(rows)}")
        ids = [r.get("id") for r in rows if isinstance(r, dict)]
        if len(set(ids)) != len(ids):
            errors.append(f"分片存在重复 id: {filename}")
        shard_ids.update(ids)
        for row in rows:
            main = by_id.get(row.get("id"))
            if main is None:
                errors.append(f"分片条目不在主库: {filename} id={row.get('id')}")
            elif _canon(row) != _canon(main):
                errors.append(f"分片与主库字段不一致: {filename} id={row.get('id')}")
    if total != len(new_entries):
        errors.append(f"分片合计 {total} != 主库 {len(new_entries)}")
    if shard_ids != set(by_id):
        errors.append("分片 ID 集合与主库不一致")
    return errors


def _dump(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    with tmp.open("w", encoding="utf-8") as fh:
        json.dump(obj, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    os.replace(tmp, path)


def _load(path):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def backup_files(root):
    stamp = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
    backup = pathlib.Path(root) / f".d01_backup_{stamp}"
    backup.mkdir(parents=True)
    shutil.copy2(pathlib.Path(root) / ENTRIES, backup / "entries.json")
    shutil.copy2(pathlib.Path(root) / MANIFEST, backup / "_manifest.json")
    domains_dir = pathlib.Path(root) / DOMAINS_DIR
    shard_dir = backup / "domains"
    shard_dir.mkdir()
    for path in sorted(domains_dir.glob("*.json")):
        if path.name == "_manifest.json":
            continue
        shutil.copy2(path, shard_dir / path.name)
    return backup


def restore(backup, root):
    """从备份目录恢复；删除迁移新增的分片。"""
    backup = pathlib.Path(backup)
    root = pathlib.Path(root)
    if not backup.is_dir():
        raise SystemExit(f"备份目录不存在: {backup}")
    shutil.copy2(backup / "entries.json", root / ENTRIES)
    shutil.copy2(backup / "_manifest.json", root / MANIFEST)
    saved = {p.name for p in (backup / "domains").glob("*.json")}
    for path in (root / DOMAINS_DIR).glob("*.json"):
        if path.name != "_manifest.json" and path.name not in saved:
            path.unlink()
    for path in (backup / "domains").glob("*.json"):
        shutil.copy2(path, root / DOMAINS_DIR / path.name)


def print_report(root, old_entries, plan, manifest):
    new_entries = plan["entries"]
    old_counts = collections.Counter(e.get("domain") for e in old_entries)
    new_counts = collections.Counter(e["domain"] for e in new_entries)

    print("=== D-01 域字典迁移 dry-run ===")
    print(f"源: {ENTRIES}  {len(old_entries)} 条 / 旧域 {len(old_counts)} 值")
    print(f"目标: {len(new_counts)} 个域值")
    print("\n[目标域分布 改前/改后]")
    print(f"  {'domain':<16}{'改前':>7}{'改后':>7}{'增减':>7}")
    for domain in NEW_DOMAINS:
        before = old_counts.get(domain, 0)
        after = new_counts.get(domain, 0)
        print(f"  {domain:<16}{before:>7}{after:>7}{after - before:>+7}")
    print(f"  {'合计':<16}{sum(old_counts.values()):>7}{sum(new_counts.values()):>7}")

    print("\n[旧域 → 新域来源分布]")
    for old, count in old_counts.most_common():
        targets = collections.Counter(
            new["domain"] for new, src in zip(new_entries, old_entries) if src.get("domain") == old
        )
        detail = " + ".join(f"{d} {n}" for d, n in targets.most_common())
        print(f"  {old:<10}{count:>6}  →  {detail}")

    print("\n[拆分条目按 subScene 归类]")
    for (old, sub, target), count in sorted(plan["split_by_subscene"].items()):
        print(f"  {old} / {sub or '(空)'} → {target}: {count}")
    print(f"  拆分合计: {sum(plan['split_by_subscene'].values())} 条")

    print("\n[无法判定条目]")
    if plan["unresolved"]:
        for item in plan["unresolved"]:
            print(f"  {item['id']} | {item['domain']} / {item['subScene']} | {item['name']} | {item['reason']}")
        print(f"  合计 {len(plan['unresolved'])} 条（不猜，需人工判定）")
    else:
        print("  0 条")

    old_shards = [p.name for p in (pathlib.Path(root) / DOMAINS_DIR).glob("*.json") if p.name != "_manifest.json"]
    print("\n[影响面]")
    print(f"  受影响旧分片: {len(old_shards)} 个 → 重写为新分片: {len(manifest['files'])} 个")
    print(f"  预计改动条目: {plan['changed']} / {len(old_entries)} 条")

    reasons = collections.Counter(
        e.get("dispute_not_migrated_reason") for e in new_entries if e.get("dispute_not_migrated")
    )
    classes = collections.Counter(e.get("trade_class") for e in new_entries if e.get("trade_class"))
    print("\n[专项计数]")
    print(f"  dispute_not_migrated: {sum(reasons.values())} 条 " + str(dict(reasons)))
    print(f"  transfer: {sum(1 for e in new_entries if e.get('trade_class') == 'transfer')} 条")
    print(f"  trade_class: {dict(classes)}")


def main(argv=None):
    parser = argparse.ArgumentParser(description="D-01 域字典迁移（默认 dry-run）")
    parser.add_argument("--apply", action="store_true", help="落盘（默认只预演，不写文件）")
    parser.add_argument("--root", default=str(ROOT), help="仓库根目录（测试用）")
    parser.add_argument("--rollback", metavar="BACKUP_DIR", help="从备份目录恢复")
    parser.add_argument(
        "--cleanup-old-shards",
        action="store_true",
        help="只清理旧域名分片（apply 默认保留；建议部署满 10 分钟后再执行）",
    )
    parser.add_argument("--skip-contract", action="store_true", help="落盘后跳过 check_data_contract.py（仅供测试）")
    args = parser.parse_args(argv)

    root = pathlib.Path(args.root).resolve()
    if args.rollback:
        restore(args.rollback, root)
        print(f"✅ 已从 {args.rollback} 恢复")
        return 0
    if args.cleanup_old_shards:
        manifest = _load(root / MANIFEST)
        keep = set((manifest.get("files") or {}).values())
        removed = []
        for path in (root / DOMAINS_DIR).glob("*.json"):
            if path.name != "_manifest.json" and path.name not in keep:
                path.unlink()
                removed.append(path.name)
        detail = ", ".join(sorted(removed)) if removed else "无"
        print(f"✅ 已清理 {len(removed)} 个旧域名分片: {detail}")
        return 0

    old_entries = _load(root / ENTRIES)
    plan = build_plan(old_entries)
    manifest = build_manifest(plan["entries"])
    errors = run_self_checks(old_entries, plan, manifest, EXPECTED_DOMAIN_COUNTS)

    print_report(root, old_entries, plan, manifest)
    print("\n[落盘前自检]")
    if errors:
        for err in errors:
            print(f"  ❌ {err}")
    else:
        print("  ✅ 全部通过（总数/ID/旧字段/域枚举/subScene/manifest 计数/冻结分布）")

    if not args.apply:
        print("\n[dry-run] 未写任何文件。加 --apply 执行。")
        return 0 if not errors else 1
    if errors:
        print("\n❌ 自检失败，已中止，未写任何文件。")
        return 1

    backup = backup_files(root)
    print(f"\n[备份] {backup}")
    print(f"[恢复命令] python3 scripts/migrate_domains_d01.py --rollback {backup}")

    shards = build_shards(plan["entries"])
    _dump(root / ENTRIES, plan["entries"])
    for domain, rows in shards.items():
        _dump(root / DOMAINS_DIR / f"{domain}.json", rows)
    _dump(root / MANIFEST, manifest)
    stale = [
        path.name
        for path in (root / DOMAINS_DIR).glob("*.json")
        if path.name != "_manifest.json" and path.stem not in shards
    ]
    print(f"[写入] {ENTRIES} / {len(shards)} 个域分片 / {MANIFEST}")
    print(f"[旧分片] 保留 {len(stale)} 个旧域名分片（apply 默认不删，避免旧缓存打到已删文件）")
    print("  部署生效并等待 ≥10 分钟后执行：python3 scripts/migrate_domains_d01.py --cleanup-old-shards")

    post_errors = verify_shards(plan["entries"], manifest, root)
    if not args.skip_contract:
        proc = subprocess.run(
            [sys.executable, str(root / "scripts" / "check_data_contract.py")],
            cwd=str(root),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        print(proc.stdout.rstrip())
        if proc.returncode != 0:
            post_errors.append("check_data_contract.py 未通过")
    if post_errors:
        for err in post_errors:
            print(f"  ❌ {err}")
        restore(backup, root)
        print(f"\n❌ 落盘后校验失败，已自动回滚。\n[恢复命令] python3 scripts/migrate_domains_d01.py --rollback {backup}")
        return 1

    print("✅ 落盘完成，数据契约校验通过")
    return 0


if __name__ == "__main__":
    sys.exit(main())
