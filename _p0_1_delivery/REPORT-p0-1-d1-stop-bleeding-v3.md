# P0-1「D1 读放大与降级」代码止血 · 交付报告（v3 · 验收 B1/B2 已修）

- 日期：2026-12-20（Asia/Shanghai）
- 仓库：`fengsheng-tasks`
- 性质：**代码止血 + 增量补丁 + 本地实测**。未部署、未推送、未改 `data/`、`domains/`、`migrations/`。
- 基座：**`900b596` + P0-2 + A1-v2**（`_worker.js` = `06c3a8bb…ab97`），与 v2 相同，未换基座。
- 本版变更：修验收阻断 **B1（三态统一 503 + Retry-After）** 与 **B2（stats 失败体彻底去敏）**，并补三态矩阵用例。

---

## 0. 验收两项怎么修的（先看这个）

| 阻断 | 修法 | 证据 |
| :--- | :--- | :--- |
| **B1** 无快照 + D1 报错时 `pages`/`events`/`chats` 仍 500 | 在 `handleStatsCached` 的错误出口新增「三态之 B」：`pages`/`events`/`chats`/`sources` 统一 **503 + `Retry-After: 60`**，不再 500；`sources` 的 503 补齐 `Retry-After`（含预算耗尽分支） | 三态矩阵用例 C 态 4/4；实测响应见 §3.2 |
| **B2** 失败体回显 `D1_ERROR … SELECT * FROM events` | 所有 stats 失败体只留稳定枚举：`{ok:false,code,retry_after}` 或 `{available:false,reason,retry_after}`；删除 `detail`；`summary`/`stats`/`daily` 的 `error: e.message` 全部改为 `d1_query_failed`，`daily` 不再伪装成「no database configured」 | `leak=false` 断言 11 条 + 键集白名单；负向验证：把 `503` 改回 `500` → **5 条红**；把 `summary` 的稳定码换回 `e.message` → **1 条红** |

**没有碰**：`handleEvent`、A1 的 400/429/503 区域（`rate-limit-response` 8/0、`event-status` 6/0 全绿可证）。

---

## 1. 基座核验（不变）

| 项 | 结果 |
| :--- | :--- |
| A1-v2 补丁 223,946 B / sha256 `def4dc17…cea4d` | ✅ |
| P0-2 后 `_worker.js` | `90e96b8e…0c3b` ✅ |
| 叠 A1-v2 后 `_worker.js` | **`06c3a8bbfc191739ed5bba2ab3eb805ccdeb9a8f3daf21ae69ed002bef09ab97`** ✅ |
| 干净基座上 `git apply --check` 本补丁 | rc=0 ✅ |
| 应用后 `_worker.js` | **`e13777fd0609b9748123e8a4fcfce7d449a3fa65d6bc9d0cc343db13f5f092a0`** ✅ |

把 A1-v2 叠到当前 `main`（`201be36`，`_worker.js` blob 仍是 P0-2 的 pre-image `013754f`）上同样得到 `06c3a8bb`，与要求基线内容级一致。

---

## 2. 与 P2 的两处重叠（延续 v2 的处理，未回退）

1. **`d1Probe` 请求作用域**：完整保留（声明 1 + 传参 4 + 判定 1，共 6 处）；本补丁只改最外层 `catch` 的对外文案，不引入任何 isolate 级标记；P2 的 20 并发交错用例 4/0 全绿。
2. **`ci.yml`**：P2 的四个测试（L264–282，`SEARCH_UA_DONE` 段）逐行未动；我的 P0-1 段落独立在 `Setup Node 22` 之后，本版只在其内部追加 `stats-three-state.test.mjs` 一行，不改 P2 任何内容。

---

## 3. 三态口径（本次验收核心）

### 3.1 三态定义

| 态 | 触发条件 | 状态码 | 响应头 | 响应体 |
| :--- | :--- | ---: | :--- | :--- |
| **A 正常** | D1 可读 | 200 | `X-Stats-Cache: MISS/HIT/MEMO` | 真实数据 |
| **B 快照** | D1 报错 **且** 有上一次成功快照 | 200 | `X-Stats-Cache: SNAPSHOT`、`X-Snapshot-Age`、`Cache-Control: no-store` | 上次数据 + `degraded:true`、`source:"snapshot"`、`reason:"d1_query_failed"`、`snapshot_age_s` |
| **C 不可用** | D1 报错 **且** 无快照 | **503** | **`Retry-After: 60`**、`X-Stats-Cache: BYPASS`、`Cache-Control: no-store` | `{ok:false,code:"d1_query_failed",retry_after:60}` 或 `{available:false,reason:"d1_query_failed",retry_after:60}` |

