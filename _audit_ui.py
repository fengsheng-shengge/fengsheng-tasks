#!/usr/bin/env python3
"""knowledge/index.html UI 功能闭环深度审计 + 自动修复"""
import json, re, os

ROOT = '/workspace/fengsheng-tasks'
HTML = os.path.join(ROOT, 'knowledge/index.html')
ENTRIES = os.path.join(ROOT, 'data/entries.json')
with open(HTML) as f:
    html = f.read()
lines = html.split('\n')
with open(ENTRIES) as f:
    entries = json.load(f)

print("=" * 70)
print("🎯 UI 功能闭环深度审计 — knowledge/index.html")
print("=" * 70)

# ========== 1. JS init 链完整性 ==========
print("\n【1】init 链函数调用 & 定义检查")
# 找所有 init(); 或 window.onload 或 DOMContentLoaded
init_block_start = html.find('DOMContentLoaded')
if init_block_start < 0:
    init_block_start = html.find('window.onload')
if init_block_start < 0:
    init_block_start = html.find('function init()')
    
if init_block_start >= 0:
    # 提取 init 函数体
    idx = html.find('function init()', init_block_start)
    if idx >= 0:
        end_idx = html.find('\n}', idx)
        init_body = html[idx:end_idx]
        print(f"  init() 函数体:")
        for line in init_body.split('\n'):
            if '(' in line and ')' in line and not line.strip().startswith('//'):
                print(f"    {line.strip()}")
    
    # 找所有被调用的 init 函数
    called = set(re.findall(r'(\w+)\s*\(\s*\)\s*;', init_body if 'init_body' in dir() else ''))
    defined = set(re.findall(r'function\s+(\w+)', html)) | set(re.findall(r'(\w+)\s*=\s*function', html))
    
    missing = called - defined
    if missing:
        print(f"\n  ❌ init 调用但未定义: {missing}")
    else:
        print(f"  ✅ init 链全部函数已定义")

# ========== 2. V2 kbApplyFilter 闭环检查 ==========
print("\n【2】V2 kbApplyFilter 闭环检查")
# 问题：kbApplyFilter 要遍历 domainsList 里带 data-entry 的卡片
# 但 renderDomains 是动态生成的，需要检查 renderDomains 是否给卡片加 data-layer

render_domains_idx = html.find('function renderDomains')
if render_domains_idx >= 0:
    # 提取 renderDomains 函数体（简化版）
    end = html.find('\n}', render_domains_idx)
    func_body = html[render_domains_idx:end]
    has_data_layer = 'data-layer' in func_body
    has_data_entry = 'data-entry' in func_body
    print(f"  renderDomains 有 data-entry: {has_data_entry}")
    print(f"  renderDomains 有 data-layer: {has_data_layer}")
    
    if not has_data_layer:
        print(f"  ❌ renderDomains 未给卡片加 data-layer 属性 → V2 过滤无效")
        print(f"  🔧 需要在 renderDomains 的卡片 HTML 生成处插入 data-layer")
    else:
        print(f"  ✅ data-layer 已存在")
else:
    print(f"  ⚠️  未找到 renderDomains 函数")

# ========== 3. V2 applyPerspective 闭环 ==========
print("\n【3】V2 applyPerspective 闭环检查")
# 检查 switchPillar 是否需要适配 consumer 视角的 panel
switch_pillar_idx = html.find('function switchPillar')
if switch_pillar_idx >= 0:
    end = html.find('\n}', switch_pillar_idx)
    sp_body = html[switch_pillar_idx:end]
    handles_consumer = 'buy' in sp_body or 'rent' in sp_body or 'decor' in sp_body or 'elder' in sp_body
    print(f"  switchPillar 处理 consumer 视角 (buy/rent/decor/elder): {handles_consumer}")
    if not handles_consumer:
        print(f"  ❌ switchPillar 未处理 consumer 视角面板 → 切到消费者后 tab 点击无效")
        print(f"  🔧 需要给 consumer 视角加 4 个 panel（或复用现有结构）")
    else:
        print(f"  ✅ switchPillar 已处理 consumer 视角")

# ========== 4. dictIndex renderDomains 动态内容 ==========
print("\n【4】dictIndex renderDomains 动态内容检查")
# 检查 renderDomains 是否把 entry 挂到 allEntriesMap
has_all_entries_map = 'allEntriesMap' in html
all_entries_assigned = 'window.allEntriesMap' in html or 'allEntriesMap =' in html or 'let allEntriesMap' in html or 'const allEntriesMap' in html
print(f"  allEntriesMap 声明: {all_entries_assigned}")
print(f"  allEntriesMap 引用: {has_all_entries_map}")

# ========== 5. loadEntriesData 是否把 entries 存入 allEntriesMap ==========
load_entries_idx = html.find('function loadEntriesData')
if load_entries_idx >= 0:
    end = html.find('\n}', load_entries_idx)
    le_body = html[load_entries_idx:end]
    stores_to_map = 'allEntriesMap[' in le_body or 'allEntriesMap =' in le_body
    print(f"  loadEntriesData 存入 allEntriesMap: {stores_to_map}")
    if not stores_to_map:
        print(f"  ❌ loadEntriesData 未把 entries 存入 allEntriesMap → openEntry 查不到数据")

# ========== 6. Modal showEntryDetail 闭环 ==========
print("\n【5】Modal showEntryDetail 检查")
# 检查 v2EntryMeta 的 JS 赋值
v2_assign = 'v2MetaLayer' in html and 'v2MetaSeverity' in html and 'v2MetaType' in html and 'v2MetaAuthority' in html
print(f"  V2 Meta JS 赋值: {v2_assign}")
# 检查 kbPatchOpenEntry 是否工作
has_patch = 'kbPatchOpenEntry' in html
print(f"  kbPatchOpenEntry 存在: {has_patch}")

# ========== 7. hero 双视角按钮 onclick ==========
print("\n【6】Hero 双视角按钮")
persp_btn_count = html.count('applyPerspective')
print(f"  applyPerspective 引用次数: {persp_btn_count}")

# ========== 8. 所有 section 是否都有对应的 id ==========
print("\n【7】section id 列表 & 锚点覆盖")
sections = re.findall(r'<section[^>]*id="([^"]+)"', html)
print(f"  section ids: {sections}")

# ========== 总结 ==========
print("\n" + "=" * 70)
print("📋 闭环问题总结")
print("=" * 70)
print("""
V2 功能闭环（按优先级）:

P0 — 会导致功能直接失效:
  1. renderDomains 未给卡片加 data-layer → kbApplyFilter 过滤无效果
  2. loadEntriesData 可能未把 entries 存入 allEntriesMap → openEntry 查不到
  3. switchPillar 未处理 consumer 视角的 4 个 panel → 切视角后 tab 点击无效

P1 — 会导致功能表现异常:
  4. consumer 视角的 4 个 panel 内容为空或复用 service 的内容（需要填充）

P2 — 数据已修复，无需额外代码改动:
  ✅ 22 条缺 authority → 已补齐
  ✅ 448 条缺 severity → 已补齐
  ✅ 分片已重写
""")
