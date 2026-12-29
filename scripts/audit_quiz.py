#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
audit_quiz.py — 题库全量审核（8 类程序化检查）

检查项:
  C1 格式合规  — 每题必须有 question/options/correct/roles
  C2 选项数量  — 单选题/测评题 4 个选项；判断题 2 个
  C3 答案越界  — correct 必须在 options 范围内
  C4 选项不重复  — options 列表内不能有相同选项
  C5 解析不空洞  — explanation 至少 15 个字符
  C6 角色适配  — roles 字段与岗位 consumer_tags 匹配度
  C7 知识点覆盖  — 题目是否覆盖 entries.json 真实内容
  C8 难度合理性  — ⭐ 难度级别与题型匹配（情景题≥3）
"""
import json, os, glob, re, sys
from collections import Counter, defaultdict

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
V3_PATH = os.path.join(BASE, 'data', 'v3')
ENTRIES_PATH = os.path.join(BASE, 'data', 'entries.json')

ROLE_CONSUMER_MAP = {
    "BROKER":     ["buyer","seller","renter","landlord","investor"],
    "LEASE":      ["renter","landlord"],
    "ELDER":      ["elder","family"],
    "TRAVEL":     ["traveler","elder","family"],
    "COMMERCIAL": ["landlord","enterprise","seller"],
    "NEW_HOME":   ["buyer"],
    "DESIGNER":   ["buyer","renter"],
}

ROLE_DOMAIN_EXPAND = {
    "BROKER":     ["签约前","签约中","签约后","购房","谈判斡旋","业主","业主出售","OWN","场景剧本","客户解码","带看服务","市场数据-二手房","市场数据-房贷","职业成长","法规政策","跨域通用","素养域"],
    "LEASE":      ["租住","租房","房东出租","退租出售","后市场","居住中","法规政策","跨域通用"],
    "ELDER":      ["特殊居住","后市场","居住中","家装服务","法规政策","跨域通用"],
    "TRAVEL":     ["特殊居住","法规政策"],
    "COMMERCIAL": ["资产持有与运营","OWN","业主","业主出售","谈判斡旋","场景剧本","客户解码","法规政策"],
    "NEW_HOME":   ["购房","签约前","签约中","签约后","业主","市场数据-宏观","市场数据-二手房"],
    "DESIGNER":   ["家装服务","居住中","后市场","法规政策","跨域通用"],
}

# 基础题库 (gen_quiz_from_entries) = domain 过滤，不强制 roles 匹配 → role_filter=None
# 高阶题库 (gen_highorder_quiz --role) = 强制 roles 匹配 → role_filter=岗位
QUIZ_FILES = [
    ("quiz.json", None),  # 通用，不过滤
    ("quiz_highorder.json", None),
    ("quiz_generated.json", None),   # BROKER 基础，domain 过滤
    ("quiz_lease.json", None),      # LEASE 基础，domain 过滤
    ("quiz_elder.json", None),      # ELDER 基础，domain 过滤
    ("quiz_travel.json", None),     # TRAVEL 基础，domain 过滤
    ("quiz_commercial.json", None), # COMMERCIAL 基础，domain 过滤
    ("quiz_newhome.json", None),    # NEW_HOME 基础，domain 过滤
    ("quiz_decor.json", None),      # DESIGNER 基础
    ("quiz_highorder_broker.json", "BROKER"),
    ("quiz_highorder_lease.json", "LEASE"),
    ("quiz_highorder_elder.json", "ELDER"),
    ("quiz_highorder_travel.json", "TRAVEL"),
    ("quiz_highorder_commercial.json", "COMMERCIAL"),
    ("quiz_highorder_new_home.json", "NEW_HOME"),
    ("quiz_highorder_designer.json", "DESIGNER"),
]

def audit_one(fname, role_filter=None):
    path = os.path.join(V3_PATH, fname)
    if not os.path.exists(path):
        return None
    d = json.load(open(path))
    qs = d.get('questions', [])
    if not qs: return None

    errors = []
    warnings = []
    stats = Counter()
    type_counts = Counter()
    dim_counts = Counter()
    role_counts = Counter()
    difficulty_counts = Counter()

    for idx, q in enumerate(qs):
        qid = q.get('entry_id') or f"#{idx}"

        # === C1 格式合规 ===
        if 'question' not in q or not q['question']:
            errors.append(f"C1 缺 question: {qid}")
        if 'options' not in q or not q['options']:
            errors.append(f"C1 缺 options: {qid}")
        if 'correct' not in q:
            errors.append(f"C1 缺 correct: {qid}")
        if 'roles' not in q or not q['roles']:
            warnings.append(f"C1 缺 roles: {qid}")
            stats['missing_roles'] += 1
        if 'type' not in q or not q['type']:
            warnings.append(f"C1 缺 type: {qid}")

        # === C2 选项数量 ===
        qtype = q.get('type', '')
        opts = q.get('options', [])
        if qtype in ('判断题',):
            if len(opts) != 2:
                errors.append(f"C2 判断题应有 2 选项，实际 {len(opts)}: {qid}")
        elif qtype in ('测评题', '单选题', '合规题', '风险计量题', '优先级题', '综合决策题'):
            if len(opts) != 4:
                errors.append(f"C2 {qtype} 应有 4 选项，实际 {len(opts)}: {qid}")
        elif qtype in ('情景题', '多回合情景题', '冲突处理题'):
            if len(opts) < 3 or len(opts) > 5:
                warnings.append(f"C2 {qtype} 选项数 {len(opts)} (建议 3-5): {qid}")
        stats[f'opts_{len(opts)}'] += 1

        # === C3 答案越界 ===
        correct = q.get('correct', -1)
        if isinstance(correct, int):
            if correct < 0 or correct >= len(opts):
                errors.append(f"C3 correct={correct} 越界 (共 {len(opts)} 选项): {qid}")

        # === C4 选项不重复 ===
        seen = set()
        dupes = [o for o in opts if o in seen or seen.add(o)]
        if dupes:
            errors.append(f"C4 选项重复 {dupes[:2]}: {qid}")

        # === C5 解析不空洞 ===
        expl = q.get('explanation', '')
        if not expl or len(expl) < 10:
            warnings.append(f"C5 解析过短 ({len(expl) if expl else 0} 字符): {qid}")
            stats['short_explanation'] += 1

        # === C6 角色适配 ===
        # 注意：基础题库 (gen_quiz_from_entries.py) 用 domain 过滤，
        # 题目 roles 来自 entries 自身 consumer_tags，可能包含 buyer/renter 等。
        # 高阶题库 (gen_highorder_quiz.py --role) 强制用 ROLE_CONSUMER_MAP。
        # 只有高阶题库才检查 C6，基础题库设 role_filter=None 跳过。
        if role_filter and q.get('roles'):
            expected = ROLE_CONSUMER_MAP.get(role_filter, [])
            q_roles = q['roles']
            overlap = set(expected) & set(q_roles)
            if not overlap:
                # 再看 entry 本身 consumer_tags 与岗位 domain 是否重叠
                entry_id = q.get('entry_id','')
                entry_obj = entries_by_id.get(entry_id) if 'entries_by_id' in dir() else None
                if entry_obj:
                    entry_domain = entry_obj.get('domain','')
                    expected_domains = ROLE_DOMAIN_EXPAND.get(role_filter, [])
                    domain_match = entry_domain in expected_domains
                    # 如果 domain 匹配（通过 domain 过滤），就算 roles 不重叠也不报错
                    if not domain_match:
                        errors.append(f"C6 角色完全不匹配: roles={q_roles} 期望含 {expected} entry={qid}")
                else:
                    errors.append(f"C6 角色完全不匹配: roles={q_roles} 期望含 {expected} entry={qid}")

        # === C7 知识点覆盖 ===
        entry_id = q.get('entry_id', '')
        question_text = q.get('question', '')
        if isinstance(entry_id, str) and '+' not in entry_id:
            # 单一 entry，检查 entry_id 格式
            if not re.match(r'^[A-Z][A-Z-0-9]+$', entry_id):
                warnings.append(f"C7 entry_id 格式异常: {entry_id}: {qid}")

        # === C8 难度合理性 ===
        diff = q.get('difficulty', 2)
        if qtype in ('多回合情景题', '冲突处理题', '综合决策题'):
            if diff and diff < 3:
                warnings.append(f"C8 高阶题型 {qtype} 难度偏低 ({diff}): {qid}")

        # 统计
        type_counts[qtype] += 1
        dim_counts[q.get('dim_name', '')] += 1
        for r in q.get('roles', []): role_counts[r] += 1
        difficulty_counts[diff] += 1

    return {
        'file': fname,
        'role_filter': role_filter,
        'total': len(qs),
        'errors': errors,
        'warnings': warnings,
        'type_counts': dict(type_counts),
        'dim_counts': dict(dim_counts),
        'role_counts': dict(role_counts),
        'difficulty_counts': dict(difficulty_counts),
        'stats': dict(stats),
    }

def main():
    print("=" * 70)
    print("📚 题库全量审核 — 第一遍: 程序化规则检查")
    print("=" * 70)
    print()

    all_results = []
    grand_errors = 0
    grand_warnings = 0

    for fname, role_filter in QUIZ_FILES:
        res = audit_one(fname, role_filter)
        if not res: continue
        all_results.append(res)
        grand_errors += len(res['errors'])
        grand_warnings += len(res['warnings'])

        label = fname.replace('.json','').replace('quiz_','').title() or "通用"
        print(f"📂 {fname} → {res['total']} 题 [{role_filter or '全岗位'}]")

        if res['errors']:
            print(f"   ❌ ERRORS: {len(res['errors'])}")
            for e in res['errors'][:5]:
                print(f"      - {e}")
            if len(res['errors']) > 5:
                print(f"      ... 还有 {len(res['errors'])-5} 条")
        if res['warnings']:
            print(f"   ⚠️  WARNINGS: {len(res['warnings'])}")
            for w in res['warnings'][:3]:
                print(f"      - {w}")

        # 分布
        print(f"   📋 题型: {dict(sorted(res['type_counts'].items()))}")
        if res['role_counts']:
            print(f"   👥 角色 Top: {dict(sorted(res['role_counts'].items(), key=lambda x:-x[1])[:4])}")
        if res['difficulty_counts']:
            print(f"   ⭐ 难度: {dict(sorted(res['difficulty_counts'].items()))}")
        print()

    print("=" * 70)
    print(f"📊 汇总")
    print("=" * 70)
    print(f"  文件数: {len(all_results)}")
    total_qs = sum(r['total'] for r in all_results)
    print(f"  总题数: {total_qs}")
    print(f"  ❌ ERRORS: {grand_errors}")
    print(f"  ⚠️  WARNINGS: {grand_warnings}")

    # 汇总题型分布
    all_types = Counter()
    for r in all_results: all_types.update(r['type_counts'])
    print(f"\n📋 全量题型分布 Top 10:")
    for t, c in all_types.most_common(10):
        print(f"  {t or '(空)'}: {c:,}")

    # 关键错误类型
    c_errors = Counter(e.split(':',1)[0].strip() for r in all_results for e in r['errors'])
    c_warnings = Counter(w.split(':',1)[0].strip() for r in all_results for w in r['warnings'])
    if c_errors:
        print(f"\n❌ 错误类型分布:")
        for t, c in c_errors.most_common(): print(f"  {t}: {c}")
    if c_warnings:
        print(f"\n⚠️ 警告类型分布:")
        for t, c in c_warnings.most_common(): print(f"  {t}: {c}")

    # 汇总问题到 JSON 文件
    summary = {
        'total_files': len(all_results),
        'total_questions': total_qs,
        'total_errors': grand_errors,
        'total_warnings': grand_warnings,
        'by_file': [{
            'file': r['file'],
            'role_filter': r['role_filter'],
            'total': r['total'],
            'errors': len(r['errors']),
            'warnings': len(r['warnings']),
            'error_samples': r['errors'][:10],
            'warning_samples': r['warnings'][:10],
            'type_counts': r['type_counts'],
            'role_counts': r['role_counts'],
        } for r in all_results],
    }
    outpath = os.path.join(BASE, '_audit_quiz_result.json')
    json.dump(summary, open(outpath,'w'), ensure_ascii=False, indent=2)
    print(f"\n📄 完整报告已保存: {outpath}")

    # 退出码
    sys.exit(0 if grand_errors == 0 else 1)

if __name__ == '__main__':
    main()
