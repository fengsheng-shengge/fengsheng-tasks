#!/usr/bin/env python3
"""
verify_ls11_102_borrowed.py —— LS11-102 借用内容标注一致性校验（只读，可复跑）

校验三层：
  1. 冻结清单 CSV ↔ 仓库内 registry（309 条，逐条键值一致）
  2. registry ↔ 代码/数据锚点（岗位、课程、场景、12 维题池、题库文件）
  3. 题目级标注 ↔ 冻结清单细分（原生/借用题数与来源域）与页面写入侧开关

用法：
  python3 scripts/verify_ls11_102_borrowed.py --csv /path/to/LS11-102_...csv

不接入 CI（本次工单明确不新增 job/check）。
"""
import argparse
import csv
import json
import os
import re
import sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def read_json(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def read_text(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


class Checker:
    def __init__(self):
        self.failures = []
        self.passes = 0

    def check(self, ok, label, detail=''):
        if ok:
            self.passes += 1
            print(f'PASS  {label}')
        else:
            self.failures.append(label)
            print(f'FAIL  {label}' + (f' :: {detail}' if detail else ''))


def parse_csv(path):
    with open(path, encoding='utf-8-sig') as f:
        return list(csv.DictReader(f))


def csv_entries(rows):
    out = []
    for r in rows:
        domain = re.split(r'[（(]', r['所属域'])[0].strip()
        out.append({
            'position_id': r['岗位id'],
            'position_name': r['岗位名'],
            'domain': domain,
            'type': r['内容类型'],
            'entry_id': r['条目id'],
            'source': r['建议source'],
            'counts_to_profile': r['建议counts_to_profile'].strip().lower() == 'true',
            '_row': r,
        })
    return out


def key(entry):
    return (entry['position_id'], entry['type'], entry['entry_id'])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--csv', required=True)
    args = ap.parse_args()
    c = Checker()

    rows = parse_csv(args.csv)
    csv_list = csv_entries(rows)
    registry = read_json(os.path.join(BASE, 'academy', 'borrowed-content-registry.json'))
    reg_entries = registry.get('entries', [])

    # 1) 清单 ↔ registry
    c.check(len(csv_list) == 309, 'CSV 行数 = 309', str(len(csv_list)))
    c.check(len(reg_entries) == 309, 'registry 条数 = 309', str(len(reg_entries)))
    csv_map = {key(e): e for e in csv_list}
    reg_map = {key(e): e for e in reg_entries}
    c.check(len(csv_map) == len(csv_list), '清单无重复键')
    c.check(len(reg_map) == len(reg_entries), 'registry 无重复键')
    c.check(set(csv_map) == set(reg_map), '清单与 registry 键集合 100% 对齐',
            f'only_csv={len(set(csv_map) - set(reg_map))} only_reg={len(set(reg_map) - set(csv_map))}')
    mismatched = [k for k in set(csv_map) & set(reg_map)
                  if (csv_map[k]['source'], csv_map[k]['counts_to_profile']) !=
                     (reg_map[k]['source'], reg_map[k]['counts_to_profile'])]
    c.check(not mismatched, '清单与 registry 的 source / counts_to_profile 一致', str(mismatched[:3]))
    c.check(all(e['source'] == 'TRANSACTION' for e in reg_entries), '309 条 source 统一为 TRANSACTION')
    c.check(all(e['counts_to_profile'] is False for e in reg_entries), '309 条 counts_to_profile 统一为 false')

    # 2) 代码/数据锚点
    dims = read_json(os.path.join(BASE, 'data', 'v3', 'dimensions_multi.json'))
    position_ids = set()
    for cfg in dims.get('domains', {}).values():
        for p in cfg.get('positions', []):
            position_ids.add(p['position_id'])
    missing_positions = sorted({e['position_id'] for e in reg_entries} - position_ids)
    c.check(not missing_positions, '7 个岗位均存在于 dimensions_multi.json', str(missing_positions))

    learn_html = read_text(os.path.join(BASE, 'academy', 'core-courses', 'learn', 'index.html'))
    c.check(all(('  %d: {' % i) in learn_html for i in range(1, 13)),
            '12 门课程 COURSE-1..12 均存在于课程数据')

    catalog = read_text(os.path.join(BASE, 'academy', 'practice', 'practice-scene-catalog.mjs'))
    block = catalog.split('TRANSACTION: [', 1)[1].split('\n  ],', 1)[0]
    scene_ids = set(re.findall(r"\['([a-z0-9-]+)'", block))
    csv_scene_ids = {e['entry_id'] for e in reg_entries if e['type'] == '练习场景'}
    c.check(len(scene_ids) == 18 and csv_scene_ids == scene_ids,
            '练习场景 18 条与 practice-scene-catalog.mjs 一致',
            f'code={len(scene_ids)} csv={len(csv_scene_ids)}')

    exam_html = read_text(os.path.join(BASE, 'academy', 'exam', 'index.html'))
    exam_block = exam_html.split('var EXAM_DB = {', 1)[1].split('// ===== 家装', 1)[0]
    exam_dims = set(re.findall(r"^  '(DIM-\d|SOFT-\d)':", exam_block, re.M))
    expected_dims = {'DIM-%d' % i for i in range(1, 8)} | {'SOFT-%d' % i for i in range(1, 6)}
    c.check(exam_dims == expected_dims, '12 维题池 DIM-1..7 / SOFT-1..5 均存在于考试页', str(sorted(exam_dims)))
    csv_exam_ids = {e['entry_id'] for e in reg_entries if e['type'] == '考试维度题池'}
    c.check(csv_exam_ids == {'EXAM-' + d for d in expected_dims}, '清单考试题池 id 与 12 维一致')

    # 3) 题目级标注 ↔ 清单细分
    bank_rows = {e['entry_id']: e for e in csv_list if e['type'] == '即时小练题库'}
    field_ok = True
    detail = []
    for name in bank_rows:
        data = read_json(os.path.join(BASE, 'data', 'v3', name))
        for q in data.get('questions', []):
            native = q.get('entry_domain') == '特殊居住'
            if 'source' not in q or 'counts_to_profile' not in q:
                field_ok = False
                detail.append(f'{name} 缺字段')
                break
            if native and (q['source'] is not None or q['counts_to_profile'] is not True):
                field_ok = False
                detail.append(f'{name} 原生题标注错误')
                break
            if not native and (q['source'] not in ('TRANSACTION', 'ASSET', 'AFTER')
                               or q['counts_to_profile'] is not False):
                field_ok = False
                detail.append(f'{name} 借用题标注错误')
                break
    for name in ('quiz_travel.json', 'quiz_highorder_travel.json'):
        for q in read_json(os.path.join(BASE, 'data', 'v3', name)).get('questions', []):
            if q.get('source') is not None or q.get('counts_to_profile') is not True:
                field_ok = False
                detail.append(f'{name} 原生题标注错误')
                break
    c.check(field_ok, '6 个题库逐题标注：原生 true / 借用 false 且来源域合法', '; '.join(detail[:3]))

    for name, entry in bank_rows.items():
        row = entry['_row']
        data = read_json(os.path.join(BASE, 'data', 'v3', name))
        qs = data.get('questions', [])
        native = sum(1 for q in qs if q.get('entry_domain') == '特殊居住')
        expected_total = int(re.search(r'（(\d+) 题）', row['条目名']).group(1))
        m = re.search(r'特殊居住 (\d+)', row['实际内容来源（细分）'])
        expected_native = int(m.group(1)) if m else 0
        c.check(len(qs) == expected_total and native == expected_native,
                f'{name} 原生/总量与清单一致',
                f'total={len(qs)}/{expected_total} native={native}/{expected_native}')

    travel = read_json(os.path.join(BASE, 'data', 'v3', 'quiz_travel.json'))['questions']
    travel_high = read_json(os.path.join(BASE, 'data', 'v3', 'quiz_highorder_travel.json'))['questions']
    c.check(all(q.get('counts_to_profile') is True for q in travel + travel_high),
            'quiz_travel / highorder_travel 全原生，不计入借用')

    # 4) 页面写入侧开关
    policy = read_text(os.path.join(BASE, 'js', 'borrowed-content.js'))
    c.check(all(f"{d}: 'TRANSACTION'" in policy for d in ('ASSET', 'AFTER', 'SPECIAL')),
            '借用口径集中定义：ASSET/AFTER/SPECIAL → TRANSACTION')
    c.check('skipProfile: !attemptCountsToProfile' in exam_html,
            '考试页提交侧对借用内容跳过画像写入')
    c.check('counts_to_profile: attemptCountsToProfile' in exam_html,
            '考试页成绩记录带 counts_to_profile 标记')
    c.check('当前为借用内容' in exam_html, '考试页展示「当前为借用内容」提示')
    care_html = read_text(os.path.join(BASE, 'care-test', 'index.html'))
    c.check('_borrowedAssessment' in care_html and 'DOMAIN_EXPERIENCE_ONLY = true' in care_html,
            '测评页对借用域统一走体验模式（不计分、不写画像）')
    profile_html = read_text(os.path.join(BASE, 'academy', 'profile', 'index.html'))
    c.check('borrowed-status' in profile_html, '画像页展示借用内容计数')

    print()
    print(f'通过 {c.passes} 项，失败 {len(c.failures)} 项')
    if c.failures:
        for f in c.failures:
            print('  - ' + f)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
