READY_FOR_REVIEW

# LS11-101 剩余整改 · 交付报告 v6

| 项 | 值 |
| :--- | :--- |
| base | **`cb7ae8ceddfbfe8c9d3ecc80871eaec3d8ba13ac`**（`git fetch` 后 origin/main 实测值；v6 已从 `c90c324` 重定基到该提交） |
| 工作副本 | `/trae/shared/agv2_527f0b151e02f9136c2b04415d9eb825648f7353/w1-101-fix/` |
| 补丁 | `w1-101-fix-v6-cb7ae8c.patch` — **55873 bytes**，sha256 `884e5ad9a5bfb4d69de8aade643d895c7a85c004c57c8232afd28513a41c7fd1` |
| 规模 | **8 个文件**，**+944 / −24**，删除文件 0（与重定基前一致） |
| `git apply --check`（干净 `cb7ae8c` worktree） | **exit 0**，8 个文件全部「正在检查补丁 …」无冲突、无偏移 |
| 重定基说明 | 旧 base `c90c324` 上唯一冲突块：`_worker.js` 预算闸门的 `BUDGET-SKIP` 响应头（新 main 在该处新增 `sourcesUnavailable` 503 分支）；解法是把该处两行头改成 `...cachedHeaders()`，语义不变，其余 7 文件零冲突 |
| 运行时 | Node **v20.19.0**（本机实测，与测试工程师环境一致） |
| 交付口径 | 共享盘路径 + 文件清单，本轮不给 `computer://` URI |

## 0. v5 → v6 改了什么

| 编号 | 内容 |
| :--- | :--- |
| 退出码语义 | 无 secret：stdout 只一行 `SKIP: no webhook`、exit 0（在探测前短路，不打印轮次/分布/DECISION）；有 secret 且 ALERT 推送成功 → **exit 2**（v5 是 0）；NO_ALERT → exit 0 |
| A · health 撒谎 | `safeD1First`/`safeD1Query` 捕获异常时记 `_d1CaughtError`；`handleStatsHealth` 每次进入先清标记，探针结束后发现捕获过异常即返回 `status:degraded / db:error / db_connected:false / error:"d1_query_failed"`（对外不回显内部串）；`bypassWhen` 增加 `degraded:true`、`db_connected:false` 两条判据，降级态一律 `BYPASS` 不进 120s 缓存；新增 `tests/health-degraded-cache.test.mjs` 覆盖「DB 报错但熔断未打开」的 call1/call2 |
| B · workflow 退出码 | 真实探测步与演练步都改为「0 与 2 视为成功，其他非零失败」，演练步补 `env: FEISHU_ALERT_WEBHOOK` 并打印 `drill_exit_code` |
| base | 补丁与本文的 base 统一写 `c90c324` |
| 不变 | 503 体 `{"ok":false,"code":"UPSTREAM_BUSY"}`+`Retry-After: 30`、非法 JSON→400、429 单独计数且 `tracker.js` 只等不重试、010「据执行会话回报、未独立复核」、`verify_migration_010.mjs` 的 `UNVERIFIED`/退出码 3 |

文件清单（8）：`_worker.js`、`tracker.js`、`.github/workflows/ops-503-alert.yml`、`scripts/alert_event_503.mjs`、`scripts/verify_migration_010.mjs`、`tests/event-status.test.mjs`、`tests/health-degraded-cache.test.mjs`、`tests/tracker-dedup.test.js`。

## 1. A · health 不再撒谎（实测）

桩：只让 `SELECT ts, event_type, product FROM events ORDER BY ts DESC LIMIT 1` 抛 `D1_ERROR`，每次请求累计 1 次失败（熔断阈值 5，始终不打开）。

```
call1 → status=200 status=degraded db=error db_connected=false error=d1_query_failed X-Stats-Cache=BYPASS
call2 → status=200 status=degraded db=error db_connected=false                        X-Stats-Cache=BYPASS
call3（DB 恢复）→ status=ok db=connected db_connected=true                          （没有读到旧缓存）
```

响应体不含 `D1_ERROR` / `daily row read limit` / `SELECT`。测试文件 `tests/health-degraded-cache.test.mjs`：**3 通过 / 0 失败**。

## 2. 退出码三条验收（原始 stdout）

**A 无 secret**

```
$ env -u FEISHU_ALERT_WEBHOOK -u FS_ALERT_WEBHOOK node scripts/alert_event_503.mjs --mock alert --rounds 3 --interval 0
SKIP: no webhook
[stdout 字节数]=16（仅该行，无括号说明、无其他行）
$ echo $?
0
```

