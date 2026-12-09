#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
gen_quiz_from_entries.py — 从 entries.json 自动生成题库。

策略：
  1. 遍历 entries.json 每个 entry
  2. 根据 entryType + domain + consumer_tags 生成多题型
  3. roles 从 consumer_tags 映射
  4. 覆盖所有 domain + 所有 entryType + 所有岗位

生成的题目类型：
  - KNOWLEDGE/INFO/DATA → 判断题（某说法正确与否）
  - LAW/POL/RISK → 合规题（哪项符合法规）
  - CASE → 情景题（给案例选最佳做法）
  - ABIL → 能力题（如何做某操作）
  - STD → 标准题（流程顺序）

输出：
  data/v3/quiz_generated.json   — 生成的主题库（按 domain 分块）
  data/v3/quiz_lease.json       — LEASE 租赁管家专用
  data/v3/quiz_elder.json       — ELDER 适老顾问专用
  data/v3/quiz_travel.json      — TRAVEL 旅居顾问专用
  data/v3/quiz_commercial.json  — COMMERCIAL 商业地产专用
  data/v3/quiz_newhome.json     — NEW_HOME 新房置业专用

用法:
  python3 scripts/gen_quiz_from_entries.py              # 全量生成
  python3 scripts/gen_quiz_from_entries.py --domain 租住  # 只生成某域
  python3 scripts/gen_quiz_from_entries.py --role ELDER   # 只生成某岗位适配的
  python3 scripts/gen_quiz_from_entries.py --apply        # 写入（默认 dry-run）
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

# ============================================================
# 角色 → consumer_tags 映射（和 ROLE_CONSUMER_CONFIG 对齐）
# ============================================================
ROLE_CONSUMER_MAP = {
    "BROKER":     ["buyer", "seller"],
    "LEASE":      ["renter", "landlord"],
    "NEW_HOME":   ["buyer"],
    "DESIGNER":   ["buyer", "renter"],
    "ELDER":      ["elder", "family"],
    "TRAVEL":     ["traveler", "elder", "family"],
    "COMMERCIAL": ["landlord", "enterprise"],
}

# ============================================================
# consumer_tag → roles（题库 roles 字段用）
# ============================================================
CONSUMER_TO_ROLE = {
    "buyer": "buyer", "seller": "seller", "renter": "renter",
    "landlord": "landlord", "elder": "elder", "family": "family",
    "traveler": "traveler", "enterprise": "enterprise",
}

# ============================================================
# entryType → 题型 + 难度
# ============================================================
ENTRYTYPE_CONFIG = {
    "KNOWLEDGE": {"type": "判断题", "dim_code": "KNOW-NL", "dim_name": "知识识记"},
    "INFO":      {"type": "判断题", "dim_code": "KNOW-NL", "dim_name": "知识识记"},
    "DATA":      {"type": "判断题", "dim_code": "KNOW-NL", "dim_name": "知识识记"},
    "POL":       {"type": "合规题", "dim_code": "LAW-CMP", "dim_name": "合规判断"},
    "LAW":       {"type": "合规题", "dim_code": "LAW-CMP", "dim_name": "合规判断"},
    "RISK":      {"type": "风险题", "dim_code": "LAW-RSK", "dim_name": "风险识别"},
    "CASE":      {"type": "情景题", "dim_code": "CASE-SCN", "dim_name": "情景应对"},
    "ABIL":      {"type": "操作题", "dim_code": "ABIL-OPR", "dim_name": "实操能力"},
    "STD":       {"type": "流程题", "dim_code": "STD-PRO", "dim_name": "标准流程"},
}

# ============================================================
# 出题模板 — 每种 entryType 的生成逻辑
# ============================================================

def _roles_from_entry(entry):
    """从 consumer_tags 生成 roles 列表"""
    tags = entry.get('consumer_tags', [])
    if isinstance(tags, dict):
        # 老格式 dict tags，展开
        flat = []
        for v in tags.values():
            if isinstance(v, list): flat.extend(v)
            elif isinstance(v, str): flat.append(v)
        tags = flat
    roles = []
    for t in tags:
        r = CONSUMER_TO_ROLE.get(t)
        if r and r not in roles: roles.append(r)
    return roles if roles else ["buyer", "seller"]  # 兜底