适用端点：`/api/stats/pages`、`/api/stats/events`、`/api/chats`、`/api/stats/sources`（同口径）。
不适用（保持各自契约、但同样去敏）：`/api/stats/summary`（200 + `degraded` + `null`）、`/api/stats`（200 + `degraded` + `null`）、`/api/stats/daily`（200 + `degraded` + `reason`）。

### 3.2 为什么选 503 而不是继续 500（选择与理由）

1. **语义正确**：500 表示「服务端 bug，重试也没用」；D1 额度/连接异常是**暂时性依赖不可用**，标准语义是 503 + `Retry-After`。用 500 会让看板/脚本把它当代码缺陷，掩盖真实原因。
2. **与既有契约一致**：`/api/stats/sources` 从 11-05 起就是 503 + `available:false`；`pages`/`events`/`chats` 当初的 500 是历史遗留（同一处 11-05 注释里承认「原来只吞异常」，改成 500 是当时的折中）。统一到 503 才叫「同口径」。
3. **压住重试风暴**：`Retry-After: 60` 给了明确的退避信号，和统计缓存 TTL / 健康探针闸门同量级（60s），客户端按它退避即可，不会在 D1 已经超限时继续加压。
4. **不伪造数据**：503 体里没有任何 `pages:[]` / `chats:0` / `daily:[]` 之类「看起来像没流量」的字段 —— 这是 11-05 排查跑偏的直接教训。
5. **可观测**：`X-Stats-Cache: BYPASS` 让「这次没走缓存、真的失败」与「走了缓存」在响应头上一眼可分。

> 边界：`summary` 没有改成 503，因为它是看板主接口且已有「`null` + `degraded`」契约（`total_users:null` 已明确表达「读不到」），改状态码会让现有看板整块报错、收益为负。`daily` 同理（返回结构是数组序列，503 会被前端当整体失败）。这两条在 §7 后续单里列为「是否统一到 503」的待议项。

### 3.3 三态实测（改前 → 改后）

| 端点（无快照 + D1 额度错误） | 改前 | 改后 |
| :--- | :--- | :--- |
| `/api/stats/pages?days=7` | **500**，体含 `D1_ERROR: … SELECT * FROM events` | **503** + `Retry-After: 60`，体 `{"ok":false,"code":"d1_query_failed","retry_after":60}` |
| `/api/stats/events?days=7` | **500**，体含 `D1_ERROR …` | **503** + `Retry-After: 60`，体同上 |
| `/api/chats` | **500**，体含 `chats:0`（伪造成「没聊天」）+ `D1_ERROR …` | **503** + `Retry-After: 60`，体同上（无 `chats` 字段） |
| `/api/stats/sources?days=30` | 503，体含 `detail:"D1_ERROR …"`，**无 Retry-After** | **503** + `Retry-After: 60`，体 `{"available":false,"reason":"d1_query_failed","error":"stats_sources_query_failed","retry_after":60}` |
| `/api/stats/summary` | 200 + `null` + `error:"D1_ERROR …"` | 200 + `null` + `degraded:true` + `reason`/`error:"d1_query_failed"`（无 D1 文本） |
| `/api/stats/daily?days=7` | 200 + `daily:[]` + `note:"no database configured"`（把异常说成没配库） | 200 + `degraded:true` + `reason:"d1_query_failed"`（不再伪装） |

实测响应（`/api/stats/pages` 与 `sources`，来自 `measure-v3-after.txt`）：

```http
HTTP/1.1 503
Retry-After: 60
X-Stats-Cache: BYPASS
Cache-Control: no-cache, no-store, must-revalidate
```
```json
{"ok":false,"code":"d1_query_failed","retry_after":60}
```
```json
{"available":false,"reason":"d1_query_failed","error":"stats_sources_query_failed","retry_after":60}
```

有快照时（B 态）：

```http
HTTP/1.1 200 OK
X-Stats-Cache: SNAPSHOT
X-Snapshot-Age: 0
Cache-Control: no-cache, no-store, must-revalidate
```
```json
{"pages":[{"page":"/home/","pageviews":399,"uv":333,"clicks":199}, …],
 "degraded":true,"source":"snapshot","reason":"d1_query_failed","snapshot_age_s":0,
 "note":"D1 读取失败：本响应是上一次成功快照，不是实时值，也不是 0。"}
```

### 3.4 三态矩阵用例（新增 `tests/stats-three-state.test.mjs`，11 用例）

