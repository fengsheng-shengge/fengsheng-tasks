# 学习包内容泛化闸（pack-config-validator）

学习包上线前的唯一内容闸。按包配置 + 字典驱动，不写死单包硬指标，任何包通用。

- 实现：[academy/pack-config-validator.mjs](file:///workspace/fengsheng-tasks-x9iqgv4t/academy/pack-config-validator.mjs)
- 接口：`validatePack({ pack, practice?, dataset }) → string[]`（空数组 = 通过）
- 本地运行：`node scripts/test_pack_config_validator.mjs`（自测脚本；CI 尚未接线，见 PR #589 接线建议）
- 字典数据源：`data/academy-v1.4.3.json`

## 规则清单

| 编号 | 判据 |
|------|------|
| R1 | 身份四码齐备（`packId` / `packName` / 维度 / 岗位 / 领域） |
| R2 | 白名单存在性：`courseIds` / `competencyIds` / `literacyIds` 越界或缺即错 |
| R2（#541） | **逐字判据**：`literacyIds` 必须逐字等于字典挂载集合（见下节） |
| R3 | 课程挂载一致：声明素养 = 该课名下挂载全量（R2 已判过时不重复报） |
| R4 | 目标对齐：每条能力恰 1 目标、字段齐 |
| R5 | 课时自洽：micro 每节 8 分钟、合计 = `duration.lessons`、`total = lessons + quiz` |
| R6 | 题量题型：字段齐、题型 ∈ 字典 `assessmentTypes`、id 唯一、答案值域 |
| R7 | 题锚点：每题 `competencyId` 非空且在白名单、每目标至少 1 题 |
| R8 | 素养门：道数 = `literacyIds` 数、不越界、题型/反馈/来源齐 |
| R9 | 计分三档：`full` 合计 100、`mid = round(full × 0.6)`、`goal` 引用目标、`passSuggested = 80` |
| R10 | 禁词 |
| R11（#541 R5） | 来源外部可核：非 http(s)、站内/内部标识、同题多源/零源、流程题缺属地/访问日期。**默认硬闸；五个在产包豁免，存量债见 #672** |

## R2 逐字判据（规则来源：生哥 2026-12-22 于 #541 评论）

> 包的 `literacyIds` 必须**逐字等于** `stages[].literacy[].courseId === 本包某 courseId` 的集合，**不以红线 id 前缀（S0/S2/S3…）为准**；不一致就直接拒绝，不区分谁先改。

- 集合从字典该岗位的 `stages[].literacy[]` 逐条收集：只要 `courseId` 逐字命中本包 `courseIds`，该条 `id` 即属于本包。
- 比较只做原样字符串相等：不折叠大小写、不去首尾空格、不按 `S0/S2/S3/S6` 前缀推断归属。
- 前缀放行是典型错法：BK-03 名下素养来自 **S2 与 S3 两段**（`BK-S2-L2` + `BK-S3-L1`），按「S2 阶段」找会漏 `BK-S3-L1`；BK-03 包多写 `BK-S6-L1` 也不能因为「看起来像 S6 阶段素养」而放行——它在字典里挂在 BK-08。
- 不一致即 fail，错误信息逐条列出「多出的 id / 缺少的 id / 各自来源课程」。

拒绝样例（BK-03 包多写一条 `BK-S6-L1`）：

```
R2 逐字判据(#541) literacyIds 与字典挂载不等 — 多出: "BK-S6-L1"（包内声明；字典挂在 BK-08） ; 缺少: 无
```

拒绝样例（BK-03 包漏写 `BK-S3-L1`）：

```
R2 逐字判据(#541) literacyIds 与字典挂载不等 — 多出: 无 ; 缺少: "BK-S3-L1"（字典挂在 BK-03）
```

## R11 来源可核（规则来源：#541 评论 7940126304 · 生哥 2026-12-22）

> `source` 必须是外部可核文件；禁止把能力项/素养 ID 当来源（ID 归 `competencyId` 字段）；一题一源；流程类内容必须标属地与访问日期。

- 接口：`auditPackSources(pack) → string[]`；结构化版本 `auditPackSourceFindings(pack)`。
- 本地体检：`node academy/pack-config-validator.mjs --r5 <pack.content.json ...>`（有命中 exit 1）。
- 命中码：`INTERNAL_ID` / `INTERNAL_REF` / `NON_HTTP` / `SITE_URL` / `MULTI_SOURCE` / `ZERO_SOURCE` / `MISSING_REGION` / `MISSING_DATE`。
- 落地口径（生哥 2026-12-24 拍板）：R11 已接入 `validatePack`，默认对全部包硬闸；仅 `R11_EXEMPT_PACKS` 内五个在产包（DIM-2 / BK-03 / BK-04 / BK-07 / BK-09）豁免。豁免包命中仍由 `auditPackSources` / `onR11Findings` 回调输出，但不并入 `errs`。
- 存量债：五包共 93 处，见 #672；各包下一轮复审时随包清，清完从 `R11_EXEMPT_PACKS` 移除。
- 三包（BK-08 / BK-10 / BK-11）不在豁免名单，命中 35 / 21 / 17 条会直接 fail；逐题待补源清单见 `docs/academy-audit/20261224-R5-source-backfill-checklist.md`。

## 五包重跑（验收用）

`node scripts/r2_gate_rerun.mjs`：闸门与字典都取 `origin/main`，五包按 PR 号 + 当次 PR head SHA 取内容，
输出 JSON + MD 到 `/home/trae/r2-gate/`（仓库工作树外），含双时区时间戳、gate commit、dict commit、pack SHA。

闸门源码里找不到 R2 判据时直接非零退出（exit 3），提示「R2 未入 main，不得出验收输出」——
旧闸（无 R2）的结果不得当验收证据。合并门槛＝新闸下五包各自 `[]`，且重跑时间戳晚于 R2 合入 main 的时间。
