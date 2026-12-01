#!/usr/bin/env python3
"""UI 闭环修复 — 3 个 P0 问题 + consumer panels 补全"""
import json, os, re

ROOT = '/workspace/fengsheng-tasks'
HTML = os.path.join(ROOT, 'knowledge/index.html')
ENTRIES = os.path.join(ROOT, 'data/entries.json')
with open(HTML) as f:
    html = f.read()
lines = html.split('\n')

# ========== 修复 1: loadEntriesData 加载完整 entries 并存入 allEntriesMap ==========
print("【修复 1】loadEntriesData 加载 entries.json → allEntriesMap")
# 在 loadEntriesData 的 try 块里，renderDomains() 之前插入加载 entries
old_render = """    updateDomainStats();
    renderDomains();
    console.log('✅ 词条清单加载完成:'"""\

new_render = """    // 🔧 V2: 预加载完整 entries 到 allEntriesMap（给 kbApplyFilter 和 openEntry 用）
    try {
      let fullEntries = [];
      const entryResp = await fetch('/api/entries?limit=10000');
      if (entryResp.ok) fullEntries = await entryResp.json();
      if (!fullEntries.length) {
        // 降级：直接拉 entries.json
        const jResp = await fetch('/data/entries.json');
        if (jResp.ok) fullEntries = await jResp.json();
      }
      if (fullEntries.length) {
        fullEntries.forEach(e => { allEntriesMap[e.id] = e; });
        console.log('✅ allEntriesMap 已预加载:', Object.keys(allEntriesMap).length, '条');
      }
    } catch(err) { console.warn('⚠️ 预加载 entries 失败, 搜索时再按需加载', err?.message); }

    updateDomainStats();
    renderDomains();
    console.log('✅ 词条清单加载完成:'"""\

if old_render in html:
    html = html.replace(old_render, new_render, 1)
    print("  ✅ 已插入 entries 预加载")
else:
    print("  ❌ 未找到替换锚点")

# ========== 修复 2: renderDomains 给 domain 卡加 data-layer ==========
# 在 renderDomains 中，di-domain div 上加 data-layer 属性
# 但 renderDomains 只有 manifest 数据，没有完整 entries
# 简化方案：给 domain 卡加 data-layer="auto"，filter 时跳过 domain 卡只过滤 di-word entry 卡
# 更好方案：改 kbApplyFilter 让它过滤 di-word 子元素（它们有 data-entry=DOMAIN-xxx 或 ID-xxx）

# 实际上 kbApplyFilter 当前逻辑是遍历 [data-entry] 卡片
# renderDomains 里有两类带 data-entry 的元素：
#   1. di-domain 卡: data-entry="DOMAIN-xxx"（domain 级）
#   2. di-word chip: data-entry="ID-xxx"（entry 级）
# 所以 filter 应该只隐藏 entry 级卡片，domain 卡不隐藏

# 改 renderDomains 给 di-word chip 加 data-layer
print("\n【修复 2】renderDomains 给 di-word chip 加 data-layer")
old_word = """const chips = [
        ...(d.sample_words||[]).map((w,i)=>'<span class="di-word" data-entry="'+(d.sample_ids?.[i]||'')+'">'+w+'</span>'"""

new_word = """// 🔧 V2: 给 di-word chip 加 data-layer（从 allEntriesMap 取，拿不到则为 auto）
        const chips = [
        ...(d.sample_words||[]).map((w,i)=>{
          const sid = d.sample_ids?.[i] || '';
          const se = allEntriesMap[sid];
          if(se){
            const lvl = kbGetLayer(se.authority, se.source_raw||'');
            return '<span class="di-word" data-entry="'+sid+'" data-layer="l'+lvl+'">'+w+'</span>';
          }
          return '<span class="di-word" data-entry="'+sid+'">'+w+'</span>';
        })"""

if old_word in html:
    html = html.replace(old_word, new_word, 1)
    print("  ✅ 已给 di-word chip 加 data-layer")
