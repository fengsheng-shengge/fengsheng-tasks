#!/usr/bin/env python3
"""知识底座 全量诊断脚本 — 数据层 + UI 层 + API 层"""
import json, os, sys, glob, re

ROOT = '/workspace/fengsheng-tasks'
HTML = os.path.join(ROOT, 'knowledge/index.html')
ENTRIES = os.path.join(ROOT, 'data/entries.json')
DOMAINS_DIR = os.path.join(ROOT, 'data/domains')
MANIFEST = os.path.join(DOMAINS_DIR, '_manifest.json')

print("=" * 70)
print("📊 知识底座 全量诊断报告")
print("=" * 70)

# ========== 1. entries.json 数据层 ==========
print("\n【1】entries.json 数据层")
if os.path.exists(ENTRIES):
    with open(ENTRIES) as f:
        entries = json.load(f)
    print(f"  总条数: {len(entries)}")
    
    # 字段覆盖率
    fields = {}
    for e in entries:
        for k in e.keys():
            fields[k] = fields.get(k, 0) + 1
    total = len(entries)
    print(f"\n  字段覆盖率（按覆盖升序）:")
    for k, v in sorted(fields.items(), key=lambda x: x[1]):
        pct = v/total*100
        flag = "⚠️" if pct < 90 else ("🔴" if pct < 50 else "  ")
        print(f"    {flag} {k:20s}: {v:5d}/{total} ({pct:5.1f}%)")
    
    # authority 分布
    auth_counts = {}
    for e in entries:
        a = e.get('authority', '') or '(missing)'
        auth_counts[a] = auth_counts.get(a, 0) + 1
    print(f"\n  authority 分布: {dict(sorted(auth_counts.items(), key=lambda x:-x[1]))}")
    
    # layer 分布（V2 新增字段）
    layer_counts = {}
    for e in entries:
        l = e.get('layer', '') or '(missing)'
        layer_counts[l] = layer_counts.get(l, 0) + 1
    print(f"  layer 字段分布（人才画像层，非 V2 权威层）: {dict(sorted(layer_counts.items(), key=lambda x:-x[1])[:10])}")
    
    # severity / priority / entryType（V2 Modal 依赖）
    for f in ['severity', 'priority', 'entryType', 'ola', 'source_raw']:
        c = sum(1 for e in entries if e.get(f))
        print(f"  {f:15s}: {c}/{total} ({c/total*100:.1f}%)")
    
    # domain / sceneDomain 一致性
    dom_ok = sum(1 for e in entries if e.get('domain'))
    scene_ok = sum(1 for e in entries if e.get('sceneDomain'))
    print(f"  domain: {dom_ok}/{total} ({dom_ok/total*100:.1f}%)")
    print(f"  sceneDomain: {scene_ok}/{total} ({scene_ok/total*100:.1f}%)")
    
    # 每个 domain 的条数
    from collections import Counter
    dom_counter = Counter(e.get('domain', 'UNKNOWN') for e in entries)
    print(f"\n  domain 条数分布:")
    for dom, cnt in dom_counter.most_common():
        print(f"    {dom:25s}: {cnt:4d}")
    
    # 每个 sceneDomain 的条数
    scene_counter = Counter(e.get('sceneDomain', 'UNKNOWN') for e in entries)
    print(f"\n  sceneDomain 条数分布:")
    for scene, cnt in scene_counter.most_common():
        print(f"    {scene:25s}: {cnt:4d}")
else:
    print(f"  ❌ 未找到 {ENTRIES}")
    sys.exit(1)