- 对 `pages`/`events`/`chats`/`sources` 各两条：**C 态**（503 + `Retry-After` + `leak=false` + 键集白名单）、**B 态**（先成功写快照 → 断开 D1 → 200 + `SNAPSHOT` + `degraded` + `leak=false` + 无 `error` 字段）。
- 另三条：`summary` 去敏、`daily` 不再伪装、三态互不串（成功态无 `Retry-After`、SNAPSHOT 态无 `Retry-After`、C 态必有）。
- **闸门有效性已做负向验证**：
  - 把 `unavailableStatus: 503` 改回 `500` → 该套件 **5 红**（4 个 C 态 + 1 个互不串）；
  - 把 `summary` 的稳定码换回 `error: e.message` → **1 红**（leak 断言命中 `D1_ERROR`）；
  - 恢复后 **11/0**。

---

## 4. 四项止血（基座不变，重测数字）

| # | 请求样本 | 改前 | 改后 |
| :--- | :--- | ---: | ---: |
| 1 | 20 次交替打 `/api/health` + `/mentor-api/health` | 2 探针 / **508 读** | 1 探针 / **254 读**（−50%） |
| 1 | 10 次 `/api/health`（边缘缓存不可用） | 10 探针 / **2,540 读** | 1 探针 / **254 读**（−90%） |
| 1 | 20 次交替两条路由（边缘缓存不可用） | 12 探针 / **3,048 读** | 1 探针 / **254 读**（−91.7%） |
| 2 | `/api/stats/summary?_=<ts>` ×5 | 5 回源 / **12,040 读** | 1 回源 / **2,408 读**（−80%） |
| 2 | `/api/stats/pages?days=7&_=<ts>` ×3 | 3 回源 / **75,000 读** | 1 回源 / **25,000 读**（−66.7%） |
| 3 | 同页 5 事件（逐条 5 请求 → 1 数组 POST） | **76 写 / 26 语句 / 5 请求** | **56 写 / 10 语句 / 1 请求**（写 −26.3%，语句 −61.5%） |
| 4 | rollup 005+006（27 次 events 全表扫） | **699,030 读 / 19,216 写 /天** | 周跑 → 日均 **≈99,861 读（−85.7%）** |

> 单次健康探针 254 行（v2 测得 272）：差异来自 24h `COUNT` 按墙钟滑动（本数据集跨 45 天，跨天边界会少几十行），非代码变化。改前/改后在同一次运行内配对采集，比值不受影响。

---

## 5. 测试结果（全量重跑）

| 套件 | 结果 |
| :--- | :--- |
| P2 四测试：`event-status` / `health-degraded-cache` / `rate-limit-response` / `worker-entry-query-404` | **6/0 · 4/0 · 8/0 · 3/0** |
| P0-2 UA 矩阵 `worker-search-ua` | **5/0** |
| A1 互斥断言 `worker-ua-tables-exclusive` | **6/0** |
| arch `arch-validation` | **72 断言 / 0**（node 层计 1 个 test） |
| `tracker-dedup` | **6/0** |
| `worker-redirect-query` | **23/0** |
| `seo-canonical-sitemap` | **29/0** |
| `stats-sources` | **7/0**（`available:false` + `error:"stats_sources_query_failed"` 保留，`detail` 已删） |
| **新增** `stats-three-state` | **11/0** |
| P0-1 `d1-stop-bleeding` | **10/0** |
| P0-1 `tracker-batch` | **3/0** |
| 冒烟 `smoke_test_worker.mjs` | ✅ |
| 契约 `check_data_contract.py` | ✅ |
| `node --check`（`_worker.js` 复制 `.mjs` 后校验） | ✅ |

---

## 6. 交付物

| 项 | 值 |
| :--- | :--- |
| 补丁 | `p0-1-d1-stop-bleeding-v3.patch` |
| 字节 | **96,721** |
| sha256 | `cf847d726f1c1cebd9037a9a0f2ec9fd65a03d71c78156ec10513a305dcef1d6` |
| 文件数 | **11**（5 改 + 6 新增） |
| 规模 | **+1,780 / −52** |
| 应用基座 | `900b596` + P0-2 + A1-v2（`_worker.js` = `06c3a8bb…`） |
| `git apply --check` | rc=0，无冲突、无 fuzz |
| 最终 `_worker.js` | `e13777fd0609b9748123e8a4fcfce7d449a3fa65d6bc9d0cc343db13f5f092a0` |
| 最终 `tracker.js` | `1e128d027543c65a9875c53833d60e15518d98d742e3201b730548d9d81a415a` |

逐文件：

