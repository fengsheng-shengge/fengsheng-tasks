#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""sync_batch / entry_enrich 入库闸回归测试。"""

import json
import os
import subprocess
import sys
import tempfile
import unittest

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(BASE, 'scripts'))

import sync_batch as sb  # noqa: E402


class TestSyncIntakeGate(unittest.TestCase):
    def test_enrich_does_not_fabricate_consumer_copy_or_dictionary_tags(self):
        schema = {
            'id': 'str', 'name': 'str', 'domain': 'str',
            'consumerQ': 'str', 'consumerBenefit': 'str', 'ownerBenefit': 'str',
            'consumer_tags': 'list', 'stage_tags': 'list', 'layer': 'str',
            'ability_layer': 'str', 'detail': 'str',
        }
        raw = {'id': 'T-1', 'name': '公积金贷款额度', 'entryType': 'LAW'}
        enriched = sb.enrich(raw, schema, 0)
        self.assertEqual(enriched['consumerQ'], '')
        self.assertEqual(enriched['consumerBenefit'], '')
        self.assertEqual(enriched['ownerBenefit'], '')
        self.assertEqual(enriched['consumer_tags'], [])
        self.assertEqual(enriched['stage_tags'], [])
        self.assertEqual(enriched['layer'], '')
        self.assertEqual(enriched['ability_layer'], '')

    def test_validate_batch_rejects_missing_copy_before_apply(self):
        entries = [{
            'id': 'T-2', 'entryType': 'LAW', 'name': '公积金贷款额度',
            'domain': '签约前', 'consumer_tags': ['buyer'], 'stage_tags': ['b3'],
            'layer': 'fa', 'consumerQ': '', 'consumerBenefit': '',
        }]
        failures = sb.validate_intake_batch(entries, [])
        fields = {(e['id'], err['field'], err['code'])
                  for e in failures for err in e['errors']}
        self.assertIn(('T-2', 'consumerQ', 'REQUIRED_FIELD_EMPTY'), fields)
        self.assertIn(('T-2', 'consumerBenefit', 'REQUIRED_FIELD_EMPTY'), fields)

    def test_unchanged_stock_entry_is_not_revalidated(self):
        old = [{'id': 'T-3', 'entryType': 'LAW', 'domain': 'OWN',
                 'consumerQ': '旧问题', 'consumerBenefit': '旧结论'}]
        new = [dict(old[0])]
        self.assertEqual(sb.validate_intake_batch(new, old), [])

    def test_changed_legacy_entry_must_be_migrated_before_apply(self):
        old = [{'id': 'T-4', 'entryType': 'LAW', 'domain': '签约前',
                 'consumerQ': '具体问题？', 'consumerBenefit': '具体结论。'}]
        new = [dict(old[0], domain='OWN')]
        failures = sb.validate_intake_batch(new, old)
        self.assertTrue(any(err['field'] == 'domain' for e in failures for err in e['errors']))


    def test_cli_dry_run_stops_before_write_and_prints_reason(self):
        batch = [{
            'id': 'TEST-GATE-CLI-001', 'entryType': 'LAW', 'name': '公积金贷款额度',
            'domain': '签约前', 'consumer_tags': ['buyer'], 'stage_tags': ['b3'],
            'layer': 'fa', 'consumerQ': '公积金贷款额度 — 常见问题',
            'consumerBenefit': '了解相关知识，做出更明智的决策。',
            'detail': '测试', 'source': '测试',
        }]
        with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False,
                                         encoding='utf-8') as f:
            json.dump(batch, f, ensure_ascii=False)
            path = f.name
        try:
            proc = subprocess.run(
                [sys.executable, os.path.join(BASE, 'scripts', 'sync_batch.py'),
                 '--batch', path],
                cwd=BASE, capture_output=True, text=True, timeout=60)
            self.assertEqual(proc.returncode, 1, proc.stdout[-2000:] + proc.stderr[-1000:])
            self.assertIn('GATE 3b', proc.stdout)
            self.assertIn('BOILERPLATE_COPY', proc.stdout)
            self.assertNotIn('Traceback', proc.stderr)
        finally:
            os.unlink(path)


if __name__ == '__main__':
    unittest.main(verbosity=2)