else:
    print("  ⚠️  未找到 exact 锚点，尝试简化替换")
    # 简化版：只改 map 部分
    simple_old = """'<span class="di-word" data-entry="'+(d.sample_ids?.[i]||'')+'">'+w+'</span>'"""
    simple_new = """(function(){ var sid2=(d.sample_ids?.[i]||''); var se2=allEntriesMap[sid2]; var lvl2=se2?kbGetLayer(se2.authority,se2.source_raw||''):0; return '<span class="di-word" data-entry="'+sid2+'"'+(lvl2?' data-layer="l'+lvl2+'"':'')+'>'+w+'</span>'; })()"""
    if simple_old in html:
        html = html.replace(simple_old, simple_new, 1)
        print("  ✅ 简化版 data-layer 已注入")
    else:
        print("  ❌ 还是找不到锚点")

# ========== 修复 3: consumer 视角 4 个 panel ==========
print("\n【修复 3】consumer 视角 4 个 panel 补全")
# 找到现有 panel-value 结束后插入 consumer 4 个 panel
# 先找 </section>（pillars section 结束）
pillars_end_idx = html.find('<section class="guide">')
if pillars_end_idx < 0:
    pillars_end_idx = html.find('<!-- 引导到其他页面 -->')

# 找 pillars section 内最后一个 </div>
# 简化：找 panel-value 的 aria-controls="panel-value" 对应的 </div>
last_panel = html.rfind('panel-value')
if last_panel >= 0:
    # 找到 </section> 之前
    sec_end = html.rfind('</section>', 0, pillars_end_idx)
    
    consumer_panels = """
    <!-- ========== 🏠 买房避坑 (consumer) ========== -->
    <div class="pillar-panel" id="panel-buy" role="tabpanel" aria-labelledby="tab-buy" data-pillar="buy" style="display:none">
      <h3 style="margin:0 0 20px;font-size:22px;color:#c0392b">🏠 买房避坑 · 交易红线清单</h3>
      <div style="padding:16px;background:#fff1f0;border-radius:10px;margin-bottom:16px;border-left:4px solid #ff4d4f">
        <b>⚠️ 买房常见坑：</b>定金陷阱 / 学区房承诺不实 / 二手房税费算不清 / 贷款审批条件变化 / 网签备案不及时 / 阴阳合同风险
      </div>
      <div id="consumer-buy-list">⏳ 正在加载买房避坑词条…</div>
    </div>

    <!-- ========== 🔑 租房避坑 (consumer) ========== -->
    <div class="pillar-panel" id="panel-rent" role="tabpanel" aria-labelledby="tab-rent" data-pillar="rent" style="display:none">
      <h3 style="margin:0 0 20px;font-size:22px;color:#d46b08">🔑 租房避坑 · 租赁红线清单</h3>
      <div style="padding:16px;background:#fff7e6;border-radius:10px;margin-bottom:16px;border-left:4px solid #fa8c16">
        <b>⚠️ 租房常见坑：</b>黑中介收费 / 房东不退押金 / 隔断房违规出租 / 转租权限不明 / 维修责任扯皮 / 提前解约违约金
      </div>
      <div id="consumer-rent-list">⏳ 正在加载租房避坑词条…</div>
    </div>

    <!-- ========== 🎨 装修避坑 (consumer) ========== -->
    <div class="pillar-panel" id="panel-decor" role="tabpanel" aria-labelledby="tab-decor" data-pillar="decor" style="display:none">
      <h3 style="margin:0 0 20px;font-size:22px;color:#389e0d">🎨 装修避坑 · 家装红线清单</h3>
      <div style="padding:16px;background:#f6ffed;border-radius:10px;margin-bottom:16px;border-left:4px solid #52c41a">
        <b>⚠️ 装修常见坑：</b>增项加价 / 偷工减料 / 甲醛超标 / 工期延误 / 水电隐患 / 合同陷阱
      </div>
      <div id="consumer-decor-list">⏳ 正在加载装修避坑词条…</div>
    </div>

    <!-- ========== 🌿 适老入住 (consumer) ========== -->
    <div class="pillar-panel" id="panel-elder" role="tabpanel" aria-labelledby="tab-elder" data-pillar="elder" style="display:none">
      <h3 style="margin:0 0 20px;font-size:22px;color:#597ef7">🌿 适老入住 · 银发族红线清单</h3>
      <div style="padding:16px;background:#f0f5ff;border-radius:10px;margin-bottom:16px;border-left:4px solid #2f54eb">
        <b>⚠️ 适老常见坑：</b>养老院资质不全 / 护理配比不达标 / 适老化改造偷工 / 预付费跑路风险 / 监护权争议 / 遗赠扶养纠纷
      </div>
      <div id="consumer-elder-list">⏳ 正在加载适老入住词条…</div>
    </div>

  </div>
</section>
"""
    # 替换原来的 </div>\n</section>
    old_pillars_end = """  </div>
</section>

<!-- 引导到其他页面 -->"""
    if old_pillars_end in html:
        html = html.replace(old_pillars_end, consumer_panels + '\n<!-- 引导到其他页面 -->', 1)
        print("  ✅ 已插入 4 个 consumer panel")
    else:
        # 尝试找其他锚点
        print("  ⚠️  未找到 exact 锚点，手动定位")
        # 找 <!-- 引导到其他页面 -->
        guide_marker = html.find('<!-- 引导到其他页面 -->')
        if guide_marker >= 0:
            # 往前找最近的 </section>
            prev_sec = html.rfind('</section>', 0, guide_marker)
            # 往前再找 </div>
            prev_div = html.rfind('  </div>', 0, prev_sec)
            insert_html = """
    <!-- ========== 🏠 买房避坑 (consumer) ========== -->
    <div class="pillar-panel" id="panel-buy" role="tabpanel" data-pillar="buy" style="display:none">
      <h3 style="margin:0 0 20px;font-size:22px;color:#c0392b">🏠 买房避坑 · 交易红线清单</h3>
      <div style="padding:16px;background:#fff1f0;border-radius:10px;margin-bottom:16px;border-left:4px solid #ff4d4f">
        <b>⚠️ 买房常见坑：</b>定金陷阱 / 学区房承诺不实 / 二手房税费算不清 / 贷款审批条件变化 / 网签备案不及时 / 阴阳合同风险
      </div>
      <div id="consumer-buy-list">⏳ 正在加载买房避坑词条…</div>
    </div>
    <div class="pillar-panel" id="panel-rent" role="tabpanel" data-pillar="rent" style="display:none">
      <h3 style="margin:0 0 20px;font-size:22px;color:#d46b08">🔑 租房避坑 · 租赁红线清单</h3>
      <div style="padding:16px;background:#fff7e6;border-radius:10px;margin-bottom:16px;border-left:4px solid #fa8c16">
        <b>⚠️ 租房常见坑：</b>黑中介收费 / 房东不退押金 / 隔断房违规出租 / 转租权限不明 / 维修责任扯皮 / 提前解约违约金
      </div>
      <div id="consumer-rent-list">⏳ 正在加载租房避坑词条…</div>
    </div>
    <div class="pillar-panel" id="panel-decor" role="tabpanel" data-pillar="decor" style="display:none">
      <h3 style="margin:0 0 20px;font-size:22px;color:#389e0d">🎨 装修避坑 · 家装红线清单</h3>
      <div style="padding:16px;background:#f6ffed;border-radius:10px;margin-bottom:16px;border-left:4px solid #52c41a">
        <b>⚠️ 装修常见坑：</b>增项加价 / 偷工减料 / 甲醛超标 / 工期延误 / 水电隐患 / 合同陷阱
      </div>
      <div id="consumer-decor-list">⏳ 正在加载装修避坑词条…</div>
    </div>
    <div class="pillar-panel" id="panel-elder" role="tabpanel" data-pillar="elder" style="display:none">
      <h3 style="margin:0 0 20px;font-size:22px;color:#597ef7">🌿 适老入住 · 银发族红线清单</h3>
      <div style="padding:16px;background:#f0f5ff;border-radius:10px;margin-bottom:16px;border-left:4px solid #2f54eb">
        <b>⚠️ 适老常见坑：</b>养老院资质不全 / 护理配比不达标 / 适老化改造偷工 / 预付费跑路风险 / 监护权争议 / 遗赠扶养纠纷
      </div>
      <div id="consumer-elder-list">⏳ 正在加载适老入住词条…</div>
    </div>

"""
            html = html[:prev_sec] + insert_html + html[prev_sec:]
            print("  ✅ 简化版 4 panel 已插入")

