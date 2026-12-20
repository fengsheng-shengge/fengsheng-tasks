# P0-1「D1 读放大与降级」代码止血 · 交付报告（v2 · 已按新基座重定基）

- 日期：2026-12-20（Asia/Shanghai）
- 仓库：`fengsheng-tasks`
- 性质：**代码止血 + 增量补丁 + 本地实测**。未部署、未推送、未改 `data/`、`domains/`、`migrations/`。
- 本版变更：**按测试要求重定基到 `900b596` + P0-2 + A1-v2（新 head `68db16ba` / tree `ec656539`）**，并处理两处与 P2 的重叠。v1 补丁（基于 A1-final 旧 head）作废，以本版为准。

---

## 0. 结论先行

1. **新基座核验通过**：A1-v2 补丁 223,946 B / sha256 `def4dc17…cea4d`；P0-2 + A1-v2 叠完后 `_worker.js` = `06c3a8bbfc191739ed5bba2ab3eb805ccdeb9a8f3daf21ae69ed002bef09ab97`，与要求一致。
2. **P0-1 改动已在新基座上重放**：最终 `_worker.js` = `7d3ebfc3f52c7f94288e890aca5b7f7be8f4ebaf5fdb39dead0488273c97a85b`；`git apply --check` 在新基座干净通过，无冲突、无 fuzz。
3. **两处 P2 重叠都保住了**：`d1Probe` 请求作用域语义完整保留（P2 的 health 4/0 全绿）；P2 在 `ci.yml` L271–278 加的四个测试一行未动，我的步骤排在 `Setup Node 22` 之后单独成段。
4. **四项止血在新基座上重测，结论不变**：health 探针 2→1 次（边缘缓存失效 12→1）、summary 5→1、pages 3→1、埋点同页 5 事件 76→56 行写、rollup 日均读降 85.7%。
5. **P2 的并发用例抓到了我 v1 的一个真实设计缺陷**（见 §3.1.1），已修；这不是测试放宽，是行为修正。

---

## 1. 重定基过程与核验

| 步骤 | 命令要点 | 结果 |
| :--- | :--- | :--- |
| 核验 A1-v2 补丁 | `sha256sum` | `def4dc1708e1e56a619dbbf79594bd538561f606702535e1cec739da08fcea4d`，223,946 B ✅ |
| 建新基座 | `cfd667c` → `git apply` P0-2 | `_worker.js` = `90e96b8e…0c3b`（与 P0-2 交付值一致）✅ |
| 叠 A1-v2 | `git apply a1-final-increment-900b596-p0.patch` | `_worker.js` = **`06c3a8bb…ab97`** ✅（= 要求的 head） |
| 叠 P0-1 | `git apply --3way p0-1-d1-stop-bleeding.patch` | 全部 hunk 落位，无冲突；仅一处注释引用需改（`_d1CaughtError` 已被 P2 移除） |
| 语义修正 | 见 §3.1.1（P2 并发用例） | health 4/0 恢复 |
| 复验 | 新基座干净树 `git apply --check` v2 补丁 | rc=0 ✅ |

> 沙箱内 `main` 是扁平化单提交（`cfd667c`），`900b596` 的 commit 对象不存在；但 P0-2 的 pre-image blob 与各个补丁声明的 post-image 逐一相等，内容级基线无误。这一点如实记录，不写成「commit 已核验」。

---

## 2. 与 P2 的两处重叠：怎么处理的

### 2.1 `_worker.js`：health 的请求作用域 `d1Probe`

P2 把 `_d1CaughtError`（isolate 级共享标记）改成 `const d1Probe = { error: null }`（**每请求一份**），`safeD1First(..., d1Probe)` 收集异常，`if (d1Probe.error) → degraded`。

- 我的改动只落在**最外层 `catch`**（把回显 `e.message` 改成稳定枚举 `d1_query_failed`），没有碰 `d1Probe` 的产生与判定，也没有重新引入任何 isolate 级标记。
- 重放后 `_worker.js` 里 `d1Probe` 出现 **6 次**（1 处声明 + 4 处传参 + 1 处判定），与 P2 原样一致；`_d1CaughtError` 已彻底不存在（仅剩我那句注释，已改为「与上面 `d1Probe.error` 分支同口径」）。
- 降级仍由**本次请求**捕获的异常决定，不存在跨请求串扰；P2 的并发用例 20 并发交错（4 个失败）全绿。

### 2.2 `ci.yml`：P2 的四个测试不动，我的步骤另起一段

