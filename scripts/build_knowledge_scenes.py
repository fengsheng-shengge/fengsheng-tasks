#!/usr/bin/env python3
"""Build the read-only knowledge homepage index from the frozen scene config."""
import argparse
import copy
import json
import os
import sys
from collections import Counter

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIG_PATH = os.path.join(BASE, 'data', 'knowledge-scenes.json')
ENTRIES_PATH = os.path.join(BASE, 'data', 'entries.json')
OUTPUT_PATH = os.path.join(BASE, 'data', 'knowledge-scenes.generated.json')
TYPE_LABELS = {
    'PROC': '流程', 'RISK': '风险', 'LAW': '法规', 'POL': '政策',
    'CASE': '案例', 'STD': '标准', 'TERM': '术语', 'SCRIPT': '话术',
    'DATA': '数据', 'INFO': '信息', 'KNOWLEDGE': '知识',
}


def compact_entry(entry):
    return {
        'id': entry.get('id', ''),
        'name': entry.get('name') or entry.get('title') or entry.get('id', ''),
        'oneLineAnswer': entry.get('ola') or entry.get('oneLineAnswer') or '',
        'entryType': entry.get('entryType') or '',
        'entryTypeLabel': TYPE_LABELS.get(entry.get('entryType'), entry.get('entryType') or '内容'),
        'severity': entry.get('severity') or '',
        'priority': entry.get('priority') or '',
        'domain': entry.get('domain') or entry.get('sceneDomain') or '',
        'subScene': entry.get('subScene') or '',
        'evidence': {
            'legal': bool(entry.get('legalRef')),
            'data': bool(entry.get('dataRef')),
            'case': bool(entry.get('caseRef')),
        },
    }


def stage_values(entry):
    value = entry.get('stage_tags')
    if isinstance(value, list):
        return {str(v) for v in value if v}
    if value:
        return {str(value)}
    tags = entry.get('tags')
    if isinstance(tags, dict):
        old = tags.get('stage')
        if isinstance(old, list):
            return {str(v) for v in old if v}
        if old:
            return {str(old)}
    return set()


def build_scene_index(entries, config):
    by_id = {}
    duplicates = []
    for entry in entries:
        entry_id = entry.get('id')
        if not entry_id:
            raise ValueError('entry without id')
        if entry_id in by_id:
            duplicates.append(entry_id)
        by_id[entry_id] = entry
    if duplicates:
        raise ValueError('duplicate entry ids: ' + ', '.join(sorted(duplicates)[:10]))

    errors = []
    used_domains = set()
    lines_out = []
    all_featured = set()
    for line in config.get('lines', []):
        domains = line.get('domains', [])
        used_domains.update(domains)
        domain_set = set(domains)
        scoped = [e for e in entries if (e.get('domain') or e.get('sceneDomain') or '') in domain_set]
        line_out = {
            'code': line['code'], 'name': line['name'], 'short_name': line.get('short_name', line['name']),
            'icon': line.get('icon', 'layers'), 'mode': line['mode'], 'domains': domains,
            'total': len(scoped), 'stages': [],
        }
        if line['mode'] == 'stages':
            seen_stage_codes = set()
            for stage in line.get('stages', []):
                code = stage['code']
                if code in seen_stage_codes:
                    errors.append(f'{line["code"]}: duplicate stage {code}')
                seen_stage_codes.add(code)
                if not code.startswith(line.get('stage_prefix', '')):
                    errors.append(f'{line["code"]}: stage {code} has wrong prefix')
                pool = [e for e in scoped if code in stage_values(e)]
                pool_ids = {e.get('id') for e in pool}
                featured = []
                for entry_id in stage.get('featured_ids', []):
                    if entry_id in all_featured:
                        errors.append(f'{code}: featured id reused across stages {entry_id}')
                    all_featured.add(entry_id)
                    entry = by_id.get(entry_id)
                    if not entry:
                        errors.append(f'{code}: unknown featured id {entry_id}')
                        continue
                    if entry_id not in pool_ids:
                        errors.append(f'{code}: featured id outside stage/domain scope {entry_id}')
                    featured.append(compact_entry(entry))
                tags_counts = Counter(len(stage_values(e)) for e in pool)
                line_out['stages'].append({
                    'code': code, 'name': stage['name'],
                    'count': len(pool),
                    'focused_count': sum(1 for e in pool if len(stage_values(e)) <= 2),
                    'broad_count': sum(1 for e in pool if len(stage_values(e)) > 2),
                    'tag_scope_note': '同一词条可属多个阶段；数量为当前业务线与阶段标签的去重结果，不是阶段专属数。',
                    'featured_ids': [e['id'] for e in featured],
                    'featured': featured,
                    'report_types': stage.get('report_types', ['generic']),
                    'empty': len(pool) == 0,
                })
        lines_out.append(line_out)

    known_domains = {e.get('domain') or e.get('sceneDomain') or '' for e in entries}
    for domain in sorted(used_domains - known_domains):
        errors.append(f'unknown configured domain: {domain}')
    uncovered = sorted(known_domains - used_domains - {''})
    report_types = copy.deepcopy(config.get('report_types', {}))
    for line in lines_out:
        for stage in line['stages']:
            for report_type in stage['report_types']:
                if report_type not in report_types:
                    errors.append(f'{stage["code"]}: unknown report type {report_type}')
    if errors:
        raise ValueError('\n'.join(errors))
    return {
        'schema_version': config.get('schema_version', 1),
        'generated_from': {'entries': len(entries), 'config': 'data/knowledge-scenes.json'},
        'total_entries': len(entries),
        'lines': lines_out,
        'report_types': report_types,
        'uncovered_domains': uncovered,
        'notes': [
            '场景是浏览层，不替代业务域与阶段字典。',
            '精选条目不是专业复核、推荐排序或高频搜索结论。',
            '阶段可多选；业务线总数按 ID 去重，各阶段数量不能直接相加。',
        ],
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true', help='check generated file is current')
    parser.add_argument('--entries', default=ENTRIES_PATH)
    parser.add_argument('--config', default=CONFIG_PATH)
    parser.add_argument('--output', default=OUTPUT_PATH)
    args = parser.parse_args()
    with open(args.entries, encoding='utf-8') as f:
        entries = json.load(f)
    with open(args.config, encoding='utf-8') as f:
        config = json.load(f)
    result = build_scene_index(entries, config)
    rendered = json.dumps(result, ensure_ascii=False, indent=2) + '\n'
    if args.check:
        if not os.path.exists(args.output):
            print('FAIL: generated scene index is missing', file=sys.stderr)
            return 1
        with open(args.output, encoding='utf-8') as f:
            current = f.read()
        if current != rendered:
            print('FAIL: knowledge-scenes.generated.json is stale; run python3 scripts/build_knowledge_scenes.py', file=sys.stderr)
            return 1
        print(f'OK: {len(result["lines"])} lines, {result["total_entries"]} entries; scene index current')
        return 0
    with open(args.output, 'w', encoding='utf-8') as f:
        f.write(rendered)
    print(f'Wrote {args.output}: {len(result["lines"])} lines, {len(all_featured_summary(result))} featured entries')
    return 0


def all_featured_summary(result):
    return {f['id'] for line in result['lines'] for stage in line['stages'] for f in stage['featured']}


if __name__ == '__main__':
    sys.exit(main())
