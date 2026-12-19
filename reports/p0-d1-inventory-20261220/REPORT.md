# P0-1 第一阶段（只读）：D1 配额与埋点 503 · 读/写放大清单 + 降级方案 + 成本单

- 报告日期：2026-12-20（Asia/Shanghai）｜取证时刻 2026-12-19T23:47Z（UTC 日切前 13 分钟）
- 基线：`origin/main` = `900b59670fc3ab775c7e815acbf77d332236c45a`（本地 HEAD 与远端一致，工作区干净）
- 性质：**只读分析**。未改任何业务代码、未出补丁、未部署、未执行迁移；`data/entries.json`、`domains/`、`migrations/` 全程只读未触碰。
- 取证原始输出：[raw_evidence.log](computer:///workspace/fengsheng-tasks-ps4cskux/reports/p0-d1-inventory-20261220/raw_evidence.log)（E1–E21，下述每条结论都可对到该日志小节或代码行号）

---

## 0. 结论摘要（先看这 7 条）

1. **`/api/track` 不存在**：线上返回 404（E15）。12-19 记录的「37 次 tracker 请求」全部是 `POST /api/event`，不是 `/api/track`。本清单按 `/api/event` 口径核算，`/api/track` 一行计入 0。
2. **12-17 的 03da20a 只做对了"客户端不再连打"+ 状态码，服务端读放大一格没降**：缓存层仍在，但**只有预算闸门触发时才回退旧缓存**；handler 自己撞 D1 报错时直接透传（`pages`/`chats` 500，`sources` 503，`summary` 返回 200+全 0）。现场三连实测已复现（E10–E13）。
3. **`/api/health` 与 `/mentor-api/health` 是最大的一处"无缓存、无预算闸门"读口**：两条路由直接调 `handleStatsHealth`（[_worker.js:5353-5355](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L5353-L5355)），而同名 handler 的 `/api/stats/health` 却走了缓存层（[_worker.js:5418](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L5418)）。单次约 **800 行读**，监控打多勤就乘多少次。
4. **健康检查在撒谎**：D1 已被额度锁死，`/api/health` 仍返回 `status:"ok" / db:"connected" / events_count:0`（E8/E9/E14）。原因是 `safeD1First` 把异常吞成 fallback（[_worker.js:734-750](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L734-L750)）、`isRollupReady` 也吞（[_worker.js:2136-2143](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2136-L2143)）→ 告警长期静默。
5. **预算闸门本身是"瞎的"**：今天闸门自报只用 `44,338` 行（E14），而 Cloudflare 已判定 500 万行打满 → 缺口 ≈ 99%。三个原因：估值静态且低估 1.9–4.6 倍（[_worker.js:1975-1998](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L1975-L1998)）、health 两条路由不计账、仓库外调用方天然不可见。
6. **每日物化层自愈任务自己就吃掉 0.45–0.7M 行/天**：`005` 重建 9 处 `FROM events`、`006` 校验 18 处（E21），按 2.5 万行表算 ≈ 11–14% 的免费日额度，且固定在 UTC 00:02（额度刚重置）跑。
7. **升配额极便宜**：Workers Paid $5/月含 25B 读/月、50M 写/月。按现网"每天打满 5M"外推 150M 读/月 = 额度的 0.6%，按量费 **$0**。**月增量成本 = $5**。但这只是止血，不替代降放大（详见 §9）。

---

## 1. 基线与方法

| 项 | 值 | 证据 |
|---|---|---|
| 代码基线 | `900b596`，与 `origin/main` 同一 commit | E1 |
| `_worker.js` 最后业务变更 | `03da20a`（2026-12-17 01:43，PR #459 系列） | E2 |
| `tracker.js` 最后变更 | `03da20a` | E2 |
| `migrations/010` 最后变更 | `03da20a` | E2 |
| 线上 `tracker.js` 是否 = 仓库 HEAD | **是**，sha256 双侧一致 `8ca7a182…7cd`，含 `BUSY_BACKOFF` 2 处 | E7 |
| 线上 Worker 是否含 03da20a | **是**：`/api/chats` 已带 `X-Stats-Cache` / `X-D1-Budget-Used`（该行为 03da20a 新增） | E13 |
| A1-final `16b0b5f9…` | **不在本仓库**（`Not a valid object name`），无法做差分比对 | E3 |
| Cloudflare 凭据 | 全部 UNSET，无 wrangler | E6 |
| GitHub Actions 元数据 | `gh` 未登录；匿名 API 命中共享 IP 速率限制 403 | E5 |

> 关于「101」与「A1-final」：仓库历史里没有叫 101 的补丁提交，与本议题直接对应的是 `03da20a`（12-17「/api/event 503 退避 + 埋点写入去重」）。本报告已逐条对齐它的 5 项声明，只在前述 5 项未覆盖处给新结论；`16b0b5f9` 拿不到，凡涉及它的判断一律标 UNVERIFIED，不猜。

---

## 2. 12-19 现场复现（原始输出）

全部请求带 `Origin: https://fengsheng.tech`（同源放行，见 [_worker.js:994-1002](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L994-L1002)），并加 `?probe=<epoch>` 绕开 15 分钟共享缓存，拿的是回源真实结果。

| 端点 | HTTP | `X-Stats-Cache` | 响应要点 | 日志 |
|---|---|---|---|---|
| `/api/health` | 200 | 无此头（不走缓存层） | `status:"ok" db:"connected" events_count:0` ← 与真实额度状态矛盾 | E8 |
| `/mentor-api/health` | 200 | 无此头 | 同上 | E9 |
| `/api/stats/summary` | **200** | `BYPASS` | **全 0** + `error:"D1_ERROR: ... exceeded D1's free tier daily row read limit"` | E10 |
| `/api/stats/pages?days=7` | **500** | `BYPASS` | `source:"db_error"` + 同一条额度错误 | E11 |
| `/api/stats/sources?days=30` | **503** | `BYPASS` | `available:false`，无 `Retry-After` | E12 |
| `/api/chats` | **500** | `BYPASS` | 同额度错误 | E13 |
| `/api/stats/health` | 200 | `MISS` | 同 `/api/health` 的"ok + 0"（另一次采样为 `circuit_open`） | E14 |
| `/api/event`（GET） | 405 | — | 路由存在、只收 POST | E16 |
| `/api/track` | **404** | — | `{"error":"Not found","path":"/api/track"}` | E15 |

三条要命的事实：

- **`summary` 用 200 + 全 0 表达失败**（[_worker.js:2467-2475](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2467-L2475)），看板/报表会把它当"真 0"渲染 —— 这正是 11-05 事故里"读数全变 0、排查跑偏"的同一个坑。
- **`pages` / `chats` 用 500**（[_worker.js:2763-2768](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2763-L2768)、[_worker.js:2400-2405](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2400-L2405)），且没有 `Retry-After`，客户端只能盲重试。
- **`sources` 503 但无 `Retry-After`**（[_worker.js:2682](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2682)），前端 `traffic-sources.js` 只会显示"加载失败"，没有退避语义。

---

## 3. 读放大清单（逐路径）

### 3.1 模型参数（先把假设摊开）

| 参数 | 取值 | 依据 |
|---|---|---|
| `events` 表行数 | **≈25,000**（区间 20k–35k） | 11-05 生产实测 15,313 行（[_worker.js:1976](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L1976)、[_worker.js:2004](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2004)）；12-18 单日终值 uid 58 / pv 524 / clicks 75（看板 12-19 条目）→ 日事件约 600–1,000 行，45 天外推 |
| `stats_uid` 行数 | ≈2,400 | 看板 UV 口径 2,341 = `SUM(pv)`，`COUNT(*)` 同数量级 |
| `stats_product` 行数 | ≈47 | [_worker.js:2102](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2102) 注释 |
| 日事件量 | ≈800 行/天 | 同上 |

> 表行数本身 **UNVERIFIED**（无 Cloudflare 凭据，D1 当前也被锁死查不了）。行数偏差只线性影响绝对值，不影响本报告的功能性结论（哪条路径有缓存、哪条没有、哪条 500）。

### 3.2 主表

「读行」= 该请求命中 D1 时扫描的行数（模型值）；「代码估值」= 闸门预扣值；「倍数」= 估值低估倍数。

| # | 路径 | 触发者 / 频率（现网口径） | 每次 D1 语句 | 每次读行（模型） | 代码估值 | 倍数 | 缓存现状 | 可否合并/采样 |
|---|---|---|---|---|---|---|---|---|
| 1 | `POST /api/event`（`/api/events` 同源别名） | **每次页面浏览 1 次 + 每次点击 1 次 + 滚动最多 4 次 + 卸载 beacon 最多 1 次**；54 个页面接 `/tracker.js`（E19）。12-19 实测 24 页 / 37 次 = 1.54 次/页 | 1 batch（N 条 INSERT）+ 1 batch（rollup，上限 100 条/批） | 读 ≈0–1（纯写；唯一索引存在时 1 次冲突探测） | 无闸门（本就不读表） | — | 不可缓存（写） | **可合并**：客户端 1 秒窗口合并成 1 个数组 POST，37→约 24 次/24 页；**可采样**：`scroll_depth` 4 档→2 档 |
| 2 | `POST /api/track` | **不存在**，404（E15） | 0 | 0 | — | — | — | — |
| 3 | `GET /api/stats/summary` | 看板/报表加载；15 分钟共享缓存；`:cacheKey` 含完整 query（[_worker.js:1875-1877](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L1875-L1877)），带时间戳即打穿 | `isRollupReady` 1 + `stats_totals` 1 + `COUNT(*) stats_uid` 2,400 + `stats_product` 47 | **≈2,449** | 1,300 | **1.9×** | 15min 共享缓存 + isolate memo；**失败不回退**（§2） | 可缓存（TTL 可拉到 1h）；`COUNT(stats_uid)` 可物化成 1 行 |
| 4 | `GET /api/stats/pages?days=7` | 看板；`days` 1–90 | 1 条范围扫描 + `GROUP BY page` | `7×800 +` 排序 ≈ **5,600**（`days=90` 时 ≈ **7.2 万**） | 1,208（`perDay*days+200`） | **4.6×**（90 天时 5.5×） | 同上 | 可缓存；可物化"按 page 日聚合"表；`days` 上限压到 30 |
| 5 | `GET /api/stats/sources?days=30` | `dashboard/traffic-sources.js:136` 每次看板加载；**拉全表宽列**（10 列） | 1 条范围扫描 + 全列回表 | `30×800` ≈ **24,000** | 4,520 | **5.3×** | 同上；失败固定 503 | 可缓存 + 可物化（当前是全库最贵单查询） |
| 6 | `GET /api/health` | 外部 uptime 监控（频率未知，UNVERIFIED）；**无缓存、无闸门** | `lastEvent` 1 + `COUNT 24h` 800 + `isRollupReady` 1 + `stats_totals` 1 | **≈803** | **不在闸门内，计 0** | ∞ | **无** | **必须加缓存**（60s 起）；`COUNT 24h` 改读物化表 |
| 7 | `GET /mentor-api/health` | 同上（同一 handler，第二条路由） | 同上 | **≈803** | **计 0** | ∞ | **无** | 同上 |
| 8 | `GET /api/stats/health` | 监控/巡检 | 同 #6 | ≈803 | 500 | 1.6× | 走缓存层（15min） | 已可接受 |
| 9 | `GET /api/stats` | 对账 workflow + 看板 | 5 条（含 `SUM(stats_uid)`、当日扫描） | ≈3,100 | 1,200 | 2.6× | 15min | 可缓存 |
| 10 | `GET /api/chats` | 12-17 起入闸门 | 5 条 | ≈3,100 | 1,208 | 2.6× | 15min | 可缓存 |
| 11 | `GET /api/stats/daily?days=7` | `management/index.html:218` 30 分钟轮询 | 1 条范围扫描 | ≈5,600 | 1,208 | 4.6× | 15min | 可缓存 |
| 12 | `GET /api/stats/events?days=7` | 看板 | 1 条 | ≈5,600 | 1,208 | 4.6× | 15min | 可缓存 |
| 13 | `GET /api/heartbeat` | 监控 | **不查 D1**（只判 `env.DB` 是否存在，[_worker.js:2914-2919](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2914-L2919)） | 0 | — | — | — | 无需处理 |

### 3.3 客户端重试放大（`tracker.js`）

线上 `tracker.js` 已是 12-17 版（E7），逐条核过：

- `ENDPOINT = '/api/event'`（[tracker.js:7](file:///workspace/fengsheng-tasks-ps4cskux/tracker.js#L7)），单条事件一个请求，**无合并窗口**。
- 503 分支：读 `Retry-After`，否则 15s 退避，最长 300s，pending 收敛到 1 条（[tracker.js:234-248](file:///workspace/fengsheng-tasks-ps4cskux/tracker.js#L234-L248)、[tracker.js:196-204](file:///workspace/fengsheng-tasks-ps4cskux/tracker.js#L196-L204)）→ **已止血，之前的"3–4 连打"没了**。
- 非 503 失败：仍会重试 3 次（[tracker.js:249-264](file:///workspace/fengsheng-tasks-ps4cskux/tracker.js#L249-L264)）→ 网络错误路径最多 4 次请求/事件。
- `beforeunload`：`sendBeacon` 只发最新 1 条，**成功后立刻从 pending 删除**（[tracker.js:367-387](file:///workspace/fengsheng-tasks-ps4cskux/tracker.js#L367-L387)）。beacon 读不到状态码 → 额度锁期间这条会被"假成功"丢掉（属数据丢失，不是放大，列在 §10 风险）。
- **缓存陷阱**：`/tracker.js` 响应 `public, max-age=86400, immutable`（[_headers:62-63](file:///workspace/fengsheng-tasks-ps4cskux/_headers#L62-L63)），且 54 个页面都是裸 `src="/tracker.js"` 无版本号（E19）→ **12-17 之前访问过的老访客，最长 24 小时仍在跑"3 连打"旧版**。这是"12-17 改了但 12-19 仍像没改"的一个合理解释（假设，见 §7 判别法）。

---

## 4. 写放大清单

D1 官方计费口径（[Pricing, updated 2026-10-30](https://developers.cloudflare.com/d1/platform/pricing/) 脚注 6）：**写入命中一个索引 = 额外 1 行 written**。

`events` 表现有索引 8 个：`uid / event_type / product / ts / created_at`（[001:29-33](file:///workspace/fengsheng-tasks-ps4cskux/migrations/001_create_events.sql#L29-L33)）、`page_created / created_at_event_type`（[007:46-51](file:///workspace/fengsheng-tasks-ps4cskux/migrations/007_add_events_query_indexes.sql#L46-L51)）、`idx_events_dedupe`（[010:45-47](file:///workspace/fengsheng-tasks-ps4cskux/migrations/010_add_events_dedupe_unique_index.sql#L45-L47)，若已执行）。

| 写入对象 | 行 written / 事件 | 说明 |
|---|---|---|
| `events` 表行 | 1 | [_worker.js:1761-1763](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L1761-L1763) |
| `events` 8 个索引 | 8 | 官方脚注 6；010 未执行则 7 |
| `stats_totals`（PK 1 行） | 1 | [_worker.js:2187-2191](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2187-L2191) |
| `stats_product`（PK） | 1 | [_worker.js:2193-2199](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2193-L2199) |
| `stats_uid`（PK，pageview/chat 才写） | 1 | [_worker.js:2201-2206](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2201-L2206) |
| `stats_uid_prod` + 1 索引 | 2 | [_worker.js:2208-2212](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2208-L2212) |
| `stats_uid_prod_pv` + 1 索引 | 2 | [_worker.js:2213-2217](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2213-L2217) |
| **单事件合计** | **≈16**（010 生效 16 / 未生效 15） | 800 事件/天 ≈ **12.8k 行写/天**，占免费 100k/天 的 **12.8%** |

结论：**写不是这次的瓶颈**（离 100k/天很远），但"8 索引 + 每事件 6–7 条 rollup 语句"是后续优化空间；`events` 的 8 个索引里 `event_type`、`product` 单列索引与 `created_at_event_type` 复合索引存在重叠，可在口径确认后合并（本阶段不动）。

---

## 5. `/api/event` 写后触发器与 010 唯一索引核查

### 5.1 结论表

| 核查项 | 结论 | 依据 / 缺口 |
|---|---|---|
| 代码是否按 `meta.changes` 只对真插入事件维护物化层 | **已生效（代码侧）** | [_worker.js:1819-1828](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L1819-L1828) |
| 写入失败是否让客户端退避 | **已生效** | 503 + `Retry-After: 30`（[_worker.js:1817](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L1817)、[_worker.js:1856](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L1856)） |
| 物化层触发器 `trg_stats_users` / `trg_stats_pv_users` 是否存在 | **UNVERIFIED（生产库）**；仓库侧存在 | [004:67-75](file:///workspace/fengsheng-tasks-ps4cskux/migrations/004_create_stats_rollup.sql#L67-L75)、[005:84-93](file:///workspace/fengsheng-tasks-ps4cskux/migrations/005_rebuild_stats_rollup.sql#L84-L93)，由每日 workflow 反复 `CREATE TRIGGER IF NOT EXISTS` |
| **010 部分唯一索引是否已执行** | **UNVERIFIED** | 见 5.2：仓库内零执行记录、零校验步骤；Actions 元数据 403；无 CF 凭据 |

### 5.2 为什么 010 只能标 UNVERIFIED（拿了什么证据、缺什么）

已做的可复核动作与结果：

1. `git log -1 -- migrations/010_...sql` → `03da20a`，即**文件 12-17 才进库**（E2）。
2. `grep -rn "idx_events_dedupe|010_add_events" scripts .github` → **空**（E4）：仓库里**没有任何**执行或校验 010 的脚本/CI 步骤。
3. 全仓 `grep`（md/txt/log/json）→ **零执行记录**。
4. `d1-migrate.yml` 只有 `workflow_dispatch`（手动触发，[d1-migrate.yml:3-18](file:///workspace/fengsheng-tasks-ps4cskux/.github/workflows/d1-migrate.yml#L3-L18)），默认库名 `fengsheng-events`；`d1-stats-rollup.yml` 每天只跑 `004/005/006`（[d1-stats-rollup.yml:18-21](file:///workspace/fengsheng-tasks-ps4cskux/.github/workflows/d1-stats-rollup.yml#L18-L21)、[:84-107](file:///workspace/fengsheng-tasks-ps4cskux/.github/workflows/d1-stats-rollup.yml#L84-L107)）——**两个调度任务都不会自动执行 010**。
5. GitHub Actions run 元数据：`gh auth status` 未登录；匿名 REST 连续 403（共享出口 IP 速率限制，E5）。**拿不到**。
6. Cloudflare 凭据：`CLOUDFLARE_API_TOKEN` 等四个变量全 UNSET，`wrangler` 不存在（E6）。**查不了 sqlite_master**。

→ 按纪律写 **UNVERIFIED**，不推断"应该已经执行了"。

### 5.3 给下一阶段的复核命令（按凭据成本从高到低）

```bash
# ① 有 Cloudflare 凭据时（最直接，0 写入）
wrangler d1 execute fengsheng-events --remote --command \
  "SELECT name, sql FROM sqlite_master WHERE type='index' AND tbl_name='events';"
wrangler d1 execute fengsheng-events --remote --command \
  "SELECT name, sql FROM sqlite_master WHERE type='trigger';"
# 期望看到 idx_events_dedupe（含 WHERE ts >= 1797465600000）与 trg_stats_users / trg_stats_pv_users

# ② 有 GitHub 凭据时（核"是否真跑过 010"）
gh run list --workflow=d1-migrate.yml --limit 20 \
  --json databaseId,createdAt,conclusion,displayTitle
gh run view <run-id> --log | grep -iE "idx_events_dedupe|unique index|010_add_events"

# ③ 无任何凭据时的运行时判别（需授权：会写 2 条测试行，额度恢复后才能跑）
#   同一 uid|ts|type|data 连发两次，看第二次的 duplicates 字段：
#   010 生效 → {"stored":0,"duplicates":1}；未生效 → {"stored":1,"duplicates":0}
#   收尾：DELETE FROM events WHERE uid='audit-dedupe-probe';
```

另外，即使 010 已执行，仍有两个**代码侧已存在**的口径约束需要复核方一并记录：

- 唯一索引只覆盖 `ts >= 1797465600000`（**2026-12-17T00:00:00Z**，[010:30-47](file:///workspace/fengsheng-tasks-ps4cskux/migrations/010_add_events_dedupe_unique_index.sql#L30-L47)）。历史重复行（正是旧客户端 3–4 连打留下的）原样保留，`stats_*` 历史重复计数也未回溯扣除。
- 索引键含 `data`，而 `data` 落库是 `JSON.stringify(e.data || {})`（[_worker.js:1804](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L1804)）。客户端重试用的是同一份 `snapshot` 序列化（[tracker.js:212-219](file:///workspace/fengsheng-tasks-ps4cskux/tracker.js#L212-L219)），本进程内稳定；但**跨页补发**是从 `localStorage` 反序列化后重新 `JSON.stringify`，键序若被重排（历史上过 `JSON.parse` 再写回），唯一键就不再相等 → 去重失效。这条建议在第二阶段用单测固化键序（不属本阶段改动）。

---

## 6. 最关键发现：`5,000,000` 与 `44,338` 的 99% 缺口

| 量 | 值 | 来源 |
|---|---|---|
| Cloudflare 判定 | 今日 rows read 已超 500 万 | E10–E13 原文 |
| Worker 预算闸门自报 | `44,338` | E14 `X-D1-Budget-Used` |
| 缺口 | **≈99.1%** | — |

闸门没拦住，只有三种可能，逐一给判别法：

| 假设 | 支持证据 | 反对/待验 | 判别命令 |
|---|---|---|---|
| **H1 估值严重失真**（实际读行 ≫ 预扣值） | 本报告模型已证 `pages/sources` 低估 4.6–5.3 倍；90 天窗口更高 | 即便 5 倍，44k→220k，仍差一个数量级 | 用 D1 返回的 `meta.rows_read` 记账替代估值（[官方：每条查询都返回 rows_read](https://developers.cloudflare.com/d1/platform/pricing/) 脚注 9） |
| **H2 `/api/health` + `/mentor-api/health` 未计账** | 两条路由无缓存无闸门（§3 #6/#7），单次 ≈803 行；1 次/分钟 = **1.15M/天** | 要凑 5M 需 ≈7,000 次/天（≈每 12 秒一次），取决于监控配置 | `diagnose-d1-quota.yml` 按 `query` 维度拆（见下） |
| **H3 仓库外/未纳入闸门的调用方** | 代码注释已记过一次同类事故：72 小时 1,303 万行 / 仅 1,536 次查询 = 平均 8,495 行/次，且「查询方在本仓库之外」（[_worker.js:2003-2007](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2003-L2007)） | 无法从本仓库证实 | 同上 |

**唯一能定案的证据是 Cloudflare GraphQL analytics**，仓库里现成有工具：

```bash
# 需 CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID（当前 UNSET）
HOURS=48 TOP=30 python3 scripts/diagnose_d1_quota.py
# 或 gh workflow run diagnose-d1-quota.yml -f hours=48 -f top=30
```

该脚本会输出「按 SQL 文本拆的 `avg.rowsRead` / `readQueries`」与「按分钟拆的 `rowsRead`」（[scripts/diagnose_d1_quota.py:13-25](file:///workspace/fengsheng-tasks-ps4cskux/scripts/diagnose_d1_quota.py#L13-L25)）——正好能区分 H1/H2/H3。**在拿到这份数据之前，任何"真凶是谁"的断言都不成立。**

另有一条与 H2/H3 都相关的旁证：`/api/health` 在 12-19 23:44Z 的一次采样里返回了 `last_event:{ts:9999999999999,event_type:"test_ping"}`（同一分钟内三次复测均为 `null`），说明**该响应在边缘被缓存过**、与 `cache-control: no-store` 不一致。疑似有中间层/旧部署在缓存健康检查，需在第二阶段确认（列为 UNVERIFIED，不当实锤）。

---

## 7. 降级方案（设计，不在本阶段落地）

目标三条：① `/api/stats/*` 永久不 500；② 超配额时 503 带 `Retry-After`，客户端退避不雪崩；③ 降级必须"显式"，不许把失败渲染成 0。

### 7.1 服务端：三层缓存 → 三层回退

现状缺口（代码事实）：只有**预算闸门**触发时才回旧缓存（[_worker.js:1894-1930](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L1894-L1930)）；**handler 自己报错**时走的是 [_worker.js:1953-1968](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L1953-L1968)：仅"不缓存错误"，直接透传 handler 的 status → 于是 500/503/200+0。

| 层 | 现状 | 建议 | 代价 |
|---|---|---|---|
| L1 isolate memo | 有，15min（[_worker.js:1932-1937](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L1932-L1937)） | 保留 | 0 |
| L2 `caches.default` | 有，`max-age=900`（[_worker.js:1958-1963](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L1958-L1963)） | 保留；`sources` TTL 拉到 1h | 0 |
| L3 **KV last-good 快照** | **没有** | 成功时写 `stats:last:{path}{query}`，TTL 30 天；失败时优先读它 | 每端点 ≤96 写/天，KV 免费写 1,000/天，够用 |

> 为什么必须有 L3：L2 的 TTL 只有 15 分钟，**额度锁一次就是 8–16 小时**，15 分钟后"旧缓存"本身也没了 —— 现在的 stale 回退在最需要它的时候恰好失效。

### 7.2 失败路径统一（核心改动点）

```
handler 抛错 / 返回带 error 的 body
  → L1 memo（同 key）命中？回 200 + X-Stats-Cache: STALE
  → L2 caches.default 命中？回 200 + STALE + X-Stats-Age
  → L3 KV last-good 命中？回 200 + STALE + X-Stats-Age=<秒>
  → 都没有：503 + Retry-After: <到 UTC 00:00 的剩余秒，最少 60> + JSON
     {degraded:true, error_code:"d1_quota_exhausted", retry_after:<秒>, note:"不是 0，是暂不可读"}
```

配套：

- **熔断前置**：把 `_d1CircuitOpen`（[_worker.js:693-750](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L693-L750)）判断提到 `handleStatsCached` 入口。现在熔断只在 `safeD1First` 内部生效，`handleStatsCached` 仍会发起必失败的 D1 调用（每次白付一次超时/CPU）。
- **全局降级标记**：额度锁期间在 KV 写 `degrade_until`，后续请求直接走 stale/503，**不再打 D1**，把恢复瞬间的冲击削平。
- **禁止 200+全 0**：`summary`（[_worker.js:2467-2475](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2467-L2475)）改为 `null` 字段 + `degraded:true`，或直接走上面的 503 分支。
- **`pages`/`chats` 去 500**：改 200+`degraded`（有 stale）或 503+`Retry-After`（无 stale），[_worker.js:2768](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2768)、[_worker.js:2405](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2405)。
- **`sources` 补 `Retry-After`**：[_worker.js:2682](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2682)。

### 7.3 健康检查不再撒谎

- `/api/health`、`/mentor-api/health` 与 `/api/stats/health` **统一走缓存层**（现在只有第三条走，[_worker.js:5353-5355](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L5353-L5355) vs [_worker.js:5418](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L5418)），监控打多勤都不会线性放大。
- `handleStatsHealth` 不再用会吞错的 `safeD1First` 判"活着"（[_worker.js:2829-2841](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2829-L2841)）：额度错误要映射成 `status:"degraded"`、`db:"quota_exceeded"`、`events_count:null`（**不是 0**），并允许 503 + `Retry-After`。
- `COUNT 24h`（[_worker.js:2830](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2830)）改为读物化表增量，单次从 ≈800 行降到 ≈3 行。

### 7.4 预算闸门改成"真账"

- 用 D1 每条查询/每个 batch 结果里的 `meta.rows_read` 累加（官方：每条查询返回 `rows_read`），替换 `estimateRowsForEndpoint` 的静态表（[_worker.js:1975-1998](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L1975-L1998)）。
- 顺带解决"H 假设无法判别"：按端点累计真实读行数，**谁在放大直接可见**，不必等 GraphQL。
- 阈值不该拍 4M：既然实际额度 5M、按端点多口径并行，建议 3.0M 硬停 + 4.5M 告警两档（可配）。

### 7.5 客户端退避（不雪崩）

| 端 | 现状 | 建议 |
|---|---|---|
| `tracker.js` 503 | 读 `Retry-After`、15s–300s 退避、pending 收敛 1 条（[tracker.js:234-248](file:///workspace/fengsheng-tasks-ps4cskux/tracker.js#L234-L248)） | 补 **±20% jitter**，避免 UTC 00:00 恢复瞬间齐发；`/tracker.js` 加 `?v=` 版本号，避开 `immutable` 24h 旧缓存（[_headers:62-63](file:///workspace/fengsheng-tasks-ps4cskux/_headers#L62-L63)） |
| `tracker.js` beacon | `sendBeacon` 成功即从 pending 删除（[tracker.js:376-384](file:///workspace/fengsheng-tasks-ps4cskux/tracker.js#L376-L384)），但服务端 503 时读不到状态 → 静默丢事件 | beacon 用"1 条 + 保留 pending 直到下次 2xx"策略 |
| `traffic-sources.js` | 失败显示"加载失败"，不显示 0（[traffic-sources.js:143-145](file:///workspace/fengsheng-tasks-ps4cskux/dashboard/traffic-sources.js#L143-L145)） | 读 `Retry-After` 做指数退避 + 页面静默重试 |
| `management/index.html` | 30 分钟轮询；失败渲染 `--`（[:205-215](file:///workspace/fengsheng-tasks-ps4cskux/management/index.html#L205-L215)） | 若服务端改 503，需补 `Retry-After` 处理，避免 30 分钟固定节奏撞上额度锁末期 |

### 7.6 写侧合并与采样（可选，需产品确认口径）

- 客户端 1 秒窗口合并事件（当前"一点一击一请求"）→ 24 页场景 37 次降到约 24 次，**减少 35% Worker 调用与 batch 次数**。
- `scroll_depth` 4 档 → 2 档（25/100）：事件量 −50%，需确认看板"平均最大深度"口径不变。
- `events` 索引合并（8 → 5–6）：写行数 −2~3/事件，需先跑 `EXPLAIN QUERY PLAN` 回归（`migrations/009_probe_events_query_plan.sql` 现成）。

---

## 8. 每日自愈任务本身的固定开销（容易漏算）

| 任务 | 频率 | `FROM events` 次数 | 读行/次（2.5 万行表） | 读行/天 |
|---|---|---|---|---|
| `005_rebuild_stats_rollup.sql` | 每天 08:02 | 9（E21） | ≈225k | 225k |
| `006_verify_stats_rollup.sql` | 每天 08:02 | 18（E21） | ≈450k | 450k |
| 对账步骤（4 个 API + 5 条 D1 查询） | 每天 08:02 | 5 | ≈13k | 13k |
| **合计** | | | | **≈0.69M/天 = 免费额度 13.8%** |

而且它固定在 **UTC 00:02**（额度刚重置，[d1-stats-rollup.yml:20-21](file:///workspace/fengsheng-tasks-ps4cskux/.github/workflows/d1-stats-rollup.yml#L20-L21)）跑，与当天业务读叠加。建议第二阶段：`006` 的 18 条聚合改成"先跑一次 GROUP BY 再在应用侧算"，可把 18 次扫描压到 2 次（读行 −90%）。

---

## 9. 升配额成本单（独立小节，不是补丁）

**官方价目（[D1 Pricing，Last updated 2026-10-30](https://developers.cloudflare.com/d1/platform/pricing/)）**

| 计费项 | Workers Free | Workers Paid（$5/月） |
|---|---|---|
| Rows read | 5 百万/天 | 前 250 亿/月含，超出 **$0.001/百万行** |
| Rows written | 10 万/天 | 前 5,000 万/月含，超出 **$1.00/百万行** |
| Storage | 5 GB | 前 5 GB 含，超出 **$0.75/GB-月** |
| 日限解除时延 | — | 「typically within minutes」（同页 FAQ） |

**增量成本测算**（按现网"每天打满 5M 读"外推）

| 场景 | 读行/天 | 读行/月 | 含额度 25B | 按量费 | 写行/月 | 月总成本 |
|---|---|---|---|---|---|---|
| A 现状（打满免费额度） | 5.0M | **150M** | 0.6% | $0 | ≈0.39M | **$5.00** |
| B 修完放大后（估） | 0.3M | 9M | 0.04% | $0 | ≈0.39M | **$5.00** |
| C 放大未修 + 流量 ×10 | 50M | 1.5B | 6% | $0 | 3.9M | **$5.00** |
| D 极端（1B 读/天） | 1,000M | 30B | 超 5B | 5,000M × $0.001 = **$5.00** | — | **$10.00** |
| E 打满含额度 | 833M | 25B | 100% | $0 | — | **$5.00** |

**结论（可直接进决策）**

1. **月增量成本 = $5**（Workers Paid 订阅费），读量在 8.33 亿行/天以内**都不会产生按量费**。
2. 按现状外推的 **150M 读行/月** 只占 25B 含额度的 **0.6%**；即使放大完全没修、流量涨 10 倍，仍是 $5。
3. 真正的成本拐点是 **833M 行/天**（≈免费额度的 167 倍），越过之后每 10 亿行 $1。
4. 存储：`events` 2.5 万行 ×（行 + 8 索引）≈ 30–80 MB，含在 5 GB 内，$0。
5. **配额升级解决"每天 8 小时不可用"，不解决"读放大"**：延迟、CPU、以及"谁在读"仍然存在（§6）。建议两件事并行，但**先做 attribution 再升**，否则升完看不清真实用量曲线。

---

## 10. 只读边界与风险

**本阶段未做（也不该做）**

- 未改 `_worker.js` / `tracker.js` / `_headers` / 任何 HTML；未提交 commit；工作区除本报告目录外无改动。
- 未碰 `data/entries.json`、`domains/`、`migrations/`（只读取文件与 git 历史）。
- 未执行迁移、未部署、未写 D1（唯一写入风险点：`POST /api/event` 的验证被刻意跳过，只用 GET 探路由，E16）。

**风险清单（按严重度）**

| # | 风险 | 影响 | 处置建议 |
|---|---|---|---|
| R1 | 010 是否生效未知 | 老客户端跨页补发仍可能重复入库并重复累加物化层 | 第二阶段先跑 §5.3 的 ①② |
| R2 | health 长期"假 ok" | 额度锁死 8 小时无人告警 | §7.3；并把 `db_connected` 纳入告警条件 |
| R3 | `summary` 200+全 0 | 看板/周报把 0 当真实值 | §7.2；报表侧同时校验 `degraded` 字段 |
| R4 | `/tracker.js` `immutable` 24h | 客户端修复最慢一天才全量生效 | 加 `?v=`；必要时改 `max-age=300` |
| R5 | 5M 真凶未知 | 升配额后可能继续被外部打 | §6 的 GraphQL 定案 |
| R6 | `sources` 503 无 `Retry-After` | 前端无退避语义 | §7.2 |
| R7 | 每日自愈 0.69M 行固定开销 | 占额度 13.8%，且与业务读叠加 | §8 |

---

## 11. 复核清单（谁、要什么、跑什么）

| 事项 | 责任人 | 需要的凭据 | 命令 | 产出 |
|---|---|---|---|---|
| 010 索引 / 触发器是否存在 | 有 CF 权限的人 | `CLOUDFLARE_API_TOKEN` | §5.3 ① | `sqlite_master` 两行 JSON |
| 12-17 后是否真跑过 010 | 有 GitHub 权限的人 | `GH_TOKEN` | §5.3 ② | run id + 结论 + 日志片段 |
| 5M 读归属 | 有 CF 权限的人 | 同上 | `HOURS=48 TOP=30 python3 scripts/diagnose_d1_quota.py` | 按 SQL / 按分钟的 `rowsRead` 排行 |
| 表行数与 `stats_*` 口径 | 同上 | 同上 | `docs/` 与 `migrations/006` 的核对 SQL | 行数快照（更新本报告 §3.1 模型） |
| 配额升级 | 生哥（L3，涉及付费） | — | Cloudflare Dashboard → Workers Paid | 生效时间 + 首日 rows read 曲线 |

---

## 附录 A · 原始输出摘录（完整见 [raw_evidence.log](computer:///workspace/fengsheng-tasks-ps4cskux/reports/p0-d1-inventory-20261220/raw_evidence.log)）

```
===== E1 git 基线 =====
900b59670fc3ab775c7e815acbf77d332236c45a   (HEAD)
900b59670fc3ab775c7e815acbf77d332236c45a   (origin/main)

===== E3 A1-final =====
致命错误：Not a valid object name 16b0b5f9

===== E5 GitHub Actions =====
You are not logged into any GitHub hosts.
api.github.com/.../actions/runs HTTP 403   (授予共享出口 IP 速率限制)

===== E6 Cloudflare 凭据 =====
CLOUDFLARE_API_TOKEN=UNSET / CF_API_TOKEN=UNSET / CLOUDFLARE_ACCOUNT_ID=UNSET / wrangler=absent

===== E7 线上 tracker.js =====
cache-control: public, max-age=0, must-revalidate, public, max-age=86400, immutable
8ca7a182e18d486df18c4eedb5d18e8b1f15a10ab958770b40e2d95565ca07cd  /tmp/e7_tracker.js
8ca7a182e18d486df18c4eedb5d18e8b1f15a10ab958770b40e2d95565ca07cd  tracker.js

===== E8 /api/health =====
HTTP/2 200 ; cache-control: no-store
{"status":"ok","db":"connected","events_24h":0,"events_count":0,...}

===== E10 /api/stats/summary =====
x-stats-cache: BYPASS ; x-d1-budget-used: 37310
{"total_users":0,...,"error":"D1_ERROR: Your account has exceeded D1's free tier daily row read limit..."}

===== E11 /api/stats/pages?days=7 =====
HTTP/2 500 ; x-stats-cache: BYPASS ; x-d1-budget-used: 38518

===== E12 /api/stats/sources?days=30 =====
HTTP/2 503 ; x-stats-cache: BYPASS ; x-d1-budget-used: 43038   (无 Retry-After)

===== E13 /api/chats =====
HTTP/2 500 ; x-stats-cache: BYPASS ; x-d1-budget-used: 43838

===== E14 /api/stats/health =====
x-stats-cache: MISS ; x-d1-budget-used: 44338
{"status":"ok","db":"connected","events_count":0,...}

===== E15 /api/track =====
HTTP 404 {"error":"Not found","path":"/api/track"}
```

## 附录 B · 行号索引（本报告所有代码引用）

| 主题 | 位置 |
|---|---|
| `handleEvent` 入口 / 白名单 / batch | [_worker.js:1742-1818](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L1742-L1818) |
| `meta.changes` 去重口径 | [_worker.js:1819-1828](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L1819-L1828) |
| 503 + `Retry-After: 30` | [_worker.js:1817](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L1817)、[:1856](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L1856) |
| 统计缓存层 | [_worker.js:1885-1969](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L1885-L1969) |
| 预算闸门（估值/预扣） | [_worker.js:1975-1998](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L1975-L1998)、[:2021-2085](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2021-L2085) |
| `isRollupReady`（无 memo、吞错） | [_worker.js:2136-2143](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2136-L2143) |
| 物化层增量语句 | [_worker.js:2148-2219](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2148-L2219) |
| `handleStats` / `handleChats` | [_worker.js:2239-2328](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2239-L2328)、[:2333-2414](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2333-L2414) |
| `handleStatsSummary`（200+0） | [_worker.js:2416-2481](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2416-L2481) |
| `handleStatsSources`（503 无 Retry-After） | [_worker.js:2583-2684](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2583-L2684) |
| `handleStatsPages`（500） | [_worker.js:2726-2772](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2726-L2772) |
| `handleStatsHealth`（吞错） | [_worker.js:2810-2857](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L2810-L2857) |
| D1 熔断器 | [_worker.js:693-750](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L693-L750) |
| 降级模式（20 错/分钟） | [_worker.js:835-865](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L835-L865)、[:5066-5071](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L5066-L5071) |
| 同源鉴权放行 | [_worker.js:989-1002](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L989-L1002) |
| 路由表（health 不走缓存 / stats 走缓存） | [_worker.js:5353-5355](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L5353-L5355)、[:5415-5422](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L5415-L5422)、[:5493](file:///workspace/fengsheng-tasks-ps4cskux/_worker.js#L5493) |
| `tracker.js` 重试/退避/beacon | [tracker.js:122-280](file:///workspace/fengsheng-tasks-ps4cskux/tracker.js#L122-L280)、[:367-387](file:///workspace/fengsheng-tasks-ps4cskux/tracker.js#L367-L387) |
| `/tracker.js` 长缓存 | [_headers:61-63](file:///workspace/fengsheng-tasks-ps4cskux/_headers#L61-L63) |
| events 索引 / 010 唯一索引 | [001:29-33](file:///workspace/fengsheng-tasks-ps4cskux/migrations/001_create_events.sql#L29-L33)、[007:46-51](file:///workspace/fengsheng-tasks-ps4cskux/migrations/007_add_events_query_indexes.sql#L46-L51)、[010:36-47](file:///workspace/fengsheng-tasks-ps4cskux/migrations/010_add_events_dedupe_unique_index.sql#L36-L47) |
| 物化层触发器 | [004:67-75](file:///workspace/fengsheng-tasks-ps4cskux/migrations/004_create_stats_rollup.sql#L67-L75)、[005:84-93](file:///workspace/fengsheng-tasks-ps4cskux/migrations/005_rebuild_stats_rollup.sql#L84-L93) |
| 迁移/重建 workflow | [d1-migrate.yml:3-18](file:///workspace/fengsheng-tasks-ps4cskux/.github/workflows/d1-migrate.yml#L3-L18)、[d1-stats-rollup.yml:18-21](file:///workspace/fengsheng-tasks-ps4cskux/.github/workflows/d1-stats-rollup.yml#L18-L21)、[:84-107](file:///workspace/fengsheng-tasks-ps4cskux/.github/workflows/d1-stats-rollup.yml#L84-L107) |
| D1 额度诊断脚本 | [scripts/diagnose_d1_quota.py:1-45](file:///workspace/fengsheng-tasks-ps4cskux/scripts/diagnose_d1_quota.py#L1-L45) |
