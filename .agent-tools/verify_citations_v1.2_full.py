#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
风声知识底座 · 批量补链强制校验器（A1 / A2 / A3 / A4 / A5）
版本：v1.2（2026-12-22，小马丫交付；v1.0 完整版 + v1.1 法源状态增强合并）
  相对 v1.0 只加不改：law_limits 新增状态 no_articles（政策文件/通知，无条文结构）
  与 internal（内部制度，非公开）——二者 total 为 null，一律不参与 A1 越界判定，
  命中引用单列登记并在报告「四之二」披露，不计入「A1 已核」；stats 新增
  limits_counts_by_status / limits_all_verified / limits_verified_without_total /
  url_pending_sources / sources_needing_chain / no_article_source_* / internal_source_*。
  判定口径、输出文件名、--out/--probe/--cap 等参数与 v1.0 完全一致。
v1.1→v1.2 另修两处 v1.0 缺陷（不影响判定口径）：
  a) urls_of() 漏读 entries 的 `url` 字段（本批 515 条均带，指向所引法源官方页），
     导致 --probe 永远探不到 URL、urlVerifiedAt 恒空 → 已补入 `url`；
  b) urlVerifiedAt 原取 law_limits.json 的 date（停在 2026-12-21），与「实际探测日」不符
     → 改为 --probe 时取运行当天，未 probe 时该字段恒 null。
配套字典：DICTIONARY v1.3.10（urlVerifiedAt / refVerifiedAt 分立；同条文号上限 5；越界校验为强制项）

用途
----
对主库 entries.json 或任意 preview 批次文件做"引用可核性"体检，输出：
  out/pass_B.json           通过 A1+A2+A3 的条目（evidenceLevel=B 可核验依据，refVerifiedAt=null）
  out/pending_daihe.json    挂「待核」条目（越界 / 条文号解析失败 / 超 5 条被挤出）
  out/over_limit.csv        越界明细（可直接给人看）
  out/group_over5.csv       同条文号 >5 条明细（含场景代表性排序结果）
  out/verify_report.md      汇总报告
  out/stats.json            机器可读统计

判定口径（与 DICTIONARY v1.3.10 一致）
------------------------------------
A1 越界：条文号 > 法源总条数 → 挂「待核」，**不得刷 lastVerified**
A2 归一化：中文数字/阿拉伯数字统一为阿拉伯数字后重算唯一 (法源, 条文号) 对
A3 上限：同一 (法源, 条文号) 覆盖 >5 条时，按场景代表性取 5 条，其余留 B 池不进 A
A4 锚点：本脚本只做 URL 形态体检（--probe 可探 HTTP 状态），**不做条文级锚定**；
         A4 未完成前不得输出「已核验依据（A）」
A5 双字段：urlVerifiedAt（URL 可达核验日）/ refVerifiedAt（条文号+内容对应核验日）分立，
         本脚本只可能填 urlVerifiedAt，refVerifiedAt 恒为 null；A 级只认 refVerifiedAt

CASE 口径：entryType=CASE 且无案号（caseRef 空）→ evidenceLabel 只能是「法条依据」，禁止「判例」

⚠️ 法源总条数来自 --limits 配置文件的 total 字段，且文件内每条带 status：
   verified   = 已对官方全文逐条确认（可直接用于 A1 阻断判定）
   provisional= 初判值，未经官方全文逐条确认（**只作越界候选提示，不作最终判决**）
   缺省       = 未收录，脚本标 UNKNOWN_LIMIT，不判越界，进配置补齐清单

用法
----
  # 1) 只看分布，不改任何东西（默认 dry）
  python3 verify_citations.py --entries ../../data/entries.json --limits law_limits.json --stat

  # 2) 出报告 + preview（不写主库）
  python3 verify_citations.py --entries ../../data/entries.json --limits law_limits.json --out out

  # 3) 附带 URL 可达探测（网络）
  python3 verify_citations.py --entries preview.json --limits law_limits.json --out out --probe

