# P0-1「D1 读放大与降级」代码止血 · 交付报告（v4 · 含 503 体消费方审计）

- 日期：2026-12-20（Asia/Shanghai）
- 仓库：`fengsheng-tasks`
- 性质：**代码止血 + 增量补丁 + 本地实测**。未部署、未推送、未改 `data/`、`domains/`、`migrations/`。
- 基座：**`900b596` + P0-2 + A1-v2**（`_worker.js` = `06c3a8bb…ab97`），与 v3 相同，未换基座。
- 版本沿革：v3 修 B1/B2 通过复验 → **v4 追加 §9「503 体消费方审计」**（新增 1 个回归用例 + `ci.yml` **4 行**挂载，运行时零改动）。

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
2. **`ci.yml`**：P2 的四个测试（L264–282，`SEARCH_UA_DONE` 段）逐行未动；我的 P0-1 步骤（打补丁后 L317–334）独立在 `Setup Node 22` 之后，v3 在其内部追加 `stats-three-state.test.mjs` 两行，v4 再追加 `stats-consumer-guards` **4 行（L330–333：2 行注释 + `node --check` + `node --test`）**，不改 P2 任何内容。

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

实测响应（`/api/stats/pages` 与 `sources`，来自 `measure-v4-after.txt`）：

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
| 1 | 20 次交替打 `/api/health` + `/mentor-api/health` | 2 探针 / **500 读** | 1 探针 / **250 读**（−50%） |
| 1 | 20 次交替两条路由（边缘缓存不可用） | 12 探针 / **3,000 读** | 1 探针 / **250 读**（−91.7%） |
| 2 | `/api/stats/summary?_=<ts>` ×5 | 5 回源 / **12,040 读** | 1 回源 / **2,408 读**（−80%） |
| 2 | `/api/stats/pages?days=7&_=<ts>` ×3 | 3 回源 / **75,000 读** | 1 回源 / **25,000 读**（−66.7%） |
| 3 | 同页 5 事件（逐条 5 请求 → 1 数组 POST） | **76 写 / 26 语句 / 5 请求** | **56 写 / 10 语句 / 1 请求**（写 −26.3%，语句 −61.5%） |
| 4 | rollup 005+006（27 次 events 全表扫） | **699,030 读 / 19,216 写 /天** | 周跑 → 日均 **≈99,861 读（−85.7%）** |

> 说明 1：单次健康探针 250 行（v2 测得 272、v3 测得 254）：差异来自 24h `COUNT` 按墙钟滑动（本数据集跨 45 天，跨天边界会少几十行），非代码变化。改前/改后在同一次运行内配对采集，比值不受影响。
>
> 说明 2：**第 2 组（stats）的降幅依赖边缘缓存**（`caches.default`）。在 `--no-edge-cache` 模式下，5 次 `?_=<ts>` 请求各自落在不同 isolate，isolate memo 不跨实例，收益退化为 0（12,040 / 75,000 不变），但**也不会更差**。也就是说：`?_=` 归一化的价值在「边缘缓存可用但被 `?_=` 绕开」这一真实场景，不是无条件降读。第 1 组（health）即使边缘缓存完全不可用，仍有 KV 闸门兜底。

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
| **新增** `stats-consumer-guards` | **5/0**（性质：1 仓库扫描 + 4 源码正则；运行时行为由 `stats-three-state` 11/0 覆盖，见 §9.3） |
| P0-1 `tracker-batch` | **3/0** |
| 冒烟 `smoke_test_worker.mjs` | ✅ |
| 契约 `check_data_contract.py` | ✅ |
| `node --check`（`_worker.js` 复制 `.mjs` 后校验） | ✅ |

---

## 6. 交付物

| 项 | 值 |
| :--- | :--- |
| 补丁 | `p0-1-d1-stop-bleeding-v4.patch` |
| 字节 | **102,187** |
| sha256 | `138f81a6f05e105738d92f705d278ba2c7cebd91095640032a5fd08cf4ccddc8` |
| 文件数 | **12**（5 改 + 7 新增） |
| 规模 | **+1,882 / −52** |
| 应用基座 | `900b596` + P0-2 + A1-v2（`_worker.js` = `06c3a8bb…`） |
| `git apply --check` | rc=0，无冲突、无 fuzz |
| 最终 `_worker.js` | `e13777fd0609b9748123e8a4fcfce7d449a3fa65d6bc9d0cc343db13f5f092a0` |
| 最终 `tracker.js` | `1e128d027543c65a9875c53833d60e15518d98d742e3201b730548d9d81a415a` |

