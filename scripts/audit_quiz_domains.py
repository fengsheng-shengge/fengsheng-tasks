#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""题库分域视图审计：重建 36 键 / 家装 2,360 / 画像 1,688 基线，并与 truth 旧值对账。

对应方案 v1.4 §4.3 与 R-2：

- 逐域原始行：按 entry_domain → dim_name → dim_code 取值，合计 40,491
- 逐域唯一题干：同域内空白归一后的 question 唯一值
- truth.quiz.domains_distribution 的 55 键 / 家装 2,345 / 画像 1,488 标为旧值
- 不变式：Σ 分域原始行 = 题库行数 40,491，且逐域等于重算值

用法：
    python3 scripts/audit_quiz_domains.py
    python3 scripts/audit_quiz_domains.py --json reports/quiz_domains_baseline.json
"""
import argparse
import glob
import json
import os
import re
from collections import Counter, defaultdict

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
QUIZ_FILES = sorted(glob.glob(os.path.join(BASE, 'data', 'v3', 'quiz*.json')))
TRUTH = os.path.join(BASE, 'data', 'truth.json')


def norm(text):
    return re.sub(r'\s+', ' ', str(text or '')).strip()


def rebuild():
    rows = Counter()
    stems = defaultdict(set)
    total = 0
    for path in QUIZ_FILES:
        data = json.load(open(path, encoding='utf-8'))
        for q in data.get('questions', []):
            total += 1
            domain = q.get('entry_domain') or q.get('dim_name') or q.get('dim_code') or ''
            if not domain:
                continue
            rows[domain] += 1
            stems[domain].add(norm(q.get('question')))
    return {
        'rows_total': total,
        'domain_count': len(rows),
        'domain_rows': dict(sorted(rows.items(), key=lambda x: -x[1])),
        'domain_unique_stems': {k: len(stems[k]) for k in rows},
        'sum_domain_rows': sum(rows.values()),
    }


def main():
    parser = argparse.ArgumentParser(description='题库分域视图审计')
    parser.add_argument('--json', dest='json_path', help='把结果写入指定 JSON 文件')
    args = parser.parse_args()

    rebuilt = rebuild()
    truth = json.load(open(TRUTH, encoding='utf-8'))
    current = truth.get('quiz', {}).get('domains_distribution', {})

    print('重算：%d 键 / Σ %d / 行数 %d'
          % (rebuilt['domain_count'], rebuilt['sum_domain_rows'], rebuilt['rows_total']))
    print('家装服务 %d（唯一题干 %d）、能力画像 %d（唯一题干 %d）'
          % (rebuilt['domain_rows'].get('家装服务', 0),
             rebuilt['domain_unique_stems'].get('家装服务', 0),
             rebuilt['domain_rows'].get('能力画像', 0),
             rebuilt['domain_unique_stems'].get('能力画像', 0)))
    print('truth 旧值：%d 键 / 家装 %s / 画像 %s / Σ %d'
          % (len(current), current.get('家装服务'), current.get('能力画像'), sum(current.values())))

    diff = []
    for key in sorted(set(current) | set(rebuilt['domain_rows'])):
        old = current.get(key)
        new = rebuilt['domain_rows'].get(key)
        if old != new:
            diff.append({'domain': key, 'truth_old': old, 'rebuild_new': new})
    for item in diff[:20]:
        print('  diff %-14s truth=%-6s rebuild=%s'
              % (item['domain'], item['truth_old'], item['rebuild_new']))

    invariant_ok = (rebuilt['sum_domain_rows'] == rebuilt['rows_total'] == 40491)
    print('不变式 Σ分域=%d，题库行数=%d，40,491 校验：%s'
          % (rebuilt['sum_domain_rows'], rebuilt['rows_total'], 'PASS' if invariant_ok else 'FAIL'))

    if args.json_path:
        out = args.json_path if os.path.isabs(args.json_path) else os.path.join(BASE, args.json_path)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        payload = dict(rebuilt)
        payload['truth_old'] = {
            'domain_count': len(current),
            'domain_rows': current,
            'sum': sum(current.values()),
        }
        payload['diff'] = diff
        payload['invariant_ok'] = invariant_ok
        with open(out, 'w', encoding='utf-8') as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)
            f.write('\n')
        print('JSON 已写入: %s' % out)


if __name__ == '__main__':
    main()
