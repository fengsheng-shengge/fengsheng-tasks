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
