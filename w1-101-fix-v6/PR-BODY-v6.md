READY_FOR_REVIEW

# fix(events): 埋点 503 读放大、health 降级误报与告警退出码口径（LS11-101 剩余项）

> base：`cb7ae8ceddfbfe8c9d3ecc80871eaec3d8ba13ac`（重定基自 `c90c324`）；补丁 `w1-101-fix-v6-cb7ae8c.patch`，55873 B，sha256 `884e5ad9a5bfb4d69de8aade643d895c7a85c004c57c8232afd28513a41c7fd1`，8 文件 +944 −24，干净树上 `git apply --check` exit 0。

## 背景

2026-12-17 生产取证：15 个公开页中 12 页命中 `/api/event` 503，响应体回显 `D1_ERROR: ... exceeded D1's free tier daily row read limit`，响应头 `retry-after: 30`；tracker 进入 30s 退避，3 次 pageview 只留 1 条。

- `migrations/010`（`idx_events_dedupe`）据执行会话回报于 2026-12-17 01:42Z 在生产 D1 执行（`d1-migrate.yml` run 49952753663，`migration_file=010_add_events_dedupe_unique_index.sql`），**本 PR 未独立复核**；因此本 PR 的任何判定都不依赖迁移状态。
- 复现补充：写前后无 `SELECT` 放大，放大来自客户端重试；`429` 被 tracker 当成通用失败重试且忽略 `Retry-After`；`/api/health` 在 D1 报错但熔断未打开时返回 `status:ok / db:connected` 并缓存 120s。

## 改动摘要

1. **503 不泄露内部错误串**：DB 写入失败与兜底分支返回 `{"ok":false,"code":"UPSTREAM_BUSY"}` + `503` + `Retry-After: 30`；`D1_ERROR`/SQL/表名只进日志。测试断言「不含 `D1_ERROR`、不含 SQL 关键字、不含表名库名」且 `code` 命中。
2. **非法 JSON / 缺字段 → 400**：客户端错误不再判成 503，也不带 `Retry-After`。
3. **429 尊重 `Retry-After`**：`tracker.js` 对 429 按响应头等待、只等不重试、不丢积压；503 仍走 30s 退避。告警侧 429 单独计数，不触发 503 告警。
4. **503 率告警（无状态单次判定）**：`scripts/alert_event_503.mjs` + `.github/workflows/ops-503-alert.yml`（cron 每 30 分钟 + `workflow_dispatch`，支持 `mock=ok|alert|flaky|mixed429`）。判据：同页相邻两轮 busy，或 busy 占比 ≥50% 且覆盖 ≥2 页。
5. **告警退出码口径**：无 secret → stdout 仅一行 `SKIP: no webhook`、exit 0（workflow 不红）；有 secret 且 ALERT 推送成功 → exit 2；NO_ALERT → exit 0；1 仅表示脚本异常/推送失败。workflow 把 0 与 2 视为成功。
6. **`/api/health` 不再撒谎**：`safeD1First` 吞掉的异常记入 `_d1CaughtError`，health 一旦捕获即返回 `status:degraded / db:error / db_connected:false / error:"d1_query_failed"`，并因 `bypassWhen` 命中而 `BYPASS` 缓存；正常态仍保留 120s 缓存。

## Secret 配置（合并后必做）

| 项 | 值 |
| :--- | :--- |
| 名称 | `FEISHU_ALERT_WEBHOOK` |
| 格式 | 飞书群自定义机器人 webhook 完整 URL：`https://open.feishu.cn/open-apis/bot/v2/hook/<token>` |
| 位置 | repo Settings → Secrets and variables → Actions → Repository secrets |
| 缺失时 | `SKIP: no webhook` + exit 0（不推送、不采样、无红灯，也不代表「服务正常」） |

## 合并前置

- 新增 workflow 文件需要 **`workflow` scope** 的 PAT，当前 PAT 缺该 scope，请由有权限的人合并。
- 合并后配置 `FEISHU_ALERT_WEBHOOK`；**未配置前不得对外称「告警已可用」**。
- `010 已执行` 属未复核声明；合并后需在有凭据环境执行 `node scripts/verify_migration_010.mjs` 并回填 PASS/FAIL。
- 合并后先 `workflow_dispatch(mock=alert)` 真推一次（确认飞书群收到、正文含标题），再观察一次真实 cron 结果。

## 已知残留（不在本 PR 修）

1. health 正常态仍缓存 120s：命中旧 `ok` 期间发生的新故障最长滞后 2 分钟暴露。
2. `_d1CaughtError` 为 isolate 级共享标记：并发下可能误报/漏报降级。
3. 无 webhook 时脚本在探测前短路：不推送也不采样，workflow 全绿，比「只不推送」更隐蔽。

## 测试

Node v20.19.0：`tests/event-status.test.mjs` 6/0、`tests/tracker-dedup.test.js` 6/0、`tests/health-degraded-cache.test.mjs` 3/0、`tests/arch-validation.test.js` 72/0（未放宽）。`node --check` 全部通过（`_worker.js` 为 ESM，复制为 `.mjs` 校验）。

## 边界

- 不改 `data/`、`domains/`、`migrations/` 内容；不改既有告警脚本。
- 不擅自 deploy；发布走 Cloudflare Pages + GitHub Actions。
