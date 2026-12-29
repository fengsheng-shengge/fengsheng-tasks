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


class TestAutomationIntakeDispatch(unittest.TestCase):
    """bot/GITHUB_TOKEN 开 PR 后必须显式补跑可关联到 PR head 的闸门。"""

    def setUp(self):
        self.script = os.path.join(BASE, 'scripts', 'dispatch_content_intake.sh')

    def make_fake_gh(self, fail_times=0):
        tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(tempdir.cleanup)
        log_path = os.path.join(tempdir.name, 'gh-args.log')
        state_path = os.path.join(tempdir.name, 'fail-count')
        with open(state_path, 'w', encoding='utf-8') as f:
            f.write(str(fail_times))
        gh_path = os.path.join(tempdir.name, 'gh')
        with open(gh_path, 'w', encoding='utf-8') as f:
            f.write('''#!/usr/bin/env python3
import json, os, sys
with open(os.environ["GH_ARGS_LOG"], "a", encoding="utf-8") as f:
    f.write(json.dumps(sys.argv[1:]) + "\\n")
state = os.environ["GH_FAIL_STATE"]
remaining = int(open(state, encoding="utf-8").read())
if remaining > 0:
    with open(state, "w", encoding="utf-8") as f:
        f.write(str(remaining - 1))
    print("simulated transient gh failure", file=sys.stderr)
    sys.exit(1)
''')
        os.chmod(gh_path, 0o755)
        env = os.environ.copy()
        env['PATH'] = tempdir.name + os.pathsep + env.get('PATH', '')
        env['GH_ARGS_LOG'] = log_path
        env['GH_FAIL_STATE'] = state_path
        env['DISPATCH_RETRY_DELAY'] = '0'
        return env, log_path

    def run_dispatch(self, *args, env):
        return subprocess.run(
            ['bash', self.script, *args],
            cwd=BASE, env=env, capture_output=True, text=True, timeout=30,
        )

    def test_dispatches_intake_and_ci_to_pr_branch(self):
        self.assertTrue(os.path.isfile(self.script), '缺少统一闸门 dispatch 脚本')
        env, log_path = self.make_fake_gh()
        proc = self.run_dispatch('342', 'automation/memory-solidify-1', env=env)
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        with open(log_path, encoding='utf-8') as f:
            calls = [json.loads(line) for line in f]
        self.assertEqual(calls, [
            [
                'workflow', 'run', 'content-intake.yml',
                '--ref', 'automation/memory-solidify-1',
                '-f', 'pr_number=342',
            ],
            [
                'workflow', 'run', 'ci.yml',
                '--ref', 'automation/memory-solidify-1',
            ],
        ])

    def test_ci_dispatch_failure_fails_overall_without_fake_green(self):
        self.assertTrue(os.path.isfile(self.script), '缺少统一闸门 dispatch 脚本')
        env, log_path = self.make_fake_gh()
        bin_dir = os.path.dirname(log_path)
        gh_path = os.path.join(bin_dir, 'gh')
        with open(gh_path, 'w', encoding='utf-8') as f:
            f.write('''#!/usr/bin/env python3
import json, os, sys
with open(os.environ["GH_ARGS_LOG"], "a", encoding="utf-8") as f:
    f.write(json.dumps(sys.argv[1:]) + "\\n")
if "ci.yml" in sys.argv:
    print("simulated ci dispatch failure", file=sys.stderr)
    sys.exit(1)
''')
        os.chmod(gh_path, 0o755)
        proc = self.run_dispatch('342', 'automation/memory-solidify-1', env=env)
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn('ci.yml', proc.stdout + proc.stderr)
        with open(log_path, encoding='utf-8') as f:
            calls = [json.loads(line) for line in f]
        self.assertGreaterEqual(len(calls), 4, 'CI 也必须重试，且不能只尝试一次就静默成功')
        self.assertEqual(calls[0][:2], ['workflow', 'run'])
        self.assertEqual(calls[0][2], 'content-intake.yml')
        self.assertTrue(all(call[2] == 'ci.yml' for call in calls[1:]))

    def test_transient_dispatch_failure_is_retried(self):
        self.assertTrue(os.path.isfile(self.script), '缺少统一闸门 dispatch 脚本')
        env, log_path = self.make_fake_gh(fail_times=2)
        proc = self.run_dispatch('342', 'automation/memory-solidify-1', env=env)
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        with open(log_path, encoding='utf-8') as f:
            calls = [json.loads(line) for line in f]
        self.assertEqual(len(calls), 4)
        self.assertTrue(all(call[2] == 'content-intake.yml' for call in calls[:3]))
        self.assertEqual(calls[3][2], 'ci.yml')

    def test_invalid_pr_number_fails_before_calling_gh(self):
        self.assertTrue(os.path.isfile(self.script), '缺少统一闸门 dispatch 脚本')
        env, log_path = self.make_fake_gh()
        proc = self.run_dispatch('not-a-number', 'automation/test', env=env)
        self.assertNotEqual(proc.returncode, 0)
        self.assertFalse(os.path.exists(log_path), '非法 PR 编号不应触发 gh')

    def test_all_automation_pr_workflows_wire_dispatch_with_actions_write(self):
        for name in ('memory-solidify.yml', 'trigger-xiaokouzi.yml', 'publish-approved.yml'):
            with self.subTest(workflow=name):
                with open(os.path.join(BASE, '.github', 'workflows', name), encoding='utf-8') as f:
                    text = f.read()
                self.assertIn('actions: write', text, f'{name} 需要 actions: write 才能 dispatch')
                self.assertIn('bash scripts/dispatch_content_intake.sh', text,
                              f'{name} 开 PR 后必须显式补跑内容闸门')

    def test_intake_does_not_use_privileged_target_for_untrusted_pr_code(self):
        with open(os.path.join(BASE, '.github', 'workflows', 'content-intake.yml'), encoding='utf-8') as f:
            text = f.read()
        self.assertNotIn('pull_request_target:', text,
                         '公开仓库不得为执行 PR 脚本的闸门直接启用 pull_request_target')
        self.assertIn('workflow_dispatch:', text)
        self.assertIn('pr_number:', text)
        self.assertIn('head_sha=', text, 'meta 必须解析并输出 PR head SHA')
        self.assertIn('ref: ${{ needs.meta.outputs.checkout_ref || github.sha }}', text,
                      'dispatch 必须 checkout PR head；普通 PR 保持 GitHub 默认 merge ref')
        self.assertIn('DISPATCH_REF_MUST_MATCH_PR_HEAD', text,
                      'workflow_dispatch 在 main 上时必须明确失败，避免产生不属于 PR 的假绿')


if __name__ == '__main__':
    unittest.main(verbosity=2)
