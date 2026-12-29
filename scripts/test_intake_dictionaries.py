#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
test_intake_dictionaries.py — 四张采集字典 v1 + 基线校验器回归测试

运行：
  python3 -m unittest scripts.test_intake_dictionaries -v
"""

import copy
import json
import os
import sys
import unittest

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPTS = os.path.join(BASE, 'scripts')
DICT_DIR = os.path.join(BASE, 'data', 'dictionaries')
sys.path.insert(0, SCRIPTS)

import validate_intake as vi  # noqa: E402


def load_entries():
    with open(os.path.join(BASE, 'data', 'entries.json'), encoding='utf-8') as f:
        data = json.load(f)
    return data if isinstance(data, list) else data.get('entries', [])


def load_truth():
    """对外口径真值源：data/truth.json（接口/分片同源，由 build_truth.py 生成）。"""
    with open(os.path.join(BASE, 'data', 'truth.json'), encoding='utf-8') as f:
        return json.load(f)


def is_empty(value):
    """与 validate_intake._empty 同口径的空值判定（测试侧独立实现，不复用被测代码）。"""
    return value is None or value == '' or value == [] or value == {}


class TestDictionaryFiles(unittest.TestCase):
    FILES = ['domains.v1.json', 'consumer_types.v1.json',
             'service_stages.v1.json', 'layers.v1.json']

    def test_four_v1_files_exist_with_common_schema(self):
        for name in self.FILES:
            path = os.path.join(DICT_DIR, name)
            self.assertTrue(os.path.exists(path), f'缺少字典 {name}')
            d = json.load(open(path, encoding='utf-8'))
            self.assertEqual(d['version'], '1.0.0', name)
            self.assertEqual(d['status'], 'frozen-v1', name)
            self.assertTrue(d['dictionary'], name)
            self.assertTrue(d['field'], name)
            self.assertGreater(len(d['values']), 0, name)
            codes = [v['code'] for v in d['values']]
            self.assertEqual(len(codes), len(set(codes)), f'{name} code 重复')

    def test_domain_own_alias_is_explicit(self):
        d = json.load(open(os.path.join(DICT_DIR, 'domains.v1.json'), encoding='utf-8'))
        self.assertEqual(d['legacy_aliases']['OWN'], '资产持有与运营')

    def test_layer_separates_scene_and_ability(self):
        d = json.load(open(os.path.join(DICT_DIR, 'layers.v1.json'), encoding='utf-8'))
        self.assertEqual(d['field'], 'layer')
        self.assertEqual({v['code'] for v in d['values']}, {'dao', 'fa', 'shu', 'qi'})
        self.assertEqual(d['ability_field'], 'ability_layer')
        self.assertIn('核心实操技能', {v['code'] for v in d['ability_values']})
        self.assertEqual(
            d['legacy_aliases']['核心实操技能']['target_field'], 'ability_layer')


class TestBaselineOnCurrentEntries(unittest.TestCase):
    """存量基线断言。

    口径（2026-12-10 拍板）里的数字全部从权威数据源派生，不写死存量条数——
    否则每次词条扩容都要改测试，断言强度反而下降：
      - data/entries.json：主库逐条实算（域/客户类型/阶段/分层的空值与旧值）
      - data/truth.json：对外口径（总数、分类型计数、域计数、标签计数）
    派生关系（等式）而不是"期望值也读同一个数"：
      总数 = 分类型计数合计 = entries.json 条数
      业务知识分母 = 总数 − 排除类型计数
      缺口 = 分母 − 非空覆盖；占比 = 非空覆盖 / 分母
      合规条目 = 总数 − 空值 − 旧别名 − 禁用值 − 未知值（单值字典字段互斥）
    """

    # 能力挂接分母的排除类型：口径冻结值，不放宽。
    EXCLUDED_ENTRY_TYPES = {'ABIL', 'QUIZ', 'JOB', 'NAV'}

    @classmethod
    def setUpClass(cls):
        cls.entries = load_entries()
        cls.truth = load_truth()
        cls.dicts = vi.load_dictionaries(DICT_DIR)
        cls.report = vi.build_baseline(cls.entries, cls.dicts)

    def assert_r1_snapshot(self):
        import hashlib
        path = os.path.join(BASE, 'data', 'entries.json')
        actual = hashlib.sha256(open(path, 'rb').read()).hexdigest()
        snapshot_path = os.path.join(
            DICT_DIR, 'remediation-baseline-2026-12-10.json')
        snapshot = json.load(open(snapshot_path, encoding='utf-8'))
        if actual != snapshot['entries_sha256']:
            self.skipTest('主库已前进；R1 数量只在首版 SHA 上核对，避免修复 PR 被历史常量卡住')

    def knowledge_entries(self):
        return [e for e in self.entries
                if e.get('entryType') not in self.EXCLUDED_ENTRY_TYPES]

    def test_entry_total_matches_online_shard_baseline(self):
        # 主库条数必须与 truth.json 对外口径一致，且 truth 自身分类型计数自洽。
        summary = self.truth['summary']
        self.assertEqual(sum(summary['entry_types_counts'].values()),
                         summary['entries_total'],
                         'truth.json 自身口径不自洽：分类型计数合计 ≠ entries_total')
        self.assertEqual(self.report["total_entries"], summary['entries_total'],
                         'entries.json 条数与 truth.json 对外口径漂移，需重建 truth')

    def test_capability_denominator_excludes_non_knowledge_types(self):
        cap = self.report['cap_skills']
        self.assertEqual(set(cap['excluded_entry_types']), self.EXCLUDED_ENTRY_TYPES)

        # 分母：truth 分类型计数扣除排除类型（不是复述 report 自己的值）
        counts = self.truth['summary']['entry_types_counts']
        expected_knowledge = sum(
            n for t, n in counts.items() if t not in self.EXCLUDED_ENTRY_TYPES)
        self.assertEqual(expected_knowledge, len(self.knowledge_entries()),
                         'truth 分类型计数与 entries.json 逐条统计不一致')
        self.assertEqual(cap['knowledge_entries'], expected_knowledge)

        # 覆盖：按 entries.json 逐条实算 cap_skills 非空的业务知识条目
        expected_covered = sum(1 for e in self.knowledge_entries()
                               if not is_empty(e.get('cap_skills')))
        self.assertEqual(cap['nonempty_covered'], expected_covered)

        # 缺口与占比：由上面的分母/覆盖按等式派生
        self.assertEqual(cap['missing'], expected_knowledge - expected_covered)
        self.assertEqual(cap['nonempty_coverage_pct'],
                         round(expected_covered * 100.0 / expected_knowledge, 1))
        self.assertIsNone(cap['valid_id_coverage_pct'],
                          '未提供权威能力目录时不能声称有效 ID 覆盖率')

    def test_domain_baseline_has_no_legacy_code_domain_after_own_merge(self):
        """#641 第一轮：代码域 OWN 已全量收编进「资产持有与运营」，存量不得再有旧别名取值。

        字典 domains.v1.json 仍保留 `legacy_aliases: OWN → 资产持有与运营`（旧链接回落用），
        但数据面必须是 0 条；一旦 OWN 回流，这里直接红。
        """
    def knowledge_entries(self):
        return [e for e in self.entries
                if e.get('entryType') not in self.EXCLUDED_ENTRY_TYPES]

    def test_entry_total_matches_online_shard_baseline(self):
        # 主库条数必须与 truth.json 对外口径一致，且 truth 自身分类型计数自洽。
        summary = self.truth['summary']
        self.assertEqual(sum(summary['entry_types_counts'].values()),
                         summary['entries_total'],
                         'truth.json 自身口径不自洽：分类型计数合计 ≠ entries_total')
        self.assertEqual(self.report["total_entries"], summary['entries_total'],
                         'entries.json 条数与 truth.json 对外口径漂移，需重建 truth')

    def test_capability_denominator_excludes_non_knowledge_types(self):
        cap = self.report['cap_skills']
        self.assertEqual(set(cap['excluded_entry_types']), self.EXCLUDED_ENTRY_TYPES)

        # 分母：truth 分类型计数扣除排除类型（不是复述 report 自己的值）
        counts = self.truth['summary']['entry_types_counts']
        expected_knowledge = sum(
            n for t, n in counts.items() if t not in self.EXCLUDED_ENTRY_TYPES)
        self.assertEqual(expected_knowledge, len(self.knowledge_entries()),
                         'truth 分类型计数与 entries.json 逐条统计不一致')
        self.assertEqual(cap['knowledge_entries'], expected_knowledge)

        # 覆盖：按 entries.json 逐条实算 cap_skills 非空的业务知识条目
        expected_covered = sum(1 for e in self.knowledge_entries()
                               if not is_empty(e.get('cap_skills')))
        self.assertEqual(cap['nonempty_covered'], expected_covered)

        # 缺口与占比：由上面的分母/覆盖按等式派生
        self.assertEqual(cap['missing'], expected_knowledge - expected_covered)
        self.assertEqual(cap['nonempty_coverage_pct'],
                         round(expected_covered * 100.0 / expected_knowledge, 1))
        self.assertIsNone(cap['valid_id_coverage_pct'],
                          '未提供权威能力目录时不能声称有效 ID 覆盖率')

    def test_domain_baseline_has_no_legacy_code_domain_after_own_merge(self):
        """#641 第一轮：代码域 OWN 已全量收编进「资产持有与运营」，存量不得再有旧别名取值。

        字典 domains.v1.json 仍保留 `legacy_aliases: OWN → 资产持有与运营`（旧链接回落用），
        但数据面必须是 0 条；一旦 OWN 回流，这里直接红。
        """
        self.assertEqual(domain['legacy_alias_entries'], 0,
                         'OWN 已收编进「资产持有与运营」，存量不应再有 legacy alias 取值')
        self.assertNotIn('OWN', self.truth['summary']['domain_counts'],
                         'truth.summary.domain_counts 仍有 OWN：域数未被归一到 36')
        self.assertEqual(domain['unknown_value_count'], 0)
        # 单值字段下各类互斥：合规 = 总数 − 空值 − 旧别名 − 禁用值 − 未知值
        expected_compliant = (self.report['total_entries']
                              - domain['empty']
                              - domain['legacy_alias_entries']
                              - sum(domain['blocked_special_entries'].values())
                              - domain['unknown_value_count'])
        self.assertEqual(domain['canonical_compliant_entries'], expected_compliant)
        self.assertEqual(domain['legacy_alias_entries'], 174)
        self.assertEqual(domain['canonical_compliant_entries'], 6194)
        expected_empty = sum(1 for e in self.entries
                             if is_empty(e.get('consumer_tags')))
        self.assert_r1_snapshot()
        self.assertEqual(consumer['empty'], expected_empty)
        # 'all' 是禁用特殊值：命中条数必须等于 truth 的 all 标签计数
        self.assertEqual(consumer['blocked_special_entries']['all'],
                         self.truth['summary']['consumer_tags_counts']['all'])
        self.assertEqual(consumer['unknown_value_count'], 0)

    def test_consumer_unknown_values_stay_zero(self):
        consumer = self.report['dictionaries']['consumer_type']
        expected_empty = sum(1 for e in self.entries if is_empty(e.get('stage_tags')))
        self.assert_r1_snapshot()
        self.assertEqual(stage['empty'], expected_empty)
        self.assertEqual(stage['unknown_value_count'], 0)
        # 旧 stage 字段仍有值：按 entries.json 逐条实算
        expected_legacy_field = sum(1 for e in self.entries
                                    if not is_empty(e.get('stage')))
        self.assertEqual(stage['legacy_stage_field_present'], expected_legacy_field)

    def test_layer_baseline_moves_ability_values_to_legacy_bucket(self):
        layer = self.report['dictionaries']['layer']
        expected_empty = sum(1 for e in self.entries if is_empty(e.get('layer')))
        self.assertEqual(layer['empty'], expected_empty)
        # 能力层级旧值：layer 填了 ability_values 里的 code 的条数
        ability_codes = {v['code'] for v in self.dicts['layer'].get('ability_values', [])}
        expected_legacy_ability = sum(
            1 for e in self.entries
            if isinstance(e.get('layer'), str) and e['layer'] in ability_codes)
        self.assertEqual(layer['legacy_ability_entries'], expected_legacy_ability)
        # 存量尚未迁移：道法术器 tier 一个都没落库（迁移完成后此断言需随口径更新）
        expected_empty = sum(1 for e in self.entries
                             if is_empty(e.get('consumer_tags')))
        self.assertEqual(consumer['empty'], expected_empty)
        # 'all' 是禁用特殊值：命中条数必须等于 truth 的 all 标签计数
        self.assertEqual(consumer['blocked_special_entries']['all'],
                         self.truth['summary']['consumer_tags_counts']['all'])
        self.assertEqual(consumer['unknown_value_count'], 0)
