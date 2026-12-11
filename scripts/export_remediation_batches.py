#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""导出存量治理 ID 清单、冻结 P0 队列和审核候选批次。

默认只读主库；汇总/ID 清单可写入仓库，完整候选条目默认写到 /tmp，
避免把大批重复正文提交到 git。此脚本不修改 entries.json。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from collections import Counter
from datetime import datetime, timezone

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import validate_intake as vi  # noqa: E402

CONTENT_FIELDS = {'consumerQ', 'consumerBenefit', 'consumer_tags', 'stage_tags'}
EVIDENCE_TYPES = {'CASE', 'LAW', 'POL', 'RISK'}
DATE_CUTOFF = '2026-01-01'
R1_BASELINE_DATE = '2026-12-10'


def _ids(entries):
    return sorted(e['id'] for e in entries if e.get('id'))


def _sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def _error_codes(errors):
    return sorted({f"{e['field']}/{e['code']}" for e in errors})


def _is_old_date(entry):
    value = entry.get('lastVerified')
    return vi._empty(value) or str(value) < DATE_CUTOFF


def _is_risk(entry):
    return (
        entry.get('entryType') in EVIDENCE_TYPES
        or entry.get('authority_note') == '法源待复核'
    )


def _queue(entries):
    ids = _ids(entries)
    return {'baseline_count': len(ids), 'ids': ids}


