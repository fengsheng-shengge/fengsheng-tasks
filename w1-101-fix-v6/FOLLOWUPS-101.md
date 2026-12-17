READY_FOR_REVIEW

# LS11-101 后续单草稿（不随 PR 提交，交小鱼儿开单）

对应 v6 交付报告第 5 节「已知残留」。三条均不阻塞 v6 合并，按 P1 / P2 排序建议如下。

---

## 单 1（P1）health 正常态 120s 缓存导致新故障最长滞后 2 分钟

**标题**：`[ops] /api/health 正常态缓存 120s，新故障最长 2 分钟才暴露`

**正文**
- 现状：v6 已让降级态（`degraded` / `db=error|circuit_open|not_configured` / `db_connected=false`）走 `BYPASS` 不缓存，但**正常态仍缓存 120s**（isolate memo + Cloudflare 共享缓存）。
- 问题：缓存命中旧 `ok` 期间若发生新故障，外部监控最多 2 分钟看不到；对「每分钟轮询」的监控来说等于 2 个周期静默。
- 可选方案（需评估读放大代价后拍板）：
  - A. 正常态 TTL 降到 30s，读放大 4 倍（当前 health 每次约 3~4 行，仍远低于统计接口）。
  - B. 缓存体带 `issued_at`，命中缓存但 `age > 30s` 时后台 `waitUntil` 异步刷新一次，返回旧值同时刷新（stale-while-revalidate）。
  - C. 维持 120s，把监控轮询周期改为 30s 并接受滞后（零改动，但缺陷保留）。
- 约束：不得绕过预算闸门；不得让 health 重新变成「每次真扫 events」的高频读路径。

**验收**
1. 构造「首次健康 → 断 DB → 10s 后再次请求」场景，第二次响应在 30s 内即出现 `degraded`（方案 A/B 达标线）。
2. `X-Stats-Cache` 取值可区分 `MISS/MEMO/HIT/STALE/BYPASS`，且降级态仍为 `BYPASS`。
3. 读放大实测：正常态连续 10 次请求的 D1 行读取总量不超过方案设定上限（A：3 次真读；B：1 次真读 + 1 次后台刷新）。
4. 新增测试覆盖「命中旧 ok 后故障 → 刷新为 degraded」，`node --test` 通过，arch 72/72 不放宽。

---

## 单 2（P2）_d1CaughtError 是 isolate 级共享标记，并发下判定不严格

**标题**：`[ops] health 降级标记 `_d1CaughtError` 为 isolate 级共享，并发请求下判定不严格`

**正文**
- 现状：v6 用模块级 `_d1CaughtError` 记录「被 `safeD1First`/`safeD1Query` 吞掉的异常」，health 进入时清零、探针后读取。
- 问题：同一 isolate 并发处理多个请求时，A 请求的异常可能被 B 请求读到（误报降级），也可能被 B 进入时清掉（漏报降级）；单请求串行场景判定准确。
- 影响面：仅 `/api/health` 的展示与缓存绕过，不影响业务写入；误报会把健康态显示成 degraded，漏报会延续当前缺陷。
- 方案候选：
  - A. 把标记改为请求作用域（health handler 内局部变量 + 传入 `safeD1First` 的 tracker 对象），彻底消除串扰。
  - B. 标记带 `requestId` 或时间戳（如 5s 窗口内才算），降低串扰概率，改动小但不彻底。
- 约束：不改变 `safeD1First` 对其它调用方的兜底语义；不改熔断阈值。

**验收**
1. 并发 20 个 health 请求 + 1 个故意失败请求交错执行，健康请求不得出现 `degraded`（方案 A 必达）。
2. 单个失败请求必定返回 `degraded / db=error`，且不进缓存。
3. `safeD1First` 的其它 12 处调用方行为不变（可用现有统计接口快照比对）。
4. 新增并发回归测试并通过，`node --check` + arch 72/72 不放宽。

---

## 单 3（P2）无 webhook 时探测前短路，观测能力归零

**标题**：`[ops] 告警脚本无 webhook 时探测前短路：不推送也不采样，workflow 全绿`

**正文**
- 现状：v6 口径要求「无 secret 时 stdout 只一行 `SKIP: no webhook` + exit 0」，实现方式是在探测前直接返回。
- 问题：未配 secret 期间，脚本既不推送也**不采样**，workflow 全绿，既无告警也无「本该告警」的证据；排查时无法回到当时的现场。
- 期望：保留「单行 + exit 0」的对外契约，同时留下可追溯的采样痕迹。
- 方案候选：
  - A. 仍做探测，只把结果写进 `GITHUB_STEP_SUMMARY`（不占 stdout、不进 artifact），stdout 保持一行。
  - B. 上传一份 `probe-summary.json` artifact（保留 7 天），stdout 仍一行。
  - C. 用 `::warning::` 注解携带计数（不改 stdout，GitHub UI 可见）。
- 约束：不得把「未配 secret」变成红灯；不得让 stdout 多出第二行（当前测试口径）。

**验收**
1. 无 secret 运行后 stdout 仍**恰好一行** `SKIP: no webhook`，`$?` = 0。
2. workflow 保持绿色，且能在 step summary / artifact / annotation 之一看到本轮 busy/429/network/ok 计数。
3. 有 secret 时行为不变（ALERT → exit 2 且真推、NO_ALERT → exit 0 且不推）。
4. 演练 `--mock alert|flaky|mixed429` 在上述两种 secret 状态下均可跑通。
