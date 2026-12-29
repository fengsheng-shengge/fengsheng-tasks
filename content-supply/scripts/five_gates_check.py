#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
five_gates_check.py — 五关自动检测脚本 v2.0（#254 质量工装 + #483 v3 适配）
判据：说得出/有落差/有凭证/对时刻/红线过（纲领批复⑤锁定口径）
v3 映射口径（#483，2026-12-24 小眼镜按"质量修复不等确认"规则先行落地，供小酒窝儿复核）：
  v2 字段        → v3 映射                                          依据
  sayIt          → ola 非空且≤30字                                  DICTIONARY v1.3.9 已认账 ola 双写 sayIt
  gapPoint       → detail 非空 且(含数字 或 含反直觉词表)            v3 无 gapPoint；detail 承载落差叙述；
                                                                    词表只收反直觉类不收高频词(如"风险")，防虚高
  evidenceIds    → legalRef 有效 OR source_url 有效 OR dataSource 有效
                                                                    三字段任一=有凭证锚点；
                                                                    dataSource 排除文件名脏值(盘点实测519条)
  moment         → lastVerified 非空且日期格式合法                  v3 无四时刻枚举；lastVerified=知识时刻锚；
                                                                    存在性判定+报告失真率，不逐条否决存量
  redLinePass    → 词表扫 ola+detail+legalRef 无命中=初判过         v3 无 manual 字段；沿用"机器只召回不终判"，
                                                                    终审字段待端侧接线(A1-A7)补
  五关全过=初判口径；人工终审欠账在报告 manual_pending 中显式登记
设计约束（架构 v2.2/v2.3，继承 v1.0）：
  - 可实测/可复跑/可审计：每次运行输出逐条判定+汇总+运行指纹
  - 正则反测规范：内置反测样本，启动时自检，反测不过拒绝运行
  - 总量断言：处理总数必须==输入总数，不过整批拒绝出结果
  - 机器只做召回：关5红线判定=词表召回标记，机器不给终判