def build_report(entries, dicts, entries_sha256=None, generated_at=None,
                 frozen_baseline=None, resolutions=None):
    by_id = {e['id']: e for e in entries if e.get('id')}
    errors_by_id = {}
    for entry in entries:
        errors = vi.validate_changed_entry(entry, dicts)
        if errors:
            errors_by_id[entry['id']] = errors

    content_entries = []
    for entry in entries:
        fields = {e['field'] for e in errors_by_id.get(entry['id'], [])}
        if fields & CONTENT_FIELDS:
            content_entries.append(entry)
    content_ids = set(_ids(content_entries))

    own_ids = {
        e['id'] for e in entries
        if any(err['field'] == 'domain' for err in errors_by_id.get(e['id'], []))
    }
    legacy_layer_ids = {
        e['id'] for e in entries
        if any(err['field'] == 'layer' for err in errors_by_id.get(e['id'], []))
    }
    abil_ids = {
        e['id'] for e in entries
        if e.get('entryType') == 'ABIL'
        and any(
            err['field'] in {'layer', 'ability_layer'}
            for err in errors_by_id.get(e['id'], [])
        )
    }
    missing_ability_ids = {
        e['id'] for e in entries
        if any(err['field'] == 'ability_layer' and err['code'] == 'REQUIRED_FIELD_EMPTY'
               for err in errors_by_id.get(e['id'], []))
    }

    # 结构包仅限已定义的 OWN/layer/ABIL 问题，且不能混有内容字段错误；
    # 未来新增的其他错误不能被静默归入“可机械迁移”。
    structure_candidate_ids = own_ids | legacy_layer_ids | abil_ids
    # 内容问题优先进入内容包；无法直接迁移的 ABIL 其次；最后才是纯结构包。
    classification_ids = (missing_ability_ids - legacy_layer_ids) - content_ids
    pure_ids = (structure_candidate_ids - content_ids) - classification_ids

    p0 = {e['id'] for e in entries if e.get('priority') == 'P0'}
    p0_r = {
        e['id'] for e in entries
        if (e['id'] in p0 and _is_risk(e))
        or (e.get('authority_note') == '法源待复核' and e.get('severity') == 'hard')
    }
    p0_c = p0 & content_ids
    p0_d = {e['id'] for e in entries if e['id'] in p0 and _is_old_date(e)}
    p0_union = p0_r | p0_c | p0_d

    current = {'P0-R': p0_r, 'P0-C': p0_c, 'P0-D': p0_d}
    frozen = frozen_baseline or {}
    resolution_by_queue = {}
    for item in resolutions or []:
        if item.get('id') and item.get('queue') and item.get('status'):
            resolution_by_queue[(item['queue'], item['id'])] = item

    queues = {}
    for name in ('P0-R', 'P0-C', 'P0-D'):
        # 没有显式传入首版快照时，当前集合即本次冻结基线（构造测试/首次生成）。
        ids = set(frozen.get(name, current[name]))
        resolved = {
            eid for eid in ids
            if (name, eid) in resolution_by_queue
            and resolution_by_queue[(name, eid)].get('status') not in {
                'pending', 'pending_case', 'pending_refresh', 'unverified'}
        }
        unresolved = ids - resolved
        queues[name] = {
            'baseline_count': len(ids),
            'ids': sorted(ids),
            'current_match_count': len(ids & current[name]),
            'resolved_count': len(resolved),
            'resolved_ids': sorted(resolved),
            'unresolved_count': len(unresolved),
            'unresolved_ids': sorted(unresolved),
            'resolution_rule': '按治理计划的处置终态销项；不得通过修改 priority/entryType 移出冻结集',
        }
    union_ids = set(frozen.get('union', p0_union))
    resolved_union = set()
    for eid in union_ids:
        required = [
            name for name in current
            if eid in set(frozen.get(name, current[name]))
        ]
        if required and all(eid in set(queues[name]['resolved_ids'])
                            for name in required):
            resolved_union.add(eid)
    unresolved_union = union_ids - resolved_union
    queues['unresolved_union'] = {
        'baseline_count': len(union_ids),
        'ids': sorted(union_ids),
        'resolved_count': len(resolved_union),
        'resolved_ids': sorted(resolved_union),
        'unresolved_count': len(unresolved_union),
        'unresolved_ids': sorted(unresolved_union),
    }
    queues['frozen_baseline'] = {
        'rule_version': frozen.get('rule_version', f'remediation-{R1_BASELINE_DATE}-r1'),
        'source': 'saved_r1_snapshot' if frozen_baseline else 'current_run_as_initial_snapshot',
        'P0-R': sorted(set(frozen.get('P0-R', p0_r))),
        'P0-C': sorted(set(frozen.get('P0-C', p0_c))),
        'P0-D': sorted(set(frozen.get('P0-D', p0_d))),
        'union': sorted(union_ids),
    }

    evidence_entries = []
    for entry in entries:
        if not _is_risk(entry):
            continue
        errors = errors_by_id.get(entry['id'], [])
        codes = _error_codes(errors)
        evidence_entries.append({
            'id': entry['id'],
            'name': entry.get('name', ''),
            'entryType': entry.get('entryType'),
            'domain': entry.get('domain'),
            'priority': entry.get('priority'),
            'severity': entry.get('severity'),
            'authority': entry.get('authority'),
            'authority_note': entry.get('authority_note'),
            'source_url': entry.get('source_url'),
            'lastVerified': entry.get('lastVerified'),
            'blocking': bool(codes),
            'blocking_problem_codes': codes,
        })

    cap = vi.capability_stats(entries, dicts['_meta']['capability'])
    date_missing = [e for e in entries if vi._empty(e.get('lastVerified'))]
    old_date = [
        e for e in entries
        if not vi._empty(e.get('lastVerified')) and str(e.get('lastVerified')) < DATE_CUTOFF
    ]

    packs = {
        'content': {
            'count': len(content_ids),
            'ids': sorted(content_ids),
            'rule': 'consumerQ/consumerBenefit/consumer_tags/stage_tags 至少一项有当前规则错误',
        },
        'structure_pure': {
            'count': len(pure_ids),
            'ids': sorted(pure_ids),
            'rule': '无内容字段错误；包含 OWN、旧 layer、已有旧层级 ABIL 等结构迁移',
        },
        'ability_classification': {
            'count': len(classification_ids),
            'ids': sorted(classification_ids),
            'rule': 'ABIL 缺 ability_layer 且没有可迁移的旧 layer，需要业务归类',
        },
    }
    pack_id_lists = [p['ids'] for p in packs.values()]
    pack_ids = [eid for ids in pack_id_lists for eid in ids]
    assigned = set(pack_ids)
    no_action = {e['id'] for e in entries} - assigned
    strict_partition = (
        len(pack_ids) == len(assigned)
        and len(pack_ids) + len(no_action) == len(entries)
    )
    if not strict_partition:
        raise AssertionError('治理处理包存在重复 ID 或未覆盖条目，停止导出')

    by_problem = {}
    for eid, errors in errors_by_id.items():
        for code in _error_codes(errors):
            by_problem.setdefault(code, []).append(eid)

    def grouped(key_fn):
        result = {}
        for entry in entries:
            for value in key_fn(entry):
                result.setdefault(str(value), []).append(entry['id'])
        return {key: sorted(eids) for key, eids in sorted(result.items())}

    slices = {
        'by_domain': grouped(lambda e: [e.get('domain') or '<empty>']),
        'by_priority': grouped(lambda e: [e.get('priority') or '<empty>']),
        'by_problem': {code: sorted(eids) for code, eids in sorted(by_problem.items())},
    }

    report = {
        'schema_version': 'remediation-report.v1',
        'generated_at': generated_at or datetime.now(timezone.utc).isoformat(),
        'entries_sha256': entries_sha256,
        'dictionary_version': dicts['_meta']['version'],
        'rule_version': f'intake-{R1_BASELINE_DATE}-r1',
        'total_entries': len(entries),
        'unique_ids': len(by_id),
        'changed_gate': {
            'failed_entries': len(errors_by_id),
            'error_code_counts': dict(Counter(
                f"{err['field']}/{err['code']}"
                for errors in errors_by_id.values() for err in errors
            ).most_common()),
        },
        'content_remediation': {
            'entries': len(content_ids),
            **{
                field: sum(
                    any(err['field'] == field for err in errors_by_id.get(e['id'], []))
                    for e in entries
                )
                for field in sorted(CONTENT_FIELDS)
            },
        },
        'packs': packs,
        'slices': slices,
        'no_current_gate_action': {'count': len(no_action), 'ids': sorted(no_action)},
        'p0_queues': queues,
        'cap_skills': cap,
        'evidence': {
            'pending_authority_review': sum(
                e.get('authority_note') == '法源待复核' for e in entries),
            'case_entries': sum(e.get('entryType') == 'CASE' for e in entries),
            'law_policy_entries': sum(e.get('entryType') in {'LAW', 'POL'} for e in entries),
            'with_source_url': sum(not vi._empty(e.get('source_url')) for e in entries),
            'entries': evidence_entries,
        },
        'date_hygiene': {
            'missing': len(date_missing),
            'pre_2026': len(old_date),
            'missing_or_pre_2026': len(date_missing) + len(old_date),
            'cutoff': DATE_CUTOFF,
        },
        'invariants': {
            'pack_assigned_entries': len(assigned),
            'no_current_gate_action': len(no_action),
            'all_entries_partitioned': len(assigned) + len(no_action) == len(entries),
            'strict_partition': strict_partition,
            'pack_id_total': len(pack_ids),
        },
    }
    return report


