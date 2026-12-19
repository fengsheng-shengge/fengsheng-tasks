# fix(academy): 画像与学习记录练习次数统一 journal+legacy 合并口径

## 背景

D6 之后，新练习只写 `fs_practice_journal_v1`（每轮 `attempts` 累加），不再写 `fs_practice_done` / `fs_practice_records`。但两个消费方仍按旧键计数：

- 画像等级面板：练习 `attempts=1` 的用户看到「练习完成 **0** 次 / 覆盖 1 个不同场景」；
- 学院首屏「我的学习记录」栏：整行「本域已练 N 个场景」直接消失。

数据存在、展示为零，属于口径断层，不是数据丢失。

## 改动（5 files，+197 / −46）

| 文件 | 改动 |
| --- | --- |
| `academy/practice/practice-progress.mjs` | 新增 `practiceAttemptTotal(journalRaw, legacyDone, legacyAttempts, domain)`：journal `attempts` 求和 + 旧 `fs_practice_records` 逐次明细 + 无明细的旧完成标记兜底 1 次，按域隔离 |
| `academy/profile/index.html` | `loadAllData` 的 `practiceAttemptCount` 改走 `practiceAttemptTotal`；模块未就绪时保留旧的逐场景计数兜底 |
| `academy/index.html` | 首屏 `my-record-bar` 抽出 `renderBar()`，异步补一次 journal 合并口径并重绘，legacy 与 journal 取较大值 |
| `scripts/test_practice_loop.mjs` | 回归 7 组用例：journal-only / 明细相加 / 同场景并存 / 标记兜底 / 不重复补 1 / 分域隔离 / 坏数据回退，另加页面接线断言 |
| `scripts/test_profile_learning_records.mjs` | 回归 jsdom 用例：journal-only 时 `practiceAttemptCount=2`，`practiceCount` 仍为完成口径的 0 |

计数口径的三条边界：

1. 只统计当前域，DECOR 的旧键不串到 TRANSACTION；
2. 同一场景既有 journal 次数又有旧明细时两者都计（两段写入时间不重叠，相加不重复）；
3. 只有旧完成标记、没有逐次明细时才补 1 次，不凭空造重玩次数。

## 不含

- **P1-2 首屏「13 → 15 个领域岗位组合」**：已有独立包在队列（`academy.patch`，base `cb7ae8c`，复验 PASS），两处改同一段会互相覆盖，本包不含。
- **P1-3 D1 额度打穿**：基础设施/运维问题，不进代码 PR。

## 验证

base `cb7ae8c`，`git apply` rc=0，`patch-id` 与产品定版一致（`dba0a32026d9b3049acce62db407c3a2fede17bd`）。

| 检查 | 结果 |
| --- | --- |
| deploy.yml 同批 24 个测试文件 | 205/205 pass（基线 203，本包 +2） |
| P1-1 相关 7 个测试 | 60/60 pass |
| arch-validation | 72/72 pass |
| tracker-dedup | 5/5 pass |
| `gen_academy_counts.mjs --check` | 一致 |
| `inline_truth_loader.js --check` | 13 最新 / 0 漂移 / 0 缺失 |
| 真实 Chrome（journal-only，attempts=1） | 画像「练习完成 **1** 次 / 覆盖 1 个不同场景」；首屏「本域已练 **1** 个场景」；同数据在 `cb7ae8c` 上复现「0 次」与整行消失 |

交叉叠加（base `cb7ae8c`，顺序 round5 → 103 → 107 → 本包）：round5 rc=0、103 rc=0、107 rc=1（`academy/exam/index.html:1675`，`--3way` rc=0）、本包 rc=0。本包与 round5 / 103 / 107 **无文件重叠、无冲突**。

## 风险与回滚

- 纯前端读取口径变更，不动数据结构、不写新键、不改 Worker/API。
- 相加口径依赖「旧键与 journal 写入时间段不重叠」这一既有事实；若未来 D6 回写旧键，需重新评估是否去重。
- 回滚：`git revert` 单个提交即可，无数据迁移。