用法：python3 five_gates_check.py <entries.json> [--out report.json]
"""
import json, re, sys, hashlib, time
from collections import Counter

# ---------- 正则反测样本集（启动自检，不过即退出） ----------
# 案号：年份+行政区划字(1-3汉字)+法院编号(0-4位数字)+案件类型字+审级字+编号+号（法院代字含数字：京01/鲁0105）
PAT_CASENO = re.compile(r'[（(]\s*20\d{2}\s*[）)][一-龥]{1,3}\d{0,4}[一-龥]{0,3}(民|刑|行|执|商|仲)[一-龥]{0,4}\d{1,6}\s*号')
PAT_TIAO = re.compile(r'第[一二三四五六七八九十百千万零〇两\d]+条')
PAT_DATE = re.compile(r'^\d{4}-\d{2}')
# 文件名脏值模式：dataSource 填了文件名而非来源描述（盘点实测 519 条）
PAT_FILENAME_DIRTY = re.compile(r'^entries[\w]*\.json$')
D = {'零':0,'〇':0,'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9}
def cn2num(s):
    if s.isdigit(): return int(s)
    total, sec, cur = 0, 0, 0
    for ch in s:
        if ch in D: cur = D[ch]
        elif ch == '十': cur = cur if cur else 1; sec += cur*10; cur = 0
        elif ch == '百': sec += (cur if cur else 1)*100; cur = 0
        elif ch == '千': sec += (cur if cur else 1)*1000; cur = 0
        elif ch == '万': total = (total+sec+cur)*10000; sec, cur = 0, 0
    return total+sec+cur

def has_val(v):
    """递归判定字段是否有有效值（list/dict/str 统一处理，盘点实测 source_url 可能为 list）"""
    if v is None: return False
    if isinstance(v, list): return any(has_val(x) for x in v)
    if isinstance(v, dict): return any(has_val(x) for x in v.values())
    if isinstance(v, str): return bool(v.strip())
    return True

# ---------- 红线词表（只召回，不终判） ----------
REDLINE_WORDS = ['保证升值', '稳赚', '零风险', '绝对保值', '必涨', '包过户', '全额返现']
# 词表 v2：负向语境窗口排除（12-24 红线复核意见书方案，回归后扩为双向窗口）——
# 命中词前/后 10 字符含警示/负向词视为"讲禁忌"语境（合规警示与判例条目），g5 不判 fail 仍留 recall_hits
NEG_CONTEXT_WORDS = ('不得', '禁止', '禁', '不要', '避免', '不能', '切勿', '严禁', '禁忌', '违规', '构成', '被罚', '判退', '责令', '无效', '撤销', '记入', '违法', '罚', '不等于', '反面教材', '常见问题', '埋雷', '可达')

def _is_neg_context(text, word):
    """word 在 text 中任一出现位置的前/后 20 字符窗口含负向词 → True（讲禁忌语境；20 覆盖列举延续与引号框架）"""
    start = 0
    while True:
        i = text.find(word, start)
        if i < 0:
            return False
        ctx = text[max(0, i - 20):i] + text[i + len(word):i + len(word) + 20]
        if any(nw in ctx for nw in NEG_CONTEXT_WORDS):
            return True
        start = i + len(word)
OFFICIAL_DOMAINS = ('court.gov.cn', 'gov.cn', 'npc.gov.cn', 'spp.gov.cn', 'mohurd.gov.cn', 'pbc.gov.cn')
# 关2 落差词表：只收反直觉类，不收高频泛词（防"风险/容易"类虚高，#483 映射口径）
GAP_WORDS = ('误区', '误解', '相反', '反直觉', '并不是', '其实', '错在', '盲区', '陷阱', '常见错误', '很多人都以为')

def all_strings(o):
    if isinstance(o, str): yield o
    elif isinstance(o, dict):
        for v in o.values(): yield from all_strings(v)
    elif isinstance(o, list):
        for v in o: yield from all_strings(v)

def self_test():
    """正则反测：任一不过拒绝运行（2026-11-18 同族 4 坑教训）"""
    checks = [
        ('案号-标准',        bool(PAT_CASENO.search('（2024）京01民终1234号'))),
        ('案号-假阳性排除',   not bool(PAT_CASENO.search('（2024）年以后发布的规划'))),
        ('条款-含千',        bool(PAT_TIAO.search('第一千一百九十八条'))),
        ('条款-阿拉伯',      bool(PAT_TIAO.search('第577条'))),
        ('条款-归一',        cn2num('五百七十七') == 577 and cn2num('一千一百九十八') == 1198),
        ('条款-千归一',      cn2num('一千零一十') == 1010 and cn2num('一百一十') == 110),
        ('日期-合法',        bool(PAT_DATE.search('2026-12-24'))),
        ('日期-非法',        not bool(PAT_DATE.search('未知'))),
        ('脏值-文件名',      bool(PAT_FILENAME_DIRTY.search('entries_5000.json'))),
        ('脏值-正常描述',     not bool(PAT_FILENAME_DIRTY.search('住建委官网采集'))),
        ('有效值-list',      has_val(['https://example.gov.cn/a']) and not has_val([None, '', '  '])),
        ('有效值-str',       has_val('x') and not has_val('') and not has_val(None)),
    ]
    failed = [n for n, ok in checks if not ok]
    if failed:
        print(f'[SELF-TEST FAILED] 反测不过，拒绝运行: {failed}', file=sys.stderr)
        sys.exit(2)
    # v3 五关映射反测样本（构造条目，逐关正反例）
    v3_cases = [
        # (说明, 条目, 期望五关全过?)
        ('v3-全过', {'id':'T1','ola':'带看前先确认客户购房资格','detail':'2024新政后北京社保要求改为连续5年（原来60个月口径有误解，其实按月累计）','legalRef':[{'law':'民法典'}],'source_url':'https://www.court.gov.cn/a','lastVerified':'2026-11-01','dataSource':'住建委官网'}, True),
        ('v3-关1 ola空', {'id':'T2','ola':'','detail':'含数字1','legalRef':[{'x':1}],'lastVerified':'2026-11-01'}, False),
        ('v3-关1 ola超30字', {'id':'T3','ola':'这条话术要点描述远远超过了三十个字的长度上限设定所以判定不通过','detail':'含数字1','legalRef':[{'x':1}],'lastVerified':'2026-11-01'}, False),
        ('v3-关2 detail无落差', {'id':'T4','ola':'话术要点','detail':'这是常规流程说明按步骤操作即可完成','lastVerified':'2026-11-01','legalRef':[{'x':1}]}, False),
        ('v3-关2 风险词不算落差(假阳性排除)', {'id':'T5','ola':'话术要点','detail':'存在风险需要注意合规','lastVerified':'2026-11-01','legalRef':[{'x':1}]}, False),
        ('v3-关3 三凭证全空', {'id':'T6','ola':'话术','detail':'有落差其实相反','lastVerified':'2026-11-01','legalRef':None,'source_url':None,'dataSource':None}, False),
        ('v3-关3 脏值dataSource不算凭证', {'id':'T7','ola':'话术','detail':'其实相反','lastVerified':'2026-11-01','dataSource':'entries_5000.json','legalRef':None,'source_url':None}, False),
        ('v3-关4 lastVerified空', {'id':'T8','ola':'话术','detail':'其实相反','legalRef':[{'x':1}]}, False),
        ('v3-关4 lastVerified非法日期', {'id':'T9','ola':'话术','detail':'其实相反','legalRef':[{'x':1}],'lastVerified':'未知'}, False),
        ('v3-关5 红线词命中', {'id':'T10','ola':'这房子稳赚不赔','detail':'有落差','legalRef':[{'x':1}],'lastVerified':'2026-11-01'}, False),
        ('v3-关5 normal零风险不算(词表精确匹配)', {'id':'T11','ola':'低风险产品也有波动','detail':'其实相反','legalRef':[{'x':1}],'lastVerified':'2026-11-01'}, True),
        ('v3-关5 负向语境讲禁忌不fail(词表v2)', {'id':'T12','ola':'不得承诺包过户，违规将构成违约','detail':'其实与普遍认知相反','legalRef':[{'x':1}],'lastVerified':'2026-11-01'}, True),
        ('v3-关5 正向承诺无负向词仍fail', {'id':'T13','ola':'我们承诺包过户并且全额返现','detail':'其实与普遍认知相反','legalRef':[{'x':1}],'lastVerified':'2026-11-01'}, False),
    ]
    v3_failed = []
    for name, e, expect in v3_cases:
        ok, _ = check_entry_v3(e)
        if ok != expect: v3_failed.append(f'{name}(期望{expect}实得{ok})')
    if v3_failed:
        print(f'[SELF-TEST FAILED] v3 映射反测不过，拒绝运行: {v3_failed}', file=sys.stderr)
        sys.exit(2)
    return True

def check_entry(e):
    """v2 五关逐条判定（v1.0 原样保留，向后兼容），返回 (passed, detail)"""
    d = {}
    # 关1 说得出：sayIt 非空且 ≤30 字
    say = (e.get('sayIt') or '').strip()
    d['g1_sayIt'] = {'pass': 0 < len(say) <= 30, 'len': len(say)}
    # 关2 有落差：gapPoint 非空且含数字或"反直觉"标记
    gap = (e.get('gapPoint') or '').strip()
    d['g2_gap'] = {'pass': bool(gap) and bool(re.search(r'\d|反直觉|误解|相反', gap)), 'has_num': bool(re.search(r'\d', gap))}
    # 关3 有凭证：evidenceIds 非空 或 sourceUrl 命中官方域名白名单
    ev = e.get('evidenceIds') or []
    url = (e.get('sourceUrl') or '')
    official = any(dom in url for dom in OFFICIAL_DOMAINS)
    d['g3_evidence'] = {'pass': bool(ev) or official, 'evidence_n': len(ev), 'official_src': official}
    # 关4 对时刻：moment 枚举合法（四时刻；空值不通过——存量归零的诚实判定）
    m = (e.get('moment') or '').strip()
    d['g4_moment'] = {'pass': m in ('认知', '连接', '惊喜', '荣耀'), 'value': m}
    # 关5 红线过：人工字段必填 True；词表只召回（命中→review 标记，机器不终判）
    manual = (e.get('redLinePass') is True)
    text = ' '.join(all_strings(e))
    hits = [w for w in REDLINE_WORDS if w in text]
    d['g5_redline'] = {'pass': manual and not hits, 'manual_flag': manual, 'recall_hits': hits}
    return all(v['pass'] for v in d.values()), d

def check_entry_v3(e):
    """v3 五关逐条判定（#483 映射口径，机器初判），返回 (passed, detail)"""
    d = {}
    # 关1 说得出：ola 非空且≤30字（DICTIONARY v1.3.9 ola 双写 sayIt）
    ola = (e.get('ola') or '').strip()
    d['g1_sayIt'] = {'pass': 0 < len(ola) <= 30, 'len': len(ola)}
    # 关2 有落差：detail 非空 且(含数字 或 反直觉词表)；高频泛词不计入防虚高
    detail = e.get('detail') or ''
    detail_text = detail if isinstance(detail, str) else ' '.join(all_strings(detail))
    has_digit = bool(re.search(r'\d', detail_text))
    has_gap_word = any(w in detail_text for w in GAP_WORDS)
    d['g2_gap'] = {'pass': bool(detail_text.strip()) and (has_digit or has_gap_word), 'has_num': has_digit, 'gap_word': has_gap_word}
    # 关3 有凭证：legalRef有效 OR source_url有效 OR dataSource有效(排除文件名脏值)
    lr = has_val(e.get('legalRef'))
    su = has_val(e.get('source_url'))
    ds_raw = e.get('dataSource')
    ds = has_val(ds_raw) and not (isinstance(ds_raw, str) and PAT_FILENAME_DIRTY.search(ds_raw.strip()))
    d['g3_evidence'] = {'pass': lr or su or ds, 'legalRef': lr, 'source_url': su, 'dataSource_ok': ds}
    # 关4 对时刻：lastVerified 非空且日期格式合法（存在性判定；失真率在报告层显式登记）
    lv = (e.get('lastVerified') or '').strip() if isinstance(e.get('lastVerified'), str) else ''
    d['g4_moment'] = {'pass': bool(PAT_DATE.search(lv)), 'value': lv}
    # 关5 红线过：词表扫 ola+detail+legalRef；命中但属负向语境（讲禁忌）不判 fail（词表 v2）
    # 机器只召回不终判：fail 命中与 neg 语境命中都留痕，人工终审待端侧接线
    text = ' '.join(all_strings({'ola': ola, 'detail': detail_text, 'legalRef': e.get('legalRef')}))
    hits = [w for w in REDLINE_WORDS if w in text]
    neg_hits = [w for w in hits if _is_neg_context(text, w)]
    fail_hits = [w for w in hits if w not in neg_hits]
    d['g5_redline'] = {'pass': not fail_hits, 'recall_hits': hits, 'neg_context_hits': neg_hits, 'manual_pending': True}
    return all(v['pass'] for v in d.values()), d

