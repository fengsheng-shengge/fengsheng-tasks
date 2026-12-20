# P0-1「D1 读放大与降级」代码止血 · 交付报告

- 日期：2026-12-20（Asia/Shanghai）
- 仓库：`fengsheng-tasks`
- 性质：**代码止血 + 增量补丁 + 本地实测**。未部署、未推送、未改 `data/`、`domains/`、`migrations/`。
- 结论：**四项止血全部落地，补丁可干净应用到「main + P0-2 + A1-final」之上；既有测试零放宽、零新增红项。**

---

## 0. 先看结论（5 条）

1. **基线核验通过**：两个补丁 sha256 与要求一致；按序应用后 `_worker.js` = `f94a0b556de6a0dcdd0ef885ce6482a9fae3bd35d50605ad79c1b18bb65de9c6`，与要求完全一致，未换基座、未改补丁。
2. **四项止血的实测降幅**（同一数据集 25,000 条 events、同一请求样本）：health 探针 2→1 次（边缘缓存失效时 12→1）；stats summary 5→1 次、pages 3→1 次；埋点同页 5 事件写放大 76→56 行；rollup 每天 69.9 万读 → 每周 69.9 万读（日均降 85.7%）。
3. **降级不再撒谎**：D1 真异常时 `/api/health` 如实返回 `status:"degraded" / db:"error" / error:"d1_query_failed"`；`/api/stats/summary` 不再用「200 + 全 0」冒充「今天没流量」，改为 `null` + `degraded:true`；有成功快照的 stats 接口回 200 + `degraded:true` + `snapshot_age_s`，明确「这是快照不是实时值」。
4. **口径诚实**：本报告所有行数来自**本地 SQLite 真执行 + 逐语句行数统计**，不是接口自报的 `X-D1-Budget-Used`，也不是按公式推算。项目自报计数与 Cloudflare 账单差 99% 的问题**没有被本补丁修复**，见 §7。
5. **010 迁移仍是 UNVERIFIED**：本补丁的埋点批量落库**不依赖**唯一索引存在（去重口径沿用现有 `INSERT OR IGNORE` + `meta.changes`），报告不把 010 写成已核验。

---

## 1. 基线核验（不通过就不动手）

| 项 | 要求 | 实测 | 结论 |
| :--- | :--- | :--- | :--- |
| P0-2 补丁 sha256 | `ddb0cdb4f8529f11de9e411c988d8a4afde2b5fd432533da60f602608d75573a` | 同值 | ✅ |
| A1-final 补丁 sha256 | `7e7de0abbcb54a1e38b3ed400f55c7581123607d3b1e58b23b2a0a27a598be8b` | 同值 | ✅ |
| 应用后 `_worker.js` | `f94a0b55…de9c6` | `f94a0b556de6a0dcdd0ef885ce6482a9fae3bd35d50605ad79c1b18bb65de9c6` | ✅ |
| 工作区干净 | 是 | `git status` 干净 | ✅ |

另做了**逐文件 blob 校验**：P0-2 应用后 `_worker.js` = `fdf106f`、`robots.txt` = `5f1551d`、`ci.yml` = `2d500f2`、`tests/worker-search-ua.test.mjs` = `8b5e2fe`，与两个补丁声明的 post-image 逐一相等 —— 说明本地树与补丁作者所用的基座内容级一致。

> 说明：沙箱内 `main` 只有一个扁平化提交（`cfd667c`），`900b596` 这个 commit 对象不存在。但 `_worker.js` 的 blob 是 `013754f`，正是 P0-2 补丁声明的 pre-image，因此内容级基线无误；这一点如实记录，不写成「commit 已核验」。

**完整链条验证**（从 `cfd667c` 重新走一遍）：

```
cfd667c (main) + P0-2 + A1-final          → _worker.js f94a0b55…  （= 要求的基线）
cfd667c + P0-2 + A1-final + 本 P0-1 补丁  → _worker.js 1bb134a9…  （= 本补丁交付）
```

`git apply --check` 与 `git apply` 均 rc=0，无冲突、无需 fuzz。

---

## 2. 实测方法与口径（先说清「这个数字是怎么来的」）