逐文件：

| 文件 | +/− | 内容 |
| :--- | :--- | :--- |
| `_worker.js` | +227 / −28 | 共享健康缓存键 + KV 闸门 / 快照兜底 / **三态 503+Retry-After** / **失败体全量去敏** |
| `tracker.js` | +38 / −11 | 1.2s 聚合窗口 + beacon 批量 |
| `.github/workflows/ci.yml` | +20 / −0 | P0-1 回归步骤（L317–334，排在 `Setup Node 22` 之后）；v4 的 `stats-consumer-guards` 挂载为 **4 行：L330–331 注释 + L332 `node --check` + L333 `node --test`** |
| `.github/workflows/d1-stats-rollup.yml` | +14 / −10 | cron 每天 → 每周日，保留 `workflow_dispatch` |
| `tests/tracker-dedup.test.js` | +10 / −3 | 补 `clearTimeout` 桩 + timer id（未改断言） |
| `tests/d1-stop-bleeding.test.mjs` | +334 / 0 | 新增：四项止血回归（10 用例，pages 断言已随三态更新为 503） |
| `tests/stats-three-state.test.mjs` | +222 / 0 | 新增：三态矩阵（11 用例，含 leak=false 与键集白名单） |
| `tests/stats-consumer-guards.test.js` | +98 / 0 | 新增：**503 体消费方守卫**（5 用例，见 §9） |
| `tests/tracker-batch.test.js` | +186 / 0 | 新增：聚合窗口回归（3 用例） |
| `tests/support/d1-rowcount.mjs` | +223 / 0 | 新增：D1 计数桩（真 SQLite） |
| `scripts/measure_d1_rows.mjs` | +338 / 0 | 新增：读/写放大实测 CLI |
| `scripts/measure_rollup_rows.py` | +172 / 0 | 新增：rollup 自吃行数实测 |

证据：`measure-v4-{before,before_noedge,after,after_noedge}.{json,txt}`、`rollup-rows-v4.json`、`tests-v4.log`。

> **运行时零改动**：v4 相对 v3 只多了一个测试文件 + `ci.yml` **4 行**挂载（`.github/workflows/ci.yml` L330–333：2 行注释 + `node --check` + `node --test`），`_worker.js` / `tracker.js` 字节未变（sha 同 v3）。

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
| F7 | `scripts/verify_roster_numbers.py:46` 的期望状态码改 503 | 该脚本仍把 `/api/stats/events` 的失败期望写成 `500`，与本次三态口径冲突；**不在 CI**（手工/定时脚本），故未塞进本包，单独开单更新并复核其输出判定 |

---

## 8. 上线建议（不执行）

1. 合入顺序不可换：`900b596` → P0-2 → A1-v2 → 本 P0-1 v4。
2. 部署后 24h 观察：`X-Stats-Cache` 的 `HIT/MEMO/COALESCED/SNAPSHOT` 分布、`503` 出现次数与 `Retry-After` 是否被客户端遵守、`/api/event` 单批平均事件数（应 > 1）。
3. 下一次周跑（周日 03:17 UTC）后手动 `workflow_dispatch` 一次，确认 006 断言仍绿。

---

## 9. 503 体消费方审计（v4 追加，合前确认项）

### 9.1 结论

**站内没有任何代码消费 `/api/stats/pages`、`/api/stats/events`、`/api/chats`** ——
三个端点的 503 体不带 `pages`/`events`/`chats` 空数组这一设计，**不会让任何站内代码 `undefined.length` 崩**。
现存的 stats 消费方（`sources`、`daily`）都先判 `res.ok` / `available` 或做数组兜底。

### 9.2 全站消费方清单（file:line + 片段 + 结论）

