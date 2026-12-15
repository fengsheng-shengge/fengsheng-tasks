#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""伪案号数据信任审计：19 条词条的文件矩阵 / B12 全字段 / 题库引用 / truth 与 atlas。

对应《风声知识底座_数据层三项治理方案 v1.4》§2：

- 19 条规律性伪案号（OWN-CASE-RNT-001~010、OWN-CASE-VAL-001~003/005~010）
- 全仓 31 个 JSON 命中，剔除 2 个非内容文件后为 29 个
- 285 道引用题，其中 202 道题干/选项/解析含「法院」
- truth.entries.authority_coverage: court 881 / derived 2771
- knowledge/atlas/index.html 硬编码 881 / 2,727 / 914 / 23 例

用法：
    python3 scripts/audit_data_trust.py
    python3 scripts/audit_data_trust.py --json reports/data_trust_baseline.json
"""
import argparse
import json
import os
import re

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENTRIES = os.path.join(BASE, 'data', 'entries.json')
TRUTH = os.path.join(BASE, 'data', 'truth.json')
ATLAS = os.path.join(BASE, 'knowledge', 'atlas', 'index.html')
QUIZ_GLOB_DIR = os.path.join(BASE, 'data', 'v3')

TARGET_IDS = ['OWN-CASE-RNT-%03d' % i for i in range(1, 11)] + \
             ['OWN-CASE-VAL-%03d' % i for i in (1, 2, 3, 5, 6, 7, 8, 9, 10)]

# 方案 §2.3 / 附录 E-1：31 个原始命中中剔除的 2 个非内容文件
EXCLUDED_FILES = {
    'content-supply/data/authority.json',
    '小马丫交接区/旅居E批T4T6_20261204/trav_T4T6_batch_E_20261204.json',
}

SENSITIVE = re.compile(r"判例|胜诉|败诉|被判|驳回|起诉|法院|判决|案号|民初|民终|行初|行罚|判令|判赔|诉请")
IGNORED_PREFIXES = ('deliverables/', 'reports/', 'patches/', '.github/')
B12_FIELDS = ['name', 'alias', 'consumerBenefit', 'cp', 'consumerQ', 'ola',
              'simpleAnswer', 'ownerCard', 'ownerQ', 'detail',
              'dataSource', 'source', 'source_raw']

TARGET_SOURCE = '风声案例库·匿名化改编'
TARGET_SOURCE_RAW = '示例'
TARGET_CAVEAT = '本词条为匿名化示例，非真实判例/处罚决定，不得作为诉讼或对外承诺依据。'
ALLOWED_PHRASES = [
    '【示例·非真实判例】',
    '【示例·非真实行政处罚】',
    '匿名化示例（非真实判例；原型为房屋租赁常见纠纷）',
    '匿名化示例（非真实判例；原型为房产交易与持有常见纠纷）',
    '匿名化示例（非真实行政处罚；原型为群租查处情形）',
    TARGET_CAVEAT,
]

# 附录 E-1 的分类（按方案 8 类）
CATEGORY_RULES = [
    ('题库', re.compile(r'^data/v3/quiz.*\.json$')),
    ('完整词条', re.compile(r'^(data/entries\.json|data/domains/|data/v3/split/shards/CASE\.json$|content-supply/updates/preview/|知识底座生产/)')),
    ('精简词条', re.compile(r'^(data/v3/entries\.json|data/v3/evidence_entries\.json|fs-mini-program/src/data/entries\.json)$')),
    ('案例库', re.compile(r'(^data/case_library\.json$|fs-mini-program/src/data/case_library\.json$)')),
    ('索引', re.compile(r'^(data/v3/split/index\.json|fs-mini-program/src/data/kb/index\.json)$')),
    ('authority 元数据', re.compile(r'^fs-mini-program/src/data/kb/d34\.json$')),
    ('分片', re.compile(r'^data/v3/split/shards/(LAW|PROC|RISK)\.json$')),
    ('工具/场景/搜索', re.compile(r'(broker_toolkit|scene_cards|search_aliases)\.json$')),
]


def flatten(value):
    if isinstance(value, list):
        return ' '.join(str(v) for v in value)
    if isinstance(value, dict):
        return ' '.join(flatten(v) for v in value.values())
    return str(value or '')


def category_of(rel):
    for name, rx in CATEGORY_RULES:
        if rx.search(rel):
            return name
    return '未分类'


def scan_json_files():
    hits = []
    for root, dirs, files in os.walk(BASE):
        dirs[:] = [d for d in dirs if d not in ('.git', 'node_modules', '__pycache__',
                                                'dist', 'build', '.wrangler', '.tmp', 'cache')]
        for fn in files:
            if not fn.endswith('.json'):
                continue
            path = os.path.join(root, fn)
            rel = os.path.relpath(path, BASE).replace('\\', '/')
            if rel.startswith(IGNORED_PREFIXES):
                continue
            try:
                text = open(path, encoding='utf-8').read()
            except (OSError, UnicodeDecodeError):
                continue
            matched = [i for i in TARGET_IDS if i in text]
            if matched:
                hits.append({
                    'path': rel,
                    'category': category_of(rel),
                    'occurrences': sum(text.count(i) for i in TARGET_IDS),
                    'ids': len(matched),
                })
    hits.sort(key=lambda h: h['path'])
    effective = [h for h in hits if h['path'] not in EXCLUDED_FILES]
    return hits, effective


def strip_allowed(text):
    """去掉示例化要求的否定式声明（非真实判例/行政处罚/标准免责），
    这些短语是治理目标态的一部分，不计为敏感叙词。"""
    for phrase in ALLOWED_PHRASES:
        text = text.replace(phrase, '')
    return text


def scan_fields(entries_by_id):
    field_result = {}
    for field in B12_FIELDS:
        sensitive_hits = []
        noncompliant = []
        for eid in TARGET_IDS:
            entry = entries_by_id[eid]
            value = entry.get(field)
            text = flatten(value)
            if SENSITIVE.search(strip_allowed(text)):
                sensitive_hits.append(eid)
            if field == 'dataSource':
                ok = text.startswith('匿名化示例')
            elif field == 'source':
                ok = text == TARGET_SOURCE
            elif field == 'source_raw':
                ok = text == TARGET_SOURCE_RAW
            elif field == 'name':
                ok = text.startswith('【示例】')
            elif field == 'detail':
                ok = text.startswith('【示例·非真实判例】') or text.startswith('【示例·非真实行政处罚】')
            else:
                ok = not SENSITIVE.search(strip_allowed(text))
            if not ok:
                noncompliant.append(eid)
        field_result[field] = {
            'sensitive_hits': len(sensitive_hits),
            'sensitive_ids': sensitive_hits,
            'noncompliant': len(noncompliant),
            'noncompliant_ids': noncompliant,
        }
    caveat_bad = [eid for eid in TARGET_IDS
                  if flatten(entries_by_id[eid].get('caveat')).strip() != TARGET_CAVEAT]
    field_result['caveat'] = {
        'sensitive_hits': 0,
        'noncompliant': len(caveat_bad),
        'noncompliant_ids': caveat_bad,
        'standard': TARGET_CAVEAT,
    }
    authority_bad = [eid for eid in TARGET_IDS
                     if (entries_by_id[eid].get('authority') or '') != 'derived']
    field_result['authority'] = {
        'sensitive_hits': 0,
        'noncompliant': len(authority_bad),
        'noncompliant_ids': authority_bad,
        'target': 'derived',
    }
    return field_result


def scan_quizzes():
    ids = set(TARGET_IDS)
    total = 0
    with_court = 0
    by_file = {}
    court_ids = []
    for fn in sorted(os.listdir(QUIZ_GLOB_DIR)):
        if not (fn.startswith('quiz') and fn.endswith('.json')):
            continue
        path = os.path.join(QUIZ_GLOB_DIR, fn)
        data = json.load(open(path, encoding='utf-8'))
        selected = [q for q in data.get('questions', []) if q.get('entry_id') in ids]
        if not selected:
            continue
        by_file[fn] = len(selected)
        total += len(selected)
        for q in selected:
            blob = flatten([q.get('question'), q.get('options'), q.get('explanation')])
            if '法院' in blob:
                with_court += 1
                court_ids.append('%s:%s' % (fn, q.get('id')))
    return {'referencing_questions': total, 'with_court': with_court,
            'by_file': by_file, 'with_court_refs': court_ids}


def scan_atlas():
    if not os.path.exists(ATLAS):
        return {}
    patterns = {
        '881': re.compile(r'881'),
        '2727': re.compile(r'2[,，]?727'),
        '914': re.compile(r'914'),
        '23例': re.compile(r'23\s*例'),
    }
    found = {k: [] for k in patterns}
    for no, line in enumerate(open(ATLAS, encoding='utf-8'), 1):
        for key, rx in patterns.items():
            if rx.search(line):
                found[key].append(no)
    return {k: {'count': len(v), 'lines': v} for k, v in found.items()}


def main():
    parser = argparse.ArgumentParser(description='伪案号数据信任审计')
    parser.add_argument('--json', dest='json_path', help='把结果写入指定 JSON 文件')
    args = parser.parse_args()

    entries = json.load(open(ENTRIES, encoding='utf-8'))
    entries_by_id = {e['id']: e for e in entries}
    missing = [i for i in TARGET_IDS if i not in entries_by_id]
    if missing:
        raise SystemExit('缺少目标词条: %s' % ', '.join(missing))

    hits, effective = scan_json_files()
    field_result = scan_fields(entries_by_id)
    quiz = scan_quizzes()

    truth = json.load(open(TRUTH, encoding='utf-8'))
    authority = truth['entries']['authority_coverage']
    court_no_case_ref = sum(
        1 for e in entries
        if e.get('authority') == 'court' and e.get('source') == '中国裁判文书网'
        and not flatten(e.get('caseRef')).strip()
    )

    result = {
        'source': 'data/entries.json',
        'entries_total': len(entries),
        'target_ids': TARGET_IDS,
        'files': {
            'raw_hits': len(hits),
            'excluded': sorted(EXCLUDED_FILES & {h['path'] for h in hits}),
            'effective_count': len(effective),
            'matrix': effective,
            'by_category': {},
        },
        'fields': field_result,
        'quiz': quiz,
        'truth': {
            'court': authority.get('court'),
            'derived': authority.get('derived'),
            'official': authority.get('official'),
            'industry': authority.get('industry'),
            'data': authority.get('data'),
            'unknown': authority.get('unknown'),
        },
        'court_source_no_case_ref': court_no_case_ref,
        'atlas': scan_atlas(),
    }
    for h in effective:
        result['files']['by_category'][h['category']] = \
            result['files']['by_category'].get(h['category'], 0) + 1

    print('19 条目标词条            : %d' % len(TARGET_IDS))
    print('JSON 原始命中 / 剔除 / 有效: %d / %d / %d'
          % (len(hits), len(hits) - len(effective), len(effective)))
    print('按类别                   : %s' % json.dumps(result['files']['by_category'], ensure_ascii=False))
    print('--- B12 全字段（敏感词命中 / 与目标态不符）---')
    for field in B12_FIELDS + ['caveat', 'authority']:
        item = field_result[field]
        print('%-16s %3d / %3d' % (field, item['sensitive_hits'], item['noncompliant']))
    print('--- 题库 ---')
    print('引用题 %d，其中含「法院」%d' % (quiz['referencing_questions'], quiz['with_court']))
    print('--- truth / atlas ---')
    print('truth: court=%s derived=%s' % (authority.get('court'), authority.get('derived')))
    print('court+中国裁判文书网+caseRef空: %d' % court_no_case_ref)
    print('atlas: %s' % json.dumps({k: v['lines'] for k, v in result['atlas'].items()}, ensure_ascii=False))

    if args.json_path:
        out = args.json_path if os.path.isabs(args.json_path) else os.path.join(BASE, args.json_path)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with open(out, 'w', encoding='utf-8') as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
            f.write('\n')
        print('JSON 已写入: %s' % out)


if __name__ == '__main__':
    main()