def gen_truefalse(entry, cfg):
    """生成判断题（陈述式，有对有错）"""
    name = entry.get('name', '')
    detail = entry.get('detail', name)
    et = entry.get('entryType', 'KNOWLEDGE')
    roles = _roles_from_entry(entry)
    ref = entry.get('id', 'UNK')

    qid_base = hash(ref + '-TF') % 100000

    # 题面：从 detail 抽取一句陈述
    sentences = [s.strip() for s in detail.replace('。', '。\n').split('\n') if s.strip() and len(s.strip()) > 10]
    if not sentences:
        return None

    sentence = sentences[0] if sentences else detail
    question = f"关于「{name}」，以下说法是否正确？"

    # 正确陈述
    correct_stmt = sentence[:80]
    # 构造一个干扰陈述（添加/修改关键词）
    wrong_stmt = _make_wrong_statement(correct_stmt)

    questions = []
    # 正确题
    questions.append({
        "id": qid_base,
        "dim_id": 1,
        "dim_code": cfg["dim_code"],
        "dim_name": cfg["dim_name"],
        "type": "判断题",
        "question": f"{question}\n\n「{correct_stmt}」",
        "options": ["正确", "错误"],
        "correct": 0,
        "explanation": f"根据「{name}」的知识要点：{correct_stmt}",
        "standard_ref": ref,
        "roles": roles,
    })
    # 错误题（干扰）
    questions.append({
        "id": qid_base + 1,
        "dim_id": 1,
        "dim_code": cfg["dim_code"],
        "dim_name": cfg["dim_name"],
        "type": "判断题",
        "question": f"{question}\n\n「{wrong_stmt}」",
        "options": ["正确", "错误"],
        "correct": 1,
        "explanation": f"正确说法是：{correct_stmt}。注意区分「{wrong_stmt}」的错误之处。",
        "standard_ref": ref,
        "roles": roles,
    })
    return questions

def gen_choice4(entry, cfg):
    """生成四选一选择题"""
    name = entry.get('name', '')
    detail = entry.get('detail', name)
    et = entry.get('entryType', 'KNOWLEDGE')
    roles = _roles_from_entry(entry)
    ref = entry.get('id', 'UNK')

    qid_base = hash(ref + '-C4') % 100000

    # 用 consumerQ 做题面（如果有）
    cq = entry.get('consumerQ', '')
    if cq and '—' in cq:
        question = cq.split('—')[0].strip()
    elif cq:
        question = cq
    else:
        question = f"关于「{name}」，以下哪个说法最准确？"

    # 正确答案从 detail 取
    correct_answer = detail[:60]
    # 三个干扰项
    distractors = _make_distractors(correct_answer, name, et)
    options = [correct_answer] + distractors[:3]
    random.shuffle(options)
    correct_idx = options.index(correct_answer)

    return [{
        "id": qid_base,
        "dim_id": 2,
        "dim_code": cfg["dim_code"],
        "dim_name": cfg["dim_name"],
        "type": "单选题",
        "question": question,
        "options": options,
        "correct": correct_idx,
        "explanation": f"依据「{name}」：{correct_answer}",
        "standard_ref": ref,
        "roles": roles,
    }]

def gen_scenario(entry, cfg):
    """生成情景题（CASE 类型）"""
    name = entry.get('name', '')
    detail = entry.get('detail', name)
    roles = _roles_from_entry(entry)
    ref = entry.get('id', 'UNK')
    cp = entry.get('cp', [])

    if not cp or len(cp) < 2:
        return None  # 情景题需要对话素材

    qid_base = hash(ref + '-SC') % 100000

    # 用 cp 对话构造情景
    scenario = f"某客户咨询「{name}」相关问题，客户问：「{cp[0][:50]}」。"
    correct_resp = cp[1] if len(cp) > 1 else cp[0]
    distractors = [
        "这个我不太清楚，您问下别人吧",
        "按规定就是这样的，您看着办",
        "我帮您查一下，稍后回复您",
    ]
    options = [correct_resp[:60]] + distractors
    random.shuffle(options)
    correct_idx = options.index(correct_resp[:60])

    return [{
        "id": qid_base,
        "dim_id": 3,
        "dim_code": cfg["dim_code"],
        "dim_name": cfg["dim_name"],
        "type": "情景题",
        "question": scenario + "\n\n此时你最恰当的回应是？",
        "options": options,
        "correct": correct_idx,
        "explanation": f"【客户问题】{entry.get('consumerQ', entry['name'])[:60]}\n【正确回应】{correct_resp}\n【依据】{entry.get('detail', '')[:150]}",
        "standard_ref": ref,
        "roles": roles,
    }]

