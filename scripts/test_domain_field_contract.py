#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""新域字典字段契约自测：缺失放行；一旦出现必须合法；真实 6368 条照样通过。"""
import importlib.util
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("check_data_contract", ROOT / "scripts/check_data_contract.py")
contract = importlib.util.module_from_spec(spec)
spec.loader.exec_module(contract)

failures = []


def check(name, ok, detail=""):
    print(f"  {'✅' if ok else '❌'} {name}: {detail}")
    if not ok:
        failures.append(name)


def errors_for(entry):
    contract.errors.clear()
    contract.validate_optional_fields(entry, "self-test")
    return list(contract.errors)


base = {"id": "T-001", "name": "样例"}

check("全库缺失不判失败", errors_for(dict(base)) == [], "无新字段")

valid = dict(
    base,
    subScene="子场景A",
    trade_class="transfer",
    trade_parent="trade_service",
    domain_source="旧域A",
    dispute_not_migrated=True,
)
check("全字段合法通过", errors_for(valid) == [], str(contract.errors or ""))

check(
    "dispute_not_migrated 允许原因字符串",
    errors_for(dict(base, dispute_not_migrated="产权未迁移")) == [],
    str(contract.errors or ""),
)
check(
    "dispute_not_migrated 允许 false",
    errors_for(dict(base, dispute_not_migrated=False)) == [],
    str(contract.errors or ""),
)

invalid_cases = [
    ("subScene 非字符串", dict(base, subScene=123)),
    ("subScene 空串", dict(base, subScene="  ")),
    ("subScene 为 null", dict(base, subScene=None)),
    ("trade_class 非 snake_case", dict(base, trade_class="Transfer")),
    ("trade_class 含连字符", dict(base, trade_class="trade-class")),
    ("trade_parent 非字符串", dict(base, trade_parent=1)),
    ("domain_source 非字符串", dict(base, domain_source=["旧域"])),
    ("dispute_not_migrated 空格串", dict(base, dispute_not_migrated="   ")),
    ("dispute_not_migrated 整数", dict(base, dispute_not_migrated=1)),
    ("dispute_not_migrated 为 null", dict(base, dispute_not_migrated=None)),
    ("trade_class 超长", dict(base, trade_class="a" * 41)),
]
for name, entry in invalid_cases:
    errs = errors_for(entry)
    check(f"拒绝非法值：{name}", len(errs) == 1, errs[0] if errs else "未报错")

print("\n[真实数据] 运行 data contract")
contract.errors.clear()
code = contract.main()
check("真实 6368 条契约通过", code == 0, f"exit={code}")

if failures:
    print(f"\n❌ 契约自测失败: {', '.join(failures)}")
    sys.exit(1)
print("\n✅ 契约自测全部通过")
