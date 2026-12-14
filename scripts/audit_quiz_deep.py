#!/usr/bin/env python3
"""
audit_quiz_deep.py —— 题库深度审计（Round 1）
16 个题库 × 8 维度，结构化报告。
"""
import json, os, glob, sys, re
from collections import Counter, defaultdict

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
QUIZ_DIR = os.path.join(BASE, 'data', 'v3')
QUIZ_FILES = sorted(glob.glob(os.path.join(QUIZ_DIR, 'quiz*.json')))

# 岗位 → 合法 consumer roles（用于检查 roles 匹配度）
ROLE_CONSUMER_MAP = {
    "BROKER":     {"buyer", "seller", "renter", "landlord"},
    "LEASE":      {"landlord", "renter"},
    "ELDER":      {"elder", "family"},
    "TRAVEL":     {"traveler", "elder", "family"},
    "COMMERCIAL": {"enterprise", "landlord"},
    "NEW_HOME":   {"buyer", "landlord", "renter", "seller"},
    "DESIGNER":   {"designer", "pm_decor", "craftsman", "buyer", "renter"},
    # 无岗位关联的泛题库（quiz.json, quiz_highorder.json, quiz_generated.json 等）
    "GENERIC":    {"buyer", "seller", "renter", "landlord", "enterprise", "elder", "family", "traveler", "investor", "designer", "pm_decor", "craftsman"},
}

# 推断某题库属于哪个岗位（用于角色匹配度检查）
def guess_roles_for_file(fname):
    name = fname.lower()
    if 'broker' in name:   return ROLE_CONSUMER_MAP['BROKER'], 'BROKER'
    if 'lease' in name and 'highorder' not in name: return ROLE_CONSUMER_MAP['LEASE'], 'LEASE'
    if 'highorder_lease' in name: return ROLE_CONSUMER_MAP['LEASE'], 'LEASE'
    if 'elder' in name:    return ROLE_CONSUMER_MAP['ELDER'], 'ELDER'
    if 'travel' in name:   return ROLE_CONSUMER_MAP['TRAVEL'], 'TRAVEL'
    if 'commercial' in name: return ROLE_CONSUMER_MAP['COMMERCIAL'], 'COMMERCIAL'
    if 'newhome' in name or 'new_home' in name: return ROLE_CONSUMER_MAP['NEW_HOME'], 'NEW_HOME'
    if 'decor' in name or 'designer' in name: return ROLE_CONSUMER_MAP['DESIGNER'], 'DESIGNER'
    if 'generated' in name or fname == 'quiz.json' or 'highorder.json' == os.path.basename(fname):
        return ROLE_CONSUMER_MAP['GENERIC'], 'GENERIC'
    return ROLE_CONSUMER_MAP['GENERIC'], 'GENERIC'


