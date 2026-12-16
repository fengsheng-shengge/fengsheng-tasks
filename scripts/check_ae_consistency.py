#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""A/E 栏一致性审计：R1 双口径 / R2 / R3 基线。

对应《风声知识底座_数据层三项治理方案 v1.4》§3：

- R1 旧口径：442 条「我查过」话术中 134 通过 / 308 未过
- R1 新口径：99 通过 / 343 未过
- 迁移矩阵：旧通过→新通过 74、旧通过→新未过 60、旧未过→新通过 25、旧未过→新未过 12
- R2：28 条数据断言但 dataRef 为空
- R3：258 条含「法院/判决/判例」但 caseRef 为空（warn-only，待人工校准）

旧正则按方案 §3.3 描述复原：仅认 `第N条`（含中文数字）、GB/JGJ/DB/T/、令号、〔年份〕，
不认 `GB/T`、条号范围、多段条号、数字前空格、示范文本、BTHF 编号；应用 GENERIC 过滤，
不应用 BOILER 过滤（BOILER 是 v1.2 新正则新增）。该复原可精确复现 134/308 与附录 B-2 的 37 条集合。

用法：
    python3 scripts/check_ae_consistency.py
    python3 scripts/check_ae_consistency.py --json reports/ae_consistency_baseline.json