# ========== 修复 4: 给 consumer panel 注入词条（自动从 entries.json 筛选 severity=hard + consumer_tags）==========
print("\n【修复 4】consumer panel 词条自动填充")
# 在 loadCityArch 之前插入 consumer panel 初始化 JS
consumer_init_js = """
// V2: consumer 视角 panel 词条自动填充（从 allEntriesMap 取 severity=hard 的 entries）
function kbInitConsumerPanels(){
  if(!Object.keys(allEntriesMap).length){
    setTimeout(kbInitConsumerPanels, 500);
    return;
  }
  // 筛选红线词条（severity=hard 或 priority=P0）
  const hardEntries = Object.values(allEntriesMap).filter(e => {
    const sev = (e.severity || '').toLowerCase();
    const pri = (e.priority || '').toUpperCase();
    return sev === 'hard' || pri === 'P0';
  });
  // 按 sceneDomain 分组
  const groups = { buy: [], rent: [], decor: [], elder: [] };
  for(const e of hardEntries){
    const sd = e.sceneDomain || e.domain || '';
    const dom = e.domain || '';
    if(sd.includes('购房') || sd.includes('买房') || dom.includes('购房') || dom.includes('业主出售') || dom.includes('退租出售')){
      if(groups.buy.length < 8) groups.buy.push(e);
    } else if(sd.includes('租住') || sd.includes('租房') || sd.includes('房东') || dom.includes('租住') || dom.includes('租房')){
      if(groups.rent.length < 8) groups.rent.push(e);
    } else if(sd.includes('家装') || sd.includes('装修') || sd.includes('居住中') || dom.includes('家装服务') || dom.includes('居住中') || dom.includes('后市场')){
      if(groups.decor.length < 8) groups.decor.push(e);
    } else if(sd.includes('特殊居住') || sd.includes('养老') || sd.includes('适老') || dom.includes('特殊居住')){
      if(groups.elder.length < 8) groups.elder.push(e);
    }
  }
  // 渲染
  const render = (entries, containerId) => {
    const box = document.getElementById(containerId);
    if(!box) return;
    if(!entries.length){
      box.innerHTML = '<div style="color:var(--ink-soft);font-style:italic;padding:12px">该分类暂无红线词条，敬请期待</div>';
      return;
    }
    box.innerHTML = entries.map(e => {
      const lvl = kbGetLayer(e.authority, e.source_raw||'');
      const title = e.name || e.title || e.id;
      const desc = (e.detail || e.ola || '').slice(0, 60);
      return `<div class="consumer-entry-row" onclick="openEntry('${e.id}')" style="cursor:pointer;padding:10px 14px;border-radius:8px;background:white;border:1px solid var(--line);margin-bottom:8px;transition:all .15s;border-left:3px solid ${['#d4380d','#8c6d3f','#d4a017','#389e0d','#8c8c8c'][lvl-1]}">
        <div style="font-weight:600;font-size:14px">${title} <span style="font-size:11px;color:var(--ink-soft);margin-left:6px">${e.id}</span></div>
        <div style="font-size:12px;color:var(--ink-soft);margin-top:4px">${desc}…</div>
      </div>`;
    }).join('');
  };
  render(groups.buy, 'consumer-buy-list');
  render(groups.rent, 'consumer-rent-list');
  render(groups.decor, 'consumer-decor-list');
  render(groups.elder, 'consumer-elder-list');
  console.log('✅ Consumer panels 填充:', Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,v.length])));
}

"""
# 找 loadCityArch 注入
lca_idx = html.find('function loadCityArch')
if lca_idx >= 0:
    html = html[:lca_idx] + consumer_init_js + '\nfunction loadCityArch' + html[lca_idx+len('function loadCityArch'):]
    print("  ✅ consumer panel 初始化 JS 已注入")

# 在 init() 里调用 kbInitConsumerPanels
init_call = """  // V2 初始化
  document.documentElement.classList.add("perspective-service");
  kbInitChainCounts();
  kbInitConsumerPanels();
"""
if init_call not in html:
    # 找 kbInitChainCounts 调用处
    html = html.replace('kbInitChainCounts();\n', 'kbInitChainCounts();\n  kbInitConsumerPanels();\n', 1)
    print("  ✅ init() 链已加 kbInitConsumerPanels")
else:
    print("  ✅ init() 链已有 kbInitConsumerPanels")

# ========== 保存 ==========
with open(HTML, 'w', encoding='utf-8') as f:
    f.write(html)

new_lines = html.count('\n') + 1
print(f"\n📄 总行数: {new_lines}")
print("✅ UI 闭环修复完成")