- P2 在 `SEARCH_UA_DONE` 步骤（L264–282）里加了 `event-status`、`health-degraded-cache`、`rate-limit-response`、`worker-entry-query-404` 四个 `node --test`，**逐行保留**。
- 我的步骤是独立一段 `D1 读放大与降级止血回归（P0-1）`，插在 `Setup Node 22`（L310）之后 —— 因为计数桩依赖 `node:sqlite`（Node ≥ 22.5），并带一条硬前置断言，缺了直接失败、不 skip 假绿。
- 两段无重叠、无覆盖：`grep -c "P0-1" ci.yml` 命中 4 行（全在我的段落内），P2 段落指纹（`SEARCH_UA_DONE`、四个 log 名）逐条存在。

---

## 3. 四项止血（新基座重测）

### 3.1 止血 1：`/api/health` 与 `/mentor-api/health` 缓存 + 频率闸门 + 如实降级

**改动**
- 两条健康路由合并到一个共享缓存键（原来各一份 → 同一份数据被探两次）。
- 新增 **KV 探针闸门** `60s`：边缘缓存未命中/被逐出时，窗口内最多 1 次 D1 探针，其余请求返回上次成功体并标 `X-Stats-Cache: COALESCED` + `X-Snapshot-Age`。
- 降级态（`degraded` / `db_connected:false` / `circuit_open` / `not_configured`）**不进缓存、不进快照**。
- 最外层 `catch` 对外只给 `error:"d1_query_failed"`，原始异常只进 `console.error`。

#### 3.1.1 P2 并发用例暴露的真实缺陷（v1 → v2 的行为修正）

P2 用例 `并发下不发生标记串扰` 给每个请求加唯一 query（`?c=0…19`），注释写明「避免正常态 120s 缓存把 ok 喂给失败请求」。v1 我把缓存键直接换成**固定常量**，等于把 `?c=i` 也合并成一个键 —— 结果失败请求拿到了正常态缓存，报 `ok`，用例红（health 3/1）。

**修正**：共享键只合并「**无 query** 的生产轮询路径」；带 query 视为显式要求独立探测 —— 各建各的键、且**不启用闸门、不写快照**。

```js
const healthQuery = [...url.searchParams.entries()].sort(...).map(([k, v]) => `${k}=${v}`).join('&');
const healthSharedKey = url.origin + HEALTH_CACHE_KEY_PATH + (healthQuery ? '?' + healthQuery : '');
const healthPlainProbe = url.search === '';
// cacheKey: healthSharedKey
// snapshotKey: healthPlainProbe ? HEALTH_SNAPSHOT_KV_KEY : null
// probeIntervalMs: healthPlainProbe ? HEALTH_PROBE_MIN_INTERVAL_MS : 0
```

这样既保住「两条路由共用一份探针」的降读收益，也不让缓存掩盖降级态。health 恢复 4/0。

**改前 → 改后（rows_read / rows_written）**

| 请求样本 | 改前 | 改后 | 降幅 |
| :--- | ---: | ---: | ---: |
| 20 次交替打两条路由（边缘缓存正常） | 2 探针 / **544 读** | 1 探针 / **272 读** | 读 −50% |
| 10 次 `/api/health`（边缘缓存不可用） | 10 探针 / **2,720 读** | 1 探针 / **272 读** | 读 −90% |
| 20 次交替两条路由（边缘缓存不可用） | 12 探针 / **3,264 读** | 1 探针 / **272 读** | 读 −91.7% |

单次探针实测 **272 行**（`lastEvent` 1 + 24h `COUNT` 约 269 + `stats_meta` 1 + `stats_totals` 1），rows_written 全程 0。

**缓存的两种实际返回**

```http
HTTP/1.1 200 OK
X-Stats-Cache: HIT
X-D1-Budget-Used: 1200            # 今日累计「预估」读行，非账单口径（见 §7.2）
Cache-Control: no-cache, no-store, must-revalidate
```
```json
{"status":"ok","db":"connected","db_connected":true,"circuit_breaker":"closed","degraded_mode":false,
 "error_count":0,"updated":"2026-12-20T00:22:59.0xxZ","version":"v20261120-prod",
 "last_event":{"ts":1797681600000,"event_type":"pageview","product":"home"},
 "events_24h":269,"events_count":25000,"feedback_count":2777}
```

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
 "error_count":0,"updated":"2026-12-20T00:22:59.056Z","version":"v20261120-prod","error":"d1_query_failed"}
