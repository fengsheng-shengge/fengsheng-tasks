---
name: "consumer-filter-audit"
description: "六维度交叉审计 consumer filter 配置与 entries.json 数据源。Invoke when writing or reviewing ROLE_CONSUMER_CONFIG, or when consumer filter misbehaves after role/domain change."
---

# Consumer Filter 六维度审计 Skill

## 适用场景

- 用户问"各模块消费者客户分类是否正确"
- 刚写完 ROLE_CONSUMER_CONFIG 需要验证
- 切岗位/切模块后 consumer filter 显示不对
- entries.json consumer_tags 被批量修改后需要回归

## 核心原则

**配置不能凭空写，必须从数据源倒推。** entries.json 是唯一权威数据源，ROLE_CONSUMER_CONFIG 的每个 key 必须在 entries.json 对应子域里有真实 tag 值支撑。

## 预查准备

```bash
# 1. 确认文件存在
ls data/entries.json workspace/index.html
# 2. 拉最新代码 + 确认本地 HEAD
git pull --rebase origin main && git log --oneline -3

# 3. 确认三条链对齐（entries ≡ manifest ≡ shards）
python3 -c "
import json
e=json.load(open('data/entries.json'))
m=json.load(open('data/domains/_manifest.json'))
sm=json.load(open('data/v3/split/_manifest.json'))
print(f'entries={len(e)} manifest={m[\"total\"]} shards={sm[\"total\"]} aligned={len(e)==m[\"total\"]==sm[\"total\"]}')"
```

## 六维度审计流程（按顺序执行）

### L1. 数据对齐 — config key ∈ entries consumer_tags

检查 ROLE_CONSUMER_CONFIG 每个岗位的每个 chip key，是否在该岗位覆盖域的 entries 里真实存在。

**关键：entries.json 用的是细分子域（签约前/租住/家装服务/特殊居住/资产持有），不是顶层 domain 名（交易服务/家装服务）。必须自己定义 ROLE_DOMAIN_MAP 做映射。**

```python
# Python 审计脚本模板
import json, re
entries = json.load(open("data/entries.json"))
html = open("workspace/index.html").read()

# 1. 提取 ROLE_CONSUMER_CONFIG
config_text = re.search(r'ROLE_CONSUMER_CONFIG\s*=\s*\{([\s\S]*?)\n\s*\};', html).group(1)
CONFIG = {}
for m in re.finditer(r'(\w+)\s*:\s*\[([\s\S]*?)\]', config_text):
    CONFIG[m.group(1)] = [c.group(1) for c in re.finditer(r'key:"([^"]+)"', m.group(2))]

# 2. 定义 ROLE_DOMAIN_MAP → entries 细分子域集合
ROLE_DOMAINS = {
    "BROKER":     ["签约前","签约中","签约后","购房","谈判斡旋","OWN","业主","业主出售","场景剧本","客户解码","带看服务","市场数据-二手房","市场数据-房贷"],
    "LEASE":      ["租住","租房","房东出租","退租出售","场景剧本","客户解码","带看服务","后市场"],
    "NEW_HOME":   ["购房","签约前","签约中","签约后"],
    "DESIGNER":   ["家装服务","居住中","后市场"],
    "ELDER":      ["特殊居住","后市场","居住中"],
    "TRAVEL":     ["特殊居住"],
    "COMMERCIAL": ["资产持有与运营","OWN","业主","业主出售","购房","签约前","签约中","签约后","谈判斡旋","场景剧本","客户解码"],
}

# 3. 交叉验证
all_real_ct = set()
for e in entries:
    ct = e.get("consumer_tags") or []
    if isinstance(ct, str): ct = [ct]
    all_real_ct.update(ct)

fake = set()
orphan = set(all_real_ct) - {"all"}
for pid, keys in CONFIG.items():
    domains = ROLE_DOMAINS.get(pid, [])
    real_ct = set()
    for e in entries:
        if e.get("domain") in domains:
            ct = e.get("consumer_tags") or []
            if isinstance(ct, str): ct = [ct]
            real_ct.update(ct)
    for k in keys:
        if k != "all" and k not in real_ct: fake.add(f"{pid}:{k}")
    orphan -= set(keys)

print(f"虚构 key: {fake}")
print(f"orphan tag: {orphan}")
```