"""
import argparse
import json
import os
import re

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENTRIES = os.path.join(BASE, 'data', 'entries.json')

# 旧口径（复原）
OLD_SPECIFIC = re.compile(
    r"第[0-9一二三四五六七八九十百千]+条"
    r"|GB[ /]?\d+|JGJ[ /]?\d*|DB\d+|T/[A-Z]{2,}\s*\d*"
    r"|令第\s*\d+\s*号|〔\d{4}〕"
)
# 新口径（方案 §3.6 原文）
NEW_SPECIFIC = re.compile(
    r"第\s*\d+(?:[.．]\d+)?(?:\s*[/、,，]\s*\d+(?:[.．]\d+)?)*"
    r"\s*(?:[-–—~至]\s*\d+)?\s*条"
    r"|第\s*\d+(?:[.．]\d+)+\s*[节条]"
    r"|GB(?:/T)?\s*\d+|QB/T\s*\d+|JGJ(?:/T)?\s*\d*|DB\d+(?:/T)?|T/[A-Z]{2,}\s*\d*"
    r"|令第\s*\d+\s*号|〔\d{4}〕|示范文本|BTHF-\d{4}-\d+"
    r"|(?:民初|民终|行初|行罚)\d+号"
)
GENERIC = re.compile(r"相关规定|相关政策|相关法规|相关法律|等规定|法律法规|司法判例参考|具体请以|地方规定|监管相关规定|行业通用惯例")
BOILER = re.compile(r"等建设部规章|等建筑规范|等规定")

R2 = re.compile(r"数据|统计|占比|均价|成交量|市场规模|增长率")
R3 = re.compile(r"法院|判决|判例")


def flatten(value):
    if isinstance(value, list):
        return ' '.join(str(v) for v in value)
    if isinstance(value, dict):
        return ' '.join(flatten(v) for v in value.values())
    return str(value or '')


def legal_ref_old(text):
    text = ' '.join(text.split())
    return bool(OLD_SPECIFIC.search(text)) and not GENERIC.search(text)


def legal_ref_new(text):
    text = ' '.join(text.split())
    return bool(NEW_SPECIFIC.search(text)) and not GENERIC.search(text) and not BOILER.search(text)


def main():
    parser = argparse.ArgumentParser(description='A/E 栏一致性审计（R1/R2/R3 基线）')
    parser.add_argument('--json', dest='json_path', help='把结果写入指定 JSON 文件')
    args = parser.parse_args()

    entries = json.load(open(ENTRIES, encoding='utf-8'))

    talked = [e for e in entries if '我查过' in flatten(e.get('cp'))]
    legal_empty = [e for e in talked if not flatten(e.get('legalRef')).strip()]
    three_empty = [
        e for e in legal_empty
        if not flatten(e.get('dataRef')).strip() and not flatten(e.get('caseRef')).strip()
    ]
    has_ref = [e for e in legal_empty if e not in three_empty]

    old_pass, old_fail, new_pass, new_fail = [], [], [], []
    matrix = {'old_pass_new_pass': [], 'old_pass_new_fail': [],
              'old_fail_new_pass': [], 'old_fail_new_fail': []}
    for e in talked:
        lr = flatten(e.get('legalRef'))
        old_ok, new_ok = legal_ref_old(lr), legal_ref_new(lr)
        (old_pass if old_ok else old_fail).append(e)
        (new_pass if new_ok else new_fail).append(e)
        key = 'old_%s_new_%s' % ('pass' if old_ok else 'fail', 'pass' if new_ok else 'fail')
        matrix[key].append(e)

    r2 = [e for e in entries
          if R2.search(flatten(e.get('cp'))) and not flatten(e.get('dataRef')).strip()]
    r3 = [e for e in entries
          if R3.search(flatten(e.get('cp'))) and not flatten(e.get('caseRef')).strip()]

    # 非空 legalRef 的迁移（方案 §3.3 的 74/60/25/12）
    nonempty_matrix = {
        'old_pass_new_pass': [e['id'] for e in matrix['old_pass_new_pass'] if flatten(e.get('legalRef')).strip()],
        'old_pass_new_fail': [e['id'] for e in matrix['old_pass_new_fail'] if flatten(e.get('legalRef')).strip()],
        'old_fail_new_pass': [e['id'] for e in matrix['old_fail_new_pass'] if flatten(e.get('legalRef')).strip()],
        'old_fail_new_fail': [e['id'] for e in matrix['old_fail_new_fail'] if flatten(e.get('legalRef')).strip()],
    }

    def rows(items):
        return [{'id': e['id'], 'domain': e.get('domain', '?'),
                 'entryType': e.get('entryType', ''),
                 'legalRef': flatten(e.get('legalRef'))} for e in items]

    result = {
        'source': 'data/entries.json',
        'entries_total': len(entries),
        'r1': {
            'talked_total': len(talked),
            'old': {'pass': len(old_pass), 'fail': len(old_fail)},
            'new': {'pass': len(new_pass), 'fail': len(new_fail)},
            'legal_ref_empty': len(legal_empty),
            'three_empty': len(three_empty),
            'has_data_or_case_ref': len(has_ref),
            'nonempty_migration': {k: {'count': len(v), 'ids': v} for k, v in nonempty_matrix.items()},
            'old_fail_still_fail': rows([e for e in matrix['old_fail_new_fail'] if flatten(e.get('legalRef')).strip()]),
            'old_pass_to_new_fail': rows([e for e in matrix['old_pass_new_fail'] if flatten(e.get('legalRef')).strip()]),
        },
        'r2': {'count': len(r2), 'ids': [e['id'] for e in r2]},
        'r3': {'count': len(r3), 'ids': [e['id'] for e in r3], 'mode': 'warn-only（误报约 96%，待 200 条人工标注）'},
    }

    print('entries_total            : %d' % len(entries))
    print('「我查过」话术            : %d' % len(talked))
    print('legalRef 为空            : %d（其中三栏全空 %d，有 dataRef/caseRef %d）'
          % (len(legal_empty), len(three_empty), len(has_ref)))
    print('R1 旧口径                : %d 通过 / %d 未过' % (len(old_pass), len(old_fail)))
    print('R1 新口径                : %d 通过 / %d 未过' % (len(new_pass), len(new_fail)))
    print('非空迁移（旧→新）        : 通过→通过 %d / 通过→未过 %d / 未过→通过 %d / 未过→未过 %d'
          % (len(nonempty_matrix['old_pass_new_pass']), len(nonempty_matrix['old_pass_new_fail']),
             len(nonempty_matrix['old_fail_new_pass']), len(nonempty_matrix['old_fail_new_fail'])))
    print('R2（数据断言无 dataRef） : %d' % len(r2))
    print('R3（法院/判决无 caseRef）: %d（warn-only）' % len(r3))

    if args.json_path:
        out = args.json_path if os.path.isabs(args.json_path) else os.path.join(BASE, args.json_path)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with open(out, 'w', encoding='utf-8') as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
            f.write('\n')
        print('JSON 已写入: %s' % out)


if __name__ == '__main__':
    main()
