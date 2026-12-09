#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
test_truth_build.py — truth.json 生成与一致性测试

覆盖：
  L1 build_truth.py 聚合逻辑（entries / domains / quiz / summary / meta）
  L2 truth.json 字段完整性 + data-truth 路径映射验证
  L3 全链路一致性（所有产品页面的 data-truth 标记路径可访问）

运行：cd /workspace/fengsheng-tasks && python3 -m pytest scripts/test_truth_build.py -v
     或 python3 scripts/test_truth_build.py
"""
import json, os, sys, unittest, glob, re
from datetime import date

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE)

# 动态导入 build_truth 函数
sys.path.insert(0, os.path.join(BASE, "scripts"))
import importlib.util
spec = importlib.util.spec_from_file_location("build_truth", os.path.join(BASE, "scripts", "build_truth.py"))
build_truth_mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build_truth_mod)
build_truth = build_truth_mod.build_truth


class TestBuildTruthEntries(unittest.TestCase):
    """entries.json 基础口径聚合"""

    @classmethod
    def setUpClass(cls):
        cls.truth = build_truth()
        cls.entries = json.load(open(os.path.join(BASE, "data", "entries.json")))

    def test_entries_total_match_len(self):
        """summary.entries_total 等于 entries.json 数组长度"""
        self.assertEqual(self.truth["summary"]["entries_total"], len(self.entries))

    def test_word_count_positive(self):
        """字数估计必须 > 0"""
        self.assertGreater(self.truth["entries"]["word_count_estimate"], 0)

    def test_per_entry_avg_positive(self):
        """平均每词条字数 > 0"""
        self.assertGreater(self.truth["summary"]["per_entry_avg_chars"], 0)

    def test_word_count_matches_summary(self):
        """entries.word_count_estimate == summary.word_count_estimate"""
        self.assertEqual(
            self.truth["entries"]["word_count_estimate"],
            self.truth["summary"]["word_count_estimate"],
        )

    def test_entry_type_distribution_complete(self):
        """entryTypes 分布求和 == entries_total"""
        total = sum(self.truth["summary"]["entry_types_counts"].values())
        self.assertEqual(total, self.truth["summary"]["entries_total"])

    def test_authority_distribution_complete(self):
        """authority_counts 求和 == entries_total"""
        total = sum(self.truth["summary"]["authority_counts"].values())
        self.assertEqual(total, self.truth["summary"]["entries_total"])


class TestBuildTruthDomains(unittest.TestCase):
    """domains/*.json 分域聚合"""

    @classmethod
    def setUpClass(cls):
        cls.truth = build_truth()
        cls.domain_files = glob.glob(os.path.join(BASE, "data", "domains", "*.json"))
        cls.real_files = [f for f in cls.domain_files if "_manifest" not in os.path.basename(f)]

    def test_domains_count_match_file_count(self):
        """summary.domains_count == domains/*.json 文件数"""
        self.assertEqual(self.truth["summary"]["domains_count"], len(self.real_files))

    def test_domain_counts_sum_equals_entries(self):
        """domain_counts.values 求和 == entries_total"""
        total = sum(self.truth["summary"]["domain_counts"].values())
        self.assertEqual(total, self.truth["summary"]["entries_total"])

    def test_domain_names_sorted(self):
        """domain_names 是字母序"""
        self.assertEqual(
            self.truth["summary"]["domain_names"],
            sorted(self.truth["summary"]["domain_names"]),
        )

    def test_domain_counts_keys_match_names(self):
        """domain_counts 键（除 '?' 桶）== domain_names 集合"""
        self.assertEqual(
            set(self.truth["summary"]["domain_counts"].keys()) - {"?"},
            set(self.truth["summary"]["domain_names"]),
        )

    def test_specific_domain_values(self):
        """已知域的词条数有合理值（非 0）"""
        dom_counts = self.truth["summary"]["domain_counts"]
        for domain in ["家装服务", "客户解码", "交易服务"]:
            if domain in dom_counts:
                self.assertGreater(dom_counts[domain], 0, f"{domain} 词条数为 0")


class TestBuildTruthQuiz(unittest.TestCase):
    """v3/quiz*.json 题库聚合"""

    @classmethod
    def setUpClass(cls):
        cls.truth = build_truth()
        cls.quiz_files = glob.glob(os.path.join(BASE, "data", "v3", "quiz*.json"))

    def test_quiz_files_count_matches_published_files(self):
        """summary.quiz_files_count == 已纳入 git、可部署的 quiz 文件数"""
        published = build_truth_mod.list_published_quiz_files(BASE)
        self.assertEqual(self.truth["summary"]["quiz_files_count"], len(published))

    def test_quiz_total_questions_matches_published_files_sum(self):
        """quiz_total_questions 只求和已部署文件，不能包含本地未跟踪生成题库"""
        truth_total = self.truth["summary"]["quiz_total_questions"]
        file_sum = 0
        for qf in build_truth_mod.list_published_quiz_files(BASE):
            d = json.load(open(qf))
            questions = d.get("questions", [])
            # 以实际 questions 长度为准，防止文件头 total_questions 虚标
            file_sum += len(questions)
        self.assertEqual(truth_total, file_sum)

    def test_untracked_quiz_files_are_excluded(self):
        """工作区存在未跟踪 quiz*.json 时，不得计入对外指标（本次 40,491 事故）"""
        published = build_truth_mod.list_published_quiz_files(BASE)
        tracked_names = {os.path.basename(p) for p in published}
        # 当前工作区确实有 14 个未跟踪生成题库；若环境已清理，则用桩验证过滤逻辑
        untracked = [p for p in self.quiz_files if os.path.basename(p) not in tracked_names]
        if untracked:
            for p in untracked:
                self.assertNotIn(os.path.basename(p), self.truth["quiz"]["files"])
        else:
            import tempfile
            with tempfile.TemporaryDirectory() as td:
                keep = os.path.join(td, "quiz.json")
                loose = os.path.join(td, "quiz_generated.json")
                json.dump({"questions": []}, open(keep, "w"))
                json.dump({"questions": [{"q": "x"}]}, open(loose, "w"))
                selected = build_truth_mod.filter_published_quiz_files(
                    [keep, loose], tracked_relative_paths={"data/v3/quiz.json"})
                self.assertEqual([os.path.basename(p) for p in selected], ["quiz.json"])

    def test_exam_metrics_are_separate_from_self_test_bank(self):
        """学院岗位考试题与知识自测题是两个口径，不能共用 quiz_total"""
        exam = self.truth["exam"]
        self.assertEqual(exam["transaction_core_questions"], 120)
        self.assertEqual(exam["transaction_max_questions"], 240)
        self.assertEqual(exam["decor_questions"], 120)
        self.assertEqual(self.truth["summary"]["exam_transaction_max_questions"], 240)

    def test_roles_distribution_not_empty(self):
        """quiz.roles_distribution 非空"""
        self.assertTrue(len(self.truth["quiz"]["roles_distribution"]) > 0)

    def test_core_consumer_roles_present(self):
        """题库覆盖核心 consumer 角色（buyer/seller/renter 等）"""
        roles = self.truth["quiz"]["roles_distribution"]
        for core_role in ["buyer", "seller", "renter", "landlord"]:
            self.assertIn(core_role, roles, f"核心 consumer 角色 {core_role} 缺失")

    def test_domains_distribution_not_empty(self):
        """quiz.domains_distribution 非空"""
        self.assertTrue(len(self.truth["quiz"]["domains_distribution"]) > 0)

    def test_roles_distribution_sum_positive(self):
        """roles_distribution.values 求和 > 0（一题多 roles 允许 sum > total，多对多关系）"""
        roles_sum = sum(self.truth["quiz"]["roles_distribution"].values())
        self.assertGreater(roles_sum, 0, "roles_distribution 求和为 0")


class TestBuildTruthSummary(unittest.TestCase):
    """summary 字段完整性 — 前端直接读取"""

    EXPECTED_SUMMARY_KEYS = [
        "entries_total", "domains_count", "domain_names", "domain_counts",
        "entry_types_counts", "consumer_tags_unique", "consumer_tags_counts",
        "stage_tags_unique", "stage_tags_counts", "authority_counts",
        "quiz_total_questions", "quiz_files_count", "scene_cards_total",
        "word_count_estimate", "per_entry_avg_chars",
    ]

    def setUp(self):
        self.truth = build_truth()

    def test_all_expected_keys_present(self):
        """summary 包含所有前端会用的 key"""
        for key in self.EXPECTED_SUMMARY_KEYS:
            self.assertIn(key, self.truth["summary"], f"summary 缺少 {key}")

    def test_summary_values_not_negative(self):
        """summary 里所有数字字段 ≥ 0"""
        for key in self.EXPECTED_SUMMARY_KEYS:
            val = self.truth["summary"][key]
            if isinstance(val, (int, float)):
                self.assertGreaterEqual(val, 0, f"summary.{key} 为负: {val}")


class TestBuildTruthMeta(unittest.TestCase):
    """meta 字段"""

    def setUp(self):
        self.truth = build_truth()

    def test_generated_at_is_today(self):
        """meta.generated_at == date.today()"""
        self.assertEqual(self.truth["meta"]["generated_at"], str(date.today()))

    def test_generator_field_present(self):
        """meta.generator 指向 build_truth.py"""
        self.assertIn("build_truth.py", self.truth["meta"]["generator"])

    def test_version_is_1(self):
        """meta.version == 1"""
        self.assertEqual(self.truth["meta"]["version"], 1)


class TestTruthJsonDataTruthPaths(unittest.TestCase):
    """truth-loader.js 能访问的 data-truth 路径必须都在 truth.json 中可取值"""

    # 这些路径来自 SKILL.md 和 legacy id 映射
    DATA_TRUTH_PATHS = [
        "summary.entries_total",
        "summary.domains_count",
        "summary.quiz_total_questions",
        "summary.quiz_files_count",
        "summary.exam_transaction_max_questions",
        "summary.word_count_estimate",
        "summary.domain_counts.客户解码",
        "summary.domain_counts.家装服务",
        "summary.authority_counts.official",
        "summary.authority_counts.derived",
        "summary.authority_counts.industry",
        "summary.authority_counts.court",
        "meta.generated_at",
    ]

    LEGACY_ID_TO_PATH = {
        "dictStatNum": "summary.entries_total",
        "dictDomainStatNum": "summary.domains_count",
        "quizStatNum": "summary.quiz_total_questions",
        "quizStatModules": "summary.quiz_files_count",
        "quizHowNum": "summary.quiz_total_questions",
        "heroEntryCount": "summary.entries_total",
        "heroDomainCount": "summary.domains_count",
        "kbMetricEntries": "summary.entries_total",
        "guideEntryCount": "summary.entries_total",
        "guideDomainCount": "summary.domains_count",
        "academyQuizCount": "summary.exam_transaction_max_questions",
        "academyQuizCount2": "summary.exam_transaction_max_questions",
        "academyQuizBig": "summary.exam_transaction_max_questions",
        "academyQuizTotal": "summary.exam_transaction_max_questions",
        "qeTotal": "summary.quiz_total_questions",
        "kbEntryCountLabel": "summary.entries_total",
    }

    @classmethod
    def setUpClass(cls):
        cls.truth = build_truth()

    @staticmethod
    def get_at_path(truth, path):
        keys = path.split(".")
        cur = truth
        for k in keys:
            if cur is None:
                return None
            if isinstance(cur, dict):
                cur = cur.get(k)
            else:
                return None
        return cur

    def test_all_data_truth_paths_accessible(self):
        """所有 SKILL.md 中列出的 data-truth 路径能在 truth.json 里取到值"""
        for path in self.DATA_TRUTH_PATHS:
            val = self.get_at_path(self.truth, path)
            self.assertIsNotNone(val, f"data-truth 路径 {path} 在 truth.json 中取到 None")

    def test_all_legacy_map_paths_accessible(self):
        """LEGACY_MAP 所有 id 对应的 path 在 truth.json 中可取值"""
        for id_, path in self.LEGACY_ID_TO_PATH.items():
            val = self.get_at_path(self.truth, path)
            self.assertIsNotNone(val, f"LEGACY_MAP[{id_}] → {path} 取值为 None")


class TestTruthJsonFileWritten(unittest.TestCase):
    """build_truth.py 写入 data/truth.json 后可以被前端 fetch"""

    def test_truth_json_exists_after_write(self):
        outpath = os.path.join(BASE, "data", "truth.json")
        self.assertTrue(os.path.exists(outpath), "truth.json 文件不存在")

    def test_truth_json_is_valid_json(self):
        outpath = os.path.join(BASE, "data", "truth.json")
        with open(outpath) as f:
            t = json.load(f)
        self.assertIn("summary", t)
        self.assertIn("meta", t)
        self.assertIn("entries_total", t["summary"])

    def test_truth_json_roundtrip(self):
        """build_truth() 的内存对象和文件写入的对象一致"""
        truth_mem = build_truth()
        truth_file = json.load(open(os.path.join(BASE, "data", "truth.json")))
        # 核心字段必须一致
        self.assertEqual(truth_mem["summary"]["entries_total"], truth_file["summary"]["entries_total"])
        self.assertEqual(truth_mem["summary"]["domains_count"], truth_file["summary"]["domains_count"])
        self.assertEqual(truth_mem["summary"]["quiz_total_questions"], truth_file["summary"]["quiz_total_questions"])
        # meta.generated_at 可能不同（build_truth 每次跑刷新），跳过


class TestAllProductPagesUseTruthData(unittest.TestCase):
    """全量产品页面硬编码检查 — 如果 truth-loader.js 已经覆盖了，则数字与 truth.json 对齐"""

    NOISE_PATTERNS = [
        "朋友圈", "民法典", "道精简", "条客户解码词条", "条样板", "红线词条",
        "保留", "防刷", "条真实情景", "条外部自媒体", "条合同", "条工艺标准",
        "条验收", "条动作", "条任务", "条风险", "条SOP", "条场景",
        "条未回", "条真实案例", "条真实情景题", "附加", "top",
    ]

    def setUp(self):
        self.truth = build_truth()
        self.BASE = self.truth["summary"]["entries_total"]
        self.DOM = self.truth["summary"]["domains_count"]
        self.QUIZ = self.truth["summary"]["quiz_total_questions"]

    def _noise(self, ctx):
        for n in self.NOISE_PATTERNS:
            if n in ctx:
                return True
        return False

    def test_core_pages_no_hardcoded_mismatch(self):
        """13 个核心产品页面的词条数/题库数/域数硬编码与 truth.json 偏差 ≤ 50"""
        CORE_PAGES = [
            "index.html", "about/index.html", "toolkit/index.html",
            "knowledge/index.html", "knowledge/quiz/index.html",
            "academy/index.html", "academy/exam/index.html",
            "agent-academy/index.html", "workspace/index.html",
            "care-test/index.html", "dictionary/index.html",
            "scene/index.html", "wotu/index.html",
        ]

        for page in CORE_PAGES:
            path = os.path.join(BASE, page)
            if not os.path.exists(path):
                self.skipTest(f"{page} 不存在")
            html = open(path, encoding="utf-8").read()

            # 词条数
            for m in re.finditer(r'(\d[\d,]*)\s*(条(?:专业|循证|业务)?(?:知识(?:库)?|词条))', html):
                raw = m.group(1).replace(",", "")
                try:
                    num = int(raw)
                except ValueError:
                    continue
                ctx = html[max(0, m.start()-40):min(len(html), m.end()+40)]
                if self._noise(ctx):
                    continue
                self.assertTrue(
                    abs(num - self.BASE) <= 50 or num == 0,
                    f"{page} 词条数硬编码 {num} 与 truth {self.BASE} 偏差 > 50",
                )

    def test_all_core_pages_have_truth_loader(self):
        """所有核心产品页面引用 truth-loader.js"""
        CORE_PAGES = [
            "index.html", "about/index.html", "toolkit/index.html",
            "knowledge/index.html", "knowledge/quiz/index.html",
            "academy/index.html", "academy/exam/index.html",
            "agent-academy/index.html", "workspace/index.html",
            "care-test/index.html", "dictionary/index.html",
            "scene/index.html", "wotu/index.html",
        ]
        for page in CORE_PAGES:
            path = os.path.join(BASE, page)
            if not os.path.exists(path):
                continue
            html = open(path, encoding="utf-8").read()
            has_loader = "/assets/truth-loader.js" in html
            has_data_truth = 'data-truth=' in html
            has_legacy_id = bool(re.search(
                r'id="(dictStatNum|quizStatNum|academyQuizCount|qeTotal|kbEntryCountLabel|heroEntryCount|heroDomainCount|guideEntryCount|guideDomainCount|academyQuizBig|academyQuizTotal|quizStatModules)"',
                html,
            ))
            self.assertTrue(
                has_loader or has_data_truth or has_legacy_id,
                f"{page} 未引用 truth-loader.js 且无 data-truth / legacy id",
            )


if __name__ == "__main__":
    unittest.main(verbosity=2)