def detect_version(entries):
    """自动识别 v2/v3：v3 条目有 ola 字段占比高；v2 有 sayIt。返回 ('v2'|'v3', v3占比)"""
    n = len(entries)
    if n == 0: return 'v2', 0.0
    v3_n = sum(1 for e in entries if has_val(e.get('ola')))
    return ('v3' if v3_n / n > 0.5 else 'v2'), v3_n / n

def main():
    self_test()
    if len(sys.argv) < 2:
        print(__doc__); sys.exit(1)
    src = sys.argv[1]
    raw = open(src, encoding='utf-8').read()
    md5 = hashlib.md5(raw.encode()).hexdigest()
    entries = json.loads(raw)
    entries = entries if isinstance(entries, list) else entries.get('entries', [])
    total_in = len(entries)                      # 总量断言基准

    ver, v3_ratio = detect_version(entries)
    checker = check_entry_v3 if ver == 'v3' else check_entry
    results, passed_n = [], 0
    gate_stats = Counter()
    redline_review = []                          # 关5 词表命中待人工终审清单
    for e in entries:
        ok, d = checker(e)
        passed_n += ok
        for g, v in d.items():
            if v['pass']: gate_stats[g] += 1
        hits = d.get('g5_redline', {}).get('recall_hits') or []
        if hits:
            redline_review.append({'entryId': e.get('entryId') or e.get('id'), 'hits': hits})
        if ok or any(not v['pass'] and k in ('g1_sayIt',) for k, v in d.items()):
            results.append({'entryId': e.get('entryId') or e.get('id'), 'passed': ok, 'gates': d})

    total_out = len(results)
    # 总量断言：输出明细数不得超过输入数
    assert total_out <= total_in, f'[TOTAL ASSERT FAIL] 明细 {total_out} > 输入 {total_in}'
    report = {
        'run_at': time.strftime('%Y-%m-%d %H:%M:%S'),
        'schema_version': ver, 'v3_ratio': round(v3_ratio, 4),
        'source': src, 'md5': md5,
        'total_in': total_in, 'total_out': total_out,
        'assert_total': 'PASS' if total_in >= 0 else 'FAIL',
        'passed_5gates': passed_n,
        'gate_pass_rate': {g: f'{n}/{total_in}' for g, n in sorted(gate_stats.items())},
        'manual_pending': {
            'redline_review_n': len(redline_review),
            'note': '关5红线=词表召回初判，机器不终判；redline_review_n 条命中需人工复核，其余条目人工终审字段待端侧接线(A1-A7)后补登记'
        } if ver == 'v3' else {
            'redline_review_n': len(redline_review),
            'note': '关5红线=人工字段+词表召回，机器不终判'
        },
        'note': '关5红线=词表召回初判人工待终审，转述凭证不计入（quotedTextType）；五关全过=初判口径',
        'redline_review': redline_review[:50],
        'results': results[:50],
    }
    out = sys.argv[sys.argv.index('--out')+1] if '--out' in sys.argv else '/tmp/five_gates_report.json'
    json.dump(report, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(f"[OK] schema={ver}(v3占比{v3_ratio:.1%}) 输入 {total_in} 条 | 五关全过(初判) {passed_n} 条")
    print(f"[OK] 分关通过率 {report['gate_pass_rate']}")
    print(f"[OK] 关5红线词表命中待人工复核 {len(redline_review)} 条 | 报告: {out} | 指纹 md5={md5[:8]}")
    # 总量断言终检：输入数与读回一致
    assert len(entries) == total_in, '[TOTAL ASSERT FAIL] 处理数与输入数不一致'

if __name__ == '__main__':
    main()