def audit_file(path):
    fname = os.path.basename(path)
    d = json.load(open(path))
    qs = d.get('questions', [])
    total = d.get('total_questions', len(qs))
    qcache = d.get('cache_info', {})

    expected_roles, guess_pos = guess_roles_for_file(fname)
    problems = []
    warnings = []

    # 1. 总量一致性
    if total != len(qs):
        problems.append(f'P1: total_questions={total} 但 questions 实际 {len(qs)} 条')

    # 2. 答案分布（理想均匀）
    correct_dist = Counter()
    ans_letter_dist = Counter()
    type_dist = Counter()
    diff_dist = Counter()
    no_explanation = 0
    short_explanation = 0
    no_roles = 0
    wrong_roles = []
    no_entry_domain = 0
    no_entry_type = 0
    option_counts = Counter()
    options_with_dup = 0
    correct_in_options_fails = []
    duplicate_questions = set()
    dup_count = 0
    judge_count = 0

    for i, q in enumerate(qs):
        # 类型归一
        qtype = q.get('type', '')
        type_dist[qtype] += 1

        correct = q.get('correct')
        correct_dist[correct] += 1
        if isinstance(correct, int) and q.get('options'):
            correct_in_options_fails.append((i, correct, len(q['options'])) if correct >= len(q['options']) else None)

        options = q.get('options', [])
        option_counts[len(options)] += 1
        if len(options) != len(set(options)):
            options_with_dup += 1
        if '判断' in qtype or correct in [True, False] or correct in [0, 1] and len(options) == 2:
            judge_count += 1

        explanation = q.get('explanation', '') or ''
        if not explanation.strip():
            no_explanation += 1
        elif len(explanation) < 40:
            short_explanation += 1

        roles = q.get('roles', [])
        if not roles:
            no_roles += 1
        else:
            extra = set(roles) - expected_roles
            if extra and guess_pos != 'GENERIC':
                wrong_roles.append((i, list(extra), roles))

        dom = q.get('entry_domain', '')
        if not dom:
            no_entry_domain += 1
        entype = q.get('entry_type', '')
        if not entype:
            no_entry_type += 1

        diff = q.get('difficulty')
        if diff is not None:
            diff_dist[diff] += 1

        # 重复题检测（stem 归一化）
        stem_key = re.sub(r'\s+', '', q.get('question', ''))
        if stem_key in duplicate_questions:
            dup_count += 1
        duplicate_questions.add(stem_key)

    # 过滤 None
    correct_in_options_fails = [x for x in correct_in_options_fails if x]

    # 答案分布熵（偏离均匀程度）
    if correct_dist:
        n = sum(correct_dist.values())
        ideal_p = 1.0 / len(correct_dist)
        chi2 = sum((v/n - ideal_p)**2 for v in correct_dist.values())
        if chi2 > 0.03:
            problems.append(f'P2: 答案分布严重不均 χ²={chi2:.4f}，实际分布 {dict(correct_dist)}')

    # roles 匹配度
    if guess_pos != 'GENERIC' and wrong_roles:
        sample = wrong_roles[:3]
        problems.append(f'P3: {guess_pos} 题库出现非法 roles，expected_subset_of={expected_roles}，样本={sample}')
    if no_roles > total * 0.2:
        problems.append(f'P4: {no_roles}/{total} 题无 roles 字段')

    if no_entry_domain > total * 0.3:
        problems.append(f'P5: {no_entry_domain}/{total} 题无 entry_domain')

    if dup_count > 0:
        problems.append(f'P6: {dup_count} 题疑似重复 question 文本')

    if options_with_dup > 0:
        problems.append(f'P7: {options_with_dup}/{total} 题 options 内部有重复选项')

    if correct_in_options_fails:
        problems.append(f'P8: {len(correct_in_options_fails)} 题 correct 索引超 options 长度')

    if no_explanation > 0:
        warnings.append(f'W1: {no_explanation}/{total} 题无 explanation')
    if short_explanation > total * 0.1:
        warnings.append(f'W2: {short_explanation}/{total} 题 explanation <40字')

    # 难度分布合理性
    if diff_dist and len(diff_dist) >= 2:
        vals = list(diff_dist.values())
        if min(vals) == 0:
            warnings.append(f'W3: 难度断层 {dict(diff_dist)}')

    return {
        'file': fname,
        'guess_position': guess_pos,
        'expected_roles': sorted(expected_roles),
        'total_q': total,
        'actual_q': len(qs),
        'entry_id': qcache.get('entry_id', ''),
        'cache': qcache,
        'type_dist': dict(type_dist.most_common()),
        'diff_dist': dict(diff_dist.most_common()) if diff_dist else {},
        'option_counts': dict(option_counts),
        'judge_count': judge_count,
        'correct_dist': dict(correct_dist.most_common()),
        'ans_chi2': round(chi2, 4) if correct_dist else None,
        'roles_dist': {k: v for k, v in Counter(r for q in qs for r in (q.get('roles') or [])).most_common()},
        'no_roles': no_roles,
        'no_entry_domain': no_entry_domain,
        'no_entry_type': no_entry_type,
        'no_explanation': no_explanation,
        'short_explanation': short_explanation,
        'dup_count': dup_count,
        'options_with_dup': options_with_dup,
        'wrong_roles_count': len(wrong_roles),
        'wrong_roles_sample': wrong_roles[:5],
        'correct_in_options_fails': len(correct_in_options_fails),
        'problems': problems,
        'warnings': warnings,
    }