| 消费方 | 端点 | 代码片段 | 是否有守卫 | 结论 |
| :--- | :--- | :--- | :--- | :--- |
| `dashboard/traffic-sources.js:136` | `/api/stats/sources?days=30` | `const data = await response.json();`<br>`if (!response.ok \|\| data.available === false) throw new Error(data.error \|\| 'HTTP ' + response.status);`<br>`const sources = Array.isArray(sources.by_pv) ? sources.by_pv : [];`<br>`renderError(root, …)` | **是**（status + available 双判 + 数组兜底 + 错误空态） | 503 走错误空态，不崩 |
| `management/index.html:207` | `/api/stats/daily?days=7` | `const r = await fetch('/api/stats/daily?days=7');`<br>`const d = await r.json();`<br>`const days = d.daily \|\| [];`<br>`const today = days[days.length-1] \|\| {};` | **是**（数组与对象双兜底） | daily 在本包中始终 200（`{daily:[],degraded:true}`），渲染空态 |
| `assets/truth-loader.js` | 无 | 只 `fetch('/data/truth.json')` | 不适用 | 与 stats 无关 |
| `workspace/index.html` | `/api/knowledge-stats`、`/api/search/v2` | `const r = await fetch(...); const d = r.ok ? await r.json() : null;` | **是**（`r.ok` 三目） | 与本次三端点无关 |
| `dashboard/index.html` | 无 | 仅在静态文案里出现 `/api/stats` 字样，无 `fetch` | 不适用 | 不消费 |
| `fs-mini-program/**` | 无 | `grep -rn "stats/pages\|stats/events\|/api/chats"` → 0 命中 | 不适用 | 不消费 |
| `.github/workflows/verify-stats-aggregation.yml:70` | `/api/stats/pages`、`/api/stats/events` | `if [ "$C1" != "200" ]; then echo "HTTP $C1"; fail=1; fi` | **是**（断言必须 200，否则 job 失败） | 503 ⇒ 显式红，不会静默通过 |
| `.github/workflows/d1-stats-rollup.yml:195` | `/api/stats`、`/api/stats/summary` | `except urllib.error.HTTPError as e: … return None`<br>`if row is None or s is None or sm is None: sys.exit(1)`<br>`if "degraded" in payload: 报错退出` | **是**（非 2xx / degraded 一律闸门红） | 503 ⇒ 闸门红 |

补充检索口径（都是 0 命中，可复现）：

```bash
# 1) 站内调用这三个端点的文件（排除实现自身/测试/脚本/文档）
grep -rn "api/stats/pages\|api/stats/events\|api/chats" . --include=*.html --include=*.js \
  --include=*.mjs --include=*.ts --include=*.vue --include=*.wxml \
  | grep -v node_modules | grep -vE '^\./(tests|scripts|docs|\.github)/|^\./_worker\.js'
# 2) 站内所有 stats 消费点（fetch 形式）
grep -rhoE "fetch\((['\"\`])/api/stats[^'\"\`]*" --include=*.html --include=*.js . \
  | grep -v node_modules | sort -u
#    → /api/stats/sources?days=30   （dashboard/traffic-sources.js，有守卫）
#    → /api/stats/daily?days=7      （management/index.html，有守卫）
#    → /api/stats/evidence          （knowledge/atlas/index.html，非本次三端点）
# 3) XHR 形式
grep -rn "XMLHttpRequest" --include=*.js --include=*.html . | grep -i stats   # 0 命中
```

### 9.3 把结论变成回归闸门（新增 `tests/stats-consumer-guards.test.js`，5 用例）

**这 5 条用例的性质要分清：1 条是仓库扫描，4 条是源码正则断言 —— 它们守的是「消费方写法不退化」，不是运行时行为。**
端点的运行时行为（status / `Retry-After` / 响应体形状）由 `tests/stats-three-state.test.mjs`（11/0）覆盖，两侧分工明确。

| # | 用例 | 类型 | 锁什么 |
| :--- | :--- | :--- | :--- |
| 1 | 端点消费白名单 | **仓库文件扫描**（读全站 `.html/.js/.mjs/.vue/.wxml/.ts` + `ALLOWLIST`） | 除白名单外不得出现 `/api/stats/pages\|events` / `/api/chats`；新增裸读会红，报错文案要求「先加 `res.ok`/数组兜底再登记」 |
| 2 | `traffic-sources.js` 守卫 | **源码正则** | 必须保留 `if (!response.ok \|\| data.available === false)`、`renderError(`、`Array.isArray(sources.by_pv) ? … : []` |
| 3 | `management/index.html` 兜底 | **源码正则** | 必须保留 `d.daily \|\| []` 与 `today = days[days.length-1] \|\| {}` |
| 4 | `truth-loader.js` 不变量 | **源码正则** | 不得出现 `/api/stats`（它只读 truth.json） |
| 5 | 503 体形状 | **源码正则**（读 `_worker.js` 里不可用响应体的构造片段） | 不得出现 `pages:`/`events:`/`chats:` 字段，且必须带 `Retry-After` |

