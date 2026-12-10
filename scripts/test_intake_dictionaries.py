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
    @classmethod
    def setUpClass(cls):
        cls.entries = load_entries()
        cls.dicts = vi.load_dictionaries(DICT_DIR)
        cls.report = vi.build_baseline(cls.entries, cls.dicts)

    def test_entry_total_matches_online_shard_baseline(self):
        self.assertEqual(self.report['total_entries'], 6368)

    def test_capability_denominator_excludes_non_knowledge_types(self):
        cap = self.report['cap_skills']
        self.assertEqual(set(cap['excluded_entry_types']), {'ABIL', 'QUIZ', 'JOB', 'NAV'})
        self.assertEqual(cap['knowledge_entries'], 6173)
        self.assertEqual(cap['nonempty_covered'], 2474)
        self.assertEqual(cap['missing'], 3699)
        self.assertEqual(cap['nonempty_coverage_pct'], 40.1)
        self.assertIsNone(cap['valid_id_coverage_pct'],
                          '未提供权威能力目录时不能声称有效 ID 覆盖率')

    def test_domain_baseline_keeps_own_as_legacy_alias(self):
        domain = self.report['dictionaries']['domain']
        self.assertEqual(domain['empty'], 0)
        self.assertEqual(domain['legacy_alias_entries'], 174)
        self.assertEqual(domain['unknown_value_count'], 0)
        self.assertEqual(domain['canonical_compliant_entries'], 6194)

    def test_consumer_baseline_counts_empty_and_all_separately(self):
        consumer = self.report['dictionaries']['consumer_type']
        self.assertEqual(consumer['empty'], 1221)
        self.assertEqual(consumer['blocked_special_entries']['all'], 46)
        self.assertEqual(consumer['unknown_value_count'], 0)

    def test_stage_uses_stage_tags_and_reports_legacy_stage_field(self):
        stage = self.report['dictionaries']['service_stage']
        self.assertEqual(stage['field'], 'stage_tags')
        self.assertEqual(stage['empty'], 367)
        self.assertEqual(stage['unknown_value_count'], 0)
        self.assertEqual(stage['legacy_stage_field_present'], 21)

    def test_layer_baseline_moves_ability_values_to_legacy_bucket(self):
        layer = self.report['dictionaries']['layer']
        self.assertEqual(layer['empty'], 6148)
        self.assertEqual(layer['legacy_ability_entries'], 220)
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
            'domain': '签约前',
            'consumer_tags': ['buyer', 'seller'],
            'stage_tags': ['b1', 'b2'],
            'layer': 'fa',
            'ability_layer': '专业知识',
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
        fields = {e['field'] for e in errors if e['code'] == 'REQUIRED_FIELD_EMPTY'}
        self.assertEqual(fields, {'domain', 'consumer_tags', 'stage_tags'})

    def test_non_knowledge_type_can_omit_stage_and_consumers(self):
        for entry_type in ('JOB', 'DATA', 'CITY', 'ABIL'):
            with self.subTest(entry_type=entry_type):
                entry = self.valid_entry()
                entry.update({'entryType': entry_type, 'consumer_tags': [], 'stage_tags': []})
                errors = vi.validate_changed_entry(entry, self.dicts)
                self.assertFalse([e for e in errors if e['code'] == 'REQUIRED_FIELD_EMPTY'])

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
