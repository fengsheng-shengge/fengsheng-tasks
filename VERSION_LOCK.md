# 风声聚匠星云 · 稳定版锁定 v20261202

> **本文件是"不可移动锚点"。任何迭代必须从此版出发，不动基础架构。**

---

## 1. 锚点

| 项 | 值 |
|---|---|
| **Git Tag** | `STABLE-v20261202` |
| **Anchor Commit** | `0b8d817963cee39f4105c2eff58a019ca2fe87d5` |
| **Tag 指向** | `refs/tags/STABLE-v20261202`（已 push 到 origin） |
| **归档文件** | `outputs/snapshot-20261202/fengsheng-STABLE-v20261202.tar.gz`（92 MB · 1073 files） |
| **生成时间** | 2026-12-02 |

### 回滚方法

```bash
# 方案 A：git checkout（开发时切换）
git checkout STABLE-v20261202

# 方案 B：硬重置（紧急恢复，危险！）
git reset --hard 0b8d817
git push --force-with-lease origin main

# 方案 C：tar.gz 解压（仓库损坏时）
cd /workspace/fengsheng-tasks
tar xzf outputs/snapshot-20261202/fengsheng-STABLE-v20261202.tar.gz
```

---

## 2. 数据基线（不可变）

### entries.json

| 指标 | 数值 |
|---|---|
| 总条目 | **6344** |
| 域数量 | **37** |
| ola 空项 | **0** ✅ |
| detail 空项 | **0** ✅ |
| authority 空项 | **0** ✅ |
| severity 空项 | 0 ✅ |
| domain 空项 | 0 ✅ |

### authority 分布（全部 legacy-str）

| type | count |
|---|---|
| legacy-str | 6344 |

### severity 分布

| level | count |
|---|---|
| hard | 2797 |
| medium | 2113 |
| soft | 1429 |
| low | 5 |

### entryType 分布（共 25 种）

| entryType | count | entryType | count |
|---|---|---|---|
| LAW | 1226 | PROC | 1325 |
| RISK | 974 | CASE | 871 |
| POL | 482 | STD | 538 |
| ABIL | 137 | DATA | 28 |
| CITY | 21 | JOB | 27 |
| INFO | 60 | CERT | 6 |
| TERM | 454 | KNOWLEDGE | 71 |
| SUM | 42 | RULE | 3 |
| LIT | 9 | SCRIPT | 26 |
| NAV | 1 | SOP | 4 |
| GOV | 3 | CHK | 4 |
| FIX | 2 | QUIZ | 30 |

### 37 域（按条目数）

```
签约前: 858    签约后: 713    职业成长: 674    签约中: 668
资产持有与运营: 631    家装服务: 348    业主: 344    退租出售: 250
居住中: 239    购房: 229    租住: 200    OWN: 174
谈判斡旋: 150    能力画像: 124    法规政策: 92    跨域通用: 91
客户解码: 75    特殊居住: 62    学区教育: 60    业主出售: 49
后市场: 44    带看服务: 42    素养域: 40    能力测评: 30
场景剧本: 30    岗位体系: 27    房东出租: 25    城市数据: 21
租房: 20    市场数据-二手房: 10    匠星认证: 6
市场数据-租赁: 6    市场数据-头部企业: 4    市场数据-房贷: 3
市场数据-宏观: 2    市场数据-新兴赛道: 2    市场数据-物业: 1
```

### data/ 目录清单

| 路径 | 内容 | 绝对不能碰 |
|---|---|---|
| `data/entries.json` | 6344 条核心数据 | ❌ |
| `data/domains/` | 40 个域分片 JSON | ❌ |
| `data/domains/_manifest.json` | 域索引 | ❌（除非 entries.json 已走审核重同步） |
| `data/data_dictionary_v2.0.json` | 字段字典 | ❌ |
| 其他 `*.bak*` / `*.pre-*` | 历史备份 | ✅ 可删 |

> **改数据的唯一正规路径**：工单审核 → 数据仓库变更 → Worker 重同步。直接改 `data/` 等于破坏基线。

---

## 3. Worker API 路由表（保持不变）

**Cloudflare Worker**（`_worker.js`）路由端点——前端必须用这些，新增路由可以加，但以下路由的路径和语义**不可改**：

### 核心知识底座（前端依赖）

| 端点 | 方法 | 返回 | 备注 |
|---|---|---|---|
| `/api/knowledge-stats` | GET | `{total_entries, total_domains, domains:[{code, domain, count, samples, subscenes}]}` | 无需鉴权 |
| `/api/entry?id=XXX` | GET | 完整 entry 对象（含 ola / detail / authority / tags / alias / related） | 必须有 `id` |
| `/api/entries?domain=XXX&limit=N&offset=M` | GET | `{entries:[], total, subscenes:[{name, count}]}` | 域弹层分页 |
| `/api/search/v2?q=XX&pageSize=N&page=N` | GET | `{query, total, page, pageSize, results:[{id, name, entryType, severity, priority, consumerQ, ola, ...}]}` | **需要 Origin header 或站内 Cookie**（无 Origin → 401） |
| `/api/search/suggest?q=XX` | GET | 搜索联想 | |
| `/api/dictionary` | GET | 字段字典 | |