- **工具**：[scripts/measure_d1_rows.mjs](file:///workspace/fengsheng-tasks-yijnmuv9/scripts/measure_d1_rows.mjs) + [tests/support/d1-rowcount.mjs](file:///workspace/fengsheng-tasks-yijnmuv9/tests/support/d1-rowcount.mjs)（Node 22 内置 `node:sqlite`，零第三方依赖）。
- **D1 桩怎么算行数**：
  - `rows_written` = 实际 `changes()` ×（1 + 该表索引数），索引数从 `sqlite_master` 实读 → 对应 D1 官方「写 1 行表数据 + 每个命中索引各 1 行」的计费脚注。`events` 表索引实测 **8 个**（001 五个 + 007 两个 + 010 一个）。
  - `rows_read` = 每条 SQL 用 `EXPLAIN QUERY PLAN` 取执行计划后统计：`SCAN` 计整表行数、`SEARCH ... (col>?)` 用同一 WHERE 条件 `COUNT` 出真实命中行数、`ORDER BY 索引列 + LIMIT n` 计 n 行。
- **数据集**：25,000 条 events、45 天、2,400 个 uid、6 个 product，事件类型按 pageview/scroll/click/chat/reply 生产比例分布；物化层用真实的 `migrations/005` 回填（= 线上 `rollup_ready` 状态）。
- **多 isolate 建模**：每轮请求用独立 import 的 worker 实例（模块状态隔离），`caches.default` 与 KV 共享 —— 与生产一致。另外提供 `--no-edge-cache` 模式模拟边缘缓存未命中/被逐出。
- **改前样本**：用 `git show <基线>:_worker.js` 取出未改动的基线文件，同一个 harness、同一份数据、同一批请求。

**口径边界（必须写在前面）**：

- 这是**本地 SQLite 的实执行计数**，不是 Cloudflare 账单，也不代表线上额度。
- 它回答的是「同一请求样本，改前/改后在 D1 上读/写多少行」，差值是真实的；绝对行数只对本地这份 25,000 行数据集成立。
- 线上 `events` 实际行数以 `/api/entries` 之外的方式无法在本沙箱核实 → 绝对量按 25,000 行这一同量级假设，若要换算线上请按行数线性缩放。

---

## 3. 四项止血：改了什么 + 改前→改后行数 + 降级响应

### 3.1 止血 1：`/api/health` 与 `/mentor-api/health` 加缓存/频率闸门，D1 真异常如实降级

**改前问题（实测发现，比清单里的判断更具体）**
- 两条路由各有一个缓存键（`statsCacheKey` = pathname + query），**同一份健康数据被探两次**；
- 缓存只写在 `caches.default` + isolate memo，**边缘缓存未命中/被逐出时每次请求都直打 D1**（清单里「无缓存、无闸门」的隐患在此复现）；
- `handleStatsHealth` 最外层 `catch` 直接把 `e.message` 回给公网（内部错误串/表名外泄），与同函数上方 `_d1CaughtError` 分支「只给稳定枚举」的口径自相矛盾。

**改动**
- `handleStatsCached` 支持 `cacheKey` 覆写 → 两条健康路由合并到键 `https://fengsheng.tech/__p0_1_shared__/api/health`。
- 新增 **KV 探针闸门** `HEALTH_PROBE_MIN_INTERVAL_MS = 60_000`：缓存未命中时读 KV 快照，60s 内最多打 1 次 D1，其余请求返回上次成功体并标 `X-Stats-Cache: COALESCED` + `X-Snapshot-Age`。
- 降级态（`degraded` / `db_connected:false` / `circuit_open` / `not_configured`）**既不进缓存也不进快照**。
- 最外层 `catch` 改为 `error: 'd1_query_failed'`，原始异常仅进 `console.error`。

**改前 → 改后（rows_read / rows_written）**

| 请求样本 | 改前 | 改后 | 降幅 |
| :--- | ---: | ---: | ---: |
| 20 次交替打 `/api/health` + `/mentor-api/health`（边缘缓存正常） | 2 次探针 / **552 读** / 0 写 | 1 次探针 / **276 读** / 0 写 | 读 −50% |
| 10 次 `/api/health`（边缘缓存不可用） | 10 次探针 / **2,760 读** | 1 次探针 / **276 读** | 读 −90% |
| 20 次交替两条路由（边缘缓存不可用） | 12 次探针 / **3,312 读** | 1 次探针 / **276 读** | 读 −91.7% |

单次健康探针实测 **276 行**（`lastEvent` 走 `idx_events_ts` 取 1 行 + 24h `COUNT` 走 `idx_events_created_at` 命中约 274 行 + `stats_meta` 1 行 + `stats_totals` 1 行），rows_written 全程 0。探针不再按小时级重复：边缘缓存正常时 20 次交替请求只探 1 次，边缘缓存失效时 60s 闸门也只探 1 次。

> 附带发现（不在本补丁范围，如实记录）：`/api/stats/pages` 的 `WHERE created_at >= unixepoch('now', ?)` 走的是 **`SCAN events USING COVERING INDEX` 全表扫**，`days=7` 和 `days=90` 读的行数一样多（本数据集 25,000 行）。这解释了清单里「预算闸门低估 4.6 倍」的一半来源。

**缓存命中的实际返回**（`/api/health`，D1 正常）

```http
HTTP/1.1 200 OK
X-Stats-Cache: HIT
X-D1-Budget-Used: 1200            # 今日累计「预估」读行（不是账单口径，见 §7.2）
Cache-Control: no-cache, no-store, must-revalidate
```
```json
{"status":"ok","db":"connected","db_connected":true,"circuit_breaker":"closed","degraded_mode":false,
 "error_count":0,"updated":"2026-12-20T00:14:11.9xx","version":"v20261120-prod",
 "last_event":{"ts":1797681600000,"event_type":"pageview","product":"home"},
 "events_24h":274,"events_count":25000,"feedback_count":2777}
```

被闸门合并（`COALESCED`）时的响应头：

```http
HTTP/1.1 200 OK
X-Stats-Cache: COALESCED
X-Health-Source: kv-snapshot
X-Snapshot-Age: 0
```

**降级的实际返回**（D1 报额度错误）

```http
HTTP/1.1 200 OK
X-Stats-Cache: BYPASS
Cache-Control: no-cache, no-store, must-revalidate
```
```json
{"status":"degraded","db":"error","db_connected":false,"circuit_breaker":"closed","degraded_mode":false,
 "error_count":0,"updated":"2026-12-20T00:14:12.678Z","version":"v20261120-prod","error":"d1_query_failed"}
```

> 状态码仍为 200：健康检查用 `status:"degraded"` 表达故障，不用 5xx 打断监控链路（与既有 `health-degraded-cache` 套件口径一致）。`BYPASS` 表示本条降级态**没有**被缓存，恢复后立刻回到 `ok`。

### 3.2 止血 2：`/api/stats/*` 加兜底，避免每次直打 D1

**改前问题**
- 15 分钟缓存键含**完整 query**，任何 `?_=<时间戳>` 都绕过缓存直打 D1（前端 `truth-loader` 正是 `?_=Date.now()` 的写法）；
- 缓存只在「预算耗尽」时回退旧值；**handler 自己的 D1 报错时直接透传** → `pages` 500、`sources` 503、`summary` 200 + 全 0。

**改动**
- `statsCacheKey` 归一化：剔除纯噪声参数 `_ / _t / _ts / ts / cb / nocache / cachebust`，并按参数名排序。**`probe` / `reconcile` 保持参与分键** —— 对账闸门（`d1-stats-rollup.yml` 用 `?reconcile=<ts>` 取实时值）语义不变。
- 新增「上一次成功快照」兜底：每次缓存未命中且成功时写 KV（`stats_snapshot_v1:<归一化键>`，TTL 7 天）；D1 出错时先回边缘旧缓存，再回 KV 快照，响应体强制注入 `degraded:true` / `source:"snapshot"` / `reason:"d1_query_failed"` / `snapshot_age_s`，并删掉内部 `error`/`detail` 串。
- `handleStatsSummary` 的失败分支：`0` → `null` + `degraded:true` + `source:"db_error"`。
- 无快照可用时**保持原状**（`pages` 500、`sources` 503 + `available:false`），既有断言一条没动。

**改前 → 改后**

| 请求样本（带 `?_=<ts>` 缓存击穿参数） | 改前 | 改后 | 降幅 |
| :--- | ---: | ---: | ---: |
| `/api/stats/summary` × 5 | 5 次回源 / **12,040 读** / 20 语句 | 1 次回源 / **2,408 读** / 4 语句 | 读 −80% |
| `/api/stats/pages?days=7` × 3 | 3 次回源 / **75,000 读** / 3 语句 | 1 次回源 / **25,000 读** / 1 语句 | 读 −66.7% |

**降级的实际返回**

① D1 读失败且**没有**任何快照（保持原语义）：

```http
HTTP/1.1 500                      # /api/stats/pages
X-Stats-Cache: BYPASS
```
```json
{"pages":[],"days":7,"product":null,"updated":"2026-12-20","source":"db_error",
 "note":"D1 query failed — 看 error 字段的真实原因","error":"D1_ERROR: ... daily row read limit"}
```

```http
HTTP/1.1 503                      # /api/stats/sources
X-Stats-Cache: BYPASS
```
```json
{"available":false,"error":"stats_sources_query_failed","detail":"D1_ERROR: ..."}
```

② D1 读失败但**有**上一次成功快照（新兜底）：

```http
HTTP/1.1 200 OK
X-Stats-Cache: SNAPSHOT
X-Snapshot-Age: 0
Cache-Control: no-cache, no-store, must-revalidate
```
```json
{"total_users":2400,"total_pageviews":11112,"total_feedback":2777,"feedback_rate_pct":115.71,
 "per_product":[…],"updated":"2026-12-20",
 "degraded":true,"source":"snapshot","reason":"d1_query_failed","snapshot_age_s":0,
 "note":"D1 读取失败：本响应是上一次成功快照，不是实时值，也不是 0。"}
```

`/api/stats/pages`、`/api/stats/sources` 同样拿到 `degraded:true / source:"snapshot"`，且不再带内部错误串。

③ `summary` 无快照时（不再伪装成 0）：

```json
{"total_users":null,"total_pageviews":null,"total_feedback":null,"feedback_rate_pct":null,
 "per_product":[],"updated":"2026-12-20","degraded":true,"source":"db_error",
 "note":"D1 query failed — 数值为 null 表示「读不到」，不是 0","error":"D1_ERROR: ..."}
```

### 3.3 止血 3：`/api/event` 埋点聚合/批量落库

**改前问题**：`tracker.js` 一个事件一个 POST。一个典型页面（1 pageview + 2 scroll + 2 click）= 5 次请求，服务端每轮都要跑一遍物化层增量写（`stats_totals` / `stats_product` / `stats_uid` / `stats_uid_prod` / `stats_uid_prod_pv`），同一页面同一 product 的 5 次累加被记 5 遍。

**改动**
- `tracker.js` 增加 **1.2s 聚合窗口**（`BATCH_WINDOW_MS`）：窗口内事件合成 1 个数组 POST；`queue()` 不再 `setTimeout(...,0)` 立即发；`flushPending()` 先撤销待发窗口再发。
- 首屏 `pageview` 仍在 `init()` 里**同步** flush（不改变既有首屏时序，`tracker-dedup` 的同步断言不受影响）。
- 到 `BATCH_MAX_EVENTS = 20` 立刻发，避免长停留页面把数组攒大。
- `beforeunload` beacon 从「只发最新 1 条」改为**一次带走最多 20 条积压**，只移除真正交给 beacon 的那些。
- 429/503 语义**完全不动**：429 按 `Retry-After` 等待且不丢 pending；503 退避 + pending 收敛到 1 条；两者都仍是 `Retry-After` + 稳定错误码（由 `rate-limit-response`、`event-status` 两套件把守，未放宽）。
- 服务端不需要协议变更：`handleEvent` 本来就支持数组，一次 `env.DB.batch()` 落库、一轮 `buildRollupStatements()` 增量写。

**改前 → 改后（同一页面 5 个事件）**

| 请求样本 | 请求数 | rows_read | rows_written | D1 语句数 |
| :--- | ---: | ---: | ---: | ---: |
| 改前：逐条发送（旧 tracker） | 5 | 0 | **76** | **26** |
| 改后：1 个数组 POST（新 tracker） | 1 | 0 | **56** | **10** |

- 写放大 **−26.3%**（76→56 行），语句数 **−61.5%**（26→10）。
- 拆解：`events` 5 行 ×（1 + 8 索引）= 45 行 是硬成本，两版相同；差额全在物化层 —— 逐条 5 轮 × (1+1+1+2+2) ≈ 31 行，批量 1 轮 ≈ 11 行。
- 若 010 唯一索引未生效，`INSERT OR IGNORE` 不会去重 —— 本补丁**不依赖**它，去重口径与改前完全一致。

**降级/限流的实际返回（未改动，仅记录）**

```http
HTTP/1.1 503
Retry-After: 30
```
```json
{"ok":false,"code":"UPSTREAM_BUSY"}
```
```http
HTTP/1.1 429
Retry-After: 42
Cache-Control: no-store
X-RateLimit-Scope: global
```
```json
{"error":"请求过于频繁，请稍后再试","scope":"global","retry_after":42}
```

### 3.4 止血 4：每日 rollup 降频为每周 + 保留按需触发

**改前**：`d1-stats-rollup.yml` `cron: "2 0 * * *"` —— 每天 UTC 00:02（额度刚重置 2 分钟）跑 005 全量重建 + 006 校验。

**改动**（`.github/workflows/d1-stats-rollup.yml`）
- `cron: "17 3 * * 0"` —— 每周日 03:17 UTC（北京 11:17），避开整点与其他定时任务。
- `workflow_dispatch` 原样保留 = 按需触发入口。
- 文件头注释更新为新的频率理由与代价（自愈窗口 24h → 7 天），并写明补偿机制。

**改前 → 改后（`scripts/measure_rollup_rows.py`，真 SQLite 逐语句实测）**

| 样本 | 005 重建 | 006 校验 | 单次合计 | 每天摊 |
| :--- | ---: | ---: | ---: | ---: |
| 改前（每天跑） | 225,000 读 / 19,215 写 | 474,030 读 / 1 写 | **699,030 读 / 19,216 写** | 699,030 读/天 |
| 改后（每周跑） | 同上（单次不变） | 同上 | 699,030 读 / 19,216 写 | **≈99,861 读/天** |

- 单次运行对 `events` 做 **27 次全表扫**（005 九次 + 006 十八次），25,000 行 × 27 = 675,000 行，其余为物化表读取。
- 日均读行 **699,030 → 99,861（−85.7%）**，日均写行 **19,216 → 2,745（−85.7%）**。
- 该数字与 12-19 只读盘点报告（0.45–0.7M 行/天、005 九处 + 006 十八处 `FROM events`）**独立吻合**，可交叉验证。

**代价（必须说清）**：增量漂移的自愈窗口从 24 小时放宽到 7 天。写入侧物化层仍是实时增量维护，006 的硬断言在每次周跑/手动触发时执行，漂移不会静默累积到口径失真；但若出现「增量写失败且恰好一周内没人手动跑」，看板数字最长会偏 7 天。

---

## 4. 测试结果（全部实跑，红数未放宽）

### 4.1 语法与门禁

| 项 | 结果 |
| :--- | :--- |
| `node --check`（`_worker.js`，按仓库惯例复制成 `.mjs` 后校验） | ✅ 通过 |
| `node --check tracker.js` | ✅ 通过 |
| `node --check tests/*.test.{js,mjs}`（新增 3 个） | ✅ 通过 |
| `scripts/check_data_contract.py` | ✅ 通过（6427 条 / 37 域，全分片一致） |
| `scripts/smoke_test_worker.mjs` | ✅ 全部通过 |

### 4.2 套件逐条

| 套件 | 结果 | 说明 |
| :--- | :--- | :--- |
| arch（`arch-validation.test.js`） | **72 断言通过 / 0 失败** | node 层计 1 个 test（内含 72 条断言） |
| event（`event-status.test.mjs`） | 6 / 0 | 400 / 503+`Retry-After: 30` / 20 连发全 200 均未变 |
| tracker（`tracker-dedup.test.js`） | 6 / 0 | 为聚合窗口补 `clearTimeout` 桩（补缺失全局，未改任何断言） |
| health（`health-degraded-cache.test.mjs`） | 3 / 0 | 降级态仍 `BYPASS` 且不缓存 |
| rate-limit（`rate-limit-response.test.mjs`） | 8 / 0 | 429 / `Retry-After` / 搜索 UA 桶语义全保持 |
| route（`worker-redirect-query.test.mjs`） | 23 / 0 | — |
| seo（`seo-canonical-sitemap.test.js`） | 29 / 0 | — |
| P0-2 UA 矩阵（`worker-search-ua.test.mjs`） | 5 / 0 | 未触碰 UA 两张表与 robots.txt |
| A1 互斥断言（`worker-ua-tables-exclusive.test.mjs`） | 6 / 0 | — |
| 冒烟 / 契约 | ✅ / ✅ | 见 4.1 |
| **P0-1 新增**（`d1-stop-bleeding.test.mjs`） | **10 / 0** | 四项止血的回归锁定（含 D1 行数对比） |
| **P0-1 新增**（`tracker-batch.test.js`） | **3 / 0** | 聚合窗口 / 跨窗口成批 / beacon 批量 |
| stats-sources | 7 / 0 | 503 + `available:false` 原语义保持 |
| fabe-dedup / wotu-prebroker / quiz-shard | 5 / 0、3 / 0、3 / 0 | — |
| wotu-entry-links / wotu-job-state / wotu-topbar-viewport | 7 / 0、8 / 0、6 / 0 | viewport 用真 Chrome + Node 22 实跑 |
| dashboard-traffic-sources | 2 / **1** | **改前改后同红**，见下 |

### 4.3 唯一的红项：与本次改动无关（有对照证据）

`dashboard-traffic-sources.test.js` 第 2 条失败（`dashboard source section follows the existing mainContent auth visibility boundary`）。在**未做任何改动的基线 worktree**（`db1ac72` = main + P0-2 + A1）上跑同一条用例，**同样 2 通过 / 1 失败**，断言与堆栈一致 —— 属既有缺陷（dashboard 页面的鉴权可见性边界），不由本补丁引入，也未顺手改它（超出任务范围）。

> 另外：这 4 个 jsdom 用例（dashboard / fabe / wotu-prebroker / quiz-shard）在未装 `node_modules` 时全部报 `Cannot find module 'jsdom'`。本机已按 `npm ci --ignore-scripts` 装依赖后重跑，结果如上。

---

## 5. 交付物

| 项 | 值 |
| :--- | :--- |
| 补丁 | `p0-1-d1-stop-bleeding.patch` |
| 字节 | **77,522** |
| sha256 | `a5f8c2609bfd771190c9b797b2098946df98467e056a332ae6f483a88918bc3d` |
| 文件数 | **10**（5 改 + 5 新增） |
| 规模 | **+1,471 / −40** |
| 应用基座 | `main` + P0-2 + A1-final（即 `_worker.js` = `f94a0b55…`） |
| `git apply --check` | rc=0，无冲突、无 fuzz |
| 最终 `_worker.js` | `1bb134a9237029693ca9d3bd38777d545f87cea17bdc0e8128c27948929fc129` |
| 最终 `tracker.js` | `1e128d027543c65a9875c53833d60e15518d98d742e3201b730548d9d81a415a` |

逐文件：

| 文件 | +/− | 内容 |
| :--- | :--- | :--- |
| `_worker.js` | +147 / −16 | 四项止血的服务端实现（共享缓存键 / KV 闸门 / 快照兜底 / summary 去假 0 / health 降级口径） |
| `tracker.js` | +38 / −11 | 1.2s 聚合窗口 + beacon 批量 |
| `.github/workflows/ci.yml` | +14 / −0 | 新增「D1 读放大与降级止血回归」步骤（挂在既有 arch-validation job，排在 Node 22 之后，缺 `node:sqlite` 直接失败不 skip） |
| `.github/workflows/d1-stats-rollup.yml` | +14 / −10 | cron 每天 → 每周日，保留 `workflow_dispatch` |
| `tests/tracker-dedup.test.js` | +10 / −3 | 补 `clearTimeout` 桩 + timer id（未改断言） |
| `tests/d1-stop-bleeding.test.mjs` | +329 / 0 | 新增：四项止血回归（10 用例） |
| `tests/tracker-batch.test.js` | +186 / 0 | 新增：聚合窗口回归（3 用例） |
| `tests/support/d1-rowcount.mjs` | +223 / 0 | 新增：D1 计数桩（真 SQLite） |
| `scripts/measure_d1_rows.mjs` | +338 / 0 | 新增：读/写放大实测 CLI |
| `scripts/measure_rollup_rows.py` | +172 / 0 | 新增：rollup 自吃行数实测 |

报告与原始实测输出：

- `REPORT-p0-1-d1-stop-bleeding.md`（本文件）
- `measure-before.json` / `measure-before.txt`（改前，边缘缓存正常）
- `measure-after.json` / `measure-after.txt`（改后，边缘缓存正常）
- `measure-before-noedge.json` / `measure-before-noedge.txt`（改前，边缘缓存不可用）
- `measure-after-noedge.json` / `measure-after-noedge.txt`（改后，边缘缓存不可用）
- `rollup-rows.json`（005/006 逐语句行数）
- `tests.log`（20 套件逐条 pass/fail）

---

## 6. 约束遵守

- 未改 `data/`、`domains/`、`migrations/`（`git diff --name-only` 只含上表 10 个文件）。
- 未部署、未推送；所有动作在本地分支完成，无 detached HEAD。
- 只出一份增量补丁；应用时无冲突（`--check` rc=0）。
- 仓库内未夹带任何报告类文件（报告与 JSON/日志全部放在仓库外与本目录）。
- 未放宽任何既有断言；唯一的测试文件改动是给假 DOM 补 `clearTimeout` 全局。

---

## 7. 未验证项与残余风险（不粉饰）

1. **010 迁移仍 UNVERIFIED**。本补丁不依赖 `idx_events_dedupe` 是否存在；但「重复事件不计入物化层」这一口径仍取决于 010，需有 Cloudflare 凭据时按 12-19 清单 §5.3 的三条命令复核。本报告任何地方都不把 010 写成已核验。
2. **项目自报计数与 Cloudflare 账单差 99% 的问题没有修**。本补丁降低了读放大，但 `X-D1-Budget-Used` 仍是**静态估值**（`estimateRowsForEndpoint` 里 `EVENTS_TOTAL = 15313` 写死），不是 `meta.rows_read` 实账；闸门仍可能低估。改用真实 `rows_read` 记账属独立任务（需改闸门数据流），本补丁不动。
3. **`/api/stats/summary`、`/api/stats/pages`、`/api/stats/sources` 的错误分支仍回显内部 `error`/`detail` 串**（如 `D1_ERROR: … SELECT …` 与表名）。这是既有行为，本补丁只在「快照兜底」路径删除了这些字段；透传路径未动，以免扩大改动面与契约影响。建议单开一条收口。
4. **`/api/stats/pages` 的 `unixepoch('now', ?)` 导致全表索引扫**（`days=7` 与 `days=90` 等价）。修它需要改 SQL 形态（改成绑定常量），会动到口径对齐与预算估值，属下一阶段。
5. **rollup 自愈窗口 24h → 7 天**（见 §3.4 代价说明）。若不能接受，把 cron 改成每周两次（如 `17 3 * * 0,4`）即可，其他不变。
6. **边缘缓存 / KV 在真机上的命中率未验证**：本报告的多 isolate、边缘缓存失效两种场景是**本地建模**，真实 Cloudflare 命中率需上线后看 `X-Stats-Cache` 分布。补齐判据：把 `X-Stats-Cache` 与 `X-Snapshot-Age` 纳入线上巡检即可。
7. **`node:sqlite` 是 Node 22 的实验特性**，会在 CI 输出 `ExperimentalWarning`（不影响退出码）。CI 步骤已加 Node ≥ 22.5 硬前置断言，缺了直接失败不 skip。

---

## 8. 上线建议（不在本次执行范围）

1. 先合本补丁（依赖：P0-2 → A1-final → 本补丁，顺序不可换）。
2. 部署后 24 小时观察三件事：`X-Stats-Cache` 的 `HIT/MEMO/COALESCED/SNAPSHOT` 分布、`/api/health` 是否出现过 `degraded`、`/api/event` 单批平均事件数（应 > 1）。
3. 下一次周跑（周日 03:17 UTC）后跑一次 `workflow_dispatch` 手动核对 006 断言，确认降频没有掩盖漂移。