def gen_risk(entry, cfg):
    """生成风险题（LAW/POL/RISK 类型）"""
    name = entry.get('name', '')
    detail = entry.get('detail', name)
    roles = _roles_from_entry(entry)
    ref = entry.get('id', 'UNK')
    severity = entry.get('severity', 'hard')

    qid_base = hash(ref + '-RK') % 100000

    statement = detail[:80]
    if severity == 'hard':
        question = f"以下关于「{name}」的说法，哪项合规风险最高？"
        wrong = f"忽略「{name}」的合规要求"
    else:
        question = f"处理「{name}」问题时，最需要注意什么？"
        wrong = f"完全不处理，等客户自己放弃"

    options = [statement]
    for d in [wrong, f"只处理表面不处理根源", f"处理前不做客户沟通"]:
        options.append(d)
    random.shuffle(options)
    correct_idx = options.index(statement)

    return [{
        "id": qid_base,
        "dim_id": 4,
        "dim_code": cfg["dim_code"],
        "dim_name": cfg["dim_name"],
        "type": "合规题",
        "question": question,
        "options": options,
        "correct": correct_idx,
        "explanation": f"「{name}」属于{severity}级合规事项，正确做法：{statement}",
        "standard_ref": ref,
        "roles": roles,
    }]

def _make_wrong_statement(correct):
    """从正确陈述生成一个错误版本"""
    # 简单策略：添加否定词或修改关键词
    negatives = [
        ("必须", "不需要"), ("应该", "不应该"), ("需要", "不需要"),
        ("可以", "不可以"), ("能够", "不能够"), ("要", "不要"),
    ]
    for pos, neg in negatives:
        if pos in correct:
            return correct.replace(pos, neg, 1)
    # 如果没有关键词可否定，添加一个干扰性说法
    return correct + "，且可以忽略所有相关规定"

def _make_distractors(correct, name, et):
    """生成干扰项"""
    templates = [
        f"不需要关注「{name}」的任何规定",
        f"按自己的经验随意处理「{name}」即可",
        f"「{name}」不需要任何特殊处理，和普通事项一样",
        f"把所有客户的「{name}」问题都归为同一类处理",
        f"在未了解具体情况时就给出确定的「{name}」建议",
    ]
    random.shuffle(templates)
    return templates[:3]

# ============================================================
# 主生成逻辑
# ============================================================
def entry_to_questions(entry):
    """把单个 entry 转换成 1-N 道题目"""
    et = entry.get('entryType', 'KNOWLEDGE')
    cfg = ENTRYTYPE_CONFIG.get(et, ENTRYTYPE_CONFIG['KNOWLEDGE'])
    questions = []

    if et in ('KNOWLEDGE', 'INFO', 'DATA'):
        q = gen_choice4(entry, cfg)
        if q: questions.extend(q)
        q2 = gen_truefalse(entry, cfg)
        if q2: questions.extend(q2)
    elif et in ('LAW', 'POL', 'RISK'):
        q = gen_risk(entry, cfg)
        if q: questions.extend(q)
        q2 = gen_truefalse(entry, cfg)
        if q2: questions.extend(q2)
    elif et == 'CASE':
        q = gen_scenario(entry, cfg)
        if q: questions.extend(q)
    elif et in ('ABIL', 'STD'):
        q = gen_choice4(entry, cfg)
        if q: questions.extend(q)
        q2 = gen_truefalse(entry, cfg)
        if q2: questions.extend(q2)

    # 给每个题加上 entry_meta 方便溯源
    for q in questions:
        q['entry_id'] = entry.get('id')
        q['entry_domain'] = entry.get('domain', '')
        q['entry_type'] = et

    return questions


# ============================================================
# 岗位 → domain 扩展映射（很多条目没有正确打 consumer_tags，但 domain 很明确）
# ============================================================
ROLE_DOMAIN_EXPAND = {
    "BROKER":     ["签约前","签约中","签约后","购房","谈判斡旋","业主","业主出售","OWN","场景剧本","客户解码","带看服务","市场数据-二手房","市场数据-房贷"],
    "LEASE":      ["租住","租房","房东出租","退租出售","后市场"],
    "NEW_HOME":   ["购房","签约前","签约中","签约后"],
    "DESIGNER":   ["家装服务","居住中","后市场"],
    "ELDER":      ["特殊居住","后市场","居住中"],
    "TRAVEL":     ["特殊居住"],
    "COMMERCIAL": ["资产持有与运营","OWN","业主","业主出售","谈判斡旋","场景剧本","客户解码"],
}

