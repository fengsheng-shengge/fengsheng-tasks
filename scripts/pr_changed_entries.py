#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""按 ID 比较 base/head 主库，选择新增及业务变更的 head 条目。"""

from __future__ import annotations

import argparse
import json
import os
import sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import validate_intake as vi  # noqa: E402


def _entries(value):
    if isinstance(value, dict):
        value = value.get('entries', [])
    return value or []


def select_changed(new_entries, old_entries, allowed_fields=None):
    changed, _ = vi.changed_entries(
        new_entries, old_entries, allowed_fields=allowed_fields)
    return changed


def build_change_set(new_entries, old_entries, allowed_fields=None):
    old_by_id = {e['id']: e for e in old_entries if e.get('id')}
    new_by_id = {e['id']: e for e in new_entries if e.get('id')}
    changed = select_changed(new_entries, old_entries, allowed_fields)
    verified_changes = []
    old_by_id_for_dates = {e['id']: e for e in old_entries if e.get('id')}
    for new in new_entries:
        old = old_by_id_for_dates.get(new.get('id'))
        if old is None:
            continue
        changed_dates = {
            field for field in vi.PROTECTED_VERIFICATION_FIELDS
            if old.get(field) != new.get(field)
        }
        if changed_dates:
            verified_changes.append({'id': new['id'], 'fields': sorted(changed_dates)})
    return {
        'schema_version': 'pr-changed-entries.v1',
        'base_count': len(old_entries),
        'head_count': len(new_entries),
        'added_ids': sorted(set(new_by_id) - set(old_by_id)),
        'deleted_ids': sorted(set(old_by_id) - set(new_by_id)),
        'changed_count': len(changed),
        'verified_field_changes': len(verified_changes),
        'verified_field_change_ids': verified_changes,
        'entries': changed,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description='选择 PR 中实际新增/业务变更条目')
    parser.add_argument('--old', required=True, help='base 主库 JSON')
    parser.add_argument('--new', required=True, help='head 主库 JSON')
    parser.add_argument('--output', required=True, help='供 validate_intake 使用的输出 JSON')
    parser.add_argument('--allow-verified-fields', action='store_true',
                        help='显式允许 lastVerified/verified_at 变化参与业务变更')
    parser.add_argument('--include-verified-fields', action='store_true',
                        help='统计核验日期变化并纳入 changed entries（CI 日期检查）')
    args = parser.parse_args(argv)

    with open(args.old, encoding='utf-8') as f:
        old_entries = _entries(json.load(f))
    with open(args.new, encoding='utf-8') as f:
        new_entries = _entries(json.load(f))
    allowed = (vi.PROTECTED_VERIFICATION_FIELDS
               if args.allow_verified_fields or args.include_verified_fields else None)
    result = build_change_set(new_entries, old_entries, allowed)

    os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
    with open(args.output, 'w', encoding='utf-8') as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
        f.write('\n')

    print(f"PR 条目差异：base={len(old_entries)} head={len(new_entries)} "
          f"added={len(result['added_ids'])} deleted={len(result['deleted_ids'])} "
          f"changed={result['changed_count']}")
    if result['deleted_ids']:
        print('删除 ID 不进入新增/修改质量闸，应由 ID 契约和审核检查单独验收：'
              + ', '.join(result['deleted_ids'][:20]))
    return 0


if __name__ == '__main__':
    sys.exit(main())
