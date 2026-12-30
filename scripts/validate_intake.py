#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
validate_intake.py — 采集字典基线与新增/修改条目硬校验

两种模式：

1) 存量基线（默认，只读，退出码 0）
   python3 scripts/validate_intake.py
   python3 scripts/validate_intake.py --json
   python3 scripts/validate_intake.py --output data/dictionaries/baseline.json

2) 变更条目硬校验（用于 sync_batch / CI）
   python3 scripts/validate_intake.py --changed-file batch.json
   python3 scripts/validate_intake.py --changed-file batch.json --allow-missing-id

变更文件支持：
   [ {entry}, ... ]  或  { "entries": [ ... ] }
   也可用 --baseline entries.json + --changed-file batch.json，按 id 对比，
   只校验新增或业务字段发生变化的条目（推荐接入 sync_batch）。

口径（2026-12-10 拍板）：
  - 能力挂接分母：排除 ABIL / QUIZ / JOB / NAV 的业务知识条目。
  - 100% 字典合规只硬卡新增/修改条目；存量出 baseline，不阻断发布。
  - layer=道法术器；原能力层级迁移到 ability_layer。
"""

from __future__ import annotations

import argparse
import copy
import json
import os
import re
import sys
from collections import Counter
from datetime import datetime, timezone

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_DICT_DIR = os.path.join(BASE, 'data', 'dictionaries')
DEFAULT_ENTRIES = os.path.join(BASE, 'data', 'entries.json')


def _load_json(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def load_dictionaries(dict_dir=DEFAULT_DICT_DIR):
    index = _load_json(os.path.join(dict_dir, 'index.json'))
    dicts = {'_meta': index}
    for key, filename in index['dictionaries'].items():
        dicts[key] = _load_json(os.path.join(dict_dir, filename))
    return dicts


def entry_list(data):
    if isinstance(data, list):
        return data
    if isinstance(data, dict):
        for key in ('entries', 'items', 'data'):
            value = data.get(key)
            if isinstance(value, list):
                return value
    raise ValueError('无法识别 entries 结构：应为数组或含 entries 的对象')


def _as_list(value):
    if value is None or value == '':
        return []
    if isinstance(value, list):
        return value
    if isinstance(value, dict):
        # 兼容历史 tags/clientType 等结构；字典字段本身仍要求数组或可识别单值。
        return list(value.keys())
    return [value]


def _empty(value):
    return value is None or value == '' or value == [] or value == {}


def _canonical_codes(dictionary):
    return {v['code'] for v in dictionary.get('values', [])}


def _alias_map(dictionary):
    aliases = dictionary.get('legacy_aliases', {})
    result = {}
    for key, target in aliases.items():
        if isinstance(target, str):
            result[key] = {'target_field': dictionary['field'], 'value': target}
        elif isinstance(target, dict):
            result[key] = target
    # values[].aliases 也视为旧值，但修改时必须写规范 code。
    for item in dictionary.get('values', []):
        for alias in item.get('aliases', []):
            result.setdefault(alias, {'target_field': dictionary['field'], 'value': item['code']})
    return result


def capability_stats(entries, capability_meta):
    excluded = set(capability_meta.get('excluded_entry_types', []))
    knowledge = [e for e in entries if e.get('entryType') not in excluded]
    covered = [e for e in knowledge if not _empty(e.get('cap_skills'))]
    missing = len(knowledge) - len(covered)
    pct = round(len(covered) * 100.0 / len(knowledge), 1) if knowledge else None

    prefixes = tuple(capability_meta.get('known_reference_prefixes', []))
    by_prefix = Counter()
    invalid_shape = 0
    for e in covered:
        refs = _as_list(e.get('cap_skills'))
        if not isinstance(e.get('cap_skills'), list):
            invalid_shape += 1
        matched = False
        for ref in refs:
            text = str(ref)
            prefix = next((p for p in prefixes if text.startswith(p)), None)
            if prefix:
                by_prefix[prefix] += 1
                matched = True
            else:
                by_prefix['UNRECOGNIZED'] += 1
        if not matched:
            by_prefix['NO_KNOWN_PREFIX_ENTRIES'] += 1

    return {
        'excluded_entry_types': sorted(excluded),
        'knowledge_entries': len(knowledge),
        'nonempty_covered': len(covered),
        'missing': missing,
        'nonempty_coverage_pct': pct,
        'valid_id_coverage_pct': None,
        'valid_id_note': capability_meta.get('registry_note'),
        'reference_counts_by_prefix': dict(by_prefix),
        'non_list_cap_fields': invalid_shape,
    }


def _field_stats(entries, key, dictionary):
    field = dictionary['field']
    codes = _canonical_codes(dictionary)
    aliases = _alias_map(dictionary)
    blocked = dictionary.get('blocked_special_values', {})
    is_array = dictionary.get('value_type') == 'array'

    empty = 0
    compliant_entries = 0
    legacy_alias_entries = 0
    legacy_alias_values = Counter()
    blocked_entries = Counter()
    unknown_values = Counter()
    canonical_values = Counter()

    for e in entries:
        raw = e.get(field)
        values = _as_list(raw) if is_array else ([raw] if not _empty(raw) else [])
        if not values:
            empty += 1
            continue

        entry_ok = True
        has_legacy_alias = False
        for value in values:
            text = str(value)
            if text in codes:
                canonical_values[text] += 1
            elif text in blocked:
                blocked_entries[text] += 1
                entry_ok = False
            elif text in aliases:
                legacy_alias_values[text] += 1
                has_legacy_alias = True
                # 旧值在存量中可识别，但不属于冻结后的规范合规值。
                entry_ok = False
            else:
                unknown_values[text] += 1
                entry_ok = False
        if has_legacy_alias:
            legacy_alias_entries += 1
        if entry_ok:
            compliant_entries += 1

    result = {
        'field': field,
        'empty': empty,
        'canonical_compliant_entries': compliant_entries,
        'legacy_alias_entries': legacy_alias_entries,
        'legacy_alias_values': dict(legacy_alias_values.most_common()),
        'blocked_special_entries': dict(blocked_entries),
        'unknown_value_count': sum(unknown_values.values()),
        'unknown_values': dict(unknown_values.most_common(30)),
        'canonical_value_counts': dict(canonical_values.most_common()),
    }

    if key == 'service_stage':
        legacy_field = dictionary.get('legacy_field', 'stage')
        result['legacy_stage_field_present'] = sum(
            1 for e in entries if not _empty(e.get(legacy_field)))
    if key == 'layer':
        ability_field = dictionary.get('ability_field', 'ability_layer')
        ability_codes = {v['code'] for v in dictionary.get('ability_values', [])}
        legacy_ability = Counter()
        for e in entries:
            raw = e.get(field)
            if isinstance(raw, (list, dict)) or raw is None:
                continue
            if raw in aliases and aliases[raw].get('target_field') == ability_field:
                legacy_ability[str(raw)] += 1
        result['legacy_ability_entries'] = sum(legacy_ability.values())
        result['legacy_ability_values'] = dict(legacy_ability)
        result['ability_field'] = ability_field
        result['ability_field_present'] = sum(
            1 for e in entries if not _empty(e.get(ability_field)))
        result['ability_unknown_values'] = dict(Counter(
            str(e.get(ability_field)) for e in entries
            if not _empty(e.get(ability_field)) and e.get(ability_field) not in ability_codes
        ).most_common(20))
    return result


def build_baseline(entries, dicts):
    report = {
        'generated_at': datetime.now(timezone.utc).isoformat(),
        'dictionary_version': dicts['_meta']['version'],
        'mode': 'stock_baseline_readonly',
        'total_entries': len(entries),
        'cap_skills': capability_stats(entries, dicts['_meta']['capability']),
        'dictionaries': {},
    }
    for key in ('domain', 'consumer_type', 'service_stage', 'layer'):
        report['dictionaries'][key] = _field_stats(entries, key, dicts[key])
    return report


COPY_REQUIRED_TYPES = {
    'PROC', 'LAW', 'RISK', 'CASE', 'STD', 'POL', 'TERM', 'INFO',
    'KNOWLEDGE', 'SCRIPT', 'SOP', 'RULE', 'LIT', 'CHK',
}

# 只匹配“本身没有具体判断信息”的高频模板。先 normalize 去掉词条名、
# 标点和空白，再匹配；避免误伤包含这些词但有具体结论的长句。
BOILERPLATE_PATTERNS = [
    r'^了解相关知识做出更明智的决策$',
    r'^了解关键要点避免踩坑$',
    r'^掌握要点保障权益$',
    r'^帮助用户了解.*相关知识(做出更明智的决策)?[。.]?$',
    r'^帮助.*了解.*相关知识[。.]?$',
    r'^了解.*的关键要点避免常见误区减少经济损失与纠纷$',
    r'^掌握.*的关键要点避免常见误区减少经济损失与纠纷$',
    r'^提前识别.*中的风险点规避经济与法律损失$',
    r'^了解.*的处理方式避免踩坑[。.]?$',
    r'^.*常见问题与应对保护自身权益[。.]?$',
    r'^关于.*的注意事项帮您做对选择[。.]?$',
    r'^了解法律底线避免权益受损[。.]?$',
    r'^了解法院裁判规则预判维权结果[。.]?$',
    r'^参考判例明确权利义务[。.]?$',
    r'^获取行业经验参考做出更优决策[。.]?$',
    r'^提前知道风险点不会等到出事才后悔$',
    r'^住得安全放心有法可依$',
    r'^维权有依据不吃哑巴亏$',
]

QUESTION_TEMPLATE_PATTERNS = [
    r'^.+[—\-–]\s*常见问题(与解答)?$',
    r'^客户问.*$',
    r'^[「『]?.*一般是怎么处理的[?？]?[」』]?$',
    r'^服务者在.*上通常怎么做[?？]?我应该注意什么[?？]?$',
    r'^.+[?？]$',  # 裸词条名 + 问号，下面再结合 name 判断
]


def _normalize_copy(text):
    # 仅用于模板匹配：去掉空白和常见中英标点，避免“，。”绕过规则。
    return re.sub(
        r'[\s「」『』“”"\'。.;；，,、！!？?：:（）()\[\]【】—\-…·]',
        '', str(text or ''))


def _strip_entry_name(text, name):
    normalized = _normalize_copy(text)
    if name:
        normalized = normalized.replace(_normalize_copy(name), '')
    return normalized


def consumer_copy_errors(entry):
    """检查 consumerQ / consumerBenefit 是否为空或模板套话。"""
    errors = []

    def add(field, code, value, message):
        errors.append({'field': field, 'code': code, 'value': value, 'message': message})

    if entry.get('entryType') not in COPY_REQUIRED_TYPES:
        return errors

    for field in ('consumerQ', 'consumerBenefit'):
        value = str(entry.get(field) or '').strip()
        if not value:
            add(field, 'REQUIRED_FIELD_EMPTY', value,
                '新/改词条必须由采集方填写，禁止系统自动生成')

    benefit = str(entry.get('consumerBenefit') or '').strip()
    if benefit:
        normalized = _normalize_copy(benefit)
        if any(re.search(pattern, normalized) for pattern in BOILERPLATE_PATTERNS):
            add('consumerBenefit', 'BOILERPLATE_COPY', benefit[:160],
                'consumerBenefit 是禁用套话；必须写消费者能记住的具体判断/结论')
        elif len(normalized) < 8:
            add('consumerBenefit', 'COPY_TOO_SHORT', benefit[:160],
                '消费者结论过短，需说明具体知道什么/能避免什么')

    question = str(entry.get('consumerQ') or '').strip()
    if question:
        normalized = _normalize_copy(question)
        if any(re.search(pattern, normalized) for pattern in QUESTION_TEMPLATE_PATTERNS[:-1]):
            add('consumerQ', 'QUESTION_NOT_SPECIFIC', question[:160],
                'consumerQ 必须是消费者在具体场景中的原话/具体判断问题，不能是词条名模板')
        else:
            name = str(entry.get('name') or '').strip()
            stripped = _strip_entry_name(question, name)
            # “公积金？”“贷款额度?”这类仅由词条名组成的问题没有决策信息。
            if name and stripped in ('？', '?', '一般是怎么处理的', '常见问题', ''):
                add('consumerQ', 'QUESTION_NOT_SPECIFIC', question[:160],
                    'consumerQ 不能只是词条名加问号，必须包含具体场景或判断点')
    return errors


def validate_changed_entry(entry, dicts):
    """返回结构化错误列表。空数组表示通过。不修改 entry。"""
    errors = []

    def add(field, code, value, message):
        errors.append({'field': field, 'code': code, 'value': value, 'message': message})

    errors.extend(consumer_copy_errors(entry))

    for key in ('domain', 'consumer_type', 'service_stage', 'layer'):
        dictionary = dicts[key]
        field = dictionary['field']
        codes = _canonical_codes(dictionary)
        aliases = _alias_map(dictionary)
        blocked = dictionary.get('blocked_special_values', {})
        excluded = set(dictionary.get('required_except_entry_types', []))
        required_types = set(dictionary.get('required_entry_types', []))
        if required_types:
            applies = entry.get('entryType') in required_types
        else:
            applies = entry.get('entryType') not in excluded
        required = dictionary.get('required_for_changed_entry', False) and applies

        raw = entry.get(field)
        is_array = dictionary.get('value_type') == 'array'
        values = _as_list(raw) if is_array else ([raw] if not _empty(raw) else [])

        if not values:
            if required:
                add(field, 'REQUIRED_FIELD_EMPTY', raw, f'{field} 为必填字典字段')
            continue

        for value in values:
            text = str(value)
            if text in codes:
                continue
            if text in blocked:
                add(field, 'BLOCKED_SPECIAL_VALUE', text, blocked[text].get('reason', '禁用值'))
            elif text in aliases:
                target = aliases[text]
                if target.get('target_field') != field:
                    add(field, 'LEGACY_ABILITY_LAYER_MUST_MOVE', text,
                        f'请把 {text} 移到 {target["target_field"]}，layer 改填道法术器或留空')
                else:
                    add(field, 'LEGACY_ALIAS_REQUIRES_CANONICAL', text,
                        f'旧值 {text} 必须改为规范值 {target.get("value")}')
            else:
                add(field, 'UNKNOWN_VALUE', text, f'{field} 不在字典 v1 中')

    # ability_layer 独立校验（若填写）
    layer_dict = dicts['layer']
    ability_field = layer_dict.get('ability_field', 'ability_layer')
    ability_codes = {v['code'] for v in layer_dict.get('ability_values', [])}
    if not _empty(entry.get(ability_field)):
        value = entry.get(ability_field)
        if value not in ability_codes:
            add(ability_field, 'UNKNOWN_VALUE', value, '能力层级不在字典 v1 中')
    elif entry.get('entryType') in layer_dict.get('ability_required_for_entry_types', []):
        add(ability_field, 'REQUIRED_FIELD_EMPTY', None, 'ABIL 条目必须填写 ability_layer')

    return errors


# 业务字段对比时忽略元数据；与 sync_batch.entries_differ 的意图保持一致，
# 但这里不能因为 metadata 变化就绕过字典硬校验。
DEFAULT_IGNORE_FIELDS = {
    'weight', 'relatedEntries', 'updated_at', 'updatedAt',
    'reviewed_at', 'created_at',
}

# 非核验批次不得顺带改写这些日期；如确需更新，批次必须在 allowed_fields
# 中显式声明，并由审核人提供真实核验日期。
PROTECTED_VERIFICATION_FIELDS = {'lastVerified', 'verified_at'}


def changed_entries(new_entries, old_entries=None, allowed_fields=None):
    if old_entries is None:
        return list(new_entries), 'all_supplied_entries'
    ignored = DEFAULT_IGNORE_FIELDS | (
        PROTECTED_VERIFICATION_FIELDS - set(allowed_fields or ())
    )
    old_by_id = {e.get('id'): e for e in old_entries if e.get('id')}
    changed = []
    for new in new_entries:
        old = old_by_id.get(new.get('id'))
        if old is None:
            changed.append(new)
            continue
        keys = (set(old) | set(new)) - ignored
        if any(old.get(k) != new.get(k) for k in keys):
            changed.append(new)
    return changed, 'added_or_business_changed'


def print_human_baseline(report):
    cap = report['cap_skills']
    print('📊 采集字典存量基线（只读，不阻断发布）')
    print(f"  总条目: {report['total_entries']:,}")
    print(f"  业务知识分母: {cap['knowledge_entries']:,}（排除 {', '.join(cap['excluded_entry_types'])}）")
    print(f"  cap_skills 非空覆盖: {cap['nonempty_covered']:,} / "
          f"{cap['knowledge_entries']:,} = {cap['nonempty_coverage_pct']}%")
    print(f"  cap_skills 缺口: {cap['missing']:,}")
    print('  有效 ID 覆盖率: 待权威能力目录冻结后计算（当前不能把非空当作有效）')
    labels = {
        'domain': '域', 'consumer_type': '客户类型',
        'service_stage': '服务阶段', 'layer': '分层',
    }
    for key, label in labels.items():
        s = report['dictionaries'][key]
        print(f"\n  [{label}] field={s['field']}")
        print(f"    空值: {s['empty']:,}；规范合规条目: {s['canonical_compliant_entries']:,}；"
              f"旧别名: {s['legacy_alias_entries']:,}；禁用特殊值条目合计: "
              f"{sum(s['blocked_special_entries'].values()):,}；未知值: {s['unknown_value_count']:,}")
        if s.get('legacy_ability_entries'):
            print(f"    其中能力层级旧值（需迁 ability_layer）: {s['legacy_ability_entries']:,}")
        if s.get('legacy_stage_field_present'):
            print(f"    旧 stage 字段仍有值: {s['legacy_stage_field_present']:,}（权威字段为 stage_tags）")
        if s['unknown_values']:
            print(f"    未知值样例: {list(s['unknown_values'])[:8]}")


def main(argv=None):
    parser = argparse.ArgumentParser(description='采集字典基线与变更条目校验')
    parser.add_argument('--entries', default=DEFAULT_ENTRIES, help='全量 entries.json')
    parser.add_argument('--dict-dir', default=DEFAULT_DICT_DIR)
    parser.add_argument('--json', action='store_true', help='输出 JSON 基线')
    parser.add_argument('--output', help='把基线报告写入文件')
    parser.add_argument('--changed-file', help='待校验的新增/修改条目 JSON')
    parser.add_argument('--baseline', help='用于按 id 识别变更的旧全量 entries；默认使用 --entries')
    parser.add_argument('--all-supplied', action='store_true',
                        help='changed-file 中的条目全部视为变更（不与 baseline 对比）')
    args = parser.parse_args(argv)

    dicts = load_dictionaries(args.dict_dir)

    if args.changed_file:
        new_entries = entry_list(_load_json(args.changed_file))
        if args.all_supplied:
            changed, mode = changed_entries(new_entries, None)
        else:
            old_path = args.baseline or args.entries
            old_entries = entry_list(_load_json(old_path)) if os.path.exists(old_path) else []
            changed, mode = changed_entries(new_entries, old_entries)

        failures = []
        for entry in changed:
            errors = validate_changed_entry(entry, dicts)
            if errors:
                failures.append({'id': entry.get('id') or '<missing-id>', 'errors': errors})
        result = {
            'mode': 'changed_entries_hard_block',
            'comparison': mode,
            'supplied': len(new_entries),
            'changed': len(changed),
            'failed_entries': len(failures),
            'failures': failures,
        }
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0 if not failures else 1

    entries = entry_list(_load_json(args.entries))
    report = build_baseline(entries, dicts)
    if args.output:
        os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
        with open(args.output, 'w', encoding='utf-8') as f:
            json.dump(report, f, ensure_ascii=False, indent=2)
            f.write('\n')
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print_human_baseline(report)
        if args.output:
            print(f'\n📝 JSON 基线已写入: {os.path.relpath(args.output, BASE)}')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as exc:
        print(f'❌ 校验器异常: {exc}', file=sys.stderr)
        raise
