#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""题库三轴口径与键缺陷审计：输出方案 §4.1 的 12 个指标。

指标定义（方案 v1.4 §4.1 / §4.2）：
- 行数 = 16 个 data/v3/quiz*.json 的 questions 合计
- 唯一题干 = 空白归一后的 question 唯一值
- 内容指纹 = sha1(norm(stem) + '|' + sorted(norm(options)) + '|' + norm(answer_text))
- 题干×entry_id = (norm(stem), entry_id) 唯一值
- file:id 重复组 / 富余行 / 最大重复度
- 索引差异 = 同题干下出现多个 correct 索引的题干组数
- 选项重排 = 索引不同但答案文本相同的题干组数
- 真答案冲突 = 答案文本不同的题干组数（记录涉及行数）

用法：
    python3 scripts/audit_quiz_duplicates.py
    python3 scripts/audit_quiz_duplicates.py --json reports/quiz_duplicates_baseline.json
"""
import argparse
import glob
import hashlib
import json
import os
import re
from collections import Counter, defaultdict

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
QUIZ_FILES = sorted(glob.glob(os.path.join(BASE, 'data', 'v3', 'quiz*.json')))


def norm(text):
    return re.sub(r'\s+', ' ', str(text or '')).strip()


def load_rows():
    rows = []
    per_file = {}
    for path in QUIZ_FILES:
        name = os.path.basename(path)
        data = json.load(open(path, encoding='utf-8'))
        questions = data.get('questions', [])
        per_file[name] = len(questions)
        for q in questions:
            options = q.get('options') or []
            correct = q.get('correct')
            answer = ''
            if isinstance(correct, int) and 0 <= correct < len(options):
                answer = options[correct]
            rows.append({
                'file': name,
                'id': q.get('id'),
                'stem': norm(q.get('question')),
                'options': tuple(norm(o) for o in options),
                'correct': correct,
                'answer': norm(answer),
                'entry_id': q.get('entry_id'),
            })
    return rows, per_file


def analyze():
    rows, per_file = load_rows()
    stems = {r['stem'] for r in rows}
    fingerprints = {
        hashlib.sha1(
            (r['stem'] + '|' + '|'.join(sorted(r['options'])) + '|' + r['answer']).encode('utf-8')
        ).hexdigest()
        for r in rows
    }
    stem_entry = {(r['stem'], r['entry_id']) for r in rows}

    file_id = Counter((r['file'], r['id']) for r in rows)
    duplicate_groups = [k for k, v in file_id.items() if v > 1]
    surplus = sum(v - 1 for v in file_id.values() if v > 1)

    grouped = defaultdict(list)
    for r in rows:
        grouped[r['stem']].append(r)
    index_diff = [stem for stem, group in grouped.items()
                  if len({r['correct'] for r in group}) > 1]
    reorder, conflict = [], []
    for stem in index_diff:
        group = grouped[stem]
        if len({r['answer'] for r in group}) > 1:
            conflict.append((stem, group))
        else:
            reorder.append((stem, group))

    return {
        'files': per_file,
        'files_count': len(per_file),
        'rows': len(rows),
        'unique_stems': len(stems),
        'content_fingerprints': len(fingerprints),
        'stem_entry_pairs': len(stem_entry),
        'duplicate_rows_by_stem': len(rows) - len(stems),
        'duplicate_rows_by_fp': len(rows) - len(fingerprints),
        'file_id_groups': len(duplicate_groups),
        'file_id_surplus_rows': surplus,
        'file_id_max_duplication': max(file_id.values()) if file_id else 0,
        'index_diff_groups': len(index_diff),
        'reorder_groups': len(reorder),
        'conflict_groups': len(conflict),
        'conflict_rows': sum(len(g) for _, g in conflict),
        'conflict_samples': [
            {'stem': stem[:60],
             'answers': sorted({r['answer'][:40] for r in group}),
             'rows': len(group)}
            for stem, group in conflict[:5]
        ],
    }


def main():
    parser = argparse.ArgumentParser(description='题库三轴口径与键缺陷审计')
    parser.add_argument('--json', dest='json_path', help='把结果写入指定 JSON 文件')
    args = parser.parse_args()

    result = analyze()
    labels = [
        ('files_count', '题库文件数'),
        ('rows', '行数'),
        ('unique_stems', '唯一题干'),
        ('content_fingerprints', '内容指纹'),
        ('stem_entry_pairs', '题干×entry_id'),
        ('duplicate_rows_by_stem', '题干重复行'),
        ('duplicate_rows_by_fp', '内容指纹重复行'),
        ('file_id_groups', 'file:id 重复组'),
        ('file_id_surplus_rows', 'file:id 富余行'),
        ('file_id_max_duplication', '最大重复度'),
        ('index_diff_groups', '索引差异（题干组）'),
        ('reorder_groups', '选项重排（题干组）'),
        ('conflict_groups', '真答案冲突（题干组）'),
        ('conflict_rows', '真答案冲突（涉及行）'),
    ]
    for key, label in labels:
        print('%-24s: %s' % (label, result[key]))

    if args.json_path:
        out = args.json_path if os.path.isabs(args.json_path) else os.path.join(BASE, args.json_path)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with open(out, 'w', encoding='utf-8') as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
            f.write('\n')
        print('JSON 已写入: %s' % out)


if __name__ == '__main__':
    main()
