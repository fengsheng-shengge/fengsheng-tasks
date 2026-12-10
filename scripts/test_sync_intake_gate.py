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
import validate_intake as vi  # noqa: E402


class TestSyncIntakeGate(unittest.TestCase):
    def test_governance_and_evidence_fields_are_business_changes(self):
        fields = [
            'consumer_tags', 'stage_tags', 'layer', 'ability_layer', 'domain',
            'cap_skills', 'authority', 'authority_note', 'source_url',
            'caseRef', 'legalRef', 'caveat', 'evidence_status', 'verified_by',
        ]
        base = {'id': 'T-DIFF', 'name': '测试', 'domain': '签约前'}
        for field in fields:
            with self.subTest(field=field):
                old = dict(base)
                new = dict(base)
                if field == 'domain':
                    old[field] = 'OWN'
                    new[field] = '资产持有与运营'
                elif field in {'consumer_tags', 'stage_tags', 'cap_skills'}:
                    old[field] = []
                    new[field] = ['buyer']
                else:
                    old[field] = None
                    new[field] = 'changed'
                self.assertIn(field, sb.entries_differ(old, new))
                changed, _ = vi.changed_entries([new], [old])
                self.assertEqual([e['id'] for e in changed], ['T-DIFF'])

    def test_metadata_only_changes_are_ignored_by_both_comparators(self):
        old = {'id': 'T-META', 'consumerQ': '具体问题', 'lastVerified': '2026-01-01'}
        new = dict(old, lastVerified='2026-12-10', weight=99,
                   relatedEntries=['X'], updated_at='2026-12-10')
        self.assertEqual(sb.entries_differ(old, new), [])
        changed, _ = vi.changed_entries([new], [old])
        self.assertEqual(changed, [])

    def test_upsert_enrich_preserves_missing_semantic_fields(self):
        schema = {
            'id': 'str', 'name': 'str', 'entryType': 'str', 'domain': 'str',
            'authority': 'str', 'priority': 'str', 'severity': 'str',
            'source': 'str', 'lastVerified': 'str', 'module_tags': 'list',
            'dim': 'str', 'level': 'str', 'weight': 'int', 'alias': 'list',
            'tags': 'list', 'consumer_tags': 'list', 'stage_tags': 'list',
        }
        old = {
            'id': 'T-MISSING', 'name': '旧条目', 'entryType': 'RISK',
            'domain': '签约前', 'consumer_tags': ['buyer'],
        }
        candidate = {'id': 'T-MISSING', 'consumer_tags': ['seller']}
        enriched = sb.enrich_for_existing(candidate, old, schema, 0)
        for field in ('lastVerified', 'authority', 'priority', 'severity',
                      'source', 'module_tags', 'dim', 'level', 'weight',
                      'alias', 'tags', 'stage_tags'):
            self.assertNotIn(field, enriched, field)
        self.assertEqual(enriched['consumer_tags'], ['seller'])

    def test_partial_upsert_keeps_old_body_and_protects_verification_date(self):
        old = {'id': 'T-PARTIAL', 'detail': '原始正文', 'lastVerified': '2025-06-01',
               'consumerQ': '旧问题'}
        candidate = {'id': 'T-PARTIAL', 'consumerQ': '新问题',
                     'lastVerified': '2026-12-10'}
        preserved = sb.enrich_for_existing(candidate, old, {}, 0)
        self.assertEqual(preserved['detail'], '原始正文')
        self.assertEqual(preserved['lastVerified'], '2025-06-01')
        allowed = sb.enrich_for_existing(
            candidate, old, {}, 0, allowed_fields={'lastVerified'})
        self.assertEqual(allowed['lastVerified'], '2026-12-10')

    def test_insert_enrich_still_supplies_schema_defaults(self):
        schema = {'id': 'str', 'entryType': 'str', 'lastVerified': 'str',
                  'priority': 'str', 'consumer_tags': 'list'}
        enriched = sb.enrich({'id': 'T-NEW', 'entryType': 'LAW'}, schema, 0)
        self.assertTrue(enriched['lastVerified'])
        self.assertEqual(enriched['priority'], 'P1')
        self.assertEqual(enriched['consumer_tags'], [])

    def test_undeclared_field_drift_blocks_apply(self):
        old = {'id': 'T-DRIFT', 'consumerQ': '旧问题', 'priority': 'P0'}
        new = {'id': 'T-DRIFT', 'consumerQ': '新问题', 'priority': 'P1'}
        with self.assertRaises(sb.FieldDriftError) as ctx:
            sb.assert_declared_field_changes(old, new, {'consumerQ'})
        self.assertIn('priority', str(ctx.exception))
        sb.assert_declared_field_changes(old, new, {'consumerQ', 'priority'})

    def test_real_missing_fields_would_not_be_injected_on_upsert(self):
        path = os.path.join(BASE, 'data', 'entries.json')
        with open(path, encoding='utf-8') as f:
            entries = json.load(f)
        samples = {
            'priority': 50, 'severity': 24, 'source': 198,
            'module_tags': 153, 'dim': 6060, 'level': 6236, 'weight': 6242,
        }
        import hashlib
        actual_sha = hashlib.sha256(open(path, 'rb').read()).hexdigest()
        snapshot = json.load(open(os.path.join(
            BASE, 'data', 'dictionaries', 'remediation-baseline-2026-12-10.json'),
            encoding='utf-8'))
        for field, expected in samples.items():
            with self.subTest(field=field):
                actual = sum(field not in e or e[field] is None for e in entries)
                if actual_sha == snapshot['entries_sha256']:
                    self.assertEqual(actual, expected)
                if actual == 0:
                    continue
                missing = next(e for e in entries
                               if field not in e or e[field] is None)
                candidate = {'id': missing['id'], 'consumerQ': '本批真实修改的问题'}
                enriched = sb.enrich_for_existing(candidate, missing, {}, 0)
                self.assertEqual(enriched.get(field), missing.get(field))
                if field not in missing:
                    self.assertNotIn(field, enriched)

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
    def run_cli(self, entries, batch, extra=None):
        with tempfile.TemporaryDirectory() as tmp:
            entries_path = os.path.join(tmp, 'entries.json')
            batch_path = os.path.join(tmp, 'batch.json')
            with open(entries_path, 'w', encoding='utf-8') as f:
                json.dump(entries, f, ensure_ascii=False)
            if isinstance(batch, list):
                batch = {'entries': batch, 'patch_format': True}
            elif isinstance(batch, dict):
                batch = dict(batch)
                batch.setdefault('patch_format', True)
            with open(batch_path, 'w', encoding='utf-8') as f:
                json.dump(batch, f, ensure_ascii=False)
            proc = subprocess.run(
                [sys.executable, os.path.join(BASE, 'scripts', 'sync_batch.py'),
                 '--batch', batch_path, '--entries', entries_path, '--skip-rebuild']
                + (extra or []),
                cwd=BASE, capture_output=True, text=True, timeout=60)
            with open(entries_path, encoding='utf-8') as f:
                after = json.load(f)
            return proc, after

    def cli_entry(self, eid='T-CLI'):
        return {
            'id': eid, 'name': '公积金贷款额度', 'entryType': 'LAW',
            'domain': '签约前', 'consumer_tags': ['buyer'], 'stage_tags': ['b3'],
            'layer': 'fa', 'consumerQ': '公积金贷款额度应先核对哪一项条件？',
            'consumerBenefit': '先核对缴存年限和贷款上限，再准备申请材料。',
            'ownerBenefit': '帮助客户核对缴存年限和贷款上限。',
            'lastVerified': '2026-01-01', 'priority': 'P0',
        }

    def test_cli_tag_only_and_evidence_only_upsert(self):
        for field, value in (
            ('consumer_tags', ['seller']),
            ('source_url', 'https://example.test/official'),
        ):
            with self.subTest(field=field):
                old = self.cli_entry()
                batch = [{'id': old['id'], field: value}]
                proc, after = self.run_cli([old], batch)
                self.assertEqual(proc.returncode, 0, proc.stdout[-3000:])
                self.assertIn('UPSERT (1 字段改)', proc.stdout)
                self.assertIn('DRY-RUN', proc.stdout)
                self.assertEqual(after, [old])

    def test_cli_date_only_skips_and_missing_date_not_injected(self):
        old = self.cli_entry()
        proc, after = self.run_cli(
            [old], [{'id': old['id'], 'lastVerified': '2026-12-10'}])
        self.assertEqual(proc.returncode, 0, proc.stdout[-3000:])
        self.assertIn('SKIP', proc.stdout)
        self.assertEqual(after, [old])

        missing = self.cli_entry('T-MISSING-DATE')
        del missing['lastVerified']
        proc, after = self.run_cli(
            [missing], [{'id': missing['id'], 'consumerQ': '新的具体问题是什么？'}])
        self.assertEqual(proc.returncode, 0, proc.stdout[-3000:])
        self.assertNotIn('lastVerified', after[0])

    def test_cli_full_snapshot_cannot_smuggle_priority_change(self):
        old = self.cli_entry()
        candidate = dict(old, consumer_tags=['seller'], priority='P1')
        with tempfile.TemporaryDirectory() as tmp:
            ep = os.path.join(tmp, 'entries.json')
            bp = os.path.join(tmp, 'batch.json')
            json.dump([old], open(ep, 'w', encoding='utf-8'), ensure_ascii=False)
            json.dump({'entries': [candidate]}, open(bp, 'w', encoding='utf-8'),
                      ensure_ascii=False)
            proc = subprocess.run(
                [sys.executable, os.path.join(BASE, 'scripts', 'sync_batch.py'),
                 '--batch', bp, '--entries', ep, '--apply'],
                cwd=BASE, capture_output=True, text=True, timeout=60)
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn('FIELD_DRIFT', proc.stdout + proc.stderr)
            self.assertEqual(json.load(open(ep, encoding='utf-8')), [old])

    def test_full_snapshot_preserves_nonoverlapping_concurrent_field_fix(self):
        base = self.cli_entry()
        current = dict(base, source_url='https://current.example.test/new')
        reviewed = dict(base, consumer_tags=['seller'])
        with tempfile.TemporaryDirectory() as tmp:
            ep = os.path.join(tmp, 'entries.json')
            bp = os.path.join(tmp, 'batch.json')
            with open(ep, 'w', encoding='utf-8') as f:
                json.dump([current], f, ensure_ascii=False)
            with open(bp, 'w', encoding='utf-8') as f:
                json.dump({
                    'entries_sha256': 'a' * 64,
                    'allowed_fields': ['consumer_tags'],
                    'base_entries': [base],
                    'entries': [reviewed],
                }, f, ensure_ascii=False)
            proc = subprocess.run(
                [sys.executable, os.path.join(BASE, 'scripts', 'sync_batch.py'),
                 '--batch', bp, '--entries', ep, '--apply'],
                cwd=BASE, capture_output=True, text=True, timeout=60)
            self.assertEqual(proc.returncode, 0, proc.stdout[-3000:])
            with open(ep, encoding='utf-8') as f:
                after = json.load(f)[0]
            self.assertEqual(after['source_url'], current['source_url'])
            self.assertEqual(after['consumer_tags'], ['seller'])

    def test_full_snapshot_rejects_same_field_concurrent_edit(self):
        base = self.cli_entry()
        current = dict(base, consumer_tags=['owner'])
        reviewed = dict(base, consumer_tags=['seller'])
        with tempfile.TemporaryDirectory() as tmp:
            ep = os.path.join(tmp, 'entries.json')
            bp = os.path.join(tmp, 'batch.json')
            with open(ep, 'w', encoding='utf-8') as f:
                json.dump([current], f, ensure_ascii=False)
            with open(bp, 'w', encoding='utf-8') as f:
                json.dump({'base_entries': [base], 'entries': [reviewed]}, f,
                          ensure_ascii=False)
            proc = subprocess.run(
                [sys.executable, os.path.join(BASE, 'scripts', 'sync_batch.py'),
                 '--batch', bp, '--entries', ep, '--apply'],
                cwd=BASE, capture_output=True, text=True, timeout=60)
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn('FIELD_DRIFT', proc.stdout + proc.stderr)
            with open(ep, encoding='utf-8') as f:
                self.assertEqual(json.load(f), [current])

    def test_full_snapshot_requires_explicit_allowed_fields(self):
        base = self.cli_entry()
        candidate = dict(base, consumer_tags=['seller'], priority='P1')
        with self.assertRaises(sb.FieldDriftError) as ctx:
            sb.prepare_existing_candidate(
                candidate, base, base, {'consumer_tags'})
        self.assertIn('priority', str(ctx.exception))

    def test_legacy_array_full_snapshot_is_rejected(self):
        old = self.cli_entry()
        candidate = dict(old, consumer_tags=['seller'], priority='P1')
        self.assertTrue(sb.looks_like_full_snapshot(candidate))
        with self.assertRaises(sb.FieldDriftError) as ctx:
            sb.prepare_existing_candidate(candidate, old, None, {}, patch_format=False)
        self.assertIn('完整旧快照', str(ctx.exception))

    def test_full_snapshot_field_deletion_is_detected_and_applied(self):
        base = self.cli_entry()
        base['obsolete_note'] = '应删除'
        candidate = dict(base)
        del candidate['obsolete_note']
        patch, fields = sb.prepare_existing_candidate(
            candidate, base, base, {'obsolete_note'})
        self.assertIn('obsolete_note', fields)
        merged = sb.enrich_for_existing(patch, base, {}, 0, {'obsolete_note'})
        self.assertNotIn('obsolete_note', merged)

    def test_cli_stale_baseline_sha_blocks_apply(self):
        old = self.cli_entry()
        with tempfile.TemporaryDirectory() as tmp:
            ep = os.path.join(tmp, 'entries.json')
            bp = os.path.join(tmp, 'batch.json')
            json.dump([old], open(ep, 'w', encoding='utf-8'), ensure_ascii=False)
            json.dump({
                'entries_sha256': '0' * 64,
                'entries': [{'id': old['id'], 'consumer_tags': ['seller']}],
            }, open(bp, 'w', encoding='utf-8'), ensure_ascii=False)
            proc = subprocess.run(
                [sys.executable, os.path.join(BASE, 'scripts', 'sync_batch.py'),
                 '--batch', bp, '--entries', ep, '--apply'],
                cwd=BASE, capture_output=True, text=True, timeout=60)
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn('BASELINE_SHA_MISMATCH', proc.stdout + proc.stderr)
            self.assertEqual(json.load(open(ep, encoding='utf-8')), [old])

    def test_cli_apply_rejects_undeclared_priority_drift_without_write(self):
        old = self.cli_entry()
        # enrich_for_existing 不会自动改 priority；此用例直接验证防漂移函数，
        # 防止未来有人在合并步骤加入“按规则重算优先级”。
        with self.assertRaises(sb.FieldDriftError):
            sb.assert_declared_field_changes(old, dict(old, priority='P1'), {'consumerQ'})


if __name__ == '__main__':
    unittest.main(verbosity=2)
