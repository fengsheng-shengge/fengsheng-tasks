#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
build_quiz_shards.py — 题库按域分片 + manifest 索引（quiz 首屏性能改造 B 方案）。

做什么
  把 data/v3/quiz*.json（16 个源题库）按每条题目的 entry_domain 物理切分，
  输出 34 个分片 + 1 个 manifest：

    data/v3/qbank/manifest.json      索引（域 → 分片文件 / 题量 / 难度分母）
    data/v3/qbank/d01.json … d33.json 33 个业务域分片
    data/v3/qbank/undomained.json     30 条未标注 entry_domain 的题（单独一片）

  「34 片」= 33 个业务域 + 1 个未标注域，合计行数必须逐字等于 40,491。

为什么放 data/v3/qbank/ 而不是 data/v3/quiz_shards/
  scripts/build_truth.py 的 list_published_quiz_files() 用
  glob('data/v3/quiz*.json') 统计题库行数（只认 data/v3 这一层，且文件名必须以
  quiz 开头）。分片若落在同层同前缀，会被重复计入 quiz_files_total，四口径
  直接翻倍。本脚本因此：
    · 目录放在独立子目录 data/v3/qbank/（glob 不递归，命中不到）；
    · 文件名一律不以 quiz 开头（d01.json / undomained.json / manifest.json）；
    · 生成后自检「输出文件不匹配 data/v3/quiz*.json」。

硬约束（构建期断言，任一不满足直接失败）
  1. 源文件行数合计 = 40,491（quiz_files_total）
  2. 源题库唯一题干 = 15,176（quiz_unique_total，与 audit_quiz_duplicates.py 同源归一）
  3. 分片行数合计 = 40,491；有域 40,461 + 未标注 30
  4. 分片数 = 34
  5. 每条题对象逐字一致（canonical JSON 多重集比对）：不改字段、不改答案键、
     不去重、不重排选项

用法
  python3 scripts/build_quiz_shards.py            # 生成/更新（幂等，无变化不落盘）
  python3 scripts/build_quiz_shards.py --check    # 只校验磁盘产物与当前源题库是否一致
