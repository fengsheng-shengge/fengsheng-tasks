#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""PR 主库完整条目差异选择测试。"""

import json
import os
import sys
import tempfile
import unittest

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(BASE, 'scripts'))

import pr_changed_entries as pce  # noqa: E402


def entry(eid, **kw):
    value = {'id': eid, 'consumer_tags': ['buyer'], 'source_url': '',
             'lastVerified': '2026-01-01', 'priority': 'P0'}
    value.update(kw)
    return value


class PrChangedEntriesTest(unittest.TestCase):
    def test_same_id_governance_change_is_selected(self):
        old = [entry('E1')]
        new = [entry('E1', consumer_tags=['seller'])]
        changed = pce.select_changed(new, old)
        self.assertEqual([e['id'] for e in changed], ['E1'])

    def test_same_id_evidence_change_is_selected(self):
        old = [entry('E1')]
        new = [entry('E1', source_url='https://example.test')]
        self.assertEqual(len(pce.select_changed(new, old)), 1)

    def test_date_only_is_not_selected_unless_declared(self):
        old = [entry('E1')]
        new = [entry('E1', lastVerified='2026-12-10')]
        self.assertEqual(pce.select_changed(new, old), [])
        self.assertEqual(
            len(pce.select_changed(new, old, allowed_fields={'lastVerified'})), 1)

    def test_insert_and_delete_report_id_counts(self):
        old = [entry('OLD')]
        new = [entry('NEW')]
        result = pce.build_change_set(new, old)
        self.assertEqual(result['added_ids'], ['NEW'])
        self.assertEqual(result['deleted_ids'], ['OLD'])
        self.assertEqual([e['id'] for e in result['entries']], ['NEW'])

    def test_writes_head_entries_for_existing_validator(self):
        with tempfile.TemporaryDirectory() as tmp:
            old_path = os.path.join(tmp, 'old.json')
            new_path = os.path.join(tmp, 'new.json')
            out_path = os.path.join(tmp, 'changed.json')
            with open(old_path, 'w', encoding='utf-8') as f:
                json.dump([entry('E1')], f)
            with open(new_path, 'w', encoding='utf-8') as f:
                json.dump([entry('E1', layer='fa')], f)
            result = pce.main(['--old', old_path, '--new', new_path,
                               '--output', out_path])
            self.assertEqual(result, 0)
            with open(out_path, encoding='utf-8') as f:
                payload = json.load(f)
            self.assertEqual(payload['entries'][0]['layer'], 'fa')


if __name__ == '__main__':
    unittest.main(verbosity=2)