### 统计 & 埋点

| 端点 | 方法 | 备注 |
|---|---|---|
| `/api/stats` / `/api/stats/summary` / `/api/stats/daily` / `/api/stats/pages` / `/api/stats/events` | GET | 汇总 |
| `/api/mp-stats` | GET | 小程序统计 |
| `/api/events` / `/api/event` | POST | 埋点（公开接口，有白名单防脏数据） |

### 其他（非知识底座）

| 端点 | 用途 |
|---|---|
| `/api/scene` | 场景详情 + 场景条目 |
| `/api/health` / `/api/heartbeat` | 健康检查 |
| `/api/decode` / `/api/assess` | 解码 + 评估 |
| `/api/feedback` | 反馈 |
| `/api/chats` | Chat 计数 |
| `/api/auth/wx-login` | 微信登录 |

### curl 线上验证注意事项

```bash
# Worker API：必须带 Origin header，否则 401
curl -s -H "Origin: https://fengsheng.tech" "https://fengsheng.tech/api/entry?id=PRE-CONT-001"

# Pages 静态：必须 -L 跟随 308 重定向，加 _t=timestamp 绕过缓存
curl -sL -H "Cache-Control: no-cache" "https://fengsheng.tech/knowledge/index.html?_t=$(date +%s)"
```

---

## 4. 前端三页面骨架（不可破坏）

### knowledge/index.html — 知识底座

**关键 DOM ID / class 前缀**：

| 元素 | 约束 |
|---|---|
| `#searchInput` | 搜索输入框 |
| `#suggestBox` | 联想下拉 |
| `#dictIndex` / `#pillarBody` | 域浏览区（pillar 结构） |
| `.pillar-panel` | Consumer / SOP / Career 面板（**必须在 `#pillarBody` 和下一个 `<section>` 之间**） |
| `#entryModal` | 词条详情弹层 |
| `#entryContent` / `#entryMeta` / `#entryOla` / `#entryDetail` / `#entryAuthority` | 词条内容区 |

**JS 关键变量 / 函数名**：

| 符号 | 作用 | 不可动原因 |
|---|---|---|
| `allEntriesMap` | 预加载 entry 缓存 | 搜索、词条打开都依赖 |
| `openEntry(id)` | 打开词条详情 | 全页面 CTA 统一调用 |
| `doSearch(q)` | 执行搜索 | 回车、按钮触发 |
| `showSearchResults(d.results)` | 渲染搜索结果 | 读 `d.results` **不是** `d.data.entries` |
| `fetch('/api/entry?id=' + id)` | 回源单条 | 预加载 miss 时必调 |
| `fetch('/api/search/v2?q=')` | 调搜索 v2 | 必须带 `Origin` header |

**假 ID 处理（前端能识别但库不存在）**：

| 前缀 | 类型 | 处理方式 |
|---|---|---|
| `QLT-001~QLT-010` | 品质卡（fake） | `disableFullCta=true` → 隐藏"看完整词条"、"分享给客户" |
| `ROLE-001~ROLE-009` | 岗位卡（fake） | 同上 |
| `DDJ-001~DDJ-004` | 老子卡（fake） | 同上 |
| `STAGE-001~STAGE-006` | 阶段卡（fake） | 同上 |

检测正则：`/^(QLT|DDJ|STAGE)-/` → 直接 disable CTA，**不要** fetch `/api/entry?id=` 等 404。

### workspace/index.html — 经纪人工作台

**固定映射表（不可改语义、可加条目）**：

```javascript
_dimMap = {
  b1:{dim:'DIM-1', domain:'TRANSACTION', course:'客户需求洞察与房源开发'},
  b2:{dim:'DIM-2', domain:'TRANSACTION', course:'房源信息采集与挂牌推广'},
  b3:{dim:'DIM-3', domain:'TRANSACTION', course:'带看方案呈现与客户沟通'},
  b4:{dim:'DIM-4', domain:'TRANSACTION', course:'议价谈判与风险识别'},
  b5:{dim:'DIM-5', domain:'TRANSACTION', course:'签约办理与交易保障'},
  b6:{dim:'DIM-6', domain:'TRANSACTION', course:'售后跟进与复购转介'},
  // + l1-l6 LEASE 租房 6 条
  // + n1-n4 NEW_HOME 新房 4 条
}
```

**CTA 统一格式**（knowledge 页面点"去学习"带过来）：

```
workspace/?m=TRANSACTION&role=BROKER&s=b3
home-design/?m=DECOR&role=DSGN&s=d1
```

**不可加的参数**：`?dim=DIM-3` — workspace **不解析** dim 参数，传了会被忽略。

### home-design/index.html — 家装工作台

**固定映射表**：