### L2. 覆盖深度 — 每个 chip 命中数 ≥ 阈值

低于 SMALL_THRESHOLD(5) 的 chip 作为独立 UI 选项太薄，考虑合并。注意：**先确认 ROLE_DOMAIN_MAP 是否太窄**——COMMERCIAL 之前只算"特殊居住+资产持有"，后来扩到全资产/交易域后 enterprise 从 1 条涨到 24 条。

```python
SMALL_THRESHOLD = 5
for pid, keys in CONFIG.items():
    domains = ROLE_DOMAINS.get(pid, [])
    for k in keys:
        if k == "all": continue
        cnt = sum(1 for e in entries
                  if e.get("domain") in domains and k in (e.get("consumer_tags") or []))
        if cnt < SMALL_THRESHOLD:
            print(f"⚠️ {pid} {k}: {cnt} 条 → 考虑合并或扩覆盖域")
```

### L3. 跨子域均匀性 — 切 chip 后各 stage 是否有内容

选 BROKER buyer（充足）、ELDER family（偏少）、TRAVEL traveler（偏少）三个典型，统计选中 chip 后 stage_tags 分布。如果大部分 stage 为 0，说明过滤太深或数据源缺。

```python
from collections import Counter
stage_dist = Counter()
for e in entries:
    if e.get("domain") not in ROLE_DOMAINS["ELDER"]: continue
    ct = e.get("consumer_tags") or []
    if "family" not in ct: continue
    for s in (e.get("stage_tags") or []):
        stage_dist[s] += 1
print(dict(stage_dist))
```

### L4. key-值严格对齐 — 全库唯一 consumer_tags 字典

确保 CONFIG 里没有拼写/大小写/前后缀错误的 key。

```python
all_ct = set()
for e in entries:
    ct = e.get("consumer_tags") or []
    if isinstance(ct, str): ct = [ct]
    all_ct.update(ct)
# 权威字典: all_ct
print(sorted(all_ct))  # 应该是 ['all','buyer','caregiver','child','disabled','elder','enterprise','family','investor','landlord','owner','renter','self_use','seller','traveler']
```

### L5. 业务语义 — 实际看 entries 标题（最重要！）

**数字永远代替不了语义。** 拿到某个 chip 对应的所有 entry，看它们的 title 是不是真的代表该客群场景。

**典型陷阱：**
- SPECIAL 域 owner 26 条全是养老机构 HR/助餐/国标合规 → owner 在 SPECIAL 域语义是"机构运营方"，不是适老服务对象
- family 7 条里 3 条是"残障人士购房退税" → 有老人家庭换房也是适老场景，是合理跨域
- elder 和 traveler 的标题有没有真差异？→ 真有，elder=适老改造，traveler=异地就医

```python
# 抽样看标题
for pid, focus_key in [("ELDER","family"),("TRAVEL","traveler"),("COMMERCIAL","enterprise")]:
    domains = ROLE_DOMAINS.get(pid, [])
    matched = [e for e in entries
               if e.get("domain") in domains
               and focus_key in (e.get("consumer_tags") or [])]
    print(f"\n{pid} → {focus_key}:")
    for e in matched[:5]:
        print(f"  [{e['entryType']}] {e.get('name','')[:50]}")
```

### L6. JS 集成 — 运行时完整性检查

```bash
# 1. node --check 所有 script block
python3 -c "
import re, subprocess
html=open('workspace/index.html').read()
scripts=re.findall(r'<script(?![^>]*src)[^>]*>(.*?)</script>', html, re.DOTALL)
for i,js in enumerate(scripts):
    if not js.strip(): continue
    tmp=f'/tmp/ws_{i}.js'
    open(tmp,'w').write(js)
    r=subprocess.run(['node','--check',tmp],capture_output=True,text=True)
    print(f'  #{i}: {\"✅\" if r.returncode==0 else \"❌\"}')"

# 2. 调用链完整
grep -n 'updateConsumerFilterByRole\|switchModule\|switchPositionTimeline' workspace/index.html

# 3. 旧代码清除
grep -c 'roleConsumers\|consumerProfile' workspace/index.html
```

