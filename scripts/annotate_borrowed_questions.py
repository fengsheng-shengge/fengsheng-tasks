#!/usr/bin/env python3
"""
annotate_borrowed_questions.py —— LS11-102 借用内容题目级标注（幂等）

按「维度 × 域」口径，给 7 岗位工作台即时小练题库逐题打标：
  - 原生题（entry_domain == 岗位所属域「特殊居住」）：source=null，counts_to_profile=true
  - 借用题：source=按 entry_domain 归并的模块域（TRANSACTION / ASSET / AFTER），
           counts_to_profile=false

不修改题干、选项、答案与既有字段顺序，仅在每题末尾补充 source / counts_to_profile。
题库不是 data/entries.json，不涉及 domains 分片同步。
"""
import json
import os

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
V3 = os.path.join(BASE, 'data', 'v3')

BANKS = [
    'quiz_elder.json',
    'quiz_highorder_elder.json',
    'quiz_commercial.json',
    'quiz_highorder_commercial.json',
    'quiz_travel.json',
    'quiz_highorder_travel.json',
]

NATIVE_DOMAIN = '特殊居住'
SOURCE_BY_ENTRY_DOMAIN = {
    '后市场': 'AFTER',
    '资产持有与运营': 'ASSET',
    'OWN': 'ASSET',
}


def source_for(entry_domain):
    if entry_domain == NATIVE_DOMAIN:
        return None
    return SOURCE_BY_ENTRY_DOMAIN.get(entry_domain or '', 'TRANSACTION')


def annotate_file(name):
    path = os.path.join(V3, name)
    with open(path, encoding='utf-8') as f:
        data = json.load(f)
    counts = {'native': 0, 'borrowed': 0}
    for q in data.get('questions', []):
        src = source_for(q.get('entry_domain'))
        q['source'] = src
        q['counts_to_profile'] = src is None
        counts['native' if src is None else 'borrowed'] += 1
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write('\n')
    return len(data.get('questions', [])), counts


def main():
    total = 0
    for name in BANKS:
        n, counts = annotate_file(name)
        total += n
        print(f'{name}: {n} 题（原生 {counts["native"]} / 借用 {counts["borrowed"]}）')
    print(f'合计 {total} 题')


if __name__ == '__main__':
    main()
