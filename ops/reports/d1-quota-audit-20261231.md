# D1 免费额度被打穿的来源审计（12-30 事故 · 12-31 复核）

> 审计范围：`fengsheng-tasks`（生产主站 + Pages Functions `_worker.js` + `migrations/` + `.github/workflows/`）
> 审计方式：静态枚举全部 D1 调用点 + 用本地 SQLite 复现 `events` 真实表结构/索引/基数跑 `EXPLAIN QUERY PLAN`，按「单次扫描行数 × 触发频次」量化
> 约束：未改动任何云端配置、未 dispatch 任何 workflow、未合并任何 PR
> 产出人：小鱼儿（团队助理）· 2026-12-31

---

## 0. 一句话结论

**最可能的主因不在 Worker 里，而在每天 08:02（UTC 00:02）跑的 `d1-stats-rollup` 定时任务：`migrations/005_rebuild_stats_rollup.sql` 的 ①.5「缩容剪枝」四条 `DELETE ... WHERE NOT EXISTS (相关子查询)`，在没有 `(uid, product)` 复合索引、也没有 `sqlite_stat1` 统计的库上，会让每条 probe 退化为「扫该 product 的全部事件」。本地同构复现：单次运行 ≈ 1.44 亿行（占 500 万日额度的 2876%）。它走 `wrangler d1 execute --file` 批量导入通道，天然绕过 Worker 的预算闸门——这正是「闸门只记到 34,478 行、额度却被打满」的结构性原因。**

第二梯队：`006_verify_stats_rollup.sql` 用 37 个子查询各扫一遍全表（≈120 万行/天，同属该 job）、`/api/health` 的 24h `COUNT(*)`（3,182 行/次 × 分钟级轮询）。预算闸门本身也有两处硬伤（估算器停在 11-05 的 15,313 行口径、KV 记账可丢更新），使它「在记账但拦不住」。

---

## 1. 事实基线（本次审计采信的口径）

| 项 | 值 | 来源 |
|---|---|---|
| 12-30 日读取 | 约 500 万行被打满，health 报 `quota_exhausted` | 任务输入 |
| 预算闸门当日累计 | 34,478 行 | 任务输入（`X-D1-Budget-Used` / KV `d1_row_budget_utc_day`） |
| 12-31 08:00（UTC+8） | 恢复：health ok / `events_24h` 3,179 / `events_count` 32,626 | 任务输入 |
| `events` 表规模 N | **32,626 行**（约 10 天量） | 同上（`stats_totals.events`） |
| 日均写入 | **3,179 行/天** | 同上 |
| 去重用户 U | ≈ 2,500–2,900（dashboard「累计 UV stats 2511」= `SUM(stats_uid.pv)`） | `dashboard/index.html:274` |
| 现有索引 | `uid / event_type / product / ts / created_at / (page,created_at) / (created_at,event_type) / 部分唯一 (uid,ts,event_type,data)` | 001/007/010 |
| `sqlite_stat1` | **仓库内没有任何 `ANALYZE`**（全仓 grep 无命中）→ 生产库大概率无基数统计 | 全仓检索 |

> 说明：D1 的「rows read」按**扫描行数**计费（含索引扫描与相关子查询的每次 probe），不是返回行数。这是后面所有量化的前提。

---

## 2. 审计方法

1. **全量枚举**：`_worker.js` 共 70 处 `env.DB` 调用，逐条分类为「读 events / 读物化表 / 写 events / 其他表」，确认**所有读 events 的 SQL 都只存在于 9 个 handler 中**，且这 9 个 handler 的对外路由全部经 `handleStatsCached()`。
2. **路由闭环核验**：`/api/stats`、`/api/stats/summary|daily|health|pages|sources|events`、`/api/mp-stats`、`/api/chats`、`/api/health`、`/mentor-api/health` 全部走 `handleStatsCached`；`reserveBudget()` 位于缓存检查之前（`_worker.js:2163`），因此**唯一能绕过闸门的读通道，是 Worker 之外对同一 D1 的访问**（`wrangler d1 execute` / 其他 Worker / 其他库）。
3. **本地同构复现**：按 001/004/007/010 建表、按 12-31 基数合成 32,626 行数据（2,511 uid、5 个 product、聊天事件 ~92 条），对每条真实 SQL 跑 `EXPLAIN QUERY PLAN`，并实测 005 四条剪枝 DELETE 的耗时与计划。复现脚本见附录 A。
4. **量化**：单次扫描行数 × 触发频次，换算「要打满 496 万行（5,000,000 − 34,478）需要多少次调用」。

---

## 3. 反证法：34,478 与 500 万之间的 4.96M 从哪来

Worker 内的全部 events 读都过闸门，且闸门按端点预扣估算值。若闸门记账可信：

- 当日受闸门保护的请求 ≈ 34,478 ÷ 平均估算(600~1,300) ≈ **25~60 次**；
- 即使按「实测/估算」最坏放大倍数 **27 倍**（`/api/stats/pages`、`/api/stats/events`）计，Worker 侧上限 ≈ 34,478 × 27 ≈ **93 万行（占 4.96M 的 19%）**。

