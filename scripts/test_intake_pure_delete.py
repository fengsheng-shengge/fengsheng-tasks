#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""check_intake_status.py 数据区豁免回归。

覆盖两类窄口豁免：
  A. 纯删除豁免（#326 清退 data/v3 死资产那类变更）：
     ① 纯删 data/v3 → 通过，日志明写「纯删除豁免：<文件清单>」
     ② 删 data/v3 + 同 PR 改其它 data 文件 → 失败
     ③ 删 data/v3 之外的文件（data/entries.json、data/domains/）→ 失败
     ④ 非删除的 data/v3 变更 → 仍按原 3c 失败
  B. 题库域别名收编派生豁免（#673 OWN →「资产持有与运营」37→36）：
     ⑤ 题库源仅 entry_domain 改写 + 旧域分片下线 + 字典已声明 → 通过
     ⑥ 改写同时夹带题目文字变化 → 失败
     ⑦ 字典未声明 legacy_aliases → 失败
     ⑧ 旧域分片仍留在 head → 失败
     ⑨ 只改 qbank 分片、题库源未变 → 失败
     ⑩ entry_domain 置空（删域）→ 失败

每个用例在临时 git 仓库里造 base 与 PR 两个提交，直接跑真实脚本取退出码与日志。
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(BASE_DIR, "scripts", "check_intake_status.py")
GATE_3C = "data/v3/ 变更必须同 PR 附带交接区批次"
GATE_3B = "数据生产区变更缺少可追溯批次"