def print_report(results):
    print('=' * 100)
    print(f'📊 题库深度审计报告 · 共 {len(results)} 个文件')
    print('=' * 100)

    total_all = sum(r['total_q'] for r in results)
    total_problems = sum(len(r['problems']) for r in results)
    total_warnings = sum(len(r['warnings']) for r in results)
    print(f'\n总计：{total_all:,} 题 · {total_problems} PROBLEMS · {total_warnings} WARNINGS\n')

    # 按 position 分组
    by_pos = defaultdict(list)
    for r in results:
        by_pos[r['guess_position']].append(r)

    for pos, rs in sorted(by_pos.items()):
        pos_total = sum(r['total_q'] for r in rs)
        pos_probs = sum(len(r['problems']) for r in rs)
        pos_warn = sum(len(r['warnings']) for r in rs)
        print(f'\n━━━ {pos} ({pos_total:,} 题) ━━━')
        for r in rs:
            flag = ''
            if r['problems']: flag += ' 🔴'
            elif r['warnings']: flag += ' 🟡'
            else: flag += ' 🟢'
            print(f"\n  [{r['file']}] total={r['total_q']:,}  type_dist={r['type_dist']}  correct_χ²={r['ans_chi2']}{flag}")
            print(f"    roles_dist={dict(list(r['roles_dist'].items())[:6])}")
            print(f"    no_roles={r['no_roles']}  no_entry_domain={r['no_entry_domain']}  no_exp={r['no_explanation']}  short_exp={r['short_explanation']}  dup={r['dup_count']}")
            print(f"    options_with_dup={r['options_with_dup']}  wrong_roles={r['wrong_roles_count']}  bad_correct={r['correct_in_options_fails']}")
            if r['diff_dist']:
                print(f"    diff_dist={r['diff_dist']}")
            if r['problems']:
                for p in r['problems']:
                    print(f"    🔴 {p}")
            if r['warnings']:
                for w in r['warnings']:
                    print(f"    🟡 {w}")

    # 汇总
    print('\n' + '=' * 100)
    print('🎯 汇总矩阵')
    print('=' * 100)
    print(f'{"文件":<35s} {"岗位":<12s} {"题数":>7s} {"role匹配":>10s} {"domain覆盖":>10s} {"exp完整":>10s} {"答案均匀":>10s} {"重复":>6s} {"结果":>8s}')
    print('-' * 110)
    for r in sorted(results, key=lambda x: x['total_q'], reverse=True):
        role_ok = '✓' if r['wrong_roles_count'] == 0 else f'✗{r["wrong_roles_count"]}'
        dom_pct = (r['total_q'] - r['no_entry_domain']) / max(r['total_q'], 1) * 100
        exp_pct = (r['total_q'] - r['no_explanation']) / max(r['total_q'], 1) * 100
        chi2 = r['ans_chi2']
        ans_ok = '均匀' if chi2 is None else ('好' if chi2 < 0.02 else ('一般' if chi2 < 0.05 else '⚠ 不均'))
        result = '🔴 FAIL' if r['problems'] else ('🟡 WARN' if r['warnings'] else '🟢 OK')
        print(f'{r["file"]:<35s} {r["guess_position"]:<12s} {r["total_q"]:>7,} {role_ok:>10s} {dom_pct:>9.1f}% {exp_pct:>9.1f}% {ans_ok:>10s} {r["dup_count"]:>6d} {result:>8s}')

    return [r for r in results if r['problems']], [r for r in results if not r['problems'] and r['warnings']]


if __name__ == '__main__':
    results = [audit_file(p) for p in QUIZ_FILES]
    fails, warns = print_report(results)
    print(f'\n最终：{len(fails)} 个文件有 PROBLEMS，{len(warns)} 个仅有 WARNINGS')