→ **≥80% 的读取不可能来自 Worker 内部**，只能来自闸门之外。这与 `diagnose-d1-quota.yml` 的设计假设一致（11-05 事故的注释原文：「查询方在本仓库之外 —— 光靠改代码、加索引挡不住」）。

但这套推理有一个前提：**闸门记账可信**。如果 `FEEDBACK_KV` 未绑定或 KV 记账丢更新，34,478 只是残值，Worker 侧完全可能是主因。两种读法的判别方法见 §7（看 `readQueries` 与 `rowsRead` 的比值，一刀切）。

---

## 4. 根因候选清单（按可能性排序）

列说明：**单次** = 一次调用/一次运行的扫描行数（本地实测计划 + 基数换算）；**打满阈值** = 4.96M ÷ 单次；**证据强度** = 计划可复现性与频次可验证性。

### C1 · 005 ①.5 四条剪枝 DELETE 的相关子查询读放大 —— 证据强度：高

**位置**：[005_rebuild_stats_rollup.sql#L36-L46](file:///workspace/fengsheng-tasks-bjniri0t/migrations/005_rebuild_stats_rollup.sql#L36-L46)，由 `d1-stats-rollup.yml` 每天 `2 0 * * *`（北京 08:02）以 `--file` 批量导入执行。

```sql
DELETE FROM stats_uid_prod
 WHERE NOT EXISTS (SELECT 1 FROM events e
                    WHERE e.uid = stats_uid_prod.uid AND e.product = stats_uid_prod.product);
DELETE FROM stats_uid_prod_pv
 WHERE NOT EXISTS (SELECT 1 FROM events e
                    WHERE e.uid = stats_uid_prod_pv.uid AND e.product = stats_uid_prod_pv.product
                      AND e.event_type = 'pageview');
-- 另两条 stats_uid / stats_product 同构
```

**执行计划（本地实测，无 `sqlite_stat1` 时的真实计划）**：

```
SCAN stats_uid_prod
CORRELATED SCALAR SUBQUERY 1
  SEARCH e USING INDEX idx_events_product (product=?)     ← 关键：按 product 而非 (uid,product) 定位
```

即：**外扫 P 行（distinct uid×product 组合）× 每个组合扫「该 product 的全部事件」**。`events` 上没有 `(uid, product)` 复合索引，planner 在「uid 等值」和「product 等值」两个候选中选了 `product`。

**量化**（合成库，product='web' 占 87%）：

| 语句 | 外扫 | 子查询 probe 合计 | 单次合计 |
|---|---|---|---|
| D1 `stats_uid_prod` | 3,168 | 71,949,511 | **≈ 7,195 万** |
| D2 `stats_uid_prod_pv` | 3,160 | 71,861,134 | **≈ 7,186 万** |
| D3 `stats_uid` | 2,511 | 32,626（走 `idx_events_uid`） | ≈ 3.5 万 |
| D4 `stats_product` | 5 | 32,626（走覆盖索引） | ≈ 3.3 万 |
| **合计** | | | **≈ 1.438 亿行/次** |

对照组：加 `ANALYZE` 后 planner 改走 `idx_events_uid`，D1/D2 各降到 **3.0 / 3.3 毫秒**（≈ 4 万行），整份 005 降到 ≈ 26 万行。**同一份 SQL，有统计与无统计相差约 550 倍。**

**为什么它最像真凶**

1. **量级唯一够**：500 万日额度，只有这一条能在单次运行里「一击打穿」（1.438 亿 = 2876% 额度），其余候选都需要成百上千次调用叠加。
2. **完美绕过闸门**：走 `wrangler d1 execute --file`，不经过 Worker，`reserveBudget` 一行都不会记 → 直接解释「只记到 34,478」。
3. **时间吻合**：005 的这段剪枝是 **2026-12-17** 新增的（文件内注释自述），而 dashboard 记的是 **「D1 晚间第 12 日耗尽」**（`dashboard/index.html:259`，12-30 往前数 12 天 ≈ 12-19，正是 12-18 08:02 首次执行后的第一天）。
4. **注释里的成本模型是错的**：文件头写「读取量：events 全表扫 6 遍 ≈ 12 万行/次」「多扫 2 遍 events（约 +6 万 rows read/次），相对每日 500 万额度可忽略」——它的模型是「每条语句扫一遍 events」，完全没算相关子查询的 O(P×N) 放大。这正是本次事故的认知缺口。

**反证/风险**：如果生产库恰好有 `sqlite_stat1`（或 D1 的 planner 版本选了 `idx_events_uid`），本条会降到 ≈ 26 万/次，量级不足以单独打穿（届时主因转向 C2/C4）。**这一点必须用 §7 的 EXPLAIN 实测定论。**

---

### C2 · 006 校验用 37 个子查询各扫一遍全表 —— 证据强度：高（量级中等，但每天都发生）

**位置**：[006_verify_stats_rollup.sql#L12-L52](file:///workspace/fengsheng-tasks-bjniri0t/migrations/006_verify_stats_rollup.sql#L12-L52)，同属 `d1-stats-rollup.yml`（每次运行必跑，且 `--file` 通道绕过闸门）。

- ① 快照 17 个子查询（`COUNT(*)`、`COUNT(DISTINCT uid)`、按 `event_type` 各一次…），每条都是**独立的一次全表/全索引扫描**；
- ② CHECK 硬校验 13 个条件里又含约 20 个同类子查询；
- 合计 ≈ **37 次 × 32,626 ≈ 120 万行/次运行**，占日额度 24%，且**没有任何缓存或窗口**。

单看它不足以打穿，但它是「每天都在消耗的固定底噪」，与 C1 叠加后把可用余额压到 350 万以下。若 C1 走的是好计划（26 万），C2 就是该 job 的大头。

---

### C3 · 预算闸门自身失准（估算器漂移 22 倍 + KV 记账缺陷）—— 证据强度：中高

**位置**：`estimateRowsForEndpoint`（[_worker.js#L2243-L2270](file:///workspace/fengsheng-tasks-bjniri0t/_worker.js#L2243-L2270)）、`reserveBudget`（[#L2323-L2357](file:///workspace/fengsheng-tasks-bjniri0t/_worker.js#L2323-L2357)）。

1. **估算器停在 11-05 口径**：`EVENTS_TOTAL = 15313`、`perDay = ceil(15313/107) = 144`。真实是 **32,626 / 3,179**，日期窗口类估算**低估 22 倍**。
2. **估算与真实计划脱节**：`/api/stats/pages`、`/api/stats/events` 的执行计划是**全索引扫描（`days` 参数根本不生效）**，单次固定 32,626 行，而估算给 1,208 → 低估 27 倍。
3. **KV 记账不可靠**：`env.FEEDBACK_KV` **未出现在 `ENV_VARS.md` 的绑定清单里**（那里只列了 `PARTNER_LEADS` / `PAYMENT_ORDERS` + D1 `DB`）。若未绑定，`getBudgetUsed()` 永远返回 0、`reserveBudget()` 只返回当次估算值 → **闸门变成只写响应头、永不累计**。即便绑定了，KV 读是边缘缓存（最多 60s 陈旧）+ `get→put` 的读改写竞态会丢更新，并发下累计值系统性偏低。
4. **口径副作用**：闸门把「命中缓存」的请求也按估算扣费，导致「记账量」与「真实 D1 读取」既可能高估也可能低估，无法当账本用。

这一条不解释 496 万本身，但解释**为什么这套防线没有拦住任何东西**。

---

### C4 · `/api/health` 的 24h COUNT × 分钟级轮询 —— 证据强度：中

**位置**：[_worker.js#L3123](file:///workspace/fengsheng-tasks-bjniri0t/_worker.js#L3123)

```js
const count24h = await safeD1First(env.DB,
  "SELECT COUNT(*) as cnt FROM events WHERE created_at >= unixepoch('now', '-1 days')", [], { cnt: 0 });
```

- 计划：`SEARCH events USING COVERING INDEX idx_events_created_at (created_at>?)` → 每次扫近 24h 全部行 = **3,182 行**；
- 加上 `lastEvent` + `stats_totals` ≈ **3,185 行/次**；闸门估算 600（低估 5.3 倍）；
- 现状已有 120s 共享缓存（`ttl: 120`）+ 降级态不缓存。**但 `caches.default` 是数据中心级缓存，不是全局缓存**：多地域探针各自 miss。单地域按「每分钟一探」= 720 次 miss × 3,185 ≈ **229 万/天**；3 个地域 ≈ 687 万/天，已经超额度。
- 文件内注释自己承认过这个风险（[_worker.js#L7083-L7087](file:///workspace/fengsheng-tasks-bjniri0t/_worker.js#L7083-L7087)：「监控按分钟轮询时，单这一条就能占掉大量 rows read」），12-17 只加了缓存，没有把扫描量降下来。

**打满阈值：1,559 次/天**（≈ 每分钟 1.08 次）。只要有 2 个地域的 uptime 探针，就成立。

---

### C5 · `/api/stats/pages` 与 `/api/stats/events`：`days` 参数形同虚设 —— 证据强度：高（计划实测），频次未证

```js
// handleStatsPages
SELECT page, COUNT(...) FROM events
 WHERE created_at >= unixepoch('now', ?) AND page != ''
 GROUP BY page ORDER BY pageviews DESC, page ASC
```

本地实测计划：`SCAN events USING INDEX idx_events_page_created`（**全索引扫 32,626 行**，`days=1` 也一样）；`/api/stats/events` 是 `SCAN events USING INDEX idx_events_event_type`（同样全扫）。原因是 007 加的 `(page, created_at)` / `(created_at, event_type)` 让 planner 为满足 `GROUP BY` 放弃了时间范围过滤；**没有 `sqlite_stat1` 时它没有成本依据去做相反选择**。

- 单次 32,626 行，闸门估算 1,208（低估 27 倍）；
- **打满阈值 152 次/天**（一个 5 分钟轮询的面板就够）；
- 仓库内没有页面轮询这两个端点（只有 `verify-stats-aggregation.yml`，手动触发），所以需要外部轮询方才能成立——与 C1 的「本仓库之外」同源。

---

### C6 · `/api/stats/sources` 把 30 天明细整表拉回 Worker —— 证据强度：中

**位置**：[_worker.js#L2864-L2868](file:///workspace/fengsheng-tasks-bjniri0t/_worker.js#L2864-L2868)

```sql
SELECT uid, event_type, product, referrer, utm_source, utm_medium, utm_campaign, ref, source, data
  FROM events WHERE created_at >= ? AND event_type IN ('pageview','click','scroll_depth')
```

- 计划（无统计）：`SEARCH events USING INDEX idx_events_event_type`，三个 IN 值 = 覆盖 ~99% 的行 → **≈ 32,000 行/次**；即使有统计也会走 `created_at` 范围（30 天 ≈ 全表）。
- 真正的放大点：**聚合放在 JS 里做**（`normalizeAcquisition` 逐行处理），SQL 层没有任何 `GROUP BY`，D1 必须把 3 万行整行返回。
- 消费方：`dashboard/traffic-sources.js:136`（每次打开质量看板一次）+ 闸门估算 4,520（低估 7 倍）；
- **打满阈值 155 次/天**。

---

### C7 · 外部「管理端交互式查询」（`WHERE page=?` / 多字段 LIKE / `GROUP BY page`）—— 证据强度：中（历史实测，现状未知）

007 迁移头部的实测数据是这条线的铁证（11-05，72 小时）：

| 排行 | SQL | rows read |
|---|---|---|
| 1 | `SELECT ... WHERE page = ? ORDER BY created_at ASC LIMIT ?` | 1,862,190 |
| 2 | `WHERE uid LIKE ? OR event_type LIKE ? OR …`（10 字段模糊搜索） | 843,680 |
| 3 | `SELECT page, COUNT(*) … WHERE page != '' GROUP BY page ORDER BY cnt DESC LIMIT ?` | 773,724 |
| 4 | `SELECT ts, event_type, product … ORDER BY ts DESC LIMIT ?` | 307,600 |
| 6 | `SELECT COUNT(*) FROM events` | 153,900 |

本次复核结论：

- **第 1 条已修**：本次实测计划为 `SEARCH events USING INDEX idx_events_page_created (page=?)`，单次 ≈ 命中页行数，不再是全表扫；
- **第 2、3 条仍是全表扫**：LIKE 无索引可用（本地实测 `SCAN events`）、`GROUP BY page` 是 `SCAN ... USING COVERING INDEX`（32,626 行/次）；
- 但这批 SQL **不在本仓库**（`grep FROM events` 全仓只命中 `_worker.js` 与 `migrations/`，与 007 的结论一致），归属是另一个 Worker/客户端。当前是否仍在跑、频次多少，只能靠 diagnose 的 `databaseRole` 维度实证。

---

### C8 · management 面板 30 分钟轮询 `/api/stats/daily?days=7` —— 证据强度：中（量级封顶）

**位置**：`management/index.html:207,218`（`setInterval(loadData, 1800000)`）

- `/api/stats/daily?days=7` 计划正常（`SEARCH ... idx_events_created_at`），单次 = 7 × 3,179 ≈ **22,253 行**；闸门估算 1,208（低估 18 倍）。
- 缓存 TTL 900s < 轮询间隔 1800s → **每次轮询都 miss**；48 次/天 ≈ **107 万行/天**。
- 封顶性质：只有面板被打开才有流量，且 48 次/天不够单独打穿 → 归为「叠加项」，不是主因。

---

### 排序汇总

| 排名 | 来源 | 单次扫描 | 打满 4.96M 所需次数 | 触发频次 | 过闸门？ | 证据强度 |
|---|---|---|---|---|---|---|
| **1** | **005 ①.5 剪枝 DELETE（坏计划）** | **1.438 亿** | **0.035 次（一次即 29 倍额度）** | 1 次/天 @08:02 | ❌ 不走 Worker | 高 |
| 2 | 006 校验 37 次全表扫 | ≈ 120 万 | 4.1 次 | 1 次/天（同 job） | ❌ | 高 |
| 3 | 005 同一批（好计划对照） | ≈ 26 万 | 19 次 | 1 次/天 | ❌ | 高 |
| 4 | `/api/health` 24h COUNT | 3,185 | 1,559 次 | 分钟级探针 × 地域数 | ✅（估算 600） | 中 |
| 5 | `/api/stats/pages` / `events` 全索引扫 | 32,626 | 152 次 | 外部轮询 | ✅（估算 1,208） | 高（计划）/ 低（频次） |
| 6 | `/api/stats/sources` 30 天整表 | ≈ 32,000 | 155 次 | 看板打开 / 外部 | ✅（估算 4,520） | 中 |
| 7 | 外部管理端 LIKE / GROUP BY page | 32,626 | 152 次 | 未知（11-05 曾 1.8M/72h） | ❌ 不在本仓库 | 中 |
| 8 | management 轮询 `stats/daily` | 22,253 | 223 次 | 48 次/天（封顶 107 万） | ✅（估算 1,208） | 中 |
| 9 | `/api/stats` | 5,693 | 871 次 | 低 | ✅（估算 1,200） | 高 |
| 10 | `/api/chats` | 5,800 | 855 次 | 低 | ✅（估算 800） | 高 |
| 11 | `/api/stats/summary` | 2,562 | 1,936 次 | 低 | ✅（估算 1,300） | 高 |

---

## 5. 已排除项（附排除证据）

| 项 | 排除理由 |
|---|---|
| `/api/mp-stats` | 物化路径只读 `stats_product` 单行（PK 命中），单次 1 行；闸门估算 50，反而高估 |
| `/api/chats` 的 `recent` / `lastChatTs` | 反直觉但实测便宜：`SEARCH events USING INDEX idx_events_event_type (event_type=?)` 三次 seek + 临时 B 树排序，聊天事件仅 ~92 条，读 ≈ 数十~百行（不是全表扫） |
| 写路径 `POST /api/event` | `INSERT OR IGNORE` 命中 8 个索引 + 部分唯一索引，单事件约 8–12 行索引探测；3,179 事件/天 ≈ 3 万行。10-010 的删除清理是一次性（执行记录 rows_read 90,699） |
| `ops-503-alert` 探针写入 | 已做写放大控制：`uid` 固定、`ts` 取当前小时起点、`type=health_probe`，配合 010 唯一索引 → **每页每小时最多 1 行**（15 页 × 24h ≈ 360 行/天），不是 2,160 |
| `daily-health-check` / `publish-approved` / `memory-solidify` 等 CI | 分别 3 次/天、4 次/天，且只打 `/api/health`（120s 缓存）；量级可忽略 |
| `deploy` / Cloudflare Pages 构建 / 静态资源 | 不绑定 D1，全程 0 行读取 |
| `/api/entries`、`/api/search`、`/api/knowledge-stats`、`/api/dictionary` | 读 `data/entries.json` / ASSETS / KV，不读 `events` |
| `WHERE page = ? ORDER BY created_at LIMIT ?` | 007 生效后计划为 `SEARCH ... idx_events_page_created (page=?)`，已从全表扫降为范围扫（本地复核一致） |
| `migrations/008` `009` | 008 是 CI 硬校验（`COUNT(*)` 一次），009 是手动取证件，均非每日任务 |
| `idx_events_dedupe` 全表唯一化（010 可选段） | 未执行、需单独授权，不构成日常负载 |
| 读放大「缓存完全失效」 | 缓存层本身工作正常（`X-Stats-Cache` HIT/MEMO/MISS 三态齐全），问题在**命中率**（每 colo 独立 + TTL 短于轮询间隔），不在缓存实现 |

---

## 6. 最小修复建议

### P0 · 当天可做（不改代码，先止血）

1. **把 `d1-stats-rollup` 的每日 schedule 停掉**（改 `workflow_dispatch` 或每周一次），或临时注释 005 的 ①.5 四条剪枝 DELETE（代价：`stats_*` 可能留僵尸行，006 会转红——所以更推荐前者）。
2. **生产库执行一次 `ANALYZE;`**（一次全表扫 ≈ 3.3 万行）：立刻让 005 的剪枝走 `idx_events_uid`、让 `pages/sources` 走时间范围索引。这是投入产出比最高的一步。
3. **核对 `FEEDBACK_KV` 绑定**：Pages → Settings → Functions → KV bindings 是否有 `FEEDBACK_KV`；没有就补（否则预算闸门永久空转，`X-D1-Budget-Used` 只是单次估算值）。

### P1 · 补索引 + 读放大收敛（一次 PR 解决）

4. **新增 `migrations/011_add_events_uid_product_index.sql`**：`idx_events_uid_product(uid, product)` + `ANALYZE`，让 005 的 probe 变成一次索引 seek（1.4 亿 → 数千行）。见 §8 草案。
5. **005 ①.5 改为「一次性聚合 + anti-join」**：把 4 条 O(P×N) 相关子查询改成「先建 keep 表（各扫 events 一遍），再按主键做差集」，把该段从 4×P×N 降到 O(N+P)。
6. **006 校验合并成单次扫描**：一条 `SELECT COUNT(*), COUNT(DISTINCT uid), SUM(CASE WHEN ...) ... FROM events` 取全部真值，再与物化表比 → 37 次扫描压到 1 次（120 万 → 3.3 万）。
7. **收敛端点读放大**：
   - `handleStatsPages` / `handleStatsEvents`：用 `INDEXED BY idx_events_created_at`（或先用子查询按 `created_at` 过滤再 `GROUP BY`）让 `days` 真正生效，32,626 → 22,253（7 天）；
   - `handleStatsSources`：把聚合下推到 SQL（`GROUP BY` 来源键 + `utm_*`），别把 30 天明细拉回 Worker；默认 `days` 30 → 7；
   - `handleStats`：`SUM(pv), SUM(chat) FROM stats_uid`（2,511 行/次）改为读单行汇总（`stats_totals` 增 `uv_total` / `chat_users`，写入侧增量 + 每日重建回填）；
   - `handleStatsHealth`：`24h COUNT(*)`（3,182 行/次）改为读物化层当日计数（KV 计数器或 `stats_totals.events_today`），顺带把 health 的 TTL 从 120s 调到 300s。

### P2 · 让闸门从「估算」变「实测」

8. **按 `meta.rows_read` 事后记账**：D1 的语句结果自带 `meta.rows_read`。把预扣估算保留为「上限保护」，实际用量改成查询后累加真实值（读路径从 `.first()` 换成 `.all()` 取 meta）。这样「闸门记录值」才等于真账，事故时不必再靠反推。
9. **估算器去硬编码**：`EVENTS_TOTAL` / `perDay` 改为从 `stats_totals.events` 与近 24h 增量动态取，并按端点真实计划给系数（`pages`/`events` 按整表，`sources` 按窗口）；同时给 `handleStatsDaily` 的 `days` 补 clamp（现在没 clamp，与 `pages/events` 不一致）。
10. **定时任务节流**：每日全量重建降为「每周一次 + 漂移触发」（增量维护失败时写 `stats_meta.drift` 标记，次日只跑校验不跑重建）。

---

## 7. 验证方法（只读，无需改配置）

### 7.1 一刀切判别：到底是「增量导入的 005」还是「高频轮询」

跑 `diagnose-d1-quota.yml`（`workflow_dispatch`），需要的 secrets 只有两个：`CLOUDFLARE_API_TOKEN`（要 D1 + Analytics 读权限）、`CLOUDFLARE_ACCOUNT_ID`；`HOURS=48`、`TOP=30`。看两处：

| 观察 | 判定 |
|---|---|
| 【一】合计 rowsRead ≈ **1.4 亿**，且 top SQL 是 `DELETE FROM stats_uid_prod ... NOT EXISTS` / `stats_uid_prod_pv`，`readQueries` 很小（几十） | **C1 成立**（005 坏计划），根因定案 |
| 【一】合计 rowsRead ≈ **500 万**，top SQL 是 `COUNT(*) ... created_at >=` / `SELECT ... WHERE event_type IN`，`readQueries` 数千以上 | **C4/C5/C6 成立**（高频轮询 + 全扫），按 SQL 排行逐个掐 |
| 【四】按天汇总只有 12-30 一天异常、且 12-19 起每天破 500 万 | C1/C2（每日 job）符合；若是持续多天且量级稳定在 500 万，更像阈值截断后的轮询型 |

> 说明：额度锁死时 query API 会被拦住，所以「当天 rowsRead 停在约 500 万」并不能区分两种模式；`readQueries` 与「top SQL 文本」才是判别键。

### 7.2 确认 005 的执行计划（30 秒，只读）

```bash
# ① 生产库到底有没有基数统计
wrangler d1 execute <生产库名> --remote --command \
  "SELECT COUNT(*) AS stat_rows FROM sqlite_stat1;"

# ② 剪枝的真实计划（把 DELETE 换成等价的 SELECT，只读）
wrangler d1 execute <生产库名> --remote --command \
  "EXPLAIN QUERY PLAN SELECT 1 FROM stats_uid_prod
     WHERE NOT EXISTS (SELECT 1 FROM events e
                        WHERE e.uid = stats_uid_prod.uid AND e.product = stats_uid_prod.product);"
```

- 输出含 `SEARCH e USING INDEX idx_events_product (product=?)` → **C1 实锤**（每次 probe 扫该产品全部事件）；
- 输出含 `SEARCH e USING INDEX idx_events_uid (uid=?)` → C1 降级，主因转向 C2/C4；
- `stat_rows = 0` 或表不存在 → 证实「无统计」，P0 的 `ANALYZE` 立刻见效。

### 7.3 确认闸门是否真的在累计（不改配置）

```bash
# 连续两次读同一个 stats 端点，看 X-D1-Budget-Used 是否递增
for i in 1 2 3; do curl -s -D - -o /dev/null \
  -H "Origin: https://fengsheng.tech" "https://fengsheng.tech/api/stats?n=$i" \
  | grep -i 'x-d1-budget-used\|x-stats-cache'; done
```

- 每次都是同一个值（≈1,200）→ `FEEDBACK_KV` 未绑定或 KV 读不到，闸门是空转；
- 稳定递增 → 记账可用，34,478 属实，主因在闸门之外（C1/C2/C7）。

---

## 8. PR 草案（**不合并**，仅备审）

### 8.1 新增 `migrations/011_add_events_uid_product_index.sql`

```sql
-- ============================================================
--  011: 为 005 剪枝 / (uid, product) 定位补复合索引 + 建立基数统计
-- ============================================================
-- 【背景】2026-12-30 D1 额度被打穿。005 的 ①.5 缩容剪枝是四条
--   DELETE ... WHERE NOT EXISTS (SELECT 1 FROM events e
--                                WHERE e.uid = <outer>.uid AND e.product = <outer>.product)
--   events 上没有 (uid, product) 复合索引，planner 退化为「按 product 索引扫该产品全部事件」：
--   本地同构复现（events 32,626 / 3,168 个 uid×product）单次 ≈ 1.44 亿行，
--   占 500 万日额度 2876%，且走 --file 批量导入通道绕过 Worker 预算闸门。
--
-- 【本迁移做两件事】
--   ① idx_events_uid_product(uid, product)：把每次 probe 变成一次索引 seek（~1-2 行）
--   ② ANALYZE：生成 sqlite_stat1，让 planner 有成本依据（无统计时本仓库所有
--      统计查询的计划都是「全索引扫描」，加上统计后多数转为时间范围扫描）
--
-- 【成本】建索引 + ANALYZE 各扫一遍 events ≈ 3.3 万 + 3.3 万行（一次性）
-- 【幂等】IF NOT EXISTS / ANALYZE 可重复执行
-- 【授权】涉及 D1 表结构变更，需生哥/主 Agent 授权后执行
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_events_uid_product
  ON events(uid, product);

ANALYZE;
```

### 8.2 `migrations/005_rebuild_stats_rollup.sql` 的 ①.5 改写

```diff
--- ①.5 缩容安全：先按 events 真值剪掉「已消失」的分组
-DELETE FROM stats_uid_prod
- WHERE NOT EXISTS (SELECT 1 FROM events e
-                    WHERE e.uid = stats_uid_prod.uid AND e.product = stats_uid_prod.product);
-DELETE FROM stats_uid_prod_pv
- WHERE NOT EXISTS (SELECT 1 FROM events e
-                    WHERE e.uid = stats_uid_prod_pv.uid AND e.product = stats_uid_prod_pv.product
-                      AND e.event_type = 'pageview');
-DELETE FROM stats_uid
- WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.uid = stats_uid.uid);
-DELETE FROM stats_product
- WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.product = stats_product.product);
+-- 2026-12-31：原写法是 4 条相关子查询，无 (uid,product) 索引时
+--   planner 会按 product 索引逐条扫「该产品全部事件」→ O(P×N)，单次上亿行。
+-- 改为「一次性聚合 + 主键 join」，每条 probe 只走一次复合主键 seek。
+CREATE TEMP TABLE IF NOT EXISTS _keep_prod (uid TEXT NOT NULL, product TEXT NOT NULL,
+                                            PRIMARY KEY (uid, product)) WITHOUT ROWID;
+CREATE TEMP TABLE IF NOT EXISTS _keep_prod_pv (uid TEXT NOT NULL, product TEXT NOT NULL,
+                                               PRIMARY KEY (uid, product)) WITHOUT ROWID;
+DELETE FROM _keep_prod;
+DELETE FROM _keep_prod_pv;
+INSERT INTO _keep_prod (uid, product)    SELECT DISTINCT uid, product FROM events;               -- 1 遍
+INSERT INTO _keep_prod_pv (uid, product) SELECT DISTINCT uid, product FROM events
+                                          WHERE event_type = 'pageview';                          -- 1 遍
+DELETE FROM stats_uid_prod    WHERE NOT EXISTS (SELECT 1 FROM _keep_prod k
+                                                 WHERE k.uid = stats_uid_prod.uid
+                                                   AND k.product = stats_uid_prod.product);
+DELETE FROM stats_uid_prod_pv WHERE NOT EXISTS (SELECT 1 FROM _keep_prod_pv k
+                                                 WHERE k.uid = stats_uid_prod_pv.uid
+                                                   AND k.product = stats_uid_prod_pv.product);
+DELETE FROM stats_uid     WHERE NOT EXISTS (SELECT 1 FROM _keep_prod k WHERE k.uid = stats_uid.uid);
+DELETE FROM stats_product WHERE NOT EXISTS (SELECT 1 FROM _keep_prod k WHERE k.product = stats_product.product);
+DROP TABLE _keep_prod;
+DROP TABLE _keep_prod_pv;
```

> 注：若 D1 的批量导入会话不支持 `TEMP TABLE`，退化为「持久化 staging 表 + 用完 DROP」，或只做 8.1（复合索引 + ANALYZE）也已经把放大消掉。二者择一即可，8.1 风险最低。

### 8.3 `migrations/006_verify_stats_rollup.sql` 校验合并为单次扫描

```diff
--- ① 真值快照（打印在 Actions 日志里）：原来是 17 个独立子查询 = 17 次全表扫
-SELECT
-  (SELECT COUNT(*) FROM events) AS events_raw,
-  (SELECT COUNT(DISTINCT uid) FROM events) AS users_raw,
-  ...（共 17 条，每条各扫一遍）
+-- 2026-12-31：一次扫描取全部真值（COUNT(DISTINCT ...) 在同一条聚合里共享同一次扫描）
+SELECT
+  COUNT(*)                                                                     AS events_raw,
+  COUNT(DISTINCT uid)                                                          AS users_raw,
+  SUM(CASE WHEN event_type='pageview' THEN 1 ELSE 0 END)                       AS pv_raw,
+  SUM(CASE WHEN event_type IN ('chat','mentor_chat','coze_chat_open') THEN 1 ELSE 0 END) AS chats_raw,
+  SUM(CASE WHEN event_type='reply_submit' THEN 1 ELSE 0 END)                   AS feedback_raw,
+  SUM(CASE WHEN event_type='click' THEN 1 ELSE 0 END)                          AS clicks_raw,
+  COUNT(DISTINCT CASE WHEN event_type='pageview' THEN uid END)                 AS pv_users_raw,
+  COUNT(DISTINCT CASE WHEN event_type IN ('chat','mentor_chat','coze_chat_open') THEN uid END) AS chat_users_raw
+FROM events;
```

### 8.4 `_worker.js` 估算器纠偏（最小改动）

```diff
-  const EVENTS_TOTAL = 15313; // 生产实测行数
-  const days = Math.min(Math.max(parseInt(params.get('days') || '7', 10) || 7, 1), 90);
-  const perDay = Math.ceil(EVENTS_TOTAL / 107); // 107 天（本地复现库口径）
+  // 2026-12-31 事故纠偏：原值停在 11-05（15,313 行 / 144 行每天），
+  // 实测 12-31 已是 32,626 行 / 3,179 行每天 —— 日期窗口类估算低估 22 倍，
+  // 闸门因此在「记账但拦不住」。这里的常量只是兜底，真实值应由 P2 的
+  // meta.rows_read 事后记账取代。
+  const EVENTS_TOTAL = 32626;
+  const days = Math.min(Math.max(parseInt(params.get('days') || '7', 10) || 7, 1), 90);
+  const perDay = 3179;
@@
-    case '/api/stats/pages':
-    case '/api/stats/events':
+    // 实测执行计划：这两个端点是无 days 过滤的全索引扫描 → 按整表计
+    case '/api/stats/pages':
+    case '/api/stats/events':
+      return EVENTS_TOTAL;
     case '/api/stats/sources':
-    case '/api/stats/daily':
-      return perDay * days + 200;
+      return Math.min(EVENTS_TOTAL, perDay * days + 500);
+    case '/api/stats/daily':
+      return perDay * days + 200;
```

### 8.5 `.github/workflows/d1-stats-rollup.yml` 节流

```diff
 on:
   schedule:
-    # 北京时间 08:02（UTC 00:02）—— D1 免费额度 UTC 00:00 恢复之后
-    - cron: "2 0 * * *"
+    # 2026-12-31：全量重建从「每天」降为「每周一 08:02」，避免每天固定吃掉
+    # 30%~2900% 的日额度；日常自愈改由增量维护失败时置 stats_meta.drift 触发。
+    - cron: "2 0 * * 1"
```

---

## 9. 未验证项与风险（诚实边界）

1. **生产执行计划未经云端确认**：C1 的「product 索引计划」来自本地同构复现（同 DDL、同基数、同 SQLite 家族）。D1 的 SQLite 版本与是否有 `sqlite_stat1` 会直接改变结论，必须用 §7.2 的两条只读命令定论。
2. **`stats_uid_prod` / `stats_uid_prod_pv` 的真实行数未知**：我按「2,511 uid × 平均 1.25 个产品 ≈ 3,168」建模。真实值越小，C1 的量级越低（仍会是 P×N 的乘积关系）。
3. **34,478 的确切出处未知**（KV 值 / 响应头 / 某一时点）：本报告给了两种读法及判别方法，未强行归因。
4. **D1 额度是账户级共享**：若账户下还有别的 D1 库（`d1-stats-rollup.yml` 自己就在探测 `fengsheng-db` / `fengsheng-events` / `fengsheng-db-prod` 三个候选），别的库的读取同样计入 500 万。diagnose 的 `databaseId` 维度可证伪「只有一个库在烧」。
5. **未做的事**：没有 dispatch `diagnose-d1-quota.yml`（需 token）、没有改任何云端配置、没有提交/合并 PR。

---

## 附录 A · 本地复现脚本（可直接重跑）

```bash
# 1) 建同构库（events 32,626 行 / 2,511 uid / 5 product）+ 打印各热点 SQL 的执行计划
python3 /tmp/d1_plan_probe.py

# 2) 实测 005 四条剪枝 DELETE 的耗时，对比 有/无 ANALYZE 两种计划的差异
python3 /tmp/d1_prune_bench.py
```

关键输出（摘录）：

```
SCAN stats_uid_prod
CORRELATED SCALAR SUBQUERY 1
  SEARCH e USING INDEX idx_events_product (product=?)   ← 无统计时的真实计划

ANALYZE=False   D1 stats_uid_prod  935.4 ms   （≈ 7,195 万行）
ANALYZE=False   D2 stats_uid_prod_pv 1194.5 ms（≈ 7,186 万行）
ANALYZE=True    D1 stats_uid_prod    3.0 ms   （走 idx_events_uid，≈ 4 万行）
ANALYZE=True    D2 stats_uid_prod_pv 3.3 ms
```
