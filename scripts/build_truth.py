#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
data/truth.json — 单一事实源（Single Source of Truth）。
data/quiz_loadable.json — 题库五条可加载判定明细（T11 阶段 0）。

所有页面涉及的数字口径都从这里 fetch，禁止在 HTML 里硬编码。
每次 entries.json 被修改后，跑 rebuild_all.py → 再跑这个脚本更新 truth.json。
前端 fetch('/data/truth.json') 拿数字自动渲染。

题库四口径（同一次探测派生，禁止二次计算）：
  quiz_files_total  40,491  内部，题库文件行数合计（PR-4′ 不变式 I-1）
  quiz_unique_total 15,176  内部，唯一题干（与 audit_quiz_duplicates.py 同源）
  self_test_total      215  外部，页面自测（care-test 实际消费的题库）
  exam_cap             240  外部，页面考核备选池（academy/exam 可抽题总量，非单次组卷）
页面/meta/og/JSON-LD 只允许出现 215 / 240。

由 scripts/build_truth.py 自动生成。
"""
import argparse
import functools
import glob
import hashlib
import http.server
import json
import os
import re
import subprocess
import sys
import threading
import urllib.request
from collections import Counter, defaultdict
from datetime import date

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# ── T11 题库四口径（阶段 0）─────────────────────────────────────────────
# 外部口径（页面只能出现这两个数）：
#   self_test_total  215  —— 页面自测：care-test 自测页实际消费的题库
#   exam_cap         240  —— 页面考核：academy/exam 单次组卷上限
# 内部口径（不上页面/meta/og/JSON-LD）：
#   quiz_files_total 40,491 —— data/v3/quiz*.json 行数合计（PR-4′ 不变式 I-1）
#   quiz_unique_total 15,176 —— 唯一题干（与 audit_quiz_duplicates.py 同源口径）
QUIZ_CONSUMER_PAGES = (
    'knowledge/quiz/index.html',
    'knowledge/atlas/index.html',
    'workspace/index.html',
    'academy/exam/index.html',
    'care-test/index.html',
)
SELF_TEST_PAGE = 'care-test/index.html'
QUIZ_PROBE_ATTEMPTS = 2
QUIZ_FILES_TOTAL_EXPECTED = 40491
QUIZ_UNIQUE_TOTAL_EXPECTED = 15176
SELF_TEST_TOTAL_EXPECTED = 215
EXAM_CAP_EXPECTED = 240
AUTHORITY_FLOOR = {'derived': 2790, 'court': 862}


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


def norm_question_text(text):
    """题干归一：与 scripts/audit_quiz_duplicates.py 的 norm() 同源。

    唯一题干口径必须与审计脚本完全一致，否则 CI 会误报「去重三轴漂移」。
    """
    return re.sub(r'\s+', ' ', str(text or '')).strip()


def quiz_consumers(base=BASE):
    """扫描五个消费页，返回 {题库文件名: [页面相对路径]}。

    页面里存在两种写法（'/data/v3/quiz_x.json' 与 ALL_QUIZ_FILES 的
    'quiz_x.json' 字面量），统一按文件名提取，避免漏算“被页面真实消费”。
    """
    consumers = {}
    for page in QUIZ_CONSUMER_PAGES:
        path = os.path.join(base, page)
        if not os.path.exists(path):
            continue
        html = open(path, encoding='utf-8').read()
        for name in sorted(set(re.findall(r'(quiz[A-Za-z0-9_\-]*\.json)', html))):
            consumers.setdefault(name, []).append(page)
    return consumers


class QuizProbeError(RuntimeError):
    """题库探测连续失败：构建必须失败，不允许带上坏口径继续发版。"""


class _QuietStaticHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):  # 静默静态服务日志，保持 CLI 输出干净
        pass


def _start_static_server(base):
    handler = functools.partial(_QuietStaticHandler, directory=base)
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def _probe_once(url, local_bytes, local_sha, timeout=60):
    """单次探测：HTTP 200 + Content-Type + 字节完整 + JSON 可解析。"""
    with urllib.request.urlopen(url, timeout=timeout) as resp:
        status = getattr(resp, 'status', resp.getcode())
        ctype = (resp.headers.get('Content-Type') or '').lower()
        body = resp.read()
    ok_http = status == 200 and 'application/json' in ctype
    ok_bytes = len(body) == len(local_bytes) and hashlib.sha256(body).hexdigest() == local_sha
    ok_json = False
    if ok_bytes:
        try:
            ok_json = isinstance(json.loads(body.decode('utf-8')).get('questions'), list)
        except (ValueError, UnicodeDecodeError):
            ok_json = False
    return {
        'http_200': ok_http,
        'bytes_complete': ok_bytes,
        'json_parseable': ok_json,
    }


def probe_quiz_files(base=BASE, probe_url=None, attempts=QUIZ_PROBE_ATTEMPTS):
    """对已纳入部署清单的题库执行五条判定。

    判定顺序：部署清单内 → HTTP 200 → 字节完整 → JSON 可解析 → 被页面真实消费。
    同一文件最多探测 attempts 次；连续失败直接抛 QuizProbeError（构建失败）。
    """
    published = list_published_quiz_files(base)
    consumers = quiz_consumers(base)
    files, warnings = {}, []
    stems = set()
    questions_total = 0
    server = None
    try:
        if probe_url is None:
            server = _start_static_server(base)
            probe_url = 'http://127.0.0.1:%d' % server.server_address[1]
        for path in published:
            name = os.path.basename(path)
            local_bytes = open(path, 'rb').read()
            local_sha = hashlib.sha256(local_bytes).hexdigest()
            url = '%s/data/v3/%s' % (probe_url.rstrip('/'), name)
            checks = None
            last_error = ''
            for _ in range(max(int(attempts), 1)):
                try:
                    checks = _probe_once(url, local_bytes, local_sha)
                    if all(checks.values()):
                        break
                    last_error = '判定未全通过: %s' % checks
                    checks = None
                except Exception as exc:  # 网络/IO/解析异常均视为本次探测失败
                    last_error = '%s: %s' % (type(exc).__name__, exc)
                    checks = None
            if checks is None:
                raise QuizProbeError(
                    '题库 %s 连续 %d 次探测失败（%s），构建中止' % (name, attempts, last_error))
            data = json.loads(local_bytes.decode('utf-8'))
            questions = data.get('questions') or []
            for q in questions:
                stems.add(norm_question_text(q.get('question')))
            consumers_of = sorted(set(consumers.get(name, [])))
            page_consumed = bool(consumers_of)
            files[name] = {
                'path': '/data/v3/' + name,
                'questions': len(questions),
                'consumers': consumers_of,
                'checks': {
                    'in_deploy_manifest': True,
                    'http_200': checks['http_200'],
                    'bytes_complete': checks['bytes_complete'],
                    'json_parseable': checks['json_parseable'],
                    'page_consumed': page_consumed,
                },
                'loadable': page_consumed,
            }
            questions_total += len(questions)
            if not page_consumed:
                warnings.append('题库 %s 未被五个消费页引用，不计入页面自测口径' % name)
    finally:
        if server is not None:
            server.shutdown()
            server.server_close()

    # 未纳入 git（不会随站点部署）的题库：不计入 + 告警
    published_names = {os.path.basename(p) for p in published}
    excluded = []
    for path in sorted(glob.glob(os.path.join(base, 'data', 'v3', 'quiz*.json'))):
        name = os.path.basename(path)
        if name in published_names:
            continue
        try:
            questions = len(json.load(open(path, encoding='utf-8')).get('questions') or [])
        except (ValueError, OSError):
            questions = None
        excluded.append({
            'file': name,
            'reason': 'not_in_deploy_manifest',
            'questions': questions,
        })
        warnings.append('题库 %s 未纳入部署清单（git 未跟踪），不计入 quiz_files_total' % name)

    return {
        'files': files,
        'excluded': excluded,
        'warnings': warnings,
        'questions_total': questions_total,
        'unique_stems': len(stems),
        'probe_url': probe_url,
    }


def build_quiz_loadable(base=BASE, probe_url=None, attempts=QUIZ_PROBE_ATTEMPTS):
    """生成 data/quiz_loadable.json 的内容：五条判定 + 四口径（exam_cap 后补）。"""
    probe = probe_quiz_files(base, probe_url=probe_url, attempts=attempts)
    files = probe['files']
    self_test_files = sorted(
        name for name, item in files.items() if SELF_TEST_PAGE in item['consumers'])
    self_test_total = sum(files[name]['questions'] for name in self_test_files)
    mode = 'http' if probe_url and not probe_url.startswith('http://127.0.0.1') else 'loopback-http'
    return {
        'generated_at': str(date.today()),
        'generator': 'scripts/build_truth.py',
        'schema_version': 1,
        'checks': [
            {'key': 'in_deploy_manifest', 'label': '部署清单内'},
            {'key': 'http_200', 'label': 'HTTP 200'},
            {'key': 'bytes_complete', 'label': '字节完整'},
            {'key': 'json_parseable', 'label': 'JSON 可解析'},
            {'key': 'page_consumed', 'label': '被页面真实消费'},
        ],
        'probe': {
            'mode': mode,
            'attempts': attempts,
            'files_probed': len(files),
        },
        'caliber': {
            'quiz_files_total': probe['questions_total'],
            'quiz_unique_total': probe['unique_stems'],
            'self_test_total': self_test_total,
            'exam_cap': None,  # build_truth_with_loadable() 补齐
        },
        'files': files,
        'excluded': probe['excluded'],
        'summary': {
            'files_total': len(files),
            'files_loadable': sum(1 for item in files.values() if item['loadable']),
            'files_excluded': len(probe['excluded']),
            'questions_total': probe['questions_total'],
            'questions_loadable': sum(
                item['questions'] for item in files.values() if item['loadable']),
            'self_test_files': self_test_files,
            'self_test_questions': self_test_total,
            'warnings': probe['warnings'],
        },
    }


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
    # 单次组卷题数（不是题库量）：默认每维 10 题；DECOR 分支把它改为 5 题。
    q_per_dim = 10
    m = re.search(r'var\s+EXAM_Q_PER_DIM\s*=\s*(\d+)', html)
    if m:
        q_per_dim = int(m.group(1))
    decor_q_per_dim = 5
    m = re.search(r"EXAM_Q_PER_DIM\s*=\s*(\d+);\s*//\s*DECOR", html)
    if m:
        decor_q_per_dim = int(m.group(1))
    transaction_per_paper = len(transaction_dims) * q_per_dim
    decor_per_paper = len(decor_dims) * decor_q_per_dim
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
        'transaction_per_paper_questions': transaction_per_paper,
        'decor_questions': sum(decor_dims.values()),
        'decor_per_paper_questions': decor_per_paper,
        'cap': max_total,
        'transaction_dimensions': transaction_dims,
        'decor_dimensions': decor_dims,
        'note': 'max=cap=考核备选池（每维硬编码 + 最多 10 道 qbank 扩充，去重后可能略低）；*_per_paper_questions=单次组卷题数',
    }


def build_truth(probe_url=None, attempts=QUIZ_PROBE_ATTEMPTS):
    """兼容旧调用：只返回 truth dict（不落盘）。"""
    truth, _ = build_truth_with_loadable(probe_url=probe_url, attempts=attempts)
    return truth


def build_truth_with_loadable(probe_url=None, attempts=QUIZ_PROBE_ATTEMPTS):
    """返回 (truth, quiz_loadable)：四口径由同一次探测结果派生，禁止二次计算。"""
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

    # 3. 题库：五条可加载判定 → 四口径（一次探测，禁止二次计算）
    loadable = build_quiz_loadable(BASE, probe_url=probe_url, attempts=attempts)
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

    # 3c. B 口径字段契约（T13 会消费）：题库全景总量 / 唯一题干
    # knowledge_quiz_total 是“题库文件合计”，禁止把 215 映射到题库全景。
    truth['quiz']['knowledge_quiz_total'] = truth['quiz']['total_questions']
    truth['quiz']['knowledge_quiz_unique'] = loadable['caliber']['quiz_unique_total']

    # 3b. 学院岗位考试题库（独立口径，不能和知识自测题相加/混用）
    truth['exam'] = build_exam_metrics(BASE)
    exam_cap = truth['exam']['transaction_max_questions']
    loadable['caliber']['exam_cap'] = exam_cap

    truth['quiz']['caliber'] = {
        'quiz_files_total': loadable['caliber']['quiz_files_total'],
        'quiz_unique_total': loadable['caliber']['quiz_unique_total'],
        'self_test_total': loadable['caliber']['self_test_total'],
        'exam_cap': exam_cap,
    }
    truth['quiz']['loadable'] = {
        'source': 'data/quiz_loadable.json',
        'files_loadable': loadable['summary']['files_loadable'],
        'files_excluded': loadable['summary']['files_excluded'],
        'warnings': loadable['summary']['warnings'],
    }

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
        # 四口径：外部只渲染 self_test_total / exam_cap，内部两项仅做不变量校验
        'quiz_files_total': truth['quiz']['caliber']['quiz_files_total'],
        'quiz_unique_total': truth['quiz']['caliber']['quiz_unique_total'],
        'self_test_total': truth['quiz']['caliber']['self_test_total'],
        'exam_cap': truth['quiz']['caliber']['exam_cap'],
        # B 口径：题库全景契约（T13 用 #qeTotal→knowledge_quiz_total、新增 #qeUnique）
        'knowledge_quiz_total': truth['quiz']['knowledge_quiz_total'],
        'knowledge_quiz_unique': truth['quiz']['knowledge_quiz_unique'],
        'exam_transaction_core_questions': truth['exam']['transaction_core_questions'],
        'exam_transaction_max_questions': truth['exam']['transaction_max_questions'],
        'exam_transaction_per_paper_questions': truth['exam']['transaction_per_paper_questions'],
        'exam_decor_questions': truth['exam']['decor_questions'],
        'exam_decor_per_paper_questions': truth['exam']['decor_per_paper_questions'],
        'scene_cards_total': truth['scene_cards']['total'],
        'word_count_estimate': truth['entries']['word_count_estimate'],
        'per_entry_avg_chars': truth['entries']['word_count_estimate'] // max(len(entries), 1),
    }

    truth['meta'] = {
        'generated_at': str(date.today()),
        'generator': 'scripts/build_truth.py',
        'version': 1,
    }

    return truth, loadable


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


def write_quiz_loadable(loadable, outpath):
    """quiz_loadable.json 的幂等写入：与 write_truth 同策略，避免二次重建假 diff。

    generated_at 不参与内容比较；内容一致时沿用旧值且不落盘。
    """
    previous = None
    if os.path.exists(outpath):
        try:
            previous = json.load(open(outpath, encoding='utf-8'))
        except Exception:
            previous = None
    if isinstance(previous, dict):
        prev_body = {k: v for k, v in previous.items() if k != 'generated_at'}
        body = {k: v for k, v in loadable.items() if k != 'generated_at'}
        if prev_body == body and previous.get('generated_at'):
            loadable['generated_at'] = previous['generated_at']

    text = json.dumps(loadable, ensure_ascii=False, indent=2)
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


def main(argv=None):
    parser = argparse.ArgumentParser(
        description='生成 data/truth.json 与 data/quiz_loadable.json（题库四口径）')
    parser.add_argument('--print-caliber', action='store_true',
                        help='只打印四口径与探测摘要（JSON），不写文件；供 check-truth.mjs 单次跑出校验')
    parser.add_argument('--probe-url', default=None,
                        help='题库探测基址；默认本地回环静态服务（不依赖外网）')
    parser.add_argument('--attempts', type=int, default=QUIZ_PROBE_ATTEMPTS,
                        help='单文件探测次数，连续失败即构建失败（默认 2）')
    args = parser.parse_args(argv)

    truth, loadable = build_truth_with_loadable(
        probe_url=args.probe_url, attempts=args.attempts)

    if args.print_caliber:
        print(json.dumps({
            'caliber': loadable['caliber'],
            'summary': loadable['summary'],
            'truth_quiz_caliber': truth['quiz']['caliber'],
            'truth_summary': {
                k: truth['summary'][k] for k in
                ('quiz_files_total', 'quiz_unique_total', 'self_test_total',
                 'exam_cap', 'knowledge_quiz_total', 'knowledge_quiz_unique',
                 'quiz_total_questions', 'quiz_files_count')
            },
            'authority_counts': truth['summary']['authority_counts'],
            'exam': {
                'cap': truth['exam']['cap'],
                'transaction_max_questions': truth['exam']['transaction_max_questions'],
                'transaction_per_paper_questions': truth['exam']['transaction_per_paper_questions'],
                'decor_per_paper_questions': truth['exam']['decor_per_paper_questions'],
            },
        }, ensure_ascii=False))
        for warning in loadable['summary']['warnings']:
            print('⚠ ' + warning, file=sys.stderr)
        return 0

    truth_path = os.path.join(BASE, 'data', 'truth.json')
    truth_changed = write_truth(truth, truth_path)
    loadable_path = os.path.join(BASE, 'data', 'quiz_loadable.json')
    loadable_changed = write_quiz_loadable(loadable, loadable_path)

    for warning in loadable['summary']['warnings']:
        print('⚠ ' + warning)
    print(f"{'✅ truth.json 已生成' if truth_changed else '✅ truth.json 无变化（跳过写入）'}: {truth_path}")
    print(f"{'✅ quiz_loadable.json 已生成' if loadable_changed else '✅ quiz_loadable.json 无变化（跳过写入）'}: {loadable_path}")
    print(f"  entries_total: {truth['summary']['entries_total']:,}")
    print(f"  domains_count: {truth['summary']['domains_count']}")
    print(f"  四口径: quiz_files_total={truth['summary']['quiz_files_total']:,} "
          f"quiz_unique_total={truth['summary']['quiz_unique_total']:,} "
          f"self_test_total={truth['summary']['self_test_total']:,} "
          f"exam_cap={truth['summary']['exam_cap']:,}")
    print(f"  consumer_tags: {len(truth['summary']['consumer_tags_unique'])} 个")
    print(f"  authority_coverage: {truth['summary']['authority_counts']}")
    return 0


if __name__ == '__main__':
    sys.exit(main())