```javascript
_decorDimMap = {
  d1:{dim:'DIM-3', domain:'DECOR', course:'量房勘测...'},
  // d1-d6 设计端 6 条
  // p1-p6 项目经理 6 条
  // m1-m4 总监 4 条
  // t0-t4 工班 5 条
}
```

### DIM / Stage / Domain 参数规范

| 参数 | 合法值 |
|---|---|
| `dim` | `DIM-1` ~ `DIM-7`，`SOFT-1` ~ `SOFT-5`（数字 key 不是字符串） |
| `domain` | `TRANSACTION` / `LEASE` / `NEW_HOME` / `DECOR` / `FUND` / `PROJ` |
| `stage`（经纪人） | `b1`~`b6` |
| `stage`（家装） | `d1`~`d6`, `p1`~`p6`, `m1`~`m4`, `t0`~`t4` |
| `role`（家装） | `DSGN` / `PROJ` / `MGR` / `TRADES` |

### DIM 数字 key（字典查找用数字，不是字符串 `'DIM-1'`）

```javascript
dim_id_to_name = {
  1:'获客触达', 2:'需求洞察', 3:'专业方案', 4:'带看谈判',
  5:'交易履约', 6:'售后复购', 7:'数字化协同'
}
```

**parseInt 带前缀必须正则 fallback**：

```javascript
dimId = parseInt(dimParam);
if (isNaN(dimId)) {
  var m = dimParam.match(/(\d+)/);
  dimId = m ? parseInt(m[1]) : 1;  // 再不行 fallback 第一维度
}
```

---

## 5. 保护规则（迭代不可违反）

### ❌ 绝对禁止

| 规则 | 原因 |
|---|---|
| 改 `data/entries.json` 或 `data/domains/*.json` | 破坏基线 → 6344→? 条 |
| 删 / 移动 `STABLE-v20261202` tag | 丧失回滚锚点 |
| 改 Worker `/api/*` 路由路径或返回结构 | 前端全部走这些端点，一改全炸 |
| 破坏前端 DOM ID / class 前缀（见第 4 节） | JS querySelector 依赖 |
| commit 时把 `data/` 目录纳入变更 | 防误入库 |

### ✅ 每次迭代必跑（六步保护）

详见 `.trae/skills/frontend-iteration-guard/SKILL.md`。简版：

```
Step 1  git stash snapshot
Step 2  python3 跑基线脚本（entries=6344 / domains=37 / 零空项）
Step 3  只改 HTML / CSS / _worker.js
Step 4  再跑一遍基线脚本（必须 PASS）
Step 5  node --check _worker.js + grep 验 + git diff 验 data/ 未碰
Step 6  git push → curl 线上回归（Pages 等 2-3min，Worker 等 30s）
```

### 改前改后基线脚本（copy-paste 即跑）

```bash
python3 <<'PY'
import json, sys
BASELINE = {"total":6344, "domains":37}
with open('data/entries.json') as f: e = json.load(f)
actual = {"total": len(e), "domains": len(set(x["domain"] for x in e))}
for fk in ['detail','authority','severity','ola','name']:
    actual[fk] = sum(1 for x in e if not x.get(fk))
print(f"基线: {actual}")
assert actual["total"] == 6344
assert actual["domains"] == 37
for fk in ['detail','authority','severity']:
    assert actual[fk] == 0, f"{fk} 有空项! {actual[fk]}"
print("🛡 PASS")
PY
```

---

## 6. 本次会话修复清单（v20261202 包含）

| Commit | 改动 | 修复项 |
|---|---|---|
| `964b139` | empty commit | trigger Pages rebuild |
| `6bf80e3` | knowledge +133/-28 | 搜索联想、词条详情、硬编码卡片全链路 11 项 |
| `87e1410` | care-test +1/-0 | h1 加 `id="intro-title"` |
| `2b42667` | care-test +11/-2 | parseInt 正则 fallback |
| `e9ed249` | knowledge CTA | SOP / Consumer panels 返回落地 |
| `c6a6415` | workspace + home-design | 经纪人 & 家装 双工作台 学练考评闭环统一 |
| `16e871e` | knowledge | dictIndex 全量词条可见 |
| `0bde123` | 数据 | 素养域 40 / 能力测评 30 / 匠星认证 6 空壳域补全 |
| `8a0d8ad` | 数据 | 全量空项清零 5760 → 0 |
| `9fb2d2b` | 数据 | source_raw / alias / legalRef 自动补全 |

---

## 7. 线上部署双轨

```
git push
├── Cloudflare Worker (_worker.js + data/) — 自动拉取，10-30s 生效
└── Cloudflare Pages (静态 HTML/JS/CSS) — deploy.yml workflow，通常 2-3min

Pages 超 3min 没更新 → 三种解法：
  1. Dashboard → Pages → fengsheng → Manual deployment
  2. GitHub Actions → Deploy to Cloudflare Pages → Run workflow
  3. git commit --allow-empty -m "trigger: force Pages rebuild" && git push
```

---

*最后更新：2026-12-02 · 稳定版锁定*
