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
        domain = self.report['dictionaries']['domain']
        self.assertEqual(domain['empty'], 0)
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

    def test_consumer_baseline_counts_empty_and_all_separately(self):
        consumer = self.report['dictionaries']['consumer_type']
        expected_empty = sum(1 for e in self.entries
                             if is_empty(e.get('consumer_tags')))
        self.assertEqual(consumer['empty'], expected_empty)
        # 'all' 是禁用特殊值：命中条数必须等于 truth 的 all 标签计数
        self.assertEqual(consumer['blocked_special_entries']['all'],
                         self.truth['summary']['consumer_tags_counts']['all'])
        self.assertEqual(consumer['unknown_value_count'], 0)

    def test_stage_uses_stage_tags_and_reports_legacy_stage_field(self):
        stage = self.report['dictionaries']['service_stage']
        self.assertEqual(stage['field'], 'stage_tags')
        expected_empty = sum(1 for e in self.entries if is_empty(e.get('stage_tags')))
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
        self.assertEqual(layer['canonical_compliant_entries'], 0)

    def test_baseline_does_not_mutate_entries(self):
        before = copy.deepcopy(self.entries)
        vi.build_baseline(self.entries, self.dicts)
        self.assertEqual(self.entries, before)


class TestChangedEntryValidation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dicts = vi.load_dictionaries(DICT_DIR)

    def valid_entry(self):
        return {
            'id': 'TEST-001',
            'entryType': 'PROC',
            'name': '公积金贷款额度',
            'domain': '签约前',
            'consumer_tags': ['buyer', 'seller'],
            'stage_tags': ['b1', 'b2'],
            'layer': 'fa',
            'ability_layer': '专业知识',
            'consumerQ': '公积金账户余额会影响贷款额度吗？',
            'consumerBenefit': '能判断余额是否影响可贷额度，避免面签时才发现额度不足。',
            'cap_skills': ['CAP-SKILL-001'],
        }

    def test_canonical_entry_passes(self):
        errors = vi.validate_changed_entry(self.valid_entry(), self.dicts)
        self.assertEqual(errors, [])

    def test_unknown_alias_blocked_special_and_legacy_layer_are_errors(self):
        entry = self.valid_entry()
        entry.update({
            'domain': 'OWN',  # 可映射，但修改时必须先写成规范值
            'consumer_tags': ['all', 'buyer_type_x'],
            'stage_tags': ['b1', 'not_a_stage'],
            'layer': '核心实操技能',
            'ability_layer': '不存在的能力层',
        })
        errors = vi.validate_changed_entry(entry, self.dicts)
        codes = {(e['field'], e['code']) for e in errors}
        self.assertIn(('domain', 'LEGACY_ALIAS_REQUIRES_CANONICAL'), codes)
        self.assertIn(('consumer_tags', 'BLOCKED_SPECIAL_VALUE'), codes)
        self.assertIn(('consumer_tags', 'UNKNOWN_VALUE'), codes)
        self.assertIn(('stage_tags', 'UNKNOWN_VALUE'), codes)
        self.assertIn(('layer', 'LEGACY_ABILITY_LAYER_MUST_MOVE'), codes)
        self.assertIn(('ability_layer', 'UNKNOWN_VALUE'), codes)

    def test_required_fields_missing_are_errors_for_knowledge_entry(self):
        entry = self.valid_entry()
        entry.pop('domain')
        entry['consumer_tags'] = []
        entry['stage_tags'] = []
        errors = vi.validate_changed_entry(entry, self.dicts)
        fields = {e['field'] for e in errors
                  if e['code'] == 'REQUIRED_FIELD_EMPTY' and
                  e['field'] in ('domain', 'consumer_tags', 'stage_tags')}
        self.assertEqual(fields, {'domain', 'consumer_tags', 'stage_tags'})

    def test_non_knowledge_type_can_omit_stage_and_consumers(self):
        for entry_type in ('JOB', 'DATA', 'CITY', 'ABIL'):
            with self.subTest(entry_type=entry_type):
                entry = self.valid_entry()
                entry.update({'entryType': entry_type, 'consumer_tags': [], 'stage_tags': []})
                errors = vi.validate_changed_entry(entry, self.dicts)
                self.assertFalse([e for e in errors if e['code'] == 'REQUIRED_FIELD_EMPTY'])

    def test_consumer_copy_required_for_knowledge_types(self):
        entry = self.valid_entry()
        entry.pop('consumerQ')
        entry['consumerBenefit'] = ''
        errors = vi.validate_changed_entry(entry, self.dicts)
        codes = {(e['field'], e['code']) for e in errors}
        self.assertIn(('consumerQ', 'REQUIRED_FIELD_EMPTY'), codes)
        self.assertIn(('consumerBenefit', 'REQUIRED_FIELD_EMPTY'), codes)

    def test_boilerplate_benefit_and_question_templates_blocked(self):
        cases = [
            ('consumerBenefit', '了解相关知识，做出更明智的决策'),
            ('consumerBenefit', '帮助用户了解公积金相关知识。'),
            ('consumerBenefit', '掌握公积金的关键要点，避免常见误区，减少经济损失与纠纷'),
            ('consumerBenefit', '了解关键要点避免踩坑'),
            ('consumerBenefit', '维权有依据，不吃哑巴亏'),
            ('consumerQ', '公积金 — 常见问题'),
            ('consumerQ', '「公积金一般是怎么处理的？」'),
            ('consumerQ', '客户问：公积金？'),
        ]
        for field, text in cases:
            with self.subTest(field=field, text=text):
                entry = self.valid_entry()
                entry['name'] = '公积金'
                entry['consumerQ'] = '公积金贷款额度怎么计算？'
                entry['consumerBenefit'] = '公积金贷款额度与账户余额、缴存年限的关系。'
                entry[field] = text
                errors = vi.validate_changed_entry(entry, self.dicts)
                self.assertTrue(
                    [e for e in errors if e['field'] == field and
                     e['code'] in ('BOILERPLATE_COPY', 'QUESTION_NOT_SPECIFIC')],
                    f'未拦截: {field}={text}')

    def test_specific_consumer_copy_passes(self):
        entry = self.valid_entry()
        entry.update({
            'name': '公积金贷款额度',
            'consumerQ': '公积金账户余额会影响贷款额度吗？',
            'consumerBenefit': '能判断余额是否影响可贷额度，避免面签时才发现额度不足。',
        })
        errors = vi.validate_changed_entry(entry, self.dicts)
        self.assertEqual(errors, [])

    def test_capability_denominator_helpers(self):
        entries = [
            {'id': '1', 'entryType': 'LAW'},
            {'id': '2', 'entryType': 'ABIL'},
            {'id': '3', 'entryType': 'QUIZ'},
        ]
        stats = vi.capability_stats(entries, self.dicts['_meta']['capability'])
        self.assertEqual(stats['knowledge_entries'], 1)
        self.assertEqual(stats['missing'], 1)


if __name__ == '__main__':
    unittest.main(verbosity=2)
