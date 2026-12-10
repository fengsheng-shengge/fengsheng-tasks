#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""只读存量治理批次导出与 P0 队列测试。"""

import json
import os
import sys
import tempfile
import unittest

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(BASE, 'scripts'))

import export_remediation_batches as erb  # noqa: E402
import validate_intake as vi  # noqa: E402


def make_entry(eid, **overrides):
    entry = {
        'id': eid,
        'name': f'测试条目 {eid}',
        'entryType': 'PROC',
        'domain': '签约前',
        'priority': 'P2',
        'severity': 'medium',
        'consumerQ': '客户遇到具体纠纷时应该先核对哪一项材料？',
        'consumerBenefit': '先核对合同中的付款节点和违约责任，再决定下一步。',
        'ownerBenefit': '帮助经纪人核对付款节点和违约责任。',
        'consumer_tags': ['buyer'],
        'stage_tags': ['b3'],
        'layer': 'fa',
        'ability_layer': '',
        'cap_skills': ['CAP-SKILL-001'],
        'lastVerified': '2026-11-01',
    }
    entry.update(overrides)
    return entry


class RemediationReportTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dicts = vi.load_dictionaries()

    def build(self, entries, **kwargs):
        return erb.build_report(entries, self.dicts, **kwargs)

    def test_overlapping_problems_count_once_and_keep_field_counts(self):
        bad = make_entry(
            'E-BAD',
            consumerQ='客户问了解相关知识',
            consumerBenefit='了解相关知识，做出更明智的决策',
            consumer_tags=[],
            stage_tags=[],
        )
        report = self.build([bad])
        self.assertEqual(report['changed_gate']['failed_entries'], 1)
        self.assertEqual(report['content_remediation']['entries'], 1)
        self.assertEqual(report['content_remediation']['consumerQ'], 1)
        self.assertEqual(report['content_remediation']['consumerBenefit'], 1)
        self.assertEqual(report['content_remediation']['consumer_tags'], 1)
        self.assertEqual(report['content_remediation']['stage_tags'], 1)
        self.assertEqual(len(report['packs']['content']['ids']), 1)

    def test_exempt_entry_with_all_tag_is_still_content_pack(self):
        entry = make_entry('E-SUM', entryType='SUM', consumer_tags=['all'])
        report = self.build([entry])
        self.assertEqual(report['changed_gate']['failed_entries'], 1)
        self.assertIn('E-SUM', report['packs']['content']['ids'])

    def test_own_and_ability_packs_are_mutually_exclusive(self):
        entries = [
            make_entry('E-OWN', domain='OWN', sceneDomain='OWN'),
            make_entry('E-ABIL', entryType='ABIL', layer='核心实操技能',
                       ability_layer='', cap_skills=[]),
            make_entry('E-UNKNOWN-ABIL', entryType='ABIL', layer='',
                       ability_layer='', cap_skills=[]),
            make_entry('E-SCRIPT', entryType='SCRIPT', layer='服务素养',
                       consumerBenefit='了解相关知识，做出更明智的决策'),
        ]
        report = self.build(entries)
        packs = report['packs']
        self.assertIn('E-OWN', packs['structure_pure']['ids'])
        self.assertIn('E-ABIL', packs['structure_pure']['ids'])
        self.assertIn('E-UNKNOWN-ABIL', packs['ability_classification']['ids'])
        self.assertIn('E-SCRIPT', packs['content']['ids'])
        self.assertNotIn('E-SCRIPT', packs['structure_pure']['ids'])

        pack_ids = [eid for pack in packs.values() for eid in pack['ids']]
        self.assertEqual(len(pack_ids), len(set(pack_ids)))
        self.assertEqual(set(pack_ids), {e['id'] for e in entries})

    def test_p0_sets_are_deduplicated_and_frozen(self):
        entries = [
            make_entry('R-P0', entryType='RISK', priority='P0'),
            make_entry('R-HARD', priority='P2', severity='hard',
                       authority_note='法源待复核'),
            make_entry('C-P0', priority='P0', consumer_tags=[]),
            make_entry('D-P0', priority='P0', lastVerified='2025-06-01'),
            make_entry('RCD-P0', entryType='CASE', priority='P0',
                       consumer_tags=[], lastVerified='2025-06-01'),
        ]
        report = self.build(entries)
        p0 = report['p0_queues']
        self.assertEqual(set(p0['P0-R']['ids']), {'R-P0', 'R-HARD', 'RCD-P0'})
        self.assertEqual(set(p0['P0-C']['ids']), {'C-P0', 'RCD-P0'})
        self.assertEqual(set(p0['P0-D']['ids']), {'D-P0', 'RCD-P0'})
        self.assertEqual(
            set(p0['unresolved_union']['ids']),
            {'R-P0', 'R-HARD', 'C-P0', 'D-P0', 'RCD-P0'},
        )
        self.assertEqual(p0['frozen_baseline']['P0-R'], p0['P0-R']['ids'])
        self.assertEqual(p0['frozen_baseline']['P0-C'], p0['P0-C']['ids'])

    def test_evidence_export_includes_blocking_problem_codes(self):
        entry = make_entry(
            'E-EVIDENCE', entryType='CASE', priority='P0', consumer_tags=[],
            source_url='https://example.test/case',
        )
        report = self.build([entry])
        evidence = report['evidence']['entries'][0]
        self.assertEqual(evidence['id'], 'E-EVIDENCE')
        self.assertIn('consumer_tags/REQUIRED_FIELD_EMPTY',
                      evidence['blocking_problem_codes'])
        self.assertTrue(evidence['blocking'])

    def test_id_lists_are_grouped_by_domain_priority_and_problem(self):
        entries = [
            make_entry('E-BUY-P0', domain='购房', priority='P0', consumer_tags=[]),
            make_entry('E-RENT-P1', domain='租住', priority='P1', stage_tags=[]),
            make_entry('E-OWN', domain='OWN'),
        ]
        report = self.build(entries)
        slices = report['slices']
        self.assertIn('E-BUY-P0', slices['by_domain']['购房'])
        self.assertIn('E-RENT-P1', slices['by_priority']['P1'])
        self.assertIn('E-OWN', slices['by_problem']['domain/LEGACY_ALIAS_REQUIRES_CANONICAL'])
        self.assertIn('E-BUY-P0', slices['by_problem']['consumer_tags/REQUIRED_FIELD_EMPTY'])

    def test_batches_do_not_duplicate_ids_and_include_review_fields(self):
        entries = [make_entry(f'E-{i}', consumer_tags=[]) for i in range(5)]
        with tempfile.TemporaryDirectory() as tmp:
            result = erb.export(entries, self.dicts, tmp, batch_size=2)
            self.assertEqual(result['batch_count'], 3)
            batches = []
            for path in result['batch_paths']:
                with open(path, encoding='utf-8') as f:
                    batch = json.load(f)
                self.assertEqual(batch['purpose'], 'remediation_review_candidate')
                self.assertIn('review', batch)
                self.assertFalse(batch['review']['approved'])
                batches.extend(batch['entries'])
            self.assertEqual(len(batches), 5)
            self.assertEqual(len({e['id'] for e in batches}), 5)

    def test_fixed_abil_is_not_reexported_and_packs_are_strictly_exclusive(self):
        entries = [
            make_entry('E-FIXED', entryType='ABIL', layer='', ability_layer='核心实操技能'),
            make_entry('E-OVERLAP', entryType='ABIL', layer='',
                       ability_layer='', consumer_tags=['all']),
        ]
        report = self.build(entries)
        self.assertNotIn('E-FIXED', report['packs']['structure_pure']['ids'])
        self.assertIn('E-OVERLAP', report['packs']['content']['ids'])
        self.assertNotIn('E-OVERLAP', report['packs']['ability_classification']['ids'])
        self.assertEqual(report['packs']['ability_classification']['ids'], [])
        pack_total = sum(p['count'] for p in report['packs'].values())
        self.assertEqual(pack_total + report['no_current_gate_action']['count'], len(entries))
        self.assertTrue(report['invariants']['strict_partition'])

    def test_frozen_p0_ids_and_resolution_survive_priority_change(self):
        baseline = {
            'P0-R': ['E-R'], 'P0-C': ['E-C'], 'P0-D': ['E-D'],
            'union': ['E-R', 'E-C', 'E-D'],
        }
        entries = [
            make_entry('E-R', priority='P2', lastVerified='2026-12-10'),
            make_entry('E-C', priority='P2', consumer_tags=[]),
            make_entry('E-D', priority='P2', lastVerified='2026-12-10'),
        ]
        resolutions = [{'id': 'E-R', 'queue': 'P0-R', 'status': 'verified',
                         'reviewer': '专业复核人甲', 'reviewed_at': '2026-12-10'}]
        report = erb.build_report(
            entries, self.dicts, frozen_baseline=baseline, resolutions=resolutions)
        q = report['p0_queues']
        self.assertEqual(q['P0-R']['baseline_count'], 1)
        self.assertEqual(q['P0-R']['resolved_count'], 1)
        self.assertEqual(q['P0-R']['unresolved_ids'], [])
        self.assertEqual(q['P0-C']['baseline_count'], 1)
        self.assertEqual(q['P0-C']['resolved_count'], 0)
        self.assertEqual(q['P0-D']['baseline_count'], 1)

    def test_overlapping_p0_requires_all_queues_resolved_for_union(self):
        baseline = {
            'P0-R': ['E1'], 'P0-C': ['E1'], 'P0-D': ['E1'], 'union': ['E1'],
        }
        entry = make_entry('E1', entryType='RISK', priority='P0',
                           consumer_tags=[], lastVerified='2025-01-01')
        resolutions = [{'id': 'E1', 'queue': 'P0-R', 'status': 'verified'}]
        report = self.build([entry], frozen_baseline=baseline,
                            resolutions=resolutions)
        q = report['p0_queues']
        self.assertEqual(q['P0-R']['resolved_count'], 1)
        self.assertEqual(q['unresolved_union']['unresolved_ids'], ['E1'])
        resolutions += [
            {'id': 'E1', 'queue': 'P0-C', 'status': 'resolved'},
            {'id': 'E1', 'queue': 'P0-D', 'status': 'verified'},
        ]
        report = self.build([entry], frozen_baseline=baseline,
                            resolutions=resolutions)
        self.assertEqual(report['p0_queues']['unresolved_union']['unresolved_ids'], [])

    def test_saved_r1_snapshot_is_reproducible(self):
        path = os.path.join(BASE, 'data', 'entries.json')
        snapshot_path = os.path.join(
            BASE, 'data', 'dictionaries', 'remediation-baseline-2026-12-10.json')
        with open(path, encoding='utf-8') as f:
            entries = json.load(f)
        with open(snapshot_path, encoding='utf-8') as f:
            saved = json.load(f)
        # 只有当前主库仍等于首版 SHA 时才复算现状；后续修复 PR 不应被历史数字卡死。
        if erb._sha256(path) != saved['entries_sha256']:
            self.skipTest('当前主库已前进；首版数字由快照自身和冻结队列测试保护')
        report = self.build(entries)
        for key in ('total_entries', 'changed_gate', 'content_remediation',
                    'cap_skills', 'evidence', 'date_hygiene'):
            if key == 'evidence':
                self.assertEqual(report[key]['pending_authority_review'],
                                 saved[key]['pending_authority_review'])
            else:
                self.assertEqual(report[key], saved[key], key)
        self.assertEqual(report['p0_queues']['P0-R']['baseline_count'], 1988)
        self.assertEqual(report['p0_queues']['P0-C']['baseline_count'], 853)
        self.assertEqual(report['p0_queues']['P0-D']['baseline_count'], 80)
        self.assertEqual(report['p0_queues']['unresolved_union']['baseline_count'], 2296)
        self.assertEqual(report['packs']['structure_pure']['count'], 368)
        self.assertEqual(report['packs']['ability_classification']['count'], 13)


if __name__ == '__main__':
    unittest.main(verbosity=2)
