# -*- coding: utf-8 -*-
"""
风声知识底座 · --stat 只读体检（通道版 v1.0 / 2026-12-21 小马丫交付小扣子）

为什么有这个版本：完整版 verify_citations.py 是 639 行，沙箱里贴不动；
这里只保留 --stat 三关所需的判定内核，匹配口径与完整版逐行一致（clean_law_name /
LawIndex.match 长名优先 / parse_legalref 按《》分块 / cn_to_int），只统计不落盘。

用法：
  python3 verify_citations.py \
      --entries content-supply/updates/preview/evidence_grade_batch2_revised_20261221.json \
      --limits law_limits.json --stat

输出三关：
  1) total_items                    条目总数（预期 515）
  2) legalRef_present_ratio         legalRef 有值占比（≈93% 为预期口径，实测值以此为准）
  3) unknown_law_item_count         unknown_laws 覆盖的条目数（"不大面积"= 明显小于总数）

口径硬约束：
  - A1 越界只认 status=verified 的 total；provisional 只提示不判死。
  - 未收录法源一律 unknown，不判越界，进补配置清单。
  - non_law_sources 登记的非法规/政策文件名按非法规处理，不计入 unknown_laws。
  - 本脚本不写、不删、不改任何文件（无 --out 参数）。
"""

import argparse
import json
import re
import sys
import unicodedata
from collections import Counter

CN_DIGIT = {'零': 0, '〇': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4,
            '五': 5, '六': 6, '七': 7, '八': 8, '九': 9}
CN_UNIT = {'十': 10, '百': 100, '千': 1000}
ART_RE = re.compile(r'第\s*([0-9０-９零〇一二两三四五六七八九十百千]+)\s*条'
                    r'(?:\s*第\s*([0-9０-９零〇一二两三四五六七八九十百千]+)\s*款)?')
LAW_RE = re.compile(r'《([^》]{1,60})》')
NON_LAW_TOKENS = ('无直接法条', '行业通行做法', '行业惯例', '无', '待核', 'N/A')

def to_halfwidth(s):
    return unicodedata.normalize('NFKC', s)

def cn_to_int(s):
    if s is None:
        return None
    s = to_halfwidth(str(s)).strip().replace(' ', '')
    if not s:
        return None
    if s.isdigit():
        return int(s)
    total, num = 0, 0
    for ch in s:
        if ch in CN_DIGIT:
            num = CN_DIGIT[ch]
        elif ch in CN_UNIT:
            unit = CN_UNIT[ch]
            if num == 0:
                num = 1
            total += num * unit
            num = 0
        else:
            return None
    return total + num

def clean_law_name(name):
    n = to_halfwidth(name).strip()
    n = n.replace('《', '').replace('》', '')
    n = n.replace('中华人民共和国', '')
    n = re.sub(r'\s+', '', n)
    return n

class LawIndex(object):
    def __init__(self, limits):
        self.entries = []
        self.nonlaw_names = set()
        for x in limits.get('non_law_sources', []):
            nm = clean_law_name(x.get('name') or '')
            if nm:
                self.nonlaw_names.add(nm)
        for src in limits.get('sources', []):
            key = src.get('key') or ''
            aliases = src.get('aliases') or []
            names = set([clean_law_name(key)] + [clean_law_name(a) for a in aliases])
            names.discard('')
            self.entries.append({
                'key': key,
                'names': names,
                'total': src.get('total'),
                'status': (src.get('status') or 'provisional').lower(),
            })

    def is_non_law(self, raw_name):
        n = clean_law_name(raw_name)
        if not n:
            return False
        for nm in self.nonlaw_names:
            if n == nm or nm in n or n in nm:
                return True
        return False

    def match(self, raw_name):
        n = clean_law_name(raw_name)
        if not n:
            return (raw_name, None, 'unknown')
        best = None
        for e in self.entries:
            for nm in e['names']:
                if n == nm:
                    return (e['key'], e['total'], e['status'])
                if best is None and (n.startswith(nm) or nm.startswith(n) or nm in n):
                    best = (e, len(nm))
                elif best is not None and (n.startswith(nm) or nm.startswith(n) or nm in n):
                    if len(nm) > best[1]:
                        best = (e, len(nm))
        if best:
            e = best[0]
            return (e['key'], e['total'], e['status'])
        return (raw_name, None, 'unknown')