退出码：0 正常；2 参数/文件错误
"""

import argparse
import json
import os
import re
import sys
import csv
import unicodedata
from collections import Counter, defaultdict

CN_DIGIT = {'零': 0, '〇': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4,
            '五': 5, '六': 6, '七': 7, '八': 8, '九': 9}
CN_UNIT = {'十': 10, '百': 100, '千': 1000}
ART_RE = re.compile(r'第\s*([0-9０-９零〇一二两三四五六七八九十百千]+)\s*条'
                    r'(?:\s*第\s*([0-9０-９零〇一二两三四五六七八九十百千]+)\s*款)?')
LAW_RE = re.compile(r'《([^》]{1,60})》')
# 明确"无具名法条"的占位文本，不计入越界统计
NON_LAW_TOKENS = ('无直接法条', '行业通行做法', '行业惯例', '无', '待核', 'N/A')


# ---------------------------------------------------------------- 数字解析
def to_halfwidth(s):
    return unicodedata.normalize('NFKC', s)


def cn_to_int(s):
    """中文数字/阿拉伯数字 → int；解析失败返回 None。支持 十五/一百零五/一千二百六十。"""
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


# ---------------------------------------------------------------- 法源匹配
def clean_law_name(name):
    n = to_halfwidth(name).strip()
    n = n.replace('《', '').replace('》', '')
    n = n.replace('中华人民共和国', '')
    n = re.sub(r'\s+', '', n)
    return n


class LawIndex(object):
    def __init__(self, limits):
        self.entries = []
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
                'basis': src.get('basis', ''),
                'source_url': src.get('source_url', ''),
            })

    def match(self, raw_name):
        """返回 (key, total, status) ；未收录返回 (raw_name, None, 'unknown')。"""
        n = clean_law_name(raw_name)
        if not n:
            return (raw_name, None, 'unknown')
        best = None
        for e in self.entries:
            for nm in e['names']:
                if n == nm:
                    return (e['key'], e['total'], e['status'])
                if best is None and (n.startswith(nm) or nm.startswith(n) or nm in n):
                    # 长名优先（避免"民法典"吃掉"民法典担保制度解释"）
                    best = (e, len(nm))
                elif best is not None and (n.startswith(nm) or nm.startswith(n) or nm in n):
                    if len(nm) > best[1]:
                        best = (e, len(nm))
        if best:
            e = best[0]
            return (e['key'], e['total'], e['status'])
        return (raw_name, None, 'unknown')

    def missing(self, raw_name):
        return len(clean_law_name(raw_name)) > 1


# ---------------------------------------------------------------- legalRef 解析
def parse_legalref(value):
    """legalRef 可能是 str / list / None。返回 (refs, is_nonlaw)
    refs = [{'law': 原名, 'law_key':..., 'total':..., 'limit_status':..., 'art_raw':..., 'art': int|None}]
    """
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
        # 逐《法源》块，取其到下一个《 之间文本里的条号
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


# ---------------------------------------------------------------- 场景代表性排序
def representativeness_score(entry):
    """同条文号超 5 时的取 5 排序依据（分高者保留）。
    权重：真案号 > 官方/判例 authority > 有 source_url > 有 caveat > 有 consumerQ > 非占位名
    """
    s = 0.0
    caseRef = entry.get('caseRef')
    if caseRef and str(caseRef).strip() and '占位' not in str(caseRef):
        s += 3
    auth = (entry.get('authority') or '').lower()
    s += {'official': 2, 'court': 2, 'data': 1.5, 'industry': 0.5}.get(auth, 0)
    if any_http(entry.get('source_url')):
        s += 2
    if entry.get('caveat'):
        s += 1
    if entry.get('consumerQ'):
        s += 0.5
    if entry.get('consumerBenefit'):
        s += 0.5
    # 场景多样性在分组内另算（domain 去重加分在 build 时处理）
    return s


def any_http(v):
    if not v:
        return False
    if isinstance(v, list):
        return any('http' in str(x) for x in v)
    return 'http' in str(v)


def urls_of(entry):
    out = []
    # v1.2 修正：v1.0 漏了 entries 的 `url` 字段（本批 515 条均带该字段，指向所引法源官方页），
    # 导致 --probe 恒探不到 URL、urlVerifiedAt 全空。此处补入，其余来源保持原样。
    for f in ('url', 'source_url', 'dataRef', 'caseRef'):
        v = entry.get(f)
        if not v:
            continue
        items = v if isinstance(v, list) else [v]
        for it in items:
            for m in re.finditer(r'https?://[^\s，；、）)]+', str(it)):
                out.append(m.group(0))
    return out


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


# ---------------------------------------------------------------- 主流程
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--entries', required=True, help='entries.json 或 preview 批次文件')
    ap.add_argument('--limits', required=True, help='法源总条数配置 law_limits.json')
    ap.add_argument('--out', default=None, help='输出目录（不填则只看报告不写文件）')
    ap.add_argument('--stat', action='store_true', help='只打印法源/条号分布，辅助补配置')
    ap.add_argument('--cap', type=int, default=5, help='同条文号上限，默认 5（A3）')
    ap.add_argument('--probe', action='store_true', help='对 URL 做 HTTP 可达探测，填 urlVerifiedAt')
    ap.add_argument('--probe-timeout', type=float, default=8.0)
    ap.add_argument('--limit-report', type=int, default=30, help='报告里每类明细展示条数')
    ap.add_argument('--strict-unchecked', action='store_true',
                    help='严口径：引用未收录法源（A1 无法判定）的条目打 A1_UNCHECKED_LAW 并挂「待核」，默认关闭')
    args = ap.parse_args()

    entries, meta = load_entries(args.entries)
    limits = json.load(open(args.limits, encoding='utf-8'))
    idx = LawIndex(limits)

    # ---------- 解析与 A1 ----------
    rows = []
    law_counter = Counter()          # 法源出现次数（带条号）
    unknown_laws = Counter()         # 未收录法源
    provisional_hit = Counter()      # 用初判值判出越界的法源
    parse_fail = []
    nonlaw = 0
    no_ref = 0
    # v1.2 新增：无条文结构 / 非公开法源的引用登记（total 为 null，不参与 A1 越界判定）
    no_article_refs = Counter()
    internal_refs = Counter()
    no_article_items = set()
    internal_items = set()

    for e in entries:
        refs, is_nonlaw = parse_legalref(e.get('legalRef'))
        if is_nonlaw:
            nonlaw += 1
        if not refs:
            no_ref += 1
            rows.append({'entry': e, 'refs': [],
                         'flags': ['NONLAW_PLACEHOLDER' if is_nonlaw else 'NO_ARTICLE_REF']})
            continue
        flags = []
        resolved = []
        for r in refs:
            key, total, status = idx.match(r['law'])
            r2 = dict(r)
            r2['law_key'] = key
            r2['total'] = total
            r2['limit_status'] = status
            if status == 'unknown' and idx.missing(r['law']):
                unknown_laws[key] += 1
            if status == 'no_articles':
                # 政策文件/通知类：无条文结构，按文号锚定；不做 A1 越界判定
                no_article_refs[key] += 1
                no_article_items.add(e.get('id'))
            elif status == 'internal':
                # 内部制度：非公开法源，无官方源可比对；不做 A1 越界判定
                internal_refs[key] += 1
                internal_items.add(e.get('id'))
            if r['art_raw'] is None:
                flags.append('LAW_ONLY')          # 只引法源名、无条文号：不可锚定，不能进 B
            elif r['art'] is None:
                flags.append('ART_PARSE_FAIL')    # 有「第X条」字样但数字解析不出来
                parse_fail.append((e.get('id'), r.get('art_raw')))
            elif args.strict_unchecked and status == 'unknown' and r['art'] is not None:
                # 严口径：法源未收录 → A1 无法判定，按未校验处理，不得进 B
                law_counter[key] += 1
                flags.append('A1_UNCHECKED_LAW')
            elif total:
                law_counter[key] += 1
                if r['art'] > total:
                    r2['over_limit'] = True
                    if status == 'verified':
                        flags.append('A1_OVER_LIMIT')
                    else:
                        flags.append('A1_OVER_LIMIT_PROVISIONAL')
                        provisional_hit[key] += 1
                elif r['art'] <= 0:
                    flags.append('A1_BAD_ARTICLE')
            else:
                law_counter[key] += 1
            resolved.append(r2)
        rows.append({'entry': e, 'refs': resolved, 'flags': flags})

    # ---------- A2 归一化重算唯一对 ----------
    pairs_raw, pairs_norm = set(), set()
    per_law_pairs = defaultdict(lambda: {'raw': set(), 'norm': set()})
    for row in rows:
        for r in row['refs']:
            if r['art'] is None:
                continue
            law = r['law_key']
            pairs_raw.add((law, (r['art_raw'] or '').strip()))
            pairs_norm.add((law, r['art']))
            per_law_pairs[law]['raw'].add((r['art_raw'] or '').strip())
            per_law_pairs[law]['norm'].add(r['art'])

    # ---------- A3 同条文号上限 ----------
    groups = defaultdict(list)
    for row in rows:
        e = row['entry']
        block_reason = None
        if any(f.startswith('A1_OVER_LIMIT') or f in ('ART_PARSE_FAIL', 'A1_BAD_ARTICLE')
               for f in row['flags']):
            block_reason = 'A1' if any(f.startswith('A1_OVER') for f in row['flags']) else 'PARSE'
        for r in row['refs']:
            if r['art'] is None:
                continue
            groups[(r['law_key'], r['art'])].append((row, r['art_raw']))

    overflow_groups = {}
    keep_ids = set()
    push_ids = {}
    for gk, items in groups.items():
        if len(items) <= args.cap:
            for row, _ in items:
                keep_ids.add(id(row['entry']))
            continue
        # 排序：分数高者进 5；同分按 domain 多样性依次补
        scored = sorted(items, key=lambda it: (-representativeness_score(it[0]['entry']),
                                               str(it[0]['entry'].get('id'))))
        chosen, seen_domain = [], set()
        for row, art_raw in scored:
            if len(chosen) >= args.cap:
                break
            dom = (row['entry'].get('domain') or '')
            if dom and dom in seen_domain and len(chosen) < args.cap:
                # 先放过一次，第二轮补
                continue
            chosen.append(row)
            seen_domain.add(dom)
        if len(chosen) < args.cap:
            for row, art_raw in scored:
                if len(chosen) >= args.cap:
                    break
                if row in chosen:
                    continue
                chosen.append(row)
        chosen_ids = set(id(r['entry']) for r in chosen)
        overflow_groups[gk] = {
            'total': len(items),
            'kept': [r['entry'].get('id') for r in chosen],
            'pushed': [r['entry'].get('id') for r, _ in items if id(r['entry']) not in chosen_ids],
        }
        for row, _ in items:
            if id(row['entry']) in chosen_ids:
                keep_ids.add(id(row['entry']))
            else:
                push_ids.setdefault(id(row['entry']), []).append(gk)

    # ---------- A5 与归类 ----------
    probe_cache = {}
    if args.probe:
        import urllib.request
        def probe(u):
            if u in probe_cache:
                return probe_cache[u]
            ok = False
            try:
                req = urllib.request.Request(u, method='HEAD',
                                             headers={'User-Agent': 'Mozilla/5.0'})
                with urllib.request.urlopen(req, timeout=args.probe_timeout) as resp:
                    ok = 200 <= resp.status < 400
            except Exception:
                try:
                    req = urllib.request.Request(u, headers={'User-Agent': 'Mozilla/5.0'})
                    with urllib.request.urlopen(req, timeout=args.probe_timeout) as resp:
                        ok = 200 <= resp.status < 400
                except Exception:
                    ok = False
            probe_cache[u] = ok
            return ok

    # v1.2：urlVerifiedAt 记的是「URL 实际探测成功的当天」，必须取运行日；
    # 没有 --probe 时该字段恒为 null，today 仅作兜底展示，回落到法源表 date。
    import datetime
    today = datetime.date.today().isoformat() if args.probe else (limits.get('date') or '')
    pass_b, pending, law_only, no_ref_list = [], [], [], []
    for row in rows:
        e = row['entry']
        flags = list(row['flags'])
        if id(e) in push_ids:
            flags.append('A3_OVER_CAP_PUSHED')
        blocking = [f for f in flags if f.startswith('A1_') or f == 'ART_PARSE_FAIL']
        if 'LAW_ONLY' in flags and not blocking:
            level = 'LAW_ONLY'
        elif 'NO_ARTICLE_REF' in flags or 'NONLAW_PLACEHOLDER' in flags:
            level = 'NO_REF'
        elif blocking or 'A3_OVER_CAP_PUSHED' in flags:
            level = 'PENDING'
        else:
            level = 'B'
        entry_out = json.loads(json.dumps(e, ensure_ascii=False))
        urls = urls_of(e)
        url_ok = None
        if args.probe and urls:
            url_ok = all(probe(u) for u in urls)
        entry_out['urlVerifiedAt'] = today if (args.probe and url_ok) else None
        entry_out['refVerifiedAt'] = None            # A5：本批未做条文级核验，恒空
        entry_out['evidenceLevel'] = level
        is_case = (e.get('entryType') == 'CASE')
        has_case_no = bool(e.get('caseRef')) and '占位' not in str(e.get('caseRef'))
        entry_out['evidenceLabel'] = ('判例' if (is_case and has_case_no) else '法条依据')
        entry_out['audit'] = {
            'batch': '第103批_batch2修正_20261221',
            'dictionary': 'v1.3.10',
            'flags': flags,
            'a1_checked_against': [{'law': r['law_key'], 'total': r['total'],
                                    'limit_status': r['limit_status'],
                                    'art': r['art']} for r in row['refs']],
            'a3_pushed_groups': ['%s#%s' % (k[0], k[1]) for k in push_ids.get(id(e), [])],
            'note': 'evidenceLevel=B 仅表示 A1+A2+A3 通过；refVerifiedAt 为空即未做条文级核验，不得显示为「已核验依据（A）」',
        }
        if level == 'B':
            pass_b.append(entry_out)
        elif level == 'LAW_ONLY':
            law_only.append(entry_out)
        elif level == 'NO_REF':
            no_ref_list.append(entry_out)
        else:
            pending.append(entry_out)

    # ---------- 统计 ----------
    stats = {
        'input': os.path.abspath(args.entries),
        'input_meta': meta,
        'total_entries': len(entries),
        'no_article_ref': no_ref,
        'nonlaw_placeholder': nonlaw,
        'a1_over_limit_verified': sum(1 for r in rows if 'A1_OVER_LIMIT' in r['flags']),
        'a1_over_limit_provisional': sum(1 for r in rows if 'A1_OVER_LIMIT_PROVISIONAL' in r['flags']),
        'art_parse_fail': sum(1 for r in rows if 'ART_PARSE_FAIL' in r['flags']),
        'a1_unchecked_entries': sum(1 for r in rows if 'A1_UNCHECKED_LAW' in r['flags']),
        'a2_pairs_raw': len(pairs_raw),
        'a2_pairs_normalized': len(pairs_norm),
        'a2_collapsed': len(pairs_raw) - len(pairs_norm),
        'a3_groups': len(groups),
        'a3_groups_over_cap': len(overflow_groups),
        'a3_entries_pushed': len(push_ids),
        'a3_entries_covered_by_over_cap_groups':
            sum(v['total'] for v in overflow_groups.values()),
        'pass_B': len(pass_b),
        'pending': len(pending),
        'law_only': len(law_only),
        'no_ref': len(no_ref_list),
        'unknown_law_refs': sum(unknown_laws.values()),
        'unknown_laws': dict(unknown_laws.most_common(60)),
        'provisional_over_limit_hits': dict(provisional_hit.most_common(60)),
        'law_coverage_top': dict(law_counter.most_common(40)),
        'limits_version': limits.get('version'),
        # ---- v1.2 新增：法源表状态盘点与缺口披露 ----
        'limits_sources': len(limits.get('sources', [])),
        'limits_counts_by_status': dict(Counter(
            (s.get('status') or 'provisional').lower() for s in limits.get('sources', []))),
        'limits_verified_without_total': [
            s.get('key') for s in limits.get('sources', [])
            if (s.get('status') or '').lower() == 'verified' and s.get('total') is None],
        'limits_all_verified': not any(
            (s.get('status') or '').lower() == 'verified' and s.get('total') is None
            for s in limits.get('sources', [])),
        'url_pending_sources': [s.get('key') for s in limits.get('sources', [])
                                if s.get('url_pending')],
        'sources_needing_chain': [s.get('key') for s in limits.get('sources', [])
                                  if not (s.get('source_url') or '').strip()],
        'no_article_source_items': len(no_article_items),
        'no_article_source_refs': dict(no_article_refs.most_common(20)),
        'internal_source_items': len(internal_items),
        'internal_source_refs': dict(internal_refs.most_common(20)),
    }

    if args.stat:
        print(json.dumps(stats, ensure_ascii=False, indent=2))
        print('\n=== 未收录法源 TOP（需补 law_limits.json）===')
        for k, v in unknown_laws.most_common(30):
            print('%6d  %s' % (v, k))
        print('\n=== 有覆盖法源 TOP ===')
        for k, v in law_counter.most_common(30):
            print('%6d  %s' % (v, k))
        return

    if not args.out:
        print(json.dumps(stats, ensure_ascii=False, indent=2))
        print('\n(未指定 --out，未写任何文件)')
        return

    os.makedirs(args.out, exist_ok=True)
    with open(os.path.join(args.out, 'pass_B.json'), 'w', encoding='utf-8') as f:
        json.dump({'count': len(pass_b), 'entries': pass_b}, f, ensure_ascii=False, indent=1)
    with open(os.path.join(args.out, 'pending_daihe.json'), 'w', encoding='utf-8') as f:
        json.dump({'count': len(pending), 'entries': pending}, f, ensure_ascii=False, indent=1)
    with open(os.path.join(args.out, 'law_only.json'), 'w', encoding='utf-8') as f:
        json.dump({'count': len(law_only), 'entries': law_only}, f, ensure_ascii=False, indent=1)
    with open(os.path.join(args.out, 'no_ref.json'), 'w', encoding='utf-8') as f:
        json.dump({'count': len(no_ref_list), 'entries': no_ref_list}, f, ensure_ascii=False, indent=1)
    with open(os.path.join(args.out, 'stats.json'), 'w', encoding='utf-8') as f:
        json.dump(stats, f, ensure_ascii=False, indent=2)

    with open(os.path.join(args.out, 'over_limit.csv'), 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f)
        w.writerow(['entry_id', '法源', '条文号原文', '归一化条号', '法源总条数',
                    '上限配置状态', 'entryType', 'domain', 'name'])
        for row in rows:
            for r in row['refs']:
                if r.get('over_limit'):
                    e = row['entry']
                    w.writerow([e.get('id'), r['law_key'], r['art_raw'], r['art'], r['total'],
                                r['limit_status'], e.get('entryType'), e.get('domain'),
                                (e.get('name') or '')[:60]])

    with open(os.path.join(args.out, 'group_over5.csv'), 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f)
        w.writerow(['法源', '归一化条号', '覆盖条数', '保留(进A候选)条数', '被挤出条数'])
        for gk, info in sorted(overflow_groups.items(), key=lambda kv: -kv[1]['total']):
            w.writerow([gk[0], gk[1], info['total'], len(info['kept']), len(info['pushed'])])

    # ---------- 报告 ----------
    def pct(a, b):
        return ('%.1f%%' % (100.0 * a / b)) if b else '-'

    L = []
    L.append('# 引用可核性校验报告（A1/A2/A3/A4/A5）\n')
    L.append('- 输入文件：`%s`' % os.path.abspath(args.entries))
    L.append('- 条目总数：**%d**' % len(entries))
    L.append('- 法源条数配置：`%s`（version %s）' % (args.limits, limits.get('version')))
    L.append('- 字典口径：v1.3.10；同条文号上限 %d；URL 探测：%s\n' % (args.cap, '开' if args.probe else '关（默认）'))
    L.append('## 一、总账\n')
    L.append('| 指标 | 条数 | 占全库 |')
    L.append('|---|---|---|')
    L.append('| 仅法源名、无条文号（不可锚定，不进 B） | %d | %s |' % (len(law_only), pct(len(law_only), len(entries))))
    L.append('| 无具名引用（行业惯例/无直接法条/空） | %d | %s |' % (len(no_ref_list), pct(len(no_ref_list), len(entries))))
    L.append('| A1 越界（法源总条数=已核 verified） | **%d** | %s |' % (stats['a1_over_limit_verified'], pct(stats['a1_over_limit_verified'], len(entries))))
    L.append('| A1 越界（仅初判值 provisional，待官方核验） | %d | %s |' % (stats['a1_over_limit_provisional'], pct(stats['a1_over_limit_provisional'], len(entries))))
    L.append('| 条文号解析失败（ART_PARSE_FAIL） | %d | %s |' % (stats['art_parse_fail'], pct(stats['art_parse_fail'], len(entries))))
    L.append('| A1 无法判定（引用法源未收录条数表，严口径挂待核） | %d | %s |' % (stats.get('a1_unchecked_entries', 0), pct(stats.get('a1_unchecked_entries', 0), len(entries))))
    L.append('| A2 唯一(法源,条号)对（未归一化） | %d | — |' % stats['a2_pairs_raw'])
    L.append('| A2 唯一(法源,条号)对（归一化后） | **%d** | — |' % stats['a2_pairs_normalized'])
    L.append('| A2 归一化合并掉的重号 | %d | — |' % stats['a2_collapsed'])
    L.append('| A3 超 5 条的 (法源,条号) 组 | **%d** | — |' % stats['a3_groups_over_cap'])
    L.append('| 超 5 组覆盖条目数 | %d | %s |' % (stats['a3_entries_covered_by_over_cap_groups'], pct(stats['a3_entries_covered_by_over_cap_groups'], len(entries))))
    L.append('| 被挤出（留 B 池不进 A）条目 | %d | %s |' % (stats['a3_entries_pushed'], pct(stats['a3_entries_pushed'], len(entries))))
    L.append('| **通过 A1+A2+A3，可放 B 级** | **%d** | %s |' % (stats['pass_B'], pct(stats['pass_B'], len(entries))))
    L.append('| 挂「待核」 | **%d** | %s |' % (stats['pending'], pct(stats['pending'], len(entries))))
    L.append('')
    L.append('> A5 说明：本次只可能填 `urlVerifiedAt`（且需 --probe 实测可达），`refVerifiedAt` 恒为 null。'
             '`refVerifiedAt` 全空 ⇒ 全库「已核验依据（A）」仍为 **0 条**，不得对外宣称"每句话可点开看依据"。\n')

    L.append('## 二、A1 越界明细（已核法源，阻断项）\n')
    over_by_law = defaultdict(lambda: [0, 0])
    for row in rows:
        for r in row['refs']:
            if r.get('over_limit'):
                k = (r['law_key'], r['limit_status'])
                over_by_law[k][0] += 1
    if over_by_law:
        L.append('| 法源 | 上限配置状态 | 越界条数 |')
        L.append('|---|---|---|')
        for (law, st), v in sorted(over_by_law.items(), key=lambda kv: -kv[1][0]):
            L.append('| %s | %s | %d |' % (law, st, v[0]))
    else:
        L.append('（无）')
    L.append('')

    L.append('## 三、A3 同条文号超 5 条 TOP%d\n' % args.limit_report)
    if overflow_groups:
        L.append('| 法源 | 条号 | 覆盖条数 | 保留 | 挤出 |')
        L.append('|---|---|---|---|---|')
        for gk, info in sorted(overflow_groups.items(), key=lambda kv: -kv[1]['total'])[:args.limit_report]:
            L.append('| %s | %d | %d | %d | %d |' % (gk[0], gk[1], info['total'],
                                                     len(info['kept']), len(info['pushed'])))
    else:
        L.append('（无）')
    L.append('')

    L.append('## 四、法源条数配置缺口\n')
    if unknown_laws:
        L.append('以下法源在 `law_limits.json` 中无收录，**未参与 A1 判定**，需补 `total` 后才能核：\n')
        L.append('| 引用次数 | 法源名 |')
        L.append('|---|---|')
        for k, v in unknown_laws.most_common(40):
            L.append('| %d | %s |' % (v, k))
    else:
        L.append('（无缺口）')
    L.append('')
    if provisional_hit:
        L.append('以下法源的 `total` 为 **provisional / 初判值**，其越界结论只作候选提示，'
                 '须以官方全文条数复核后方可阻断：\n')
        L.append('| 命中越界条数 | 法源 |')
        L.append('|---|---|')
        for k, v in provisional_hit.most_common(40):
            L.append('| %d | %s |' % (v, k))
        L.append('')

    L.append('## 四之二、无条文结构 / 非公开法源的引用（不参与 A1 越界判定）\n')
    _na = [s for s in limits.get('sources', [])
           if (s.get('status') or '').lower() in ('no_articles', 'internal')]
    L.append('法源表共 %d 部：%s。其中 `total` 为 null 的 %d 部无法做条号越界比对，'
             '命中引用一律单列，**不得据此计入「A1 已核」**。\n' % (
                 len(limits.get('sources', [])),
                 '、'.join('%s %d 部' % (k, v) for k, v in sorted(
                     Counter((s.get('status') or 'provisional').lower()
                             for s in limits.get('sources', [])).items())),
                 len(_na)))
    if _na:
        L.append('| 法源 | 状态 | 本批命中引用数 | 官方源链接 |')
        L.append('|---|---|---|---|')
        for s in _na:
            k = s.get('key')
            st = (s.get('status') or '').lower()
            cnt = no_article_refs.get(k, 0) if st == 'no_articles' else internal_refs.get(k, 0)
            L.append('| %s | %s | %d | %s |' % (
                k, st, cnt, s.get('source_url') or '**无（非公开）**'))
    else:
        L.append('（无）')
    L.append('')

    L.append('## 五、输出文件\n')
    L.append('- `pass_B.json`：%d 条，`evidenceLevel=B`，`refVerifiedAt=null`' % len(pass_b))
    L.append('- `pending_daihe.json`：%d 条，挂「待核」，**不得刷 lastVerified**' % len(pending))
    L.append('- `law_only.json`：%d 条，只引法源名无条文号，需补条号后方可评级' % len(law_only))
    L.append('- `no_ref.json`：%d 条，无具名引用（行业惯例/无直接法条/空）' % len(no_ref_list))
    L.append('- `over_limit.csv` / `group_over5.csv`：给人看的明细')
    L.append('- `stats.json`：机器可读统计')
    L.append('')
    L.append('## 六、放行边界（写进交接说明）\n')
    L.append('1. 通过本脚本 ≠ 可标「已核验依据（A）」。A 级唯一入口是 `refVerifiedAt` 有值，'
             '本脚本不填该字段。')
    L.append('2. A4 未完成（flk.npc.gov.cn 单条锚点或「条文号→PDF 页码」映射表）前，'
             '`pass_B.json` 只能做「可核验依据（B）」。')
    L.append('3. `entryType=CASE` 且 `caseRef` 无真案号 → `evidenceLabel=法条依据`，'
             '禁止标「判例」（脚本已强制改写）。')
    L.append('4. 越界 152 条口径：其中以 `status=provisional` 法源判出的部分，'
             '须先确认该法源总条数，再决定剔除或挂「待核」。')

    with open(os.path.join(args.out, 'verify_report.md'), 'w', encoding='utf-8') as f:
        f.write('\n'.join(L))

    print(json.dumps({k: v for k, v in stats.items()
                      if k not in ('unknown_laws', 'law_coverage_top')},
                     ensure_ascii=False, indent=2))
    print('\n输出目录：%s' % os.path.abspath(args.out))


if __name__ == '__main__':
    sys.exit(main())
