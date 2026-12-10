#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""D-01 域字典迁移脚本回归测试。"""

import json
import os
import pathlib
import sys
import tempfile
import unittest

BASE = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE / "scripts"))

import migrate_domains_d01 as m  # noqa: E402


def entry(eid, domain, sub, name="测试条目", entry_type="LAW"):
    return {"id": eid, "domain": domain, "subScene": sub, "name": name, "entryType": entry_type}


class TestDomainMigration(unittest.TestCase):
    def test_normal_mapping(self):
        rows = [
            entry("T-1", "购房", "购房·资格政策"),
            entry("T-2", "签约后", "装修装饰"),
            entry("T-3", "退租出售", "继承赠与"),
            entry("T-4", "业主", "纠纷", name="一房二卖隐瞒另一方有什么后果"),
            entry("T-5", "业主", "纠纷", name="房屋漏水找物业还是找楼上邻居"),
            entry("T-6", "OWN", "政策"),
            entry("T-7", "租房", "租赁"),
        ]
        plan = m.build_plan(rows)
        self.assertEqual(plan["unresolved"], [])
        by_id = {e["id"]: e for e in plan["entries"]}

        self.assertEqual(by_id["T-1"]["domain"], "trade_buy")
        self.assertEqual(by_id["T-1"]["trade_parent"], "trade_service")
        self.assertEqual(by_id["T-1"]["trade_class"], "buy")
        self.assertNotIn("domain_source", by_id["T-1"])

        self.assertEqual(by_id["T-2"]["domain"], "living_service")
        self.assertEqual(by_id["T-2"]["domain_source"], "签约后")

        self.assertEqual(by_id["T-3"]["domain"], "trade_sell")
        self.assertEqual(by_id["T-3"]["subScene"], "transfer_gift")
        self.assertEqual(by_id["T-3"]["trade_class"], "transfer")

        self.assertEqual(by_id["T-4"]["domain"], "trade_sell")
        self.assertEqual(by_id["T-4"]["subScene"], "dispute")
        self.assertEqual(by_id["T-4"]["trade_class"], "dispute")
        self.assertNotIn("dispute_not_migrated", by_id["T-4"])

        self.assertEqual(by_id["T-5"]["domain"], "living_service")
        self.assertTrue(by_id["T-5"]["dispute_not_migrated"])
        self.assertEqual(by_id["T-5"]["dispute_origin"], "业主")
        self.assertEqual(by_id["T-5"]["dispute_not_migrated_reason"], "neighbor_property")

        self.assertEqual(by_id["T-6"]["domain"], "regulation")
        self.assertEqual(by_id["T-6"]["dispute_not_migrated_reason"], "policy")

        self.assertEqual(by_id["T-7"]["domain"], "lease_renter")
        self.assertEqual(by_id["T-7"]["domain_source"], "租房")

    def test_unresolved_is_listed_and_blocks_apply(self):
        rows = [entry("T-8", "未知旧域", "随便"), entry("T-9", "业主", "纠纷", name="不在附录的标题")]
        plan = m.build_plan(rows)
        self.assertEqual(len(plan["unresolved"]), 2)
        errors = m.run_self_checks(rows, plan, m.build_manifest(plan["entries"]))
        self.assertTrue(any("无法判定" in e for e in errors))

    def test_total_change_must_fail(self):
        rows = [entry("T-10", "购房", "购房·资格政策")]
        plan = m.build_plan(rows)
        plan["entries"] = plan["entries"] + [dict(plan["entries"][0], id="T-11")]
        errors = m.run_self_checks(rows, plan, m.build_manifest(plan["entries"]))
        self.assertTrue(any("条目总数" in e for e in errors))

    def test_manifest_domain_count_must_match(self):
        rows = [entry("T-12", "购房", "购房·资格政策")]
        plan = m.build_plan(rows)
        manifest = m.build_manifest(plan["entries"])
        manifest["counts"]["trade_buy"] = 99
        errors = m.run_self_checks(rows, plan, manifest)
        self.assertTrue(any("manifest 域计数不一致" in e for e in errors))

    def test_shards_not_synced_must_fail(self):
        rows = [entry("T-13", "购房", "购房·资格政策"), entry("T-14", "居住中", "居住中·物业")]
        plan = m.build_plan(rows)
        manifest = m.build_manifest(plan["entries"])
        with tempfile.TemporaryDirectory() as tmp:
            domains = pathlib.Path(tmp) / "data" / "domains"
            domains.mkdir(parents=True)
            for domain, rows_ in m.build_shards(plan["entries"]).items():
                (domains / f"{domain}.json").write_text(
                    json.dumps(rows_, ensure_ascii=False), encoding="utf-8"
                )
            self.assertEqual(m.verify_shards(plan["entries"], manifest, tmp), [])
            # 分片未同步：只保留部分条目
            stale = json.loads((domains / "trade_buy.json").read_text(encoding="utf-8"))
            (domains / "trade_buy.json").write_text(
                json.dumps(stale[:0], ensure_ascii=False), encoding="utf-8"
            )
            errors = m.verify_shards(plan["entries"], manifest, tmp)
            self.assertTrue(any("分片" in e for e in errors))


if __name__ == "__main__":
    unittest.main()