> 为什么用源码正则而不是起 worker 打请求：这 5 条要防的是「有人把守卫删了 / 又加了个裸读」，属于**代码形态**回归；真起 worker 断言 status/`Retry-After`/`leak=false` 的是 `stats-three-state`（11 条，见 §3.3）。两套测试互补，不重复。

负向验证（闸门真的会红）：
- 新增一个 `zz-probe.html` 写 `fetch('/api/stats/pages').then(r=>r.json()).then(d=>console.log(d.pages.length))` → **用例 1 红**；
- 把 `traffic-sources.js` 的 `!response.ok || data.available === false` 删掉 → **用例 2 红**；
- 恢复后 **5/0**。

### 9.4 运维侧注意事项

三个端点目前只有运维/对账在用（`curl`、jq、workflow）。**这些外部脚本若用 `jq -r '.pages \| length'` 直接读**，503 时会得到 `null` 而不是报错 —— 本包无法覆盖仓库外的脚本，已写进 §10 发布说明，请运维改用 `--fail` 或先判 HTTP 码。

---

## 10. 发布说明（Release Notes · P0-1 v4）

### 行为变更（面向调用方）

| 端点 | 变更 | 调用方需要做什么 |
| :--- | :--- | :--- |
| `/api/health`、`/mentor-api/health` | 两路由共用一份缓存；新增 60s 探针闸门（`X-Stats-Cache: COALESCED`）。D1 真异常时 `status:"degraded"`、`error:"d1_query_failed"`，不再回显内部错误串 | 无（监控按 `status` 判断即可）；**建议用无 query 路径**，带 `?ts=` 会绕过闸门 |
| `/api/stats/{pages,events,sources}`、`/api/chats` | **无快照 + D1 报错由 500 改为 503 + `Retry-After: 60`**；有快照时 200 + `X-Stats-Cache: SNAPSHOT` + `degraded:true` | 客户端请判 `res.ok` / `status`，按 `Retry-After` 退避；**不要假设 503 体里有 `pages`/`events`/`chats` 数组** |
| `/api/stats/sources` | 503 补 `Retry-After`；删除 `detail`（原样回显 D1 文本），保留 `available:false` + `error:"stats_sources_query_failed"` + 新增 `reason` | 若解析 `detail` 请改用 `reason`/`error` |
| `/api/stats/summary`、`/api/stats` | 失败体由 `0` 改为 `null` + `degraded:true` + `source:"db_error"`；删除内部错误串 | 前端若用 `x \|\| 0` 展示则无感 |
| `/api/stats/daily` | 失败不再伪装成 `note:"no database configured"`，改为 `degraded:true` + `reason:"d1_query_failed"`，仍 200 + `daily:[]` | 无 |
| `/api/event` | 服务端不变；前端 tracker 改为 1.2s 聚合窗口 + beacon 批量（同一页面 5 事件从 5 请求降到 1 请求） | 无（旧客户端仍可用；429/503 + `Retry-After` 语义不变） |
| 每日 rollup | 每天 → **每周日 03:17 UTC**，保留手动 `workflow_dispatch` | 需要即时重建时手动触发；漂移自愈窗口 7 天 |

### 不变量（本包刻意保持）

- `handleEvent` 与 A1 的 400/429/503 语义一个字没动。
- `pageview` 首屏仍同步发送，不受聚合窗口影响。
- 统计接口 `?probe=` / `?reconcile=` 仍强制回源（对账闸门依赖）。
- 健康检查降级态仍回 200（不打断监控链路），且永不进缓存。

### 已知边界

- **010 迁移仍 UNVERIFIED**；本包不依赖它。
- 预算计数 `X-D1-Budget-Used` 仍是静态估值，与 Cloudflare 账单存在量级差（后续单 F2）。
- `/api/stats/pages` 的 `unixepoch('now', ?)` 仍是全表索引扫（后续单 F3）。
- 仓库外脚本若裸读 `.pages`/`.chats` 需自行加 HTTP 码判断（§9.4）。
