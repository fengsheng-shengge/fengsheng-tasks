# 发布说明 · P0-1「D1 读放大与降级」代码止血 v4

- 版本：P0-1 v4（基座 `900b596` + P0-2 + A1-v2）
- 补丁：`p0-1-d1-stop-bleeding-v4.patch`（102,187 B，sha256 `138f81a6…cddc8`）
- 影响面：`_worker.js`（health / stats 读接口）、`tracker.js`（埋点聚合）、`d1-stats-rollup.yml`（rollup 频率）
- 部署：暂不部署、未推送；合入顺序 `900b596` → P0-2 → A1-v2 → 本包

## 1. 行为变更（调用方需要知道的）

| 端点 | 变更 | 调用方动作 |
| :--- | :--- | :--- |
| `/api/health`、`/mentor-api/health` | 两条路由共用一份缓存；新增 60s 探针闸门（响应头 `X-Stats-Cache: COALESCED` + `X-Snapshot-Age`）。D1 真异常时 `status:"degraded"`、`db:"error"`、`error:"d1_query_failed"`；不再回显内部错误串 | 无。监控按 `status` 判断即可；**建议走无 query 路径**（带 `?ts=` 会绕过闸门） |
| `/api/stats/pages`、`/api/stats/events`、`/api/chats`、`/api/stats/sources` | **无快照 + D1 报错：500/无 Retry-After → 503 + `Retry-After: 60`**；有上一次成功快照时 200 + `X-Stats-Cache: SNAPSHOT` + `degraded:true` + `snapshot_age_s` | 先判 `res.ok` / `status`；按 `Retry-After` 退避；**不要假设 503 体里有 `pages`/`events`/`chats` 数组**（刻意不带，避免把「读不到」渲染成「没数据」） |
| `/api/stats/sources` | 删除 `detail`（原样回显 D1 文本）；保留 `available:false` + `error:"stats_sources_query_failed"`，新增 `reason:"d1_query_failed"` | 解析 `detail` 的脚本改用 `reason` / `error` |
| `/api/stats/summary`、`/api/stats` | 失败体由 `0` 改为 `null` + `degraded:true` + `source:"db_error"`；删除内部错误串 | 用 `x || 0` 展示的前端无感 |
| `/api/stats/daily` | 失败不再伪装成 `note:"no database configured"`，改为 `degraded:true` + `reason:"d1_query_failed"`（仍 200 + `daily:[]`） | 无 |
| `/api/event` | 服务端协议不变；前端 tracker 改为 1.2s 聚合窗口 + beacon 批量。同页 5 事件：5 请求 → 1 请求（写 76 → 56 行，语句 26 → 10） | 无。旧客户端仍可用；429/503 + `Retry-After` 语义不变 |
| 统计物化层 rollup | 每天 UTC 00:02 → **每周日 03:17 UTC**；保留 `workflow_dispatch` 手动触发 | 需要即时重建时手动触发；漂移自愈窗口 24h → 7 天 |

## 2. 不变量（刻意保持不变）

- `handleEvent` 与 A1 的 400 / 429 / 503 语义一字未动（`event-status` 6/0、`rate-limit-response` 8/0）。
- 首屏 `pageview` 仍同步发送，不受聚合窗口影响；埋点去重、429 不丢 pending、503 退避收敛全部保留。
- `?probe=` / `?reconcile=` 仍强制回源（对账闸门依赖实时值）。
- 健康检查的降级态仍用 200 + `status:"degraded"` 表达，且永不进缓存。

## 3. 消费方兼容性（已审计，无需改动）

- 站内**没有**任何代码消费 `/api/stats/pages|events` 或 `/api/chats`（已 grep 全站 + 小程序，0 命中）。
- 现存 stats 消费方均有守卫：`dashboard/traffic-sources.js:136`（`!response.ok || data.available === false` + 数组兜底）、`management/index.html:207`（`d.daily || []`）。
- 对账工作流已断言 HTTP 200（`verify-stats-aggregation.yml`）/ 非 2xx 即失败（`d1-stats-rollup.yml`）。
- 新增回归用例 `tests/stats-consumer-guards.test.js`（5 用例）把上述结论固化：**未来谁新增裸读 `data.pages.length` 的代码，CI 直接红**。

## 4. 运维注意

- 仓库外的 `curl`/`jq` 脚本若直接 `.pages | length`，503 时会拿到 `null`：请加 `curl --fail` 或先判 HTTP 码。
- 边缘缓存被逐出时，health 仍有 KV 闸门兜底；stats 的 `?_=` 归一化收益依赖边缘缓存，边缘缓存完全不可用时收益为 0（不会更差）。
- 部署后 24h 观察：`X-Stats-Cache` 的 `HIT/MEMO/COALESCED/SNAPSHOT` 分布、503 次数与 `Retry-After` 遵守情况、`/api/event` 单批平均事件数（应 > 1）。

## 5. 已知边界（未在本包解决）

- **010 迁移仍 UNVERIFIED**（本包不依赖它）。
- `X-D1-Budget-Used` 仍是静态估值，与 Cloudflare 账单存在量级差（后续单）。
- `/api/stats/pages` 的 `unixepoch('now', ?)` 仍是全表索引扫（后续单）。
- `summary` / `daily` / `stats` 未统一为 503（保留 200 + `degraded` 契约），待前端降级渲染确认后再议。