def _write_json(path, value):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(value, f, ensure_ascii=False, indent=2)
        f.write('\n')


def load_resolutions(path):
    if not path or not os.path.exists(path):
        return []
    if path.endswith('.jsonl'):
        with open(path, encoding='utf-8') as f:
            return [json.loads(line) for line in f if line.strip()]
    with open(path, encoding='utf-8') as f:
        value = json.load(f)
    return value.get('resolutions', value if isinstance(value, list) else [])


def export(entries, dicts, out_dir, batch_size=30, entries_sha256=None,
           frozen_baseline=None, resolutions=None):
    if batch_size < 1:
        raise ValueError('batch_size 必须大于 0')
    report = build_report(
        entries, dicts, entries_sha256=entries_sha256,
        frozen_baseline=frozen_baseline, resolutions=resolutions)
    os.makedirs(out_dir, exist_ok=True)

    summary = {k: v for k, v in report.items() if k not in {'evidence'}}
    summary['evidence'] = {k: v for k, v in report['evidence'].items() if k != 'entries'}
    _write_json(os.path.join(out_dir, 'summary.json'), summary)
    _write_json(os.path.join(out_dir, 'p0-queues.json'), report['p0_queues'])
    _write_json(os.path.join(
        out_dir, 'evidence-blockers.json'), report['evidence']['entries'])

    by_id = {e['id']: e for e in entries}
    target_ids = report['packs']['content']['ids']
    batch_paths = []
    for index in range(0, len(target_ids), batch_size):
        chunk = target_ids[index:index + batch_size]
        # 初始候选与 base 相同，审核人修改后由同步器比较实际字段。
        # 顶层 allowed_fields 是本批审核范围；若新增字段需重新确认并显式加入。
        allowed_fields = sorted({
            field for eid in chunk
            for field in CONTENT_FIELDS | {'domain', 'sceneDomain', 'layer',
                                           'ability_layer', 'cap_skills'}
        })
        batch = {
            'purpose': 'remediation_review_candidate',
            'rule_version': report['rule_version'],
            'entries_sha256': entries_sha256,
            'allowed_fields': allowed_fields,
            'base_entries': [by_id[eid] for eid in chunk],
            'review': {
                'approved': False,
                'content_owner': '小眼镜',
                'quality_reviewer': '小酒窝儿',
                'professional_reviewer': None,
                'note': '候选文件不得直接视为审核通过；涉及事实结论时必须填写专业复核人',
            },
            'entries': [by_id[eid] for eid in chunk],
        }
        path = os.path.join(out_dir, f'content-batch-{index // batch_size + 1:03d}.json')
        _write_json(path, batch)
        batch_paths.append(path)

    return {
        'report': report,
        'summary_path': os.path.join(out_dir, 'summary.json'),
        'batch_paths': batch_paths,
        'batch_count': len(batch_paths),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description='只读导出存量治理批次')
    parser.add_argument('--entries', default=os.path.join(BASE, 'data', 'entries.json'))
    parser.add_argument('--dict-dir', default=vi.DEFAULT_DICT_DIR)
    parser.add_argument('--report', help='汇总 JSON 路径；不填则只打印摘要')
    parser.add_argument('--out-dir', default='/tmp/fs-remediation',
                        help='ID 清单与完整审核候选批次目录')
    parser.add_argument('--batch-size', type=int, default=30)
    parser.add_argument(
        '--frozen-baseline',
        default=os.path.join(BASE, 'data', 'dictionaries',
                             'remediation-baseline-2026-12-10.json'),
        help='首版报告；不存在时以本次运行集合作为初始冻结基线')
    parser.add_argument('--resolutions', help='处置记录 JSON/JSONL（可选）')
    args = parser.parse_args(argv)

    with open(args.entries, encoding='utf-8') as f:
        entries = vi.entry_list(json.load(f))
    dicts = vi.load_dictionaries(args.dict_dir)
    sha = _sha256(args.entries)
    frozen = None
    if args.frozen_baseline and os.path.exists(args.frozen_baseline):
        with open(args.frozen_baseline, encoding='utf-8') as f:
            frozen = json.load(f).get('p0_queues', {}).get('frozen_baseline')
    resolutions = load_resolutions(args.resolutions)
    result = export(
        entries, dicts, args.out_dir, args.batch_size, entries_sha256=sha,
        frozen_baseline=frozen, resolutions=resolutions)
    report = result['report']

    if args.report:
        with open(result['summary_path'], encoding='utf-8') as f:
            summary = json.load(f)
        _write_json(args.report, summary)

    print('📦 存量治理只读导出完成')
    print(f"  主库: {report['total_entries']:,} 条，SHA-256 {sha}")
    print(f"  当前变更闸失败: {report['changed_gate']['failed_entries']:,}")
    print(f"  内容合集: {report['content_remediation']['entries']:,}")
    print(f"  纯结构: {report['packs']['structure_pure']['count']:,}；"
          f"待能力归类: {report['packs']['ability_classification']['count']:,}")
    for name in ('P0-R', 'P0-C', 'P0-D', 'unresolved_union'):
        q = report['p0_queues'][name]
        print(f"  {name}: {q['baseline_count']:,}")
    print(f"  候选批次: {result['batch_count']} 个 → {args.out_dir}")
    if args.report:
        print(f"  汇总报告: {args.report}")
    return 0


if __name__ == '__main__':
    sys.exit(main())