| 文件 | +/− | 内容 |
| :--- | :--- | :--- |
| `_worker.js` | +227 / −28 | 共享健康缓存键 + KV 闸门 / 快照兜底 / **三态 503+Retry-After** / **失败体全量去敏** |
| `tracker.js` | +38 / −11 | 1.2s 聚合窗口 + beacon 批量 |
| `.github/workflows/ci.yml` | +16 / −0 | P0-1 回归步骤（含三态矩阵），排在 `Setup Node 22` 之后 |
| `.github/workflows/d1-stats-rollup.yml` | +14 / −10 | cron 每天 → 每周日，保留 `workflow_dispatch` |
| `tests/tracker-dedup.test.js` | +10 / −3 | 补 `clearTimeout` 桩 + timer id（未改断言） |
| `tests/d1-stop-bleeding.test.mjs` | +334 / 0 | 新增：四项止血回归（10 用例，pages 断言已随三态更新为 503） |
| `tests/stats-three-state.test.mjs` | +222 / 0 | 新增：三态矩阵（11 用例，含 leak=false 与键集白名单） |
| `tests/tracker-batch.test.js` | +186 / 0 | 新增：聚合窗口回归（3 用例） |
| `tests/support/d1-rowcount.mjs` | +223 / 0 | 新增：D1 计数桩（真 SQLite） |
| `scripts/measure_d1_rows.mjs` | +338 / 0 | 新增：读/写放大实测 CLI |
| `scripts/measure_rollup_rows.py` | +172 / 0 | 新增：rollup 自吃行数实测 |

证据：`measure-v3-{before,before_noedge,after,after_noedge}.{json,txt}`、`rollup-rows-v3.json`、`tests-v3.log`。

---

## 7. 残余风险与后续单清单

1. **010 迁移仍 UNVERIFIED**。补丁不依赖 `idx_events_dedupe`（去重沿用 `INSERT OR IGNORE` + `meta.changes`）；「重复事件不计入物化层」仍取决于 010。本报告不把 010 写成已核验。
2. **自报计数与 Cloudflare 账单差 99% 未修**：`X-D1-Budget-Used` 仍是静态估值（`EVENTS_TOTAL = 15313` 写死），非 `meta.rows_read` 实账。
3. **`/api/stats/pages` 的 `unixepoch('now', ?)` 导致全表索引扫**（`days=7` 与 `days=90` 等价，本数据集 25,000 行）。
4. **rollup 自愈窗口 24h → 7 天**；若不接受改 `"17 3 * * 0,4"`。
5. **边缘缓存/KV 命中率是本地建模**，真机需看 `X-Stats-Cache` / `X-Snapshot-Age` 分布。
6. **带 query 的健康请求不吃闸门**（v2 起刻意为之，避免缓存掩盖降级）；监控请走无 query 路径。

后续单（建议单独排期，**不在本包范围内**）：

| # | 单 | 说明 |
| :--- | :--- | :--- |
| F1 | 三态推广到 `summary` / `daily` / `stats` | 本包按「看板主接口不轻易改状态码」保留 200+degraded；需先确认前端对 503 的降级渲染，再统一 |
| F2 | 预算闸门改用真实 `meta.rows_read` 记账 | 替换 `estimateRowsForEndpoint` 的静态估值，闭合「自报 vs 账单差 99%」 |
| F3 | `pages` / `daily` 的 SQL 改为绑定常量时间窗 | 让 `WHERE created_at >= ?` 走索引范围扫，而不是全表扫；需同步预算估值与口径对齐 |
| F4 | `/api/mp-stats` 的 `error: e.message` 去敏 | 本次只处理 stats 读接口；mp-stats 仍会在微信 API 异常时回显 `errmsg` |
| F5 | `/api/stats/sources` 的 `error`/`reason` 双字段收敛 | 本包保留 `error:"stats_sources_query_failed"` 兼容既有调用方，下个破坏性窗口再合并为单字段 |
| F6 | 010 迁移线上核验 | 需 Cloudflare 凭据，按 12-19 清单 §5.3 三条命令执行并回填状态 |

---

## 8. 上线建议（不执行）

1. 合入顺序不可换：`900b596` → P0-2 → A1-v2 → 本 P0-1 v3。
2. 部署后 24h 观察：`X-Stats-Cache` 的 `HIT/MEMO/COALESCED/SNAPSHOT` 分布、`503` 出现次数与 `Retry-After` 是否被客户端遵守、`/api/event` 单批平均事件数（应 > 1）。
3. 下一次周跑（周日 03:17 UTC）后手动 `workflow_dispatch` 一次，确认 006 断言仍绿。