# ========== 2. 分片/manifest 对齐 ==========
print("\n【2】分片 + manifest 对齐")
if os.path.exists(MANIFEST):
    with open(MANIFEST) as f:
        manifest = json.load(f)
    doms = manifest.get('domains', [])
    print(f"  manifest 域数: {len(doms)}")
    
    # 分片文件
    shards = sorted(glob.glob(os.path.join(DOMAINS_DIR, '*.json')))
    shards = [s for s in shards if not s.endswith('_manifest.json')]
    print(f"  分片文件数: {len(shards)}")
    
    # entries 中所有 domain 值 vs manifest.domains
    entry_doms = set(dom_counter.keys())
    manifest_doms = set(d.get('code') for d in doms)
    missing_in_manifest = entry_doms - manifest_doms
    extra_in_manifest = manifest_doms - entry_doms
    if missing_in_manifest:
        print(f"  ❌ entries 中有但 manifest 没收录: {missing_in_manifest}")
    if extra_in_manifest:
        print(f"  ⚠️ manifest 有但 entries 中无数据: {extra_in_manifest}")
    if not missing_in_manifest and not extra_in_manifest:
        print(f"  ✅ domain 对齐")
    
    # 分片条数 vs entries domain 条数
    mismatch = []
    for shard in shards:
        with open(shard) as f:
            sdata = json.load(f)
        if isinstance(sdata, list):
            shard_cnt = len(sdata)
            if shard:
                dcode = sdata[0].get('domain', os.path.basename(shard).replace('.json',''))
            else:
                dcode = os.path.basename(shard).replace('.json','')
            entry_cnt = dom_counter.get(dcode, 0)
            if shard_cnt != entry_cnt:
                mismatch.append((dcode, shard_cnt, entry_cnt))
    if mismatch:
        print(f"  ❌ 分片条数 ≠ entries domain 条数:")
        for d, s, e in mismatch:
            print(f"    {d:25s}: 分片={s:4d} entries={e:4d}")
    else:
        print(f"  ✅ 分片条数对齐 entries.json")

# ========== 3. 全站硬编码数字漂移 ==========
print("\n【3】全站硬编码数字漂移（7 页排查）")
page_total = len(entries)
target_files = [
    ('knowledge/index.html', '知识底座'),
    ('decoder/index.html', '解码器'),
    ('dictionary/index.html', '字典'),
    ('scene/index.html', '场景'),
    ('workspace/index.html', '工作台'),
    ('wotu/index.html', '握图'),
    ('lib/evidence/test.html', '证据链测试'),
]
drifts = []
for rel, label in target_files:
    fp = os.path.join(ROOT, rel)
    if not os.path.exists(fp):
        print(f"  ⚠️  未找到: {rel}")
        continue
    with open(fp) as f:
        content = f.read()
    # 找所有 6xxx / 6,xxx / 6，xxx 形式的数字
    raw_numbers = re.findall(r'\b(\d{5,6})\b', content)
    # 也找 6,269 / 6，269 带逗号的
    comma_numbers = re.findall(r'(\d{1,3}(?:[，,]\d{3})+)', content)
    all_nums = set(int(n) for n in raw_numbers)
    all_nums.update(int(n.replace(',','').replace('，','')) for n in comma_numbers)
    drift = [n for n in all_nums if 6000 <= n <= 6400 and n != page_total]
    if drift:
        print(f"  ❌ {label} ({rel}): 存在漂移数字 {drift}（正确值应为 {page_total}）")
        drifts.append((rel, drift))
    else:
        print(f"  ✅ {label} ({rel}): 无 6k 级数字漂移")
if not drifts:
    print(f"  🎉 全部 7 页硬编码数字对齐 {page_total}")

# ========== 4. Worker JS 硬编码数字 ==========
print("\n【4】Worker JS 硬编码数字")
worker = os.path.join(ROOT, '_worker.js')
if os.path.exists(worker):
    with open(worker) as f:
        wcontent = f.read()
    nums = re.findall(r'\b(\d{5,6})\b', wcontent)
    wdrift = set(int(n) for n in nums if 6000 <= int(n) <= 6400 and int(n) != page_total)
    if wdrift:
        print(f"  ❌ _worker.js 存在漂移: {wdrift}")
    else:
        print(f"  ✅ _worker.js 无 6k 级漂移")

# ========== 5. HTML 功能闭环排查 ==========
print("\n【5】knowledge/index.html 功能闭环排查")
with open(HTML) as f:
    html = f.read()
lines = html.split('\n')