def main():
    parser = argparse.ArgumentParser(description='从 entries.json 自动生成题库')
    parser.add_argument('--role', help='只生成某岗位适配的题 (BROKER/LEASE/ELDER/TRAVEL/COMMERCIAL/NEW_HOME/DESIGNER)')
    parser.add_argument('--domain', help='只生成某 domain 的题')
    parser.add_argument('--apply', action='store_true', help='写入文件 (默认 dry-run)')
    parser.add_argument('--min-per-role', type=int, default=50, help='每岗位最少题数')
    args = parser.parse_args()

    entries = json.load(open(ENTRIES_PATH))
    print(f"📥 加载 entries.json: {len(entries)} 条")

    # 过滤
    filtered = entries
    if args.role:
        role_domains = set(ROLE_DOMAIN_EXPAND.get(args.role, []))
        target_tags = set(ROLE_CONSUMER_MAP.get(args.role, []))
        # 同时匹配 consumer_tags 或 domain
        filtered = [e for e in entries if
                    (set(e.get('consumer_tags',[]) if isinstance(e.get('consumer_tags'), list)
                        else [v for vs in (e.get('consumer_tags',{}) or {}).values() for v in (vs if isinstance(vs,list) else [vs])]) & target_tags)
                    or e.get('domain') in role_domains]
        print(f"🎯 按 role={args.role} 过滤 (domain 扩展): {len(filtered)} 条")
    if args.domain:
        filtered = [e for e in filtered if e.get('domain') == args.domain]
        print(f"🎯 按 domain={args.domain} 过滤: {len(filtered)} 条")

    # 生成
    all_questions = []
    for e in filtered:
        qs = entry_to_questions(e)
        all_questions.extend(qs)
    print(f"📝 生成题目: {len(all_questions)} 道")

    if not all_questions:
        print("❌ 没生成题目！检查过滤条件。")
        sys.exit(1)

    # 统计
    dim_counts = Counter(q['dim_name'] for q in all_questions)
    role_counts = Counter()
    for q in all_questions:
        for r in q['roles']: role_counts[r] += 1
    domain_counts = Counter(q['entry_domain'] for q in all_questions)

    print(f"\n📊 维度分布 ({len(dim_counts)} 种):")
    for d, c in dim_counts.most_common(): print(f"  {d}: {c}")

    print(f"\n📊 角色分布 ({len(role_counts)} 种):")
    for r, c in role_counts.most_common(): print(f"  {r}: {c}")

    print(f"\n📊 Domain 分布 ({len(domain_counts)} 种，前 10):")
    for d, c in domain_counts.most_common(10): print(f"  {d}: {c}")

    # 按角色分文件（7 个岗位）
    role_questions = defaultdict(list)
    for q in all_questions:
        role_questions['ALL'].append(q)  # 全量
        for r in q['roles']:
            role_questions[r].append(q)  # 按角色

    # 输出计划
    today = str(date.today())
    outputs = []

    outputs.append({
        "file": os.path.join(V3_PATH, "quiz_generated.json"),
        "data": {
            "version": 1,
            "updated_at": today,
            "source": "auto-generated from entries.json",
            "passing_score": 60,
            "total_questions": len(all_questions),
            "questions": all_questions,
        },
        "label": "全量题库",
    })

    # 按岗位分别输出（同时匹配 roles 和 domain）
    role_files = {
        "LEASE":      ("quiz_lease.json",      ["renter", "landlord"],    ["租住","租房","房东出租","退租出售","后市场"]),
        "ELDER":      ("quiz_elder.json",      ["elder", "family"],       ["特殊居住","居住中","后市场"]),
        "TRAVEL":     ("quiz_travel.json",     ["traveler"],              ["特殊居住"]),
        "COMMERCIAL": ("quiz_commercial.json", ["landlord", "enterprise"],["资产持有与运营","OWN","业主出售"]),
        "NEW_HOME":   ("quiz_newhome.json",    ["buyer"],                 ["购房","签约前","签约中","签约后"]),
    }
    for role_name, (fname, target_tags, target_domains) in role_files.items():
        # 匹配 roles 或 domain（更宽松）
        filtered_role_q = [q for q in all_questions
                          if set(target_tags) & set(q['roles'])
                          or q.get('entry_domain') in target_domains]
        # 如果太少，放宽到匹配任意一个
        if len(filtered_role_q) < args.min_per_role:
            filtered_role_q = role_questions.get(target_tags[0], [])
        if not filtered_role_q:
            continue
        outputs.append({
            "file": os.path.join(V3_PATH, fname),
            "data": {
                "role": role_name,
                "target_roles": target_tags,
                "version": 1,
                "updated_at": today,
                "passing_score": 60,
                "total_questions": len(filtered_role_q),
                "questions": filtered_role_q,
            },
            "label": f"{role_name} 专用",
        })

    print(f"\n📦 输出计划:")
    for o in outputs:
        print(f"  {o['label']}: {o['data']['total_questions']} 题 → {os.path.basename(o['file'])}")

    if not args.apply:
        print(f"\n⚠️  DRY-RUN 模式，未写入文件。加 --apply 应用。")
        return

    os.makedirs(V3_PATH, exist_ok=True)
    for o in outputs:
        json.dump(o['data'], open(o['file'], 'w'), ensure_ascii=False, indent=2)
        print(f"  💾 {o['file']}")

    print(f"\n✅ 题库生成完成！共 {len(all_questions)} 题，{len(outputs)} 个文件。")
    print(f"   下一步: 前端引入 quiz_generated.json 做动态抽题")


if __name__ == '__main__':
    main()