def parse_legalref(value):
    if value is None:
        return [], False
    if isinstance(value, list):
        text = '；'.join([str(v) for v in value if v])
    else:
        text = str(value)
    text = to_halfwidth(text).strip()
    if not text:
        return [], False
    if any(t in text for t in NON_LAW_TOKENS) and not LAW_RE.search(text):
        return [], True

    refs = []
    law_blocks = LAW_RE.findall(text)
    if law_blocks:
        parts = re.split(r'(《[^》]{1,60}》)', text)
        cur_law = None
        for seg in parts:
            m = LAW_RE.fullmatch(seg.strip()) if seg else None
            if m:
                cur_law = m.group(1)
                continue
            if cur_law is None:
                continue
            arts = ART_RE.findall(seg)
            if not arts:
                refs.append({'law': cur_law, 'art_raw': None, 'art': None})
            else:
                for a in arts:
                    refs.append({'law': cur_law, 'art_raw': a[0], 'art': cn_to_int(a[0])})
    else:
        arts = ART_RE.findall(text)
        if arts:
            prefix = text.split('第')[0]
            prefix = re.sub(r'[，。、；：,;:]+$', '', prefix).strip()
            for a in arts:
                refs.append({'law': prefix if prefix else '(未具名法源)',
                             'art_raw': a[0], 'art': cn_to_int(a[0])})
    return refs, False

def load_entries(path):
    with open(path, encoding='utf-8') as f:
        d = json.load(f)
    if isinstance(d, list):
        return d, None
    for k in ('entries', 'data', 'items', 'records', 'rows'):
        if isinstance(d.get(k), list):
            meta = {kk: vv for kk, vv in d.items() if kk != k}
            return d[k], meta
    raise SystemExit('无法识别输入结构：期望 list 或含 entries/data/items 的对象')

def has_value(v):
    if v is None:
        return False
    if isinstance(v, str):
        return v.strip() != ''
    if isinstance(v, (list, dict)):
        return len(v) > 0
    return True

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--entries', required=True)
    ap.add_argument('--limits', required=True)
    ap.add_argument('--stat', action='store_true')
    args = ap.parse_args()

    with open(args.limits, encoding='utf-8') as f:
        limits = json.load(f)
    idx = LawIndex(limits)
    items, meta = load_entries(args.entries)

    total = len(items)
    ref_present = 0
    ref_with_article = 0
    law_only = 0
    nonlaw = 0
    over = []
    unknown_laws = Counter()
    unknown_items = set()
    unknown_but_has_article = Counter()
    nonlaw_source = 0
    nonlaw_source_items = set()

    for i, e in enumerate(items):
        if not isinstance(e, dict):
            continue
        lr = e.get('legalRef')
        if not has_value(lr):
            continue
        ref_present += 1
        eid = e.get('id') or e.get('entryId') or ('#%d' % i)
        refs, is_nonlaw = parse_legalref(lr)
        if is_nonlaw:
            nonlaw += 1
            continue
        got_article = False
        for r in refs:
            if idx.is_non_law(r['law']):
                nonlaw_source += 1
                nonlaw_source_items.add(eid)
                continue
            key, tot, status = idx.match(r['law'])
            if r['art'] is not None:
                got_article = True
            if status == 'unknown':
                uname = clean_law_name(r['law']) or r['law']
                unknown_laws[uname] += 1
                unknown_items.add(eid)
                if r['art'] is not None:
                    unknown_but_has_article[uname] += 1
                continue
            if tot is not None and r['art'] is not None and r['art'] > tot:
                over.append({
                    'id': eid, 'law': key, 'art_raw': r['art_raw'], 'art': r['art'],
                    'total': tot, 'limit_status': status,
                })
        if not got_article:
            law_only += 1
        else:
            ref_with_article += 1

    ratio = (float(ref_present) / total) if total else 0.0
    report = {
        'entries_file': args.entries,
        'limits_version': limits.get('version'),
        'limits_sources': len(limits.get('sources', [])),
        'limits_all_verified': all(
            (s.get('status') or '').lower() == 'verified' for s in limits.get('sources', [])
        ),
        'gate1_total_items': total,
        'gate2_legalRef_present': ref_present,
        'gate2_legalRef_present_ratio': round(ratio, 4),
        'gate2b_legalRef_with_article': ref_with_article,
        'gate2b_legalRef_with_article_ratio': round((float(ref_with_article) / total), 4) if total else 0.0,
        'gate3_unknown_law_item_count': len(unknown_items),
        'gate3_unknown_law_item_ratio': round((float(len(unknown_items)) / total), 4) if total else 0.0,
        'unknown_law_distinct': len(unknown_laws),
        'unknown_laws_top': unknown_laws.most_common(20),
        'unknown_laws_with_article_top': unknown_but_has_article.most_common(20),
        'a1_over_limit_verified': [x for x in over if x['limit_status'] == 'verified'],
        'a1_over_limit_provisional_only': [x for x in over if x['limit_status'] != 'verified'],
        'law_name_without_article': law_only,
        'nonlaw_placeholder': nonlaw,
        'nonlaw_source_refs': nonlaw_source,
        'nonlaw_source_entries': len(nonlaw_source_items),
        'batch_meta': {k: v for k, v in (meta or {}).items() if k in ('batch', 'as_of', 'baseline')},
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0

if __name__ == '__main__':
    sys.exit(main())
