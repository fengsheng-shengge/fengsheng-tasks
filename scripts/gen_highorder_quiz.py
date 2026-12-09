#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
gen_highorder_quiz.py — 高阶案例题专项生成器。

题型（全是高阶，不是基础选择题）：
  1. QUIZ 提取 — 直接用 entries.json 里已结构化的 QUIZ 类型条目
  2. 多回合情景题 — CASE entries + 客户追问/异议，需要专业判断回应
  3. 优先级排序题 — PROC/STD entries 的多个步骤，问"先做哪步"
  4. 综合决策题 — 跨 entry 组合，多问题叠加时的优先级判断
  5. 风险计量题 — LAW/RISK，判断"这个场景有几个合规风险点"

每个 entry 可能生成 2-5 道高阶题（取决于内容丰富度）。
"""
import json
import os
import sys
import random
import argparse
from collections import defaultdict, Counter
from datetime import date

random.seed(42)

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENTRIES_PATH = os.path.join(BASE, 'data', 'entries.json')
V3_PATH = os.path.join(BASE, 'data', 'v3')

ROLE_DOMAIN_EXPAND = {
    "BROKER":     ["签约前","签约中","签约后","购房","谈判斡旋","业主","业主出售","OWN","场景剧本","客户解码","带看服务","市场数据-二手房","市场数据-房贷"],
    "LEASE":      ["租住","租房","房东出租","退租出售","后市场"],
    "NEW_HOME":   ["购房","签约前","签约中","签约后"],
    "DESIGNER":   ["家装服务","居住中","后市场"],
    "ELDER":      ["特殊居住","后市场","居住中"],
    "TRAVEL":     ["特殊居住"],
    "COMMERCIAL": ["资产持有与运营","OWN","业主","业主出售","谈判斡旋","场景剧本","客户解码"],
}
ROLE_CONSUMER_MAP = {
    "BROKER":     ["buyer","seller"],
    "LEASE":      ["renter","landlord"],
    "NEW_HOME":   ["buyer"],
    "DESIGNER":   ["buyer","renter"],
    "ELDER":      ["elder","family"],
    "TRAVEL":     ["traveler","elder","family"],
    "COMMERCIAL": ["landlord","enterprise"],
}
def _roles(entry, role_filter=None):
    """从 consumer_tags 生成 roles，若指定 role_filter 则强制匹配"""
    # 如果指定了岗位，强制用该岗位的消费者标签
    if role_filter:
        return ROLE_CONSUMER_MAP.get(role_filter, ["buyer", "seller"])
    tags = entry.get('consumer_tags', [])
    if isinstance(tags, dict):
        flat = []
        for v in tags.values():
            flat.extend(v if isinstance(v, list) else [v])
        tags = flat
    CONSUMER_TO_ROLE = {"buyer":"buyer","seller":"seller","renter":"renter","landlord":"landlord","elder":"elder","family":"family","traveler":"traveler","enterprise":"enterprise"}
    roles = [CONSUMER_TO_ROLE.get(t) for t in tags if CONSUMER_TO_ROLE.get(t)]
    return roles if roles else ["buyer","seller"]
def _qualify(entry, role_filter=None):
    """判断 entry 是否适配某岗位"""
    if not role_filter: return True
    domain = entry.get('domain', '')
    if domain in ROLE_DOMAIN_EXPAND.get(role_filter, []): return True
    roles = _roles(entry)
    if set(roles) & set(ROLE_CONSUMER_MAP.get(role_filter, [])): return True
    return False
# ============================================================
# 题型 1: QUIZ 提取 — entries 已经是完整题
# ============================================================
def extract_quiz_entries(entries, role_filter=None):
    """直接用 entryType==QUIZ 的条目"""
    results = []
    for e in entries:
        if e['entryType'] != 'QUIZ': continue
        if not _qualify(e, role_filter): continue
        q = {
            "entry_id": e['id'],
            "entry_domain": e.get('domain',''),
            "entry_type": 'QUIZ',
            "id": len(results) + 1,
            "type": "测评题",
            "dim_id": 5,
            "dim_code": "QUIZ-MEASURE",
            "dim_name": "能力测评",
            "question": e.get('question', e.get('consumerQ', e['name'])),
            "options": e.get('options', []),
            "correct": _answer_to_idx(e.get('answer', 'A'), e.get('options', [])),
            "explanation": e.get('explain', e.get('detail', '')),
            "standard_ref": e['id'],
            "roles": _roles(e, role_filter),
            "difficulty": e.get('difficulty', 2),
        }
        results.append(q)
    return results
def _answer_to_idx(answer, options):
    if not options: return 0
    if isinstance(answer, int): return answer
    if isinstance(answer, str) and answer.isalpha():
        idx = ord(answer.upper()) - ord('A')
        return min(idx, len(options)-1)
    return 0
# ============================================================
# 题型 2: 多回合情景题 — CASE entries + 客户追问
# ============================================================
def gen_multi_turn_scenario(entries, role_filter=None):
    """基于 CASE entries 的 cp 对话，设计进阶场景"""
    results = []
    for e in entries:
        if e['entryType'] != 'CASE': continue
        if not _qualify(e, role_filter): continue
        cp = e.get('cp', [])
        if not cp or len(cp) < 2: continue
        consumer_q = e.get('consumerQ', '')
        detail = e.get('detail', '')
        correct_resp = cp[1] if len(cp) > 1 else cp[0]
        # --- 变体 A: 客户追问型 ---
        variants_a = [
            f"客户一开始问：「{consumer_q[:50]}」你专业回应后，客户又追问：「那我要是不按你说的做会怎样？」此时你最恰当的回应是？",
            f"客户问：「{consumer_q[:50]}」你给出专业建议后，客户面露难色说「这样会不会太麻烦/太贵？」你怎么处理？",
            f"客户咨询：「{consumer_q[:50]}」你回答后，客户说「可是我之前听别人说不是这样的，到底哪个对？」你该怎么回应？",
        ]
        distractors_a = [
            "客户自己决定就好，我只是给建议",
            "这个问题我不太确定，我帮您查一下资料",
            "我理解您的顾虑，但规范就是规范，建议您按专业要求来",
            "其实怎么处理都可以，您自己看着办",
        ]
        for i, variant in enumerate(variants_a[:2]):  # 每 CASE 生成 2 道
            options = [correct_resp[:80]] + distractors_a[:3]
            random.shuffle(options)
            correct_idx = options.index(correct_resp[:80])
            q = {
                "entry_id": e['id'],
                "entry_domain": e.get('domain',''),
                "entry_type": 'CASE',
                "id": len(results) + 1,
                "type": "多回合情景题",
                "dim_id": 3,
                "dim_code": "CASE-ADV",
                "dim_name": "进阶情景应对",
                "question": variant,
                "options": options,
                "correct": correct_idx,
                "explanation": f"正确做法：{correct_resp[:100]}。要点：{detail[:120]}",
                "standard_ref": e['id'],
                "roles": _roles(e, role_filter),
                "difficulty": 3,
            }
            results.append(q)
        # --- 变体 B: 矛盾冲突型 ---
        if len(cp) >= 2:
            b_question = f"案例：{e['name']}。客户坚持自己的想法，但专业上有风险。你应该先做什么？"
            b_options = [
                f"先共情客户，再用事实数据引导：{correct_resp[:60]}",
                "直接指出客户的想法是错的，用专业权威压服",
                "客户想怎么样就怎么样，我只负责记录",
                "马上推荐其他同事处理，避免冲突",
            ]
            q = {
                "entry_id": e['id'],
                "entry_domain": e.get('domain',''),
                "entry_type": 'CASE',
                "id": len(results) + 1,
                "type": "冲突处理题",
                "dim_id": 3,
                "dim_code": "CASE-CONFLICT",
                "dim_name": "冲突化解",
                "question": b_question,
                "options": b_options,
                "correct": 0,
                "explanation": f"先共情（「我理解您的想法」）建立信任，再用事实和数据引导，避免直接对抗。参考案例：{e['name']}",
                "standard_ref": e['id'],
                "roles": _roles(e, role_filter),
                "difficulty": 4,
            }
            results.append(q)
    return results
# ============================================================
# 题型 3: 优先级排序题 — PROC/STD 的多步骤判断
# ============================================================
def gen_priority_question(entries, role_filter=None):
    """给定一个业务场景下的多个步骤/选项，问应该先做哪个"""
    results = []
    for e in entries:
        if e['entryType'] not in ('PROC', 'STD', 'SOP'): continue
        if not _qualify(e, role_filter): continue
        detail = e.get('detail', '')
        if len(detail) < 60: continue
        name = e['name']
        # 从 detail 里提取步骤（如果有数字编号）
        steps = []
        for line in detail.replace('\r','').split('\n'):
            line = line.strip()
            if not line: continue
            # 匹配 "1. xxx" 或 "① xxx" 或 "第一步：xxx"
            import re
            m = re.match(r'^[\d①②③④⑤⑥⑦⑧⑨十一二三]+[.、．)）:：]\s*(.+)', line)
            if m:
                steps.append(m.group(1)[:50])
        if len(steps) < 4: continue  # 至少要有 4 个步骤才能出优先级题
        # 取前 4 个步骤，打乱问"第一个应该是"
        chosen = steps[:4]
        random.shuffle(chosen)
        # 找正确的第一步（假设原列表是有序的）
        correct_first = steps[0]
        # 如果打乱后 correct_first 在里面
        if correct_first not in chosen:
            chosen[0] = correct_first
            random.shuffle(chosen)
        q = {
            "entry_id": e['id'],
            "entry_domain": e.get('domain',''),
            "entry_type": e['entryType'],
            "id": len(results) + 1,
            "type": "优先级题",
            "dim_id": 6,
            "dim_code": "STD-PRIORITY",
            "dim_name": "流程优先级",
            "question": f"关于「{name}」，以下步骤中最先应该做的是？",
            "options": chosen,
            "correct": chosen.index(correct_first) if correct_first in chosen else 0,
            "explanation": f"「{name}」的标准流程第一步是：{correct_first}。完整流程：{steps[:4]}",
            "standard_ref": e['id'],
            "roles": _roles(e, role_filter),
            "difficulty": 3,
        }
        results.append(q)
    return results
# ============================================================
# 题型 4: 多风险判断题 — LAW/RISK 的风险点数量判断
# ============================================================
SEVERITY_TO_SCORE = {'soft': 0, 'low': 0, 'medium': 1, 'hard': 2}
SCORE_TO_OPTION = [0, 1, 2, 3]  # score 0→idx 0, score 1→idx 1, score 2-3→idx 2, score 4→idx 3
def _calc_risk_option_idx(sev1, sev2):
    """根据两个 entry 的 severity 动态计算正确选项索引"""
    s1 = SEVERITY_TO_SCORE.get(sev1, 1)
    s2 = SEVERITY_TO_SCORE.get(sev2, 1)
    total = s1 + s2
    if total <= 0: return 0   # soft+soft → 1 个
    if total == 1: return 1   # soft+medium → 2-3 个
    if total <= 3: return 2   # soft+hard, medium+medium, medium+hard → 4-6 个
    return 3                  # hard+hard → 7 个以上

def gen_risk_count_question(entries, role_filter=None):
    """给定一个法律/风险场景，问有几个合规风险点（正确答案根据 severity 动态计算）"""
    results = []
    risk_entries = [e for e in entries if e['entryType'] in ('LAW','RISK','POL')]
    if len(risk_entries) < 2: return results
    for i, e in enumerate(risk_entries):
        if i >= len(entries): break
        if not _qualify(e, role_filter): continue
        # 选同 domain 的 2-3 条 LAW/RISK 组合
        domain = e.get('domain', '')
        same_domain = [x for x in risk_entries if x['id'] != e['id'] and x.get('domain') == domain]
        if not same_domain: continue
        partner = same_domain[i % len(same_domain)]  # 轮换 partner 避免总是用第一个
        e1, e2 = e, partner
        sev1 = e1.get('severity', 'medium')
        sev2 = e2.get('severity', 'medium')
        correct_idx = _calc_risk_option_idx(sev1, sev2)
        options = ["1 个", "2-3 个", "4-6 个", "7 个以上"]
        combined_name = f"{e1['name']} 与 {e2['name']}"
        q = {
            "entry_id": f"{e1['id']}+{e2['id']}",
            "entry_domain": domain,
            "entry_type": 'LAW',
            "id": len(results) + 1,
            "type": "风险计量题",
            "dim_id": 7,
            "dim_code": "RISK-COUNT",
            "dim_name": "多风险判断",
            "question": f"在处理「{combined_name}」这类问题时，通常需要关注几个独立的合规/风险点？（基于实际案例经验）",
            "options": options,
            "correct": correct_idx,
            "explanation": f"「{e1['name']}」属 {sev1} 级风险，「{e2['name']}」属 {sev2} 级风险。"
                         f"两个 {'hard+hard' if sev1=='hard' and sev2=='hard' else sev1+'+'+sev2} 组合通常有 "
                         f"{options[correct_idx].replace('个','')} 个需要核查的独立要点。",
            "standard_ref": f"{e1['id']},{e2['id']}",
            "roles": list(set(_roles(e1, role_filter) + _roles(e2, role_filter))),
            "difficulty": 4 if correct_idx >= 2 else 3,
        }
        results.append(q)
        if len(results) >= 300: break  # 限制数量
    return results
# ============================================================
# 题型 5: 综合决策题 — 客户同时面临多问题时的优先级
# ============================================================
def gen_composite_decision(entries, role_filter=None):
    """客户同时有多个问题时，应该先处理哪个"""
    results = []
    # 按 domain 分组
    by_domain = defaultdict(list)
    for e in entries:
        if e['entryType'] not in ('CASE','LAW','RISK','POL'): continue
        if not _qualify(e, role_filter): continue
        by_domain[e.get('domain','')].append(e)
    for domain, ents in by_domain.items():
        if len(ents) < 4: continue  # 至少要有 4 条才能凑够 4 个选项
        random.shuffle(ents)
        chosen = ents[:4]
        severity_order = {'hard': 0, 'medium': 1, 'easy': 2, 'low': 3}
        chosen.sort(key=lambda x: severity_order.get(x.get('severity','medium'), 1))
        correct = chosen[0]
        shuffled_options = [c['name'][:30] for c in chosen]
        random.shuffle(shuffled_options)
        q = {
            "entry_id": "+".join(c['id'] for c in chosen),
            "entry_domain": domain,
            "entry_type": 'COMPOSITE',
            "id": len(results) + 1,
            "type": "综合决策题",
            "dim_id": 8,
            "dim_code": "COMPOSITE-DECISION",
            "dim_name": "综合优先级判断",
            "question": f"在「{domain}」场景中，客户同时面临以下几个问题，你认为最先应该处理哪个？",
            "options": shuffled_options,
            "correct": shuffled_options.index(correct['name'][:30]) if correct['name'][:30] in shuffled_options else 0,
            "explanation": f"「{correct['name']}」属于{correct.get('severity','medium')}级风险/事项，优先级最高。处理完高风险后再处理其他事项能最大程度保护客户权益。",
            "standard_ref": correct['id'],
            "roles": list(set(r for c in chosen for r in _roles(c, role_filter))),
            "difficulty": 5,
        }
        results.append(q)
    return results
# ============================================================
# 主程序
# ============================================================
def main():
    parser = argparse.ArgumentParser(description='高阶案例题专项生成')
    parser.add_argument('--role', help='只生成某岗位 (BROKER/LEASE/ELDER/TRAVEL/COMMERCIAL/NEW_HOME/DESIGNER)')
    parser.add_argument('--apply', action='store_true', help='写入文件')
    args = parser.parse_args()
    entries = json.load(open(ENTRIES_PATH))
    print(f"📥 entries.json: {len(entries)} 条")
    if args.role: print(f"🎯 岗位过滤: {args.role}")
    # 五种高阶题
    print(f"\n🔧 题型生成中...")
    all_q = []
    q_quiz = extract_quiz_entries(entries, args.role)
    print(f"  📝 QUIZ 提取: {len(q_quiz)} 道")
    q_scenario = gen_multi_turn_scenario(entries, args.role)
    print(f"  🎭 多回合情景: {len(q_scenario)} 道")
    q_priority = gen_priority_question(entries, args.role)
    print(f"  🔢 优先级排序: {len(q_priority)} 道")
    q_risk = gen_risk_count_question(entries, args.role)
    print(f"  ⚖️ 风险计量: {len(q_risk)} 道")
    q_composite = gen_composite_decision(entries, args.role)
    print(f"  🧩 综合决策: {len(q_composite)} 道")
    all_q = q_quiz + q_scenario + q_priority + q_risk + q_composite
    print(f"\n📊 高阶案例题合计: {len(all_q)} 道")
    # 题型分布
    type_counts = Counter(q['type'] for q in all_q)
    dim_counts = Counter(q['dim_name'] for q in all_q)
    diff_counts = Counter(q.get('difficulty', 2) for q in all_q)
    print(f"\n📋 题型分布:")
    for t, c in type_counts.most_common(): print(f"  {t}: {c}")
    print(f"\n📋 维度分布:")
    for d, c in dim_counts.most_common(): print(f"  {d}: {c}")
    print(f"\n📋 难度分布:")
    for d in sorted(diff_counts.keys()):
        stars = '⭐' * d
        print(f"  {stars}: {diff_counts[d]}")
    # 角色分布
    role_counts = Counter()
    for q in all_q:
        for r in q['roles']: role_counts[r] += 1
    print(f"\n📋 角色分布:")
    for r, c in role_counts.most_common(): print(f"  {r}: {c}")
    if not args.apply:
        print(f"\n⚠️  DRY-RUN，未写入。加 --apply。")
        return
    today = str(date.today())
    output = {
        "version": 1,
        "updated_at": today,
        "source": "auto-generated high-order case questions",
        "passing_score": 60,
        "total_questions": len(all_q),
        "question_types": dict(type_counts),
        "questions": all_q,
    }
    fname = "quiz_highorder.json"
    if args.role:
        fname = f"quiz_highorder_{args.role.lower()}.json"
    outpath = os.path.join(V3_PATH, fname)
    json.dump(output, open(outpath, 'w'), ensure_ascii=False, indent=2)
    print(f"\n💾 写入: {outpath}")
    print(f"✅ 高阶案例题生成完成！")
if __name__ == '__main__':
    main()