**B 有 secret + ALERT**

```
$ FEISHU_ALERT_WEBHOOK=http://127.0.0.1:18099/open-apis/bot/v2/hook/stub node scripts/alert_event_503.mjs --mock alert --rounds 3 --interval 0
[alert] mock=alert 3 轮 × 15 页 = 45 次探测
[alert] busy=30 429=0 network=0 ok=15；最大连续 busy=2；busy 占比=66.7%
[alert] DECISION: ALERT
[alert] 已以 bot 身份推送告警
$ echo $?
2
桩日志：CAPTURED POST /open-apis/bot/v2/hook/stub bytes=1167 hasTitle=true
```

**C 有 secret + NO_ALERT**

```
$ FEISHU_ALERT_WEBHOOK=... node scripts/alert_event_503.mjs --mock flaky --rounds 3 --interval 0
[alert] busy=15 429=0 network=0 ok=30；最大连续 busy=1；busy 占比=33.3%
[alert] DECISION: NO_ALERT
$ echo $?
0        # 桩共收到 1 次 POST（仅来自 B），flaky 本轮 0 次 POST
```

## 3. Secret 配置

| 项 | 值 |
| :--- | :--- |
| 名称 | `FEISHU_ALERT_WEBHOOK` |
| 格式 | 飞书群自定义机器人 webhook 完整 URL：`https://open.feishu.cn/open-apis/bot/v2/hook/<token>` |
| 位置 | repo Settings → Secrets and variables → Actions → Repository secrets |
| 缺失时 | `SKIP: no webhook` + exit 0（workflow 绿色，不推送，也不误报「正常」） |

## 4. 回归（Node v20.19.0）

| 测试 | 通过 / 失败 |
| :--- | :--- |
| `tests/event-status.test.mjs` | **6 / 0** |
| `tests/tracker-dedup.test.js` | **6 / 0** |
| `tests/health-degraded-cache.test.mjs` | **3 / 0** |
| `tests/arch-validation.test.js` | **72 / 0（总计 72，未放宽）** |

`node --check`：两个脚本、`tracker.js`、`_worker.js`（ESM，复制为 `.mjs` 校验）全通过。

## 5. 已知残留（随合并说明，不改本轮补丁）

1. **health 正常态仍有 120s 缓存窗口**：正常态命中旧 `ok` 缓存期间发生的新故障，最长滞后 **2 分钟**才暴露；降级态不缓存只解决「已降级」不被藏，解决不了「刚降级」被旧 ok 遮挡。
2. **`_d1CaughtError` 是 isolate 级共享标记**：并发请求下，A 请求的异常可能被 B 请求读到（误报降级），也可能被 B 在进入时清掉（漏报）；单请求内判定准确，跨并发不严格。
3. **无 webhook 时探测前短路**：脚本不推送、**也不采样**，workflow 全绿——比「只不推送」更隐蔽，等于在未配 secret 期间丧失全部观测能力（也不会留下「本该告警」的证据）。

## 6. 合并前置（D）

1. 新增 `.github/workflows/ops-503-alert.yml` 需要 **`workflow` scope** 的 PAT；当前 PAT 无该 scope，须由有权限的人合并，本地/CI 逻辑不受影响。
2. 合并后配置 `FEISHU_ALERT_WEBHOOK`（飞书群自定义机器人 webhook 完整 URL）；**未配置之前不得称「告警已可用」**——此时只有 `SKIP: no webhook`，等于没有通知通道。
3. `010 已执行` 仍是**未复核声明**（据执行会话回报）；合并后需在有凭据环境跑一次 `node scripts/verify_migration_010.mjs`，把 PASS/FAIL 结果回填到本报告。
4. 合并后先 `workflow_dispatch` 跑一次 `mock=alert` 确认真实推送落地（正文含标题、飞书群可见），再观察一次真实 cron 的运行结果（`alert_exit_code` 与是否有实际告警）。
5. 不擅自 deploy；不改 `data/`、`domains/`、`migrations/`。

## 7. 共享盘文件清单

`/trae/shared/agv2_527f0b151e02f9136c2b04415d9eb825648f7353/w1-101-fix/`（v2/v3/v4/v5 全部保留不覆盖）：本次新增 `w1-101-fix-v6.patch`、`REPORT-v6.md`、`PR-BODY-v6.md`、`FOLLOWUPS-101.md`（后续单草稿，不进 PR）。
