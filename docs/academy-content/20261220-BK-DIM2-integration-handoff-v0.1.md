# BK · DIM-2 内容 → 端侧接入交接单 v0.1

日期：2026-12-20 · 小迪子 → 小扣子 · 待小酒窝儿验收

## 输入

- 内容 JSON：`docs/academy-content/20261220-BK-DIM2-demand-insight-v1.1.json`
- 内容原文：`docs/academy-content/20261220-BK-DIM2-demand-insight-v1.1.md`
- 校验：`node scripts/verify_bk_dim2_content.mjs` → PASS
- 冻结数据：`data/academy-v1.4.2.json`（只读，不改）

## 字段怎么用

| JSON 字段 | 端侧用途 | 不能怎样 |
| --- | --- | --- |
| `packId / packName / courseIds` | 学习包抬头：PK-BK-DIM2；课程仍指 BK-01 / BK-02，不写入 `courses[]` | 不得新建 127 号课 |
| `objectives` (3) | 学习目标区 / 结果页 | 不得拆成 5 条目标 |
| `microLessons` (3) + `duration` | 学：每节 8 分钟、总 24；quiz 10；total 34 | 不得改题量或时长数字 |
| `demoDialogue` | 示范对话，显示角色+标签（时间/资格/预算/决策/复述） | 不得把示范当题干 |
| `scenarios` | 练：主场景 + 2 变式 | 不得删掉隐藏信息 |
| `items` (10) | 考：题目、选项、答案、逐项反馈、来源 | 不得缺 competencyId 或题型 |
| `literacyGate` (3) | 红线准入门：L-GATE-01/02/03 → BK-S1-L1/L2/L3 | 不得计入 100 分、不得宽松通过 |
| `scoring.tiers` | 评分表：20/12/0… | 不得改 60% 四舍五入规则或 0 档门槛 |
| `consumerVerification` | 评：消费者 4 问 + Kirkpatrick L1–L4 | 不得承诺「提升 X%」 |

## 屏上必显的 4 句硬话

- 「已收录 3 条做法」 / 「条数不等于重要度」
- 「复述确认 0 档 → 不通过；任一业务维度 0 档 → 不通过」
- 「素养 3 题全对才通过（不计入 100 分）」
- 「未测维度不补 0」

## 最小接入顺序（只做 P0 这一段）

1. 维度入口：`/academy/dimensions/?domain=TRANSACTION&position=BK` 的 DIM-2 卡片可点击。
2. 学：进入 `microLessons` 3 节（3×8 分钟）→ 完成标记。
3. 练：`scenarios.main` 4 轮 → 反馈。
4. 考：`items` 10 题 + `literacyGate` 3 题 → 按 `scoring` 判。
5. 评：成绩回写 DIM-2 画像；给「下一步」。

## 不要做

- 不改 `data/academy-v1.4.2.json` 的 stats / dimensionProfile / counts。
- 不把旧 DIM 权重/旧三张推荐卡口径带回来给 AFTER、SPECIAL。
- 不把未测维度按 0 分显示。
- 不在前端硬编码维度名（读 dimensionSets / dimensionProfile.active）。

## 验收

用《BK-DIM2 P0 验收单》`docs/academy-content/20261220-BK-DIM2-P0-acceptance-v0.1.md` 逐条勾。