```

状态码仍为 200：健康检查用 `status:"degraded"` 表达故障，不打断监控链路（既有 `health-degraded-cache` 口径）；`BYPASS` 表示该降级态未被缓存，恢复后立即回 `ok`。

### 3.2 止血 2：`/api/stats/*` 兜底，避免每次直打 D1

**改动**
- `statsCacheKey` 归一化：剔除噪声参数 `_ / _t / _ts / ts / cb / nocache / cachebust` 并排序；`probe` / `reconcile` 照旧参与分键（`d1-stats-rollup.yml` 的对账闸门依赖 `?reconcile=` 取实时值）。
- 新增「上一次成功快照」：缓存未命中且成功时写 KV（`stats_snapshot_v1:<归一化键>`，TTL 7 天）；D1 出错时先回边缘旧缓存、再回 KV 快照，响应体注入 `degraded:true / source:"snapshot" / reason / snapshot_age_s`，并删除内部 `error`/`detail`。
- `handleStatsSummary` 失败分支：`0` → `null` + `degraded:true` + `source:"db_error"`。
- 无快照可用时保持原语义（`pages` 500、`sources` 503 + `available:false`），既有断言未动。

**改前 → 改后**

| 请求样本（带 `?_=<ts>` 击穿参数） | 改前 | 改后 | 降幅 |
| :--- | ---: | ---: | ---: |
| `/api/stats/summary` × 5 | 5 回源 / **12,040 读** / 20 语句 | 1 回源 / **2,408 读** / 4 语句 | 读 −80% |
| `/api/stats/pages?days=7` × 3 | 3 回源 / **75,000 读** / 3 语句 | 1 回源 / **25,000 读** / 1 语句 | 读 −66.7% |

**降级的实际返回**

① 无快照（原语义保持）：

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

② 有快照（新兜底）：

```http
HTTP/1.1 200 OK
X-Stats-Cache: SNAPSHOT
X-Snapshot-Age: 0
Cache-Control: no-cache, no-store, must-revalidate
```
```json
{"total_users":2400,"total_pageviews":11112,"total_feedback":2777,"feedback_rate_pct":115.71,
 "per_product":[…],"degraded":true,"source":"snapshot","reason":"d1_query_failed","snapshot_age_s":0,
 "note":"D1 读取失败：本响应是上一次成功快照，不是实时值，也不是 0。"}
```
`pages`（`{"pages":[{"/home/":401 pv…}], "degraded":true…}`）与 `sources`（`{"available":true,"totals":{…},"degraded":true…}`）同样回 200 + SNAPSHOT。

③ `summary` 无快照：

```json
{"total_users":null,"total_pageviews":null,"total_feedback":null,"feedback_rate_pct":null,
 "per_product":[],"degraded":true,"source":"db_error",
 "note":"D1 query failed — 数值为 null 表示「读不到」，不是 0","error":"D1_ERROR: ..."}
```

### 3.3 止血 3：`/api/event` 埋点聚合/批量落库

**改动**
- `tracker.js` 增加 **1.2s 聚合窗口**：窗口内事件合成 1 个数组 POST；`flushPending()` 先撤销待发窗口再发；到 `20` 条立刻发。
- 首屏 `pageview` 仍同步 flush（不改变既有首屏时序断言）。
- `beforeunload` beacon 从「只发最新 1 条」改为**一次带走最多 20 条积压**，只移除真正交给 beacon 的那些。
- **429/503 + `Retry-After` 语义完全不动**（由 `rate-limit-response` 8/0、`event-status` 6/0 把守）。
- 服务端零协议变更：`handleEvent` 本就支持数组，一次 `env.DB.batch()` + 一轮 `buildRollupStatements()`。

**改前 → 改后（同一页面 5 个事件）**

| 请求样本 | 请求数 | rows_read | rows_written | D1 语句数 |
| :--- | ---: | ---: | ---: | ---: |
| 改前：逐条发送 | 5 | 0 | **76** | **26** |
| 改后：1 个数组 POST | 1 | 0 | **56** | **10** |

写放大 **−26.3%**，语句数 **−61.5%**。拆解：`events` 5 行 ×（1 + 8 索引）= 45 行是硬成本（两版相同）；差额全在物化层 —— 逐条 5 轮 ≈31 行，批量 1 轮 ≈11 行。

**限流的实际返回（未改动）**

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

### 3.4 止血 4：每日 rollup 降频为每周 + 按需触发

- `cron: "2 0 * * *"` → **`"17 3 * * 0"`**（每周日 03:17 UTC = 北京 11:17）。
- `workflow_dispatch` 原样保留（按需触发）。
- 文件头改为新的频率理由与代价说明。

**改前 → 改后（`scripts/measure_rollup_rows.py`，真 SQLite 逐语句实测）**

| 样本 | 005 重建 | 006 校验 | 单次合计 | 每天摊 |
| :--- | ---: | ---: | ---: | ---: |
| 改前（每天） | 225,000 读 / 19,215 写 | 474,030 读 / 1 写 | **699,030 读 / 19,216 写** | 699,030 读/天 |
| 改后（每周） | 同单次 | 同单次 | 699,030 读 / 19,216 写 | **≈99,861 读/天** |

单次对 `events` 做 **27 次全表扫**（005 九次 + 006 十八次），25,000 × 27 = 675,000 行为主体。日均读 **−85.7%**、日均写 **−85.7%**。该结果与 12-19 只读盘点的独立估算（0.45–0.7M 行/天、9+18 处 `FROM events`）吻合。

**代价**：增量漂移自愈窗口 24h → 7 天。写入侧物化层仍实时维护，006 硬断言在每次周跑/手动触发时执行；若一周内无人手动跑且增量写失败，看板最长偏 7 天。不可接受就改 `"17 3 * * 0,4"`（每周两次），其余不变。

---

## 4. 测试结果（新基座全量重跑）

| 套件 | 结果 | 备注 |
| :--- | :--- | :--- |
| **P2 四测试** `event-status` | **6 / 0** | 400 / 503+`Retry-After: 30` / 20 连发全 200 |
| **P2 四测试** `health-degraded-cache` | **4 / 0** | 含 P2 新增的 20 并发交错用例（v1 时为 3/1，已修正） |
| **P2 四测试** `rate-limit-response` | **8 / 0** | — |
| **P2 四测试** `worker-entry-query-404` | **3 / 0** | — |
| P0-2 UA 矩阵 `worker-search-ua` | **5 / 0** | — |
| A1 互斥断言 `worker-ua-tables-exclusive` | **6 / 0** | — |
| arch `arch-validation` | **72 断言 / 0** | node 层计 1 个 test |
| `tracker-dedup` | **6 / 0** | 为聚合窗口补 `clearTimeout` 桩（未改断言） |
| `worker-redirect-query` | **23 / 0** | — |
| `seo-canonical-sitemap` | **29 / 0** | — |
| `stats-sources` | **7 / 0** | 503 + `available:false` 原语义保持 |
| **P0-1 新增** `d1-stop-bleeding` | **10 / 0** | 四项止血回归（含 D1 行数对比） |
| **P0-1 新增** `tracker-batch` | **3 / 0** | 聚合窗口 / 跨窗口成批 / beacon 批量 |
| 冒烟 `smoke_test_worker.mjs` | ✅ 全部通过 | — |
| 契约 `check_data_contract.py` | ✅ 通过 | 全分片一致 |
| `node --check`（`_worker.js` 按惯例复制 `.mjs`） | ✅ | 补丁应用后的树 |

> 说明：v1 报告里 `dashboard-traffic-sources` 2/1 的既有红项属 dashboard 页面鉴权边界，与 `_worker.js` 无关；本次按要求未纳入重测清单，结论不变（在未改动基线上同样红）。

---

## 5. 交付物

| 项 | 值 |
| :--- | :--- |
| 补丁 | `p0-1-d1-stop-bleeding-v2.patch` |
| 字节 | **78,251** |
| sha256 | `88958afa1477cb957c3b9ce68f3462d62246025815f3d9e601285024afb88277` |
| 文件数 | **10**（5 改 + 5 新增） |
| 规模 | **+1,480 / −40** |
| 应用基座 | `900b596` + P0-2 + A1-v2（`_worker.js` = `06c3a8bb…`） |
| `git apply --check` | rc=0，无冲突、无 fuzz |
| 最终 `_worker.js` | `7d3ebfc3f52c7f94288e890aca5b7f7be8f4ebaf5fdb39dead0488273c97a85b` |
| 最终 `tracker.js` | `1e128d027543c65a9875c53833d60e15518d98d742e3201b730548d9d81a415a` |

逐文件：

| 文件 | +/− | 内容 |
| :--- | :--- | :--- |
| `_worker.js` | +156 / −16 | 共享缓存键（仅无 query 路径）/ KV 闸门 / 快照兜底 / summary 去假 0 / health 降级口径 |
| `tracker.js` | +38 / −11 | 1.2s 聚合窗口 + beacon 批量 |
| `.github/workflows/ci.yml` | +14 / −0 | 新增 P0-1 回归步骤（排在 `Setup Node 22` 之后，缺 `node:sqlite` 直接失败） |
| `.github/workflows/d1-stats-rollup.yml` | +14 / −10 | cron 每天 → 每周日，保留 `workflow_dispatch` |
| `tests/tracker-dedup.test.js` | +10 / −3 | 补 `clearTimeout` 桩 + timer id（未改断言） |
| `tests/d1-stop-bleeding.test.mjs` | +329 / 0 | 新增：四项止血回归（10 用例） |
| `tests/tracker-batch.test.js` | +186 / 0 | 新增：聚合窗口回归（3 用例） |
| `tests/support/d1-rowcount.mjs` | +223 / 0 | 新增：D1 计数桩（真 SQLite） |
| `scripts/measure_d1_rows.mjs` | +338 / 0 | 新增：读/写放大实测 CLI |
| `scripts/measure_rollup_rows.py` | +172 / 0 | 新增：rollup 自吃行数实测 |

证据文件（同目录）：`measure-{before,before_noedge,after,after_noedge}.{json,txt}`、`rollup-rows.json`、`tests.log`。

---

## 6. 实测口径（与 v1 相同，重申）

- `rows_written` = 实际 `changes()` ×（1 + 该表索引数），索引数从 `sqlite_master` 实读（`events` 实测 8 个）→ 对应 D1「写 1 行 + 每个命中索引 1 行」。
- `rows_read` = 每条 SQL 走 `EXPLAIN QUERY PLAN`：`SCAN` 计整表行数、`SEARCH (col>?)` 用同一 WHERE `COUNT` 命中行数、`ORDER BY 索引列 + LIMIT n` 计 n 行。
- 数据集 25,000 条 events / 45 天 / 2,400 uid / 6 product；物化层用真实 `migrations/005` 回填。
- 多 isolate 建模：每轮请求独立 import 的 worker 实例，`caches.default` 与 KV 共享；`--no-edge-cache` 模拟缓存未命中/逐出。
- **这不是 Cloudflare 账单**。它只回答「同一请求样本、同一数据集，改前/改后在 D1 上读/写多少行」；绝对值只对本地这份数据集成立，线上请按 events 行数线性缩放。

---

## 7. 未验证项与残余风险（不粉饰）

1. **010 迁移仍 UNVERIFIED**。补丁不依赖 `idx_events_dedupe` 是否存在（去重沿用 `INSERT OR IGNORE` + `meta.changes`）；「重复事件不计入物化层」这一口径仍取决于 010，需有 Cloudflare 凭据时按 12-19 清单 §5.3 三条命令复核。本报告任何地方都不把 010 写成已核验。
2. **项目自报计数与 Cloudflare 账单差 99% 的问题没有修**：`X-D1-Budget-Used` 仍是静态估值（`EVENTS_TOTAL = 15313` 写死），不是 `meta.rows_read` 实账；本次只降读放大，未改记账数据流。
3. `summary / pages / sources` 的**错误透传分支仍回显内部 `error`/`detail` 串**（既有行为；本次只在快照兜底路径删除）。
4. `/api/stats/pages` 的 `unixepoch('now', ?)` 导致 `SCAN events USING COVERING INDEX` 全表扫（`days=7` 与 `days=90` 等价，本数据集 25,000 行）—— 修它要改 SQL 形态与预算估值，属下一阶段。
5. rollup 自愈窗口 24h → 7 天（见 §3.4 代价）。
6. **边缘缓存 / KV 命中率是本地建模**，真机需上线后看 `X-Stats-Cache` 与 `X-Snapshot-Age` 分布。
7. **带 query 的健康请求不吃闸门**（这是 v2 的刻意行为，为了不让缓存掩盖降级）。若监控脚本自带 `?ts=`，等于放弃合并收益 —— 建议监控用无 query 路径。
8. `node:sqlite` 是 Node 22 实验特性，CI 会打 `ExperimentalWarning`（不影响退出码）；步骤已加 Node ≥ 22.5 硬前置。

---

## 8. 上线建议（不在本次执行范围）

1. 合入顺序不可换：`900b596` → P0-2 → A1-v2 → 本 P0-1 v2。
2. 部署后 24 小时看三项：`X-Stats-Cache` 的 `HIT/MEMO/COALESCED/SNAPSHOT` 分布、`/api/health` 是否出现 `degraded`、`/api/event` 单批平均事件数（应 > 1）。
3. 下一次周跑（周日 03:17 UTC）后手动 `workflow_dispatch` 一次，确认 006 断言仍绿、降频没有掩盖漂移。