# 找所有 DOM id
dom_ids = re.findall(r'id="([^"]+)"', html)
dom_ids_set = set(dom_ids)

# 找所有 onclick 调用
onclicks = re.findall(r'onclick="([^"]+)"', html)

# 找所有 getElementById 调用
js_getbyid = re.findall(r'getElementById\(\s*[\'"]([^\'"]+)[\'"]\s*\)', html)

# 检查 JS 中引用的 DOM id 是否都存在
missing_dom = [x for x in js_getbyid if x not in dom_ids_set]
if missing_dom:
    print(f"  ❌ JS 引用了不存在的 DOM id: {set(missing_dom)}")
else:
    print(f"  ✅ JS getElementById 全部有对应 DOM（共 {len(js_getbyid)} 处）")

# 检查所有 onclick 调用的函数是否定义
func_defs = set(re.findall(r'function\s+(\w+)', html))
arrow_funcs = set(re.findall(r'(\w+)\s*=\s*function', html))
all_funcs = func_defs | arrow_funcs
missing_func = set()
for oc in onclick:
    m = re.match(r'(\w+)\s*\(', oc)
    if m:
        fname = m.group(1)
        if fname not in all_funcs and fname != 'showDomainModal' and fname != 'showRoleModal':
            # showDomainModal/showRoleModal 可能在外部脚本
            if fname not in ('showDomainModal', 'showRoleModal', 'showEntry'):
                missing_func.add(fname)
if missing_func:
    print(f"  ❌ onclick 调用但函数未定义: {missing_func}")
else:
    print(f"  ✅ 所有 onclick 调用函数已定义（共 {len(onclicks)} 处）")

# 检查 init 链函数
init_funcs = ['renderDomains', 'loadEntriesData', 'renderRoles', 'renderQualityCards', 'loadCityArch', 'loadEvidenceStats', 'kbInitChainCounts']
for fn in init_funcs:
    if fn in all_funcs:
        print(f"  ✅ init 链函数 {fn} 已定义")
    else:
        print(f"  ❌ init 链函数 {fn} 未定义")

# 检查 V2 新增的 filter 能否正常工作
# kbApplyFilter 依赖 allEntriesMap 和 data-layer 属性
filter_ok = 'kbApplyFilter' in all_funcs and 'allEntriesMap' in html
print(f"  {'✅' if filter_ok else '❌'} V2 5 层过滤: kbApplyFilter={'kbApplyFilter' in all_funcs}, allEntriesMap={'allEntriesMap' in html}")

# applyPerspective / kbGetLayer
for fn in ['applyPerspective', 'kbGetLayer', 'kbJumpLayer']:
    status = fn in all_funcs
    print(f"  {'✅' if status else '❌'} V2 {fn}: {'已定义' if status else '未定义'}")

# ========== 6. dictIndex 静态兜底值 ==========
print("\n【6】dictIndex 静态兜底值排查")
for line in lines:
    if '6,' in line or '6，' in line:
        # 带逗号的可能是硬编码数字
        pass
# 搜索特定数字
old_numbers = ['6269', '6,269', '6，269', '6147', '5000']
for n in old_numbers:
    count = html.count(n)
    if count > 0:
        print(f"  ⚠️  页面仍含旧数字 '{n}'（出现 {count} 次）")

# ========== 7. Modal 字段对齐 ==========
print("\n【7】Modal 弹窗字段对齐")
modal_field_ids = re.findall(r'id="(modal\w+|v2Meta\w+)"', html)
print(f"  Modal DOM ids: {modal_field_ids}")
# 检查 JS 中是否所有 id 都被赋值
for mid in modal_field_ids:
    if f"getElementById('{mid}')" in html or f'getElementById("{mid}")' in html:
        print(f"  ✅ {mid} 有 JS 赋值")
    else:
        print(f"  ⚠️  {mid} 未找到 JS 赋值代码")

print("\n" + "=" * 70)
print("诊断完成 — 请查看上方 ❌ / ⚠️ 标记项")
print("=" * 70)