"""
import argparse
import glob
import hashlib
import json
import os
import sys
from collections import Counter
from datetime import date

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(BASE, 'scripts'))

from build_truth import (  # noqa: E402  —— 复用同一套「已发布题库」口径
    QUIZ_FILES_TOTAL_EXPECTED,
    QUIZ_UNIQUE_TOTAL_EXPECTED,
    list_published_quiz_files,
    norm_question_text,
)

SHARD_DIR = os.path.join(BASE, 'data', 'v3', 'qbank')
SHARD_DIR_REL = 'data/v3/qbank'
MANIFEST_NAME = 'manifest.json'
UNDOMAINED_FILE = 'undomained.json'
QUIZ_SHARD_COUNT_EXPECTED = 34
UNDOMAINED_KEY = ''


def canonical(obj):
    """题目对象的规范化字符串：只用于比对，不写盘。"""
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def load_sources():
    """读取已发布题库，返回 (files, questions_total, unique_stems, rows)。"""
    files = list_published_quiz_files()
    if not files:
        raise SystemExit('❌ 未找到 data/v3/quiz*.json（或 git 未跟踪），无法分片')
    rows = []
    total = 0
    stems = set()
    for path in files:
        with open(path, encoding='utf-8') as fh:
            data = json.load(fh)
        qs = data.get('questions') or []
        if not isinstance(qs, list):
            raise SystemExit('❌ %s 的 questions 不是数组' % os.path.basename(path))
        name = os.path.basename(path)
        for q in qs:
            rows.append((name, q))
            stems.add(norm_question_text(q.get('question')))
        total += len(qs)
    return files, total, len(stems), rows


def group_by_domain(rows):
    """按 entry_domain 分组；缺字段/空串统一进未标注域（键为空串）。"""
    groups = {}
    for _name, q in rows:
        dom = q.get('entry_domain')
        dom = dom if isinstance(dom, str) else ('' if dom is None else str(dom))
        groups.setdefault(dom, []).append(q)
    return groups


def difficulty_stats(qs):
    total = 0
    n = 0
    for q in qs:
        try:
            dv = int(q.get('difficulty'))
        except (TypeError, ValueError):
            continue
        if 1 <= dv <= 5:
            total += dv
            n += 1
    return total, n


def build_payload():
    """在内存里构建全部分片与 manifest，返回 (manifest, {相对路径: bytes})。"""
    files, total, unique_stems, rows = load_sources()
    groups = group_by_domain(rows)
    domained = sorted(d for d in groups if d)
    undomained = groups.get(UNDOMAINED_KEY, [])

    domained_rows = sum(len(groups[d]) for d in domained)
    undomained_rows = len(undomained)

    # ── 构建期断言（口径不变式）────────────────────────────────────
    problems = []
    if total != QUIZ_FILES_TOTAL_EXPECTED:
        problems.append('源题库行数 %d ≠ %d' % (total, QUIZ_FILES_TOTAL_EXPECTED))
    if unique_stems != QUIZ_UNIQUE_TOTAL_EXPECTED:
        problems.append('唯一题干 %d ≠ %d' % (unique_stems, QUIZ_UNIQUE_TOTAL_EXPECTED))
    if domained_rows + undomained_rows != total:
        problems.append('分域行数 %d + 未标注 %d ≠ %d' % (domained_rows, undomained_rows, total))
    shard_count = len(domained) + (1 if undomained_rows else 0)
    if shard_count != QUIZ_SHARD_COUNT_EXPECTED:
        problems.append('分片数 %d ≠ %d' % (shard_count, QUIZ_SHARD_COUNT_EXPECTED))
    if problems:
        raise SystemExit('❌ 分片口径断言失败：\n  - ' + '\n  - '.join(problems))

    # 逐题一致性基线：源题库 canonical 多重集
    src_counter = Counter(canonical(q) for _n, q in rows)

    manifest_shards = {}
    payload = {}
    out_counter = Counter()

    def emit(key, filename, qs):
        shard = {'schema_version': 1, 'domain': key, 'questions': qs}
        blob = json.dumps(shard, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
        payload[filename] = blob
        out_counter.update(canonical(q) for q in qs)
        dsum, dn = difficulty_stats(qs)
        manifest_shards[key] = {
            'file': filename,
            'questions': len(qs),
            'difficulty_sum': dsum,
            'difficulty_n': dn,
            'bytes': len(blob),
            'sha256': hashlib.sha256(blob).hexdigest(),
        }

    for idx, dom in enumerate(domained, start=1):
        emit(dom, 'd%02d.json' % idx, groups[dom])
    if undomained_rows:
        emit(UNDOMAINED_KEY, UNDOMAINED_FILE, undomained)

    # 分片 = 源题库逐题多重集（不去重、不改字段、不改答案键）
    if out_counter != src_counter:
        missing = src_counter - out_counter
        extra = out_counter - src_counter
        raise SystemExit('❌ 分片题目与源题库不一致：缺失 %d 条 / 多出 %d 条' % (
            sum(missing.values()), sum(extra.values())))

    # 命名空间自检：输出不得被 build_truth 的 glob 命中
    for filename in payload:
        if filename.startswith('quiz'):
            raise SystemExit('❌ 分片文件名 %s 以 quiz 开头，会被 build_truth 的 glob 重复计入' % filename)
    if os.path.abspath(SHARD_DIR) == os.path.abspath(os.path.join(BASE, 'data', 'v3')):
        raise SystemExit('❌ 分片必须放独立子目录，不能落在 data/v3 顶层')
    globbed = {os.path.abspath(p) for p in glob.glob(os.path.join(BASE, 'data', 'v3', 'quiz*.json'))}
    for filename in payload:
        if os.path.abspath(os.path.join(SHARD_DIR, filename)) in globbed:
            raise SystemExit('❌ %s 被 data/v3/quiz*.json 的 glob 命中，会重复计入行数' % filename)

    manifest = {
        'schema_version': 1,
        'generator': 'scripts/build_quiz_shards.py',
        'generated_at': str(date.today()),
        'base_path': '/data/v3/qbank/',
        'manifest_url': '/data/v3/qbank/manifest.json',
        'shard_count': len(manifest_shards),
        'source': {
            'files': len(files),
            'rows': total,
            'unique_stems': unique_stems,
            'caliber': 'quiz_files_total / quiz_unique_total（与 build_truth.py 同源）',
        },
        'domained_rows': domained_rows,
        'undomained_rows': undomained_rows,
        'undomained_key': UNDOMAINED_KEY,
        'shards': dict(sorted(manifest_shards.items(), key=lambda kv: kv[0])),
    }
    manifest_blob = json.dumps(manifest, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    payload[MANIFEST_NAME] = manifest_blob
    return manifest, payload


def write_payload(payload):
    os.makedirs(SHARD_DIR, exist_ok=True)
    changed = []
    for filename, blob in payload.items():
        path = os.path.join(SHARD_DIR, filename)
        old = None
        if os.path.exists(path):
            with open(path, 'rb') as fh:
                old = fh.read()
        if old != blob:
            with open(path, 'wb') as fh:
                fh.write(blob)
            changed.append(filename)
    # 清掉历史遗留的多余分片（域减少时）
    for path in sorted(glob.glob(os.path.join(SHARD_DIR, '*.json'))):
        if os.path.basename(path) not in payload:
            os.remove(path)
            changed.append('- ' + os.path.basename(path))
    return changed


def check_payload(payload):
    drift = []
    for filename, blob in payload.items():
        path = os.path.join(SHARD_DIR, filename)
        if not os.path.exists(path):
            drift.append('缺失 %s' % filename)
            continue
        with open(path, 'rb') as fh:
            if fh.read() != blob:
                drift.append('内容不一致 %s' % filename)
    for path in sorted(glob.glob(os.path.join(SHARD_DIR, '*.json'))):
        if os.path.basename(path) not in payload:
            drift.append('多余 %s' % os.path.basename(path))
    return drift


def main():
    parser = argparse.ArgumentParser(description='题库按域分片 + manifest（B 方案）')
    parser.add_argument('--check', action='store_true', help='只校验磁盘产物与源题库是否一致')
    args = parser.parse_args()

    manifest, payload = build_payload()
    sizes = {name: len(blob) for name, blob in payload.items()}
    total_bytes = sum(sizes.values())
    manifest_bytes = sizes[MANIFEST_NAME]
    print('题库分片口径：')
    print('  源题库文件        : %d' % manifest['source']['files'])
    print('  分片数            : %d（%d 个业务域 + %d 个未标注域）' % (
        manifest['shard_count'], manifest['shard_count'] - 1, 1 if manifest['undomained_rows'] else 0))
    print('  分片行数合计      : %d（有域 %d + 未标注 %d）' % (
        manifest['source']['rows'], manifest['domained_rows'], manifest['undomained_rows']))
    print('  唯一题干          : %d' % manifest['source']['unique_stems'])
    print('  manifest 体积     : %d B（%.1f KB）' % (manifest_bytes, manifest_bytes / 1024.0))
    print('  分片体积合计      : %d B（%.1f MiB）' % (total_bytes, total_bytes / 1048576.0))
    print('  输出目录          : %s（不匹配 data/v3/quiz*.json）' % SHARD_DIR_REL)

    if args.check:
        drift = check_payload(payload)
        if drift:
            print('❌ 分片产物与源题库漂移：')
            for item in drift:
                print('  - ' + item)
            print('   请运行 python3 scripts/build_quiz_shards.py 重新生成')
            return 1
        print('✅ 分片产物与源题库一致（%d 个文件）' % len(payload))
        return 0

    changed = write_payload(payload)
    if changed:
        print('✅ 已更新 %d 个分片文件：%s' % (len(changed), ', '.join(changed[:6]) + (' …' if len(changed) > 6 else '')))
    else:
        print('✅ 分片无变化（跳过写入）')
    return 0


if __name__ == '__main__':
    sys.exit(main())