def write_text(root, rel, text):
    path = os.path.join(root, rel)
    parent = os.path.dirname(path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(text)


def write_json(root, rel, payload):
    write_text(root, rel, json.dumps(payload, ensure_ascii=False, indent=2) + "\n")


class PureDeleteExemptionTest(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="intake-pure-del-")
        self.git("init", "-q")
        self.git("config", "user.email", "gate@test.local")
        self.git("config", "user.name", "intake-gate-test")
        self.git("checkout", "-q", "-b", "main")
        # base：v3 死资产 + 主库/分片/数字源 + 一个非 data 文件
        write_json(self.root, "data/v3/dead-a.json", {"a": 1})
        write_json(self.root, "data/v3/dead-b.json", {"b": 2})
        write_json(self.root, "data/v3/dimensions.json", {"dims": ["x"]})
        write_json(self.root, "data/entries.json", [{"id": "E-BASE-1", "name": "基线词条"}])
        write_json(self.root, "data/domains/test.json", [{"id": "D-BASE-1", "name": "基线分片"}])
        write_json(self.root, "data/truth.json", {"total": 2})
        write_text(self.root, "_worker.js", "// base\n")
        self.base = self.commit("base")
        self.git("checkout", "-q", "-b", "pr")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def git(self, *args):
        proc = subprocess.run(
            ["git", "-C", self.root, *args], capture_output=True, text=True, timeout=60
        )
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        return proc.stdout

    def commit(self, msg):
        self.git("add", "-A")
        self.git("commit", "-q", "-m", msg)
        return self.git("rev-parse", "HEAD").strip()

    def remove(self, rel):
        os.remove(os.path.join(self.root, rel))

    def run_gate(self):
        proc = subprocess.run(
            [sys.executable, SCRIPT, "--base", self.base],
            cwd=self.root, capture_output=True, text=True, timeout=120,
        )
        return proc.returncode, proc.stdout + proc.stderr

    def test_1_pure_delete_v3_passes(self):
        """① 纯删 data/v3（外加非 data 改动）→ 通过并打出豁免清单。"""
        self.remove("data/v3/dead-a.json")
        self.remove("data/v3/dead-b.json")
        write_text(self.root, "_worker.js", "// base\n// 非 data 改动不参与数据区判定\n")
        self.commit("delete v3 dead assets")

        code, out = self.run_gate()
        self.assertEqual(code, 0, out)
        self.assertIn("纯删除豁免", out)
        self.assertIn("data/v3/dead-a.json", out)
        self.assertIn("data/v3/dead-b.json", out)
        print(f"\n① 纯删 data/v3 → exit {code}\n{out}")

    def test_2_delete_v3_plus_other_data_change_fails(self):
        """② 删 data/v3 + 同 PR 改 data/entries.json → 失败，且不走豁免。"""
        self.remove("data/v3/dead-a.json")
        write_json(
            self.root,
            "data/entries.json",
            [{"id": "E-BASE-1", "name": "基线词条"}, {"id": "E-NEW-1", "name": "新增词条"}],
        )
        self.commit("delete v3 + add entry")

        code, out = self.run_gate()
        self.assertEqual(code, 1, out)
        self.assertNotIn("纯删除豁免", out)
        self.assertIn(GATE_3C, out)
        print(f"\n② 删 v3 + 改其它 data → exit {code}\n{out}")

    def test_3a_delete_v3_plus_delete_entries_fails(self):
        """③-a 删 data/v3 + 删 data/entries.json → 失败（删除目标不在 v3 内）。"""
        self.remove("data/v3/dead-a.json")
        self.remove("data/entries.json")
        self.commit("delete v3 + delete entries")

        code, out = self.run_gate()
        self.assertEqual(code, 1, out)
        self.assertNotIn("纯删除豁免", out)
        print(f"\n③-a 删 v3 + 删 entries.json → exit {code}\n{out}")

    def test_3b_delete_domain_shard_only_fails(self):
        """③-b 只删 data/domains/ 分片（v3 之外）→ 失败。"""
        self.remove("data/domains/test.json")
        self.commit("delete domain shard")

        code, out = self.run_gate()
        self.assertEqual(code, 1, out)
        self.assertNotIn("纯删除豁免", out)
        self.assertIn(GATE_3B, out)
        print(f"\n③-b 只删 data/domains/ → exit {code}\n{out}")

    def test_4_non_delete_v3_change_still_fails_with_3c(self):
        """④ 非删除的 data/v3 变更 → 仍按原 3c 失败。"""
        write_json(self.root, "data/v3/dimensions.json", {"dims": ["x", "y"]})
        self.commit("modify v3 dimensions")

        code, out = self.run_gate()
        self.assertEqual(code, 1, out)
        self.assertNotIn("纯删除豁免", out)
        self.assertIn(GATE_3C, out)
        print(f"\n④ 改 data/v3 文件 → exit {code}\n{out}")


class DomainAliasExemptionTest(unittest.TestCase):
    """题库域别名收编派生豁免（#673）。"""

    OLD = "OWN"
    NEW = "资产持有与运营"

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="intake-domain-alias-")
        self.git("init", "-q")
        self.git("config", "user.email", "gate@test.local")
        self.git("config", "user.name", "intake-gate-test")
        self.git("checkout", "-q", "-b", "main")
        write_json(self.root, "data/entries.json", [{"id": "E1", "name": "词条一", "domain": self.OLD}])
        write_json(self.root, f"data/domains/{self.OLD}.json", [{"id": "E1", "name": "词条一", "domain": self.OLD}])
        write_json(
            self.root, f"data/domains/{self.NEW}.json",
            [{"id": "E2", "name": "词条二", "domain": self.NEW}],
        )
        write_json(self.root, "data/truth.json", {"total": 2, "domains": 2})
        write_json(
            self.root, "data/dictionaries/domains.v1.json",
            {"dictionary": "domains", "legacy_aliases": {self.OLD: self.NEW}},
        )
        write_json(
            self.root, "data/v3/quiz_a.json",
            {"questions": [
                {"id": 1, "question": "q1", "entry_domain": self.OLD},
                {"id": 2, "question": "q2", "entry_domain": self.NEW},
            ]},
        )
        write_json(self.root, "data/v3/qbank/manifest.json", {"shard_count": 2})
        write_json(
            self.root, "data/v3/qbank/d01.json",
            {"domain": self.OLD, "questions": [{"id": 1, "question": "q1"}]},
        )
        write_text(self.root, "_worker.js", "// base\n")
        self.base = self.commit("base")
        self.git("checkout", "-q", "-b", "pr")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def git(self, *args):
        proc = subprocess.run(
            ["git", "-C", self.root, *args], capture_output=True, text=True, timeout=60
        )
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        return proc.stdout

    def commit(self, msg):
        self.git("add", "-A")
        self.git("commit", "-q", "-m", msg)
        return self.git("rev-parse", "HEAD").strip()

    def run_gate(self):
        proc = subprocess.run(
            [sys.executable, SCRIPT, "--base", self.base],
            cwd=self.root, capture_output=True, text=True, timeout=120,
        )
        return proc.returncode, proc.stdout + proc.stderr

    def migrate(self, *, declare=True, remove_old_shard=True, extra_quiz_edit=False, blank_domain=False):
        write_json(self.root, "data/entries.json", [{"id": "E1", "name": "词条一", "domain": self.NEW}])
        if remove_old_shard:
            os.remove(os.path.join(self.root, f"data/domains/{self.OLD}.json"))
        write_json(
            self.root, f"data/domains/{self.NEW}.json",
            [{"id": "E1", "name": "词条一", "domain": self.NEW},
             {"id": "E2", "name": "词条二", "domain": self.NEW}],
        )
        write_json(self.root, "data/truth.json", {"total": 2, "domains": 1})
        write_json(
            self.root, "data/dictionaries/domains.v1.json",
            {"dictionary": "domains", "legacy_aliases": {self.OLD: self.NEW} if declare else {}},
        )
        if blank_domain:
            q1_domain = None
        else:
            q1_domain = self.NEW
        write_json(
            self.root, "data/v3/quiz_a.json",
            {"questions": [
                {"id": 1, "question": "q1 改坏了" if extra_quiz_edit else "q1", "entry_domain": q1_domain},
                {"id": 2, "question": "q2", "entry_domain": self.NEW},
            ]},
        )
        write_json(self.root, "data/v3/qbank/manifest.json", {"shard_count": 1})
        write_json(
            self.root, "data/v3/qbank/d01.json",
            {"domain": self.NEW, "questions": [{"id": 1, "question": "q1"}]},
        )
        self.commit("domain alias migration")

    def test_5_alias_rewrite_passes(self):
        """⑤ 纯域别名收编（题库只改 entry_domain）→ 通过并打出映射。"""
        self.migrate()
        code, out = self.run_gate()
        self.assertEqual(code, 0, out)
        self.assertIn("题库域别名收编派生豁免", out)
        self.assertIn(f"{self.OLD}→{self.NEW}", out)
        print(f"\n⑤ 域别名收编 → exit {code}\n{out}")

    def test_6_quiz_content_change_fails(self):
        """⑥ 域收编同时夹带题目文字变化 → 失败。"""
        self.migrate(extra_quiz_edit=True)
        code, out = self.run_gate()
        self.assertEqual(code, 1, out)
        self.assertNotIn("题库域别名收编派生豁免", out)
        self.assertIn(GATE_3C, out)
        print(f"\n⑥ 夹带题目文字变化 → exit {code}\n{out}")

    def test_7_alias_not_declared_fails(self):
        """⑦ 域字典未声明 legacy_aliases → 失败。"""
        self.migrate(declare=False)
        code, out = self.run_gate()
        self.assertEqual(code, 1, out)
        self.assertNotIn("题库域别名收编派生豁免", out)
        print(f"\n⑦ 字典未声明 → exit {code}\n{out}")

    def test_8_old_shard_kept_fails(self):
        """⑧ 旧域分片仍留在 head → 失败。"""
        self.migrate(remove_old_shard=False)
        code, out = self.run_gate()
        self.assertEqual(code, 1, out)
        self.assertNotIn("题库域别名收编派生豁免", out)
        print(f"\n⑧ 旧域分片仍在 → exit {code}\n{out}")

    def test_9_qbank_only_change_fails(self):
        """⑨ 只改 qbank 分片、题库源未变 → 失败。"""
        write_json(self.root, "data/v3/qbank/d01.json",
                   {"domain": self.NEW, "questions": [{"id": 1, "question": "q1"}]})
        self.commit("qbank only")
        code, out = self.run_gate()
        self.assertEqual(code, 1, out)
        self.assertNotIn("题库域别名收编派生豁免", out)
        self.assertIn(GATE_3C, out)
        print(f"\n⑨ 只改 qbank → exit {code}\n{out}")

    def test_10_blank_domain_fails(self):
        """⑩ entry_domain 置空（删域）→ 失败。"""
        self.migrate(blank_domain=True)
        code, out = self.run_gate()
        self.assertEqual(code, 1, out)
        self.assertNotIn("题库域别名收编派生豁免", out)
        print(f"\n⑩ entry_domain 置空 → exit {code}\n{out}")


if __name__ == "__main__":
    unittest.main(verbosity=2)
