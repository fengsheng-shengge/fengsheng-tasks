#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""publish_pr.py 修订类批次分支回归（SPEECH-RISK-20261218-01 那类话术合规修订批次）。

背景：修订类批次（条目带 change 字段、或批次 type 声明为修订、或 source_file 指向
已有数据文件而非新增词条）不是新词条入库批次，不应走 REQUIRED_ENTRY_FIELDS 校验，
否则像「话术合规修订_首付与房价风险_20261218.json」这种已审核的修订批次会让
「发布已审核数据」定时任务连续失败（exit 2）。

用例：
  ① 修订类批次（条目带 change）：不报错、不当作新词条入库、只归档留痕
  ② 修订类批次（type 声明 speech_compliance_revision）：同上
  ③ 修订类批次（source_file 指向已有数据文件）：同上
  ④ 新词条批次：仍严格校验，缺 domain/entryType 等仍 exit 2（不误放行）
  ⑤ 修订类批次 + 正常新词条批次同存：修订被归档、新词条照常入库
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(BASE_DIR, "scripts", "publish_pr.py")
INTAKE_DIR = "小马丫交接区"


def write_text(root, rel, text):
    path = os.path.join(root, rel)
    parent = os.path.dirname(path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(text)


def write_json(root, rel, payload):
    write_text(root, rel, json.dumps(payload, ensure_ascii=False, indent=2) + "\n")


class PublishRevisionBatchTest(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="publish-rev-")
        self.git("init", "-q")
        self.git("config", "user.email", "gate@test.local")
        self.git("config", "user.name", "publish-test")
        self.git("checkout", "-q", "-b", "main")
        # 基线主库 / manifest / domains
        write_json(self.root, "data/entries.json", [])
        write_json(self.root, "data/domains/_manifest.json", {"version": 2.0, "files": {}})
        write_json(self.root, "data/v3/question_map.json", {"mapping": []})
        # 把脚本复制进临时仓库：publish_pr.py 的 ROOT 取 __file__ 的 parent.parent，
        # 必须让它落到临时仓库根，否则会读写真实仓库的数据。
        os.makedirs(os.path.join(self.root, "scripts"), exist_ok=True)
        shutil.copy(SCRIPT, os.path.join(self.root, "scripts", "publish_pr.py"))
        self.commit("base")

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

    def run_publish(self, *extra):
        script_in_root = os.path.join(self.root, "scripts", "publish_pr.py")
        proc = subprocess.run(
            [sys.executable, script_in_root, "--source-ref", "main", "--body-out", "pr_body.md", *extra],
            cwd=self.root, capture_output=True, text=True, timeout=120,
        )
        return proc

    def add_batch(self, rel, payload):
        write_json(self.root, rel, payload)

    def make_revision_batch(self, **overrides):
        batch = {
            "batch_id": "SPEECH-RISK-20261218-01",
            "type": "speech_compliance_revision",
            "status": "approved",
            "source_file": "data/v3/question_map.json",
            "entries": [
                {"id": 25, "name": "购房预算超支了怎么办", "reviewStatus": "approved",
                 "change": "重写首付话术；金额改虚构假设。"},
            ],
        }
        batch.update(overrides)
        return batch

    def make_entry_batch(self, entries=None):
        return {
            "batch": "正常词条批",
            "status": "approved",
            "entries": entries or [
                {"id": "KB-NEW-1", "name": "新词条一", "domain": "专业方案",
                 "entryType": "方案", "cq": "问", "ola": "答", "cp": "c", "detail": "d"},
            ],
        }

    def test_revision_batch_by_change_field(self):
        """① 条目带 change → 修订类，不校验必填字段，不入库。"""
        self.add_batch(f"{INTAKE_DIR}/rev_by_change.json", self.make_revision_batch())
        self.commit("batch")
        proc = self.run_publish()
        self.assertEqual(proc.returncode, 0, proc.stderr)
        entries = json.load(open(os.path.join(self.root, "data/entries.json"), encoding="utf-8"))
        self.assertEqual(entries, [], "修订类批次条目不得入 entries.json")

    def test_revision_batch_by_type(self):
        """② type=speech_compliance_revision → 修订类。"""
        batch = self.make_revision_batch()
        batch["entries"][0].pop("change")  # 去掉 change，只靠 type 判定
        self.add_batch(f"{INTAKE_DIR}/rev_by_type.json", batch)
        self.commit("batch")
        proc = self.run_publish()
        self.assertEqual(proc.returncode, 0, proc.stderr)

    def test_revision_batch_by_source_file(self):
        """③ source_file 指向已有数据文件 → 修订类。"""
        batch = self.make_revision_batch()
        batch.pop("type")
        batch["entries"][0].pop("change")
        self.add_batch(f"{INTAKE_DIR}/rev_by_source.json", batch)
        self.commit("batch")
        proc = self.run_publish()
        self.assertEqual(proc.returncode, 0, proc.stderr)

    def test_entry_batch_strict_still_raises(self):
        """④ 正常词条批次仍严格校验：缺 domain/entryType 等仍 exit 2。"""
        bad = {"batch": "坏词条批", "status": "approved",
               "entries": [{"id": "KB-BAD-1", "name": "缺字段词条"}]}
        self.add_batch(f"{INTAKE_DIR}/bad_entry.json", bad)
        self.commit("batch")
        proc = self.run_publish()
        self.assertEqual(proc.returncode, 2, f"应 exit 2，实际 {proc.returncode}: {proc.stderr}")
        self.assertIn("缺字段", proc.stderr)

    def test_revision_then_entry_still_publishes(self):
        """⑤ 修订类 + 正常新词条同存：修订归档、新词条入库。"""
        self.add_batch(f"{INTAKE_DIR}/rev.json", self.make_revision_batch())
        self.add_batch(f"{INTAKE_DIR}/entry.json", self.make_entry_batch())
        self.commit("batch")
        proc = self.run_publish("--apply")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        entries = json.load(open(os.path.join(self.root, "data/entries.json"), encoding="utf-8"))
        ids = [e["id"] for e in entries]
        self.assertIn("KB-NEW-1", ids, "正常新词条必须入库")
        self.assertNotIn("25", ids, "修订类批次条目不得入库")


if __name__ == "__main__":
    unittest.main()
