#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
data/truth.json — 单一事实源（Single Source of Truth）。

所有页面涉及的数字口径都从这里 fetch，禁止在 HTML 里硬编码。
每次 entries.json 被修改后，跑 rebuild_all.py → 再跑这个脚本更新 truth.json。
前端 fetch('/data/truth.json') 拿数字自动渲染。

由 scripts/build_truth.py 自动生成。
"""
import json, os, glob
from collections import Counter, defaultdict
from datetime import date

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def build_truth():
    truth = {}

    # 1. entries.json 基础口径
    entries = json.load(open(os.path.join(BASE, 'data', 'entries.json')))
    truth['entries'] = {
        'total': len(entries),
        'domains': {},
        'entry_types': {},
        'consumer_tags': {},
        'stage_tags': {},
        'authority_coverage': {},
        'word_count_estimate': 0,
    }

    # 分 domain 计数
    for e in entries:
        d = e.get('domain') or '?'
        truth['entries']['domains'][d] = truth['entries']['domains'].get(d, 0) + 1
        truth['entries']['entry_types'][e['entryType']] = truth['entries']['entry_types'].get(e['entryType'], 0) + 1

        ct = e.get('consumer_tags', [])
        if isinstance(ct, dict):
            flat = []
            for v in ct.values():
                flat.extend(v if isinstance(v, list) else [v])
            ct = flat
        for t in ct: truth['entries']['consumer_tags'][t] = truth['entries']['consumer_tags'].get(t, 0) + 1

        st = e.get('stage_tags', [])
        if isinstance(st, dict):
            flat = []
            for v in st.values(): flat.extend(v if isinstance(v, list) else [v])
            st = flat
        for t in st: truth['entries']['stage_tags'][t] = truth['entries']['stage_tags'].get(t, 0) + 1

        # authority 覆盖
        auth = e.get('authority', 'unknown')
        truth['entries']['authority_coverage'][auth] = truth['entries']['authority_coverage'].get(auth, 0) + 1

        # 字数估算（detail + consumerQ + ola + cp + tags 等）
        w = sum(len(str(e.get(k,''))) for k in ('detail','consumerQ','ola','cp','tags','alias'))
        truth['entries']['word_count_estimate'] += w

    # 2. domains 文件
    domains_dir = sorted(glob.glob(os.path.join(BASE, 'data', 'domains', '*.json')))
    domain_files = [f for f in domains_dir if '_manifest' not in os.path.basename(f)]
    truth['domains'] = {
        'files_count': len(domain_files),
        'files': [os.path.basename(f).replace('.json','') for f in domain_files],
        'manifest': json.load(open(os.path.join(BASE, 'data', 'domains', '_manifest.json'))),
    }

    # 3. 题库
    quiz_files = glob.glob(os.path.join(BASE, 'data', 'v3', 'quiz*.json'))
    truth['quiz'] = {
        'files_count': len(quiz_files),
        'files': {},
        'total_questions': 0,
    }
    # 3. quiz files + 按 roles / domains 聚合
    quiz_roles = {}
    quiz_domains = {}
    for qf in sorted(quiz_files):
        name = os.path.basename(qf)
        d = json.load(open(qf))
        questions = d.get('questions', [])
        total = d.get('total_questions', len(questions))
        truth['quiz']['files'][name] = {
            'total': total,
            'source': d.get('source', ''),
            'version': d.get('version', ''),
            'updated_at': d.get('updated_at', ''),
        }
        truth['quiz']['total_questions'] += total
        for q in questions:
            for r in (q.get('roles') or []):
                quiz_roles[r] = quiz_roles.get(r, 0) + 1
            dom = q.get('entry_domain') or ''
            if dom:
                quiz_domains[dom] = quiz_domains.get(dom, 0) + 1

    truth['quiz']['roles_distribution'] = dict(sorted(quiz_roles.items(), key=lambda x:-x[1]))
    truth['quiz']['domains_distribution'] = dict(sorted(quiz_domains.items(), key=lambda x:-x[1]))

    # 4. scene_cards
    sc_path = os.path.join(BASE, 'data', 'scene_cards.json')
    if os.path.exists(sc_path):
        sc = json.load(open(sc_path))
        truth['scene_cards'] = {
            'total': sc.get('total_cards', len(sc.get('cards', []))),
            'by_position': sc.get('cards_by_position', {}),
            'by_scene_domain': sc.get('cards_by_scene_domain', {}),
        }
    else:
        truth['scene_cards'] = {'total': 0, 'by_position': {}}

    # 5. 预计算好的摘要（方便前端 fetch 一次拿到所有）
    truth['summary'] = {
        'entries_total': len(entries),
        'domains_count': len(domain_files),
        'domain_names': sorted([os.path.basename(f).replace('.json','') for f in domain_files]),
        'domain_counts': dict(sorted(truth['entries']['domains'].items(), key=lambda x:-x[1])),
        'entry_types_counts': dict(sorted(truth['entries']['entry_types'].items(), key=lambda x:-x[1])),
        'consumer_tags_unique': sorted(truth['entries']['consumer_tags'].keys()),
        'consumer_tags_counts': dict(sorted(truth['entries']['consumer_tags'].items(), key=lambda x:-x[1])),
        'stage_tags_unique': sorted(truth['entries']['stage_tags'].keys()),
        'stage_tags_counts': dict(sorted(truth['entries']['stage_tags'].items(), key=lambda x:-x[1])),
        'authority_counts': dict(sorted(truth['entries']['authority_coverage'].items(), key=lambda x:-x[1])),
        'quiz_total_questions': truth['quiz']['total_questions'],
        'quiz_files_count': truth['quiz']['files_count'],
        'scene_cards_total': truth['scene_cards']['total'],
        'word_count_estimate': truth['entries']['word_count_estimate'],
        'per_entry_avg_chars': truth['entries']['word_count_estimate'] // max(len(entries), 1),
    }

    truth['meta'] = {
        'generated_at': str(date.today()),
        'generator': 'scripts/build_truth.py',
        'version': 1,
    }

    return truth

if __name__ == '__main__':
    truth = build_truth()
    outpath = os.path.join(BASE, 'data', 'truth.json')
    json.dump(truth, open(outpath, 'w'), ensure_ascii=False, indent=2)
    print(f"✅ truth.json 已生成: {outpath}")
    print(f"  entries_total: {truth['summary']['entries_total']:,}")
    print(f"  domains_count: {truth['summary']['domains_count']}")
    print(f"  quiz_total: {truth['summary']['quiz_total_questions']:,}")
    print(f"  consumer_tags: {len(truth['summary']['consumer_tags_unique'])} 个")
    print(f"  authority_coverage: {truth['summary']['authority_counts']}")
    print(f"  分域文件 39? 不! 现在是 {truth['summary']['domains_count']}")