## 过滤守卫设计（consumerFilterActive）

scene_cards.json 通常只有 BROKER 的 buyer/seller 卡（21 张），其他岗位暂缺。consumerFilterActive 守卫只让 BROKER 激活真实场景卡过滤，其他岗位 UI 正常显示不丢内容。将来补齐 scene_cards 后改这一行即可。

```javascript
// ✅ 精准到岗位（推荐）
var consumerFilterActive = (currentPosition === "BROKER");
// ❌ 不要用 domain 级别的 isTradeDomain — LEASE/NEW_HOME 没有专用 scene_cards
```

## 数据修复四链同步脚本

修改 entries.json 后必须重算 4 条链：

```python
# 修改 entries.json
entries = json.load(open("data/entries.json"))
for e in entries:
    if e.get("id") == "RENT-035":  # 示例：租住域 buyer 跨域
        e["consumer_tags"] = [t for t in e["consumer_tags"] if t != "buyer"]
with open("data/entries.json","w") as f: json.dump(entries, f, ensure_ascii=False, indent=2)

# 自动重算 domains
from collections import defaultdict
domains = defaultdict(list)
for e in entries: domains[e.get("domain","?")].append(e)
for dname, dlist in domains.items():
    json.dump(dlist, open(f"data/domains/{dname}.json","w"), ensure_ascii=False, indent=2)

# 自动重算 _manifest
manifest = {"total": len(entries), "domains": len(domains),
            "counts": {d: len(lst) for d, lst in sorted(domains.items())}}
json.dump(manifest, open("data/domains/_manifest.json","w"), ensure_ascii=False, indent=2)

# 自动重算 shards
import hashlib
for et in set(e.get("entryType","OTHER") for e in entries):
    shard = [e for e in entries if e.get("entryType")==et]
    json.dump(shard, open(f"data/v3/split/shards/{et}.json","w"), ensure_ascii=False, indent=2)
```

## 常见陷阱速查

| 陷阱 | 表现 | 解法 |
|------|------|------|
| ROLE_DOMAIN_MAP 用顶层 domain 名 | L1 审计全错（entries 没 "交易服务" 这个 domain） | 必须用细分子域集合 |
| 虚构 key（community/owner/developer） | tag 在 config 里但 entries 里不存在 | L1 审计直接查出 |
| ROLE_DOMAIN_MAP 覆盖域太窄 | COMMERCIAL enterprise 从 1 条→24 条 | 扩展到全资产/交易域 |
| 薄 chip（<5 条） | UI 切过去几乎空 | 合并进语义相近的 chip |
| 跨域污染 | 租住域条目带 buyer tag | 修 entries.json |
| orphan tag 语义漂移 | owner 在 SPECIAL=养老机构，在 OWN=业主持有 | 按岗位语义定义决定是否配置 |
| consumerFilterActive 用 domain 而非岗位 | LEASE/NEW_HOME 切后 scene_cards 空 | 精准到 BROKER-only |

## 迭代历史（参考）

| 轮次 | 维度 | 发现 | 修正 |
|------|------|------|------|
| 1 | tag 存在性 | 虚构 key | 按 entries 真实值对齐 |
| 2 | 过滤守卫 | isTradeDomain 太宽 | consumerFilterActive = BROKER |
| 3 | 数据质量 | 租住域 buyer 跨域 | entries.json 修复 |
| 4 | 覆盖深度 + 扩域 | COMMERCIAL 覆盖窄 + 薄 chip | 扩域 + 合并 4→2 |
| 5 | 业务语义 | ELDER owner 不是服务对象 | 移除 |
| 6 | JS 集成 + 收敛验证 | 无新问题 | 配置已稳定 |

## 审计完成标准

- ✅ L1 零虚构 key（config key ⊆ entries consumer_tags）
- ✅ L2 所有 chip ≥ SMALL_THRESHOLD 条，或明确标注合并理由
- ✅ L4 全库唯一 consumer_tags 字典完整一致
- ✅ L5 每个 chip 的典型条目标题语义匹配
- ✅ L6 node --check 通过，调用链完整
- ✅ entries.json 三条链对齐
- ✅ 提交到 main + 等待 Cloudflare Pages 部署
