#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
data/truth.json — 单一事实源（Single Source of Truth）。

所有页面涉及的数字口径都从这里 fetch，禁止在 HTML 里硬编码。
每次 entries.json 被修改后，跑 rebuild_all.py → 再跑这个脚本更新 truth.json。
前端 fetch('/data/truth.json') 拿数字自动渲染。

由 scripts/build_truth.py 自动生成。
"""
import json, os, glob, re, subprocess
from collections import Counter, defaultdict
from datetime import date

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def git_tracked_relative_paths(base=BASE):
    """返回已纳入 git 的文件集合。CI/干净 checkout 中只有这些文件可部署。"""
    try:
        out = subprocess.check_output(
            ['git', 'ls-files'], cwd=base, stderr=subprocess.DEVNULL, text=True)
        return {line.strip().replace('\\', '/') for line in out.splitlines() if line.strip()}
    except (OSError, subprocess.CalledProcessError):
        # 无 git 的发布包：目录内文件即全部随包产物
        return None


def filter_published_quiz_files(paths, tracked_relative_paths=None, base=BASE):
    """只保留已跟踪的 quiz 文件；无 git 信息时不过滤（发布包场景）。"""
    if tracked_relative_paths is None:
        return list(paths)
    selected = []
    for p in paths:
        rel = os.path.relpath(p, base).replace('\\', '/')
        if rel in tracked_relative_paths:
            selected.append(p)
    return sorted(selected)


def list_published_quiz_files(base=BASE):
    """列出 data/v3/quiz*.json 中真正会随 git 部署的文件。

    本地生成但未提交的题库不能计入对外数字——否则会出现
    “页面 40,491，线上实际只能加载 215”的口径事故。
    """
    all_files = glob.glob(os.path.join(base, 'data', 'v3', 'quiz*.json'))
    tracked = git_tracked_relative_paths(base)
    return filter_published_quiz_files(all_files, tracked, base)


def _extract_js_object_literal(html, var_name):
    """从页面脚本中提取 var NAME = { ... }; 的对象字面量并统计题目。

    不执行页面 JS，避免依赖 DOM；只做括号配平（识别字符串/转义）。
    """
    m = re.search(r'\bvar\s+' + re.escape(var_name) + r'\s*=\s*\{', html)
    if not m:
        return None
    start = html.index('{', m.start())
    depth = 0
    quote = None
    escaped = False
    end = None
    for i in range(start, len(html)):
        ch = html[i]
        if quote:
            if escaped:
                escaped = False
            elif ch == '\\':
                escaped = True
            elif ch == quote:
                quote = None
            continue
        if ch in ('"', "'", '`'):
            quote = ch
            continue
        if ch == '{':
            depth += 1
        elif ch == '}':
            depth -= 1
            if depth == 0:
                end = i + 1
                break
    if end is None:
        return None
    literal = html[start:end]
    # 只统计顶层维度键及其 questions 数组中的题目对象，避免执行任意 JS。
    dim_blocks = re.findall(
        r"^  '([A-Z0-9-]+)':\s*\{([\s\S]*?)(?=^  '[A-Z0-9-]+':\s*\{|^\}\s*;?\s*$)",
        literal, re.M)
    counts = {}
    for dim, block in dim_blocks:
        qm = re.search(r'\bquestions\s*:\s*\[', block)
        if not qm:
            continue
        qstart = block.index('[', qm.start())
        qdepth = 0
        qquote = None
        qesc = False
        for j in range(qstart, len(block)):
            ch = block[j]
            if qquote:
                if qesc:
                    qesc = False
                elif ch == '\\':
                    qesc = True
                elif ch == qquote:
                    qquote = None
                continue
            if ch in ('"', "'", '`'):
                qquote = ch
            elif ch == '[':
                qdepth += 1
            elif ch == ']':
                qdepth -= 1
                if qdepth == 0:
                    arr = block[qstart:j + 1]
                    counts[dim] = len(re.findall(r'\{\s*q\s*:', arr))
                    break
    return counts


def build_exam_metrics(base=BASE):
    """学院岗位考试题库口径（与知识自测题库相互独立）。"""
    exam_path = os.path.join(base, 'academy', 'exam', 'index.html')
    html = open(exam_path, encoding='utf-8').read() if os.path.exists(exam_path) else ''
    transaction_dims = _extract_js_object_literal(html, 'EXAM_DB') or {}
    decor_dims = _extract_js_object_literal(html, 'EXAM_DB_DECOR') or {}
    core = sum(transaction_dims.values())
    # getMergedExamDB(capPerDim=20)：每维硬编码 10 + 最多 10 道 qbank 扩充。
    # 用真实自测 qbank 各维可用题数计算理论上限，避免再次写死。
    qbank_path = os.path.join(base, 'data', 'v3', 'quiz.json')
    qbank_per_dim = Counter()
    if os.path.exists(qbank_path):
        qbank = json.load(open(qbank_path, encoding='utf-8')).get('questions', [])
        for q in qbank:
            if q.get('dim_code'):
                qbank_per_dim[q['dim_code']] += 1
    max_total = 0
    for dim, hardcoded in transaction_dims.items():
        supplement_cap = max(20 - hardcoded, 0)
        # 去重按题干进行，无法只按数量扣减；这里取“最多可扩充”的理论上限。
        available = qbank_per_dim.get(dim, 0)
        max_total += hardcoded + min(supplement_cap, available)
    return {
        'transaction_core_questions': core,
        'transaction_max_questions': max_total,
        'decor_questions': sum(decor_dims.values()),
        'transaction_dimensions': transaction_dims,
        'decor_dimensions': decor_dims,
        'note': 'core=页面内嵌精选；max=合并 qbank 后理论上限（按题干去重后可能略低）',
    }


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

    # 3. 知识自测题库：只统计已纳入 git、会随站点部署的文件
    quiz_files = list_published_quiz_files(BASE)
    truth['quiz'] = {
        'files_count': len(quiz_files),
        'files': {},
        'total_questions': 0,
        'scope': 'published_self_test_only',
    }
    # 3. quiz files + 按 roles / domains 聚合
    quiz_roles = {}
    quiz_domains = {}
    for qf in sorted(quiz_files):
        name = os.path.basename(qf)
        d = json.load(open(qf))
        questions = d.get('questions', [])
        # 以实际数组长度为准；文件头 total_questions 只作元数据，防止虚标。
        total = len(questions)
        truth['quiz']['files'][name] = {
            'total': total,
            'declared_total': d.get('total_questions', total),
            'source': d.get('source', ''),
            'version': d.get('version', ''),
            'updated_at': d.get('updated_at', ''),
        }
        truth['quiz']['total_questions'] += total
        for q in questions:
            for r in (q.get('roles') or []):
                quiz_roles[r] = quiz_roles.get(r, 0) + 1
            # 新题库用 dim_name/dim_code 标记能力维度；旧题库用 entry_domain。
            dom = q.get('entry_domain') or q.get('dim_name') or q.get('dim_code') or ''
            if dom:
                quiz_domains[dom] = quiz_domains.get(dom, 0) + 1

    truth['quiz']['roles_distribution'] = dict(sorted(quiz_roles.items(), key=lambda x:-x[1]))
    truth['quiz']['domains_distribution'] = dict(sorted(quiz_domains.items(), key=lambda x:-x[1]))

    # 3b. 学院岗位考试题库（独立口径，不能和知识自测题相加/混用）
    truth['exam'] = build_exam_metrics(BASE)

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
        'exam_transaction_core_questions': truth['exam']['transaction_core_questions'],
        'exam_transaction_max_questions': truth['exam']['transaction_max_questions'],
        'exam_decor_questions': truth['exam']['decor_questions'],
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

def write_truth(truth, outpath):
    """内容没变就不落盘，也不把 generated_at 往前推——否则 rebuild_all 二次重建会产生假 diff。"""
    previous = None
    if os.path.exists(outpath):
        try:
            previous = json.load(open(outpath, encoding='utf-8'))
        except Exception:
            previous = None
    if isinstance(previous, dict):
        prev_meta = previous.get('meta') if isinstance(previous.get('meta'), dict) else {}
        prev_body = {k: v for k, v in previous.items() if k != 'meta'}
        body = {k: v for k, v in truth.items() if k != 'meta'}
        if prev_body == body and prev_meta.get('generated_at'):
            truth['meta']['generated_at'] = prev_meta['generated_at']

    text = json.dumps(truth, ensure_ascii=False, indent=2)
    if previous is not None:
        with open(outpath, 'rb') as f:
            raw = f.read()
        if raw.endswith(b'\n'):
            text += '\n'
        if raw.decode('utf-8') == text:
            return False
    with open(outpath, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)
    return True


if __name__ == '__main__':
    truth = build_truth()
    outpath = os.path.join(BASE, 'data', 'truth.json')
    changed = write_truth(truth, outpath)
    print(f"{'✅ truth.json 已生成' if changed else '✅ truth.json 无变化（跳过写入）'}: {outpath}")
    print(f"  entries_total: {truth['summary']['entries_total']:,}")
    print(f"  domains_count: {truth['summary']['domains_count']}")
    print(f"  quiz_total: {truth['summary']['quiz_total_questions']:,}")
    print(f"  consumer_tags: {len(truth['summary']['consumer_tags_unique'])} 个")
    print(f"  authority_coverage: {truth['summary']['authority_counts']}")
    print(f"  分域文件 39? 不! 现在是 {truth['summary']['domains_count']}")
