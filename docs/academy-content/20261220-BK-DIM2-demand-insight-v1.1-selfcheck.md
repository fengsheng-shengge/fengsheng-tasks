# BK-DIM2 需求洞察 v1.1 交付自检表

- 日期：2026-12-21 · 工单 #541 M2 · 内容：小迪子 / 端侧与出品：小扣子 / 验收：小酒窝儿、生哥
- 基线：`docs` 分支 `docs/academy-demand-insight-v1` HEAD `54d7d21`（2026-12-20 10:19:28 +0800）
- 冻结数据：`data/academy-v1.4.2.json`（只读）
- 校验闸：`node scripts/verify_bk_dim2_content.mjs`

## 1. 交付清单

| # | 文件 | 说明 |
| --- | --- | --- |
| 1 | `docs/academy-content/20261220-BK-DIM2-demand-insight-v1.1.md` | 可上线内容包（3 目标 / 3 节 micro / 示范对话 / 主场景 + 2 变式 / 10 题 / 3 红线 / 评分表 / Kirkpatrick / 来源） |
| 2 | `docs/academy-content/20261220-BK-DIM2-demand-insight-v1.1.json` | 结构化版本，与 `20261220-BK-DIM2-demand-insight-v1.1.content.json` 逐字节相同（`cmp` 通过），字段名沿用校验闸口径 |
| 3 | `docs/academy-content/20261220-BK-DIM2-demand-insight-v1.1-selfcheck.md` | 本文件 |

不改 `data/`、不改前端、不新增课号；`courses.length` 保持 126。

## 2. 可复现命令与结果

```bash
# 1) 数据只读
git diff --stat data/            # 空输出

# 2) 题型 / ID / 分值 / 禁词校验闸
node scripts/verify_bk_dim2_content.mjs
# → BK-DIM2 content JSON checks: PASS (10 items, 3 gates, 3 objectives)

# 3) 两份 JSON 同值
cmp docs/academy-content/20261220-BK-DIM2-demand-insight-v1.1.json \
    docs/academy-content/20261220-BK-DIM2-demand-insight-v1.1.content.json
# → 无输出（一致）
```

## 3. 目标 ↔ 能力项 ↔ 教学 ↔ 考核（按 ID）

| 目标 | 能力项 | 课号 | 教学 | 练习 | 考核（题库 ID） | 题数 |
| --- | --- | --- | --- | --- | --- | ---: |
| G1 | BK-S1-1 | BK-01 | micro 1 四格·资格 | 主场景 Q1 + 计算练习 | ITEM-01、ITEM-06、ITEM-09 | 3 |
| G2 | BK-S1-2 | BK-02 | micro 1 预算/时间；micro 2 三层；micro 3 四步追问 | 主场景 Q1/Q2；变式 A/B | ITEM-02、ITEM-04、ITEM-05、ITEM-08 | 4 |
| G3 | BK-S1-3 | BK-02 | micro 2 决策链；micro 3 复述 | 主场景 Q3/Q4 | ITEM-03、ITEM-07、ITEM-10 | 3 |
| L1 | BK-S1-L1 | BK-01 | micro 3 红线 | 红线确认 | L-GATE-01 | 1 |
| L2 | BK-S1-L2 | BK-02 | micro 3 红线 | 红线确认 | L-GATE-02 | 1 |
| L3 | BK-S1-L3 | BK-02 | micro 3 红线 | 红线确认 | L-GATE-03 | 1 |

合计 10 题（3+4+3）+ 3 道素养门；每条目标都有教学、练习、考核三列。

## 4. 题目映射表（题目 → 目标 → 能力项/素养 ID）

| 题号 | 题型 | objectiveId | competencyId / literacyId | 计入 100 分 | 来源 |
| --- | --- | --- | --- | --- | --- |
| ITEM-01 | 计算题 | G1 | BK-S1-1 | 是（10 分/题） | v1.4.2 BK-S1-1；《房地产经纪管理办法》第4、25条 |
| ITEM-02 | 案例诊断题 | G2 | BK-S1-2 | 是（10 分/题） | v1.4.2 BK-S1-2 原考核；本课 §3.2 |
| ITEM-03 | 情景题 | G3 | BK-S1-3 | 是（10 分/题） | v1.4.2 BK-S1-3 |
| ITEM-04 | 判断题 | G2 | BK-S1-2 | 是（10 分/题） | v1.4.2 BK-S1-2 |
| ITEM-05 | 情景题 | G2 | BK-S1-2 | 是（10 分/题） | v1.4.2 BK-S1-2；本课 §3.4 |
| ITEM-06 | 情景题 | G1 | BK-S1-1 | 是（10 分/题） | v1.4.2 BK-S1-1 / BK-S1-2 |
| ITEM-07 | 情景题 | G3 | BK-S1-3 | 是（10 分/题） | v1.4.2 BK-S1-3 |
| ITEM-08 | 案例诊断题 | G2 | BK-S1-2 | 是（10 分/题） | v1.4.2 BK-S1-2；学区以属地最新政策为准 |
| ITEM-09 | 判断题 | G1 | BK-S1-1 | 是（10 分/题） | v1.4.2 BK-S1-1 |
| ITEM-10 | 情景题 | G3 | BK-S1-3 | 是（10 分/题） | v1.4.2 BK-S1-3 |
| L-GATE-01 | 情景题 | —（素养门） | BK-S1-L1 | 否（错即不过） | BK-S1-L1；房地产经纪管理办法第4/25条 |
| L-GATE-02 | 情景题 | —（素养门） | BK-S1-L2 | 否（错即不过） | BK-S1-L2 |
| L-GATE-03 | 判断题 | —（素养门） | BK-S1-L3 | 否（错即不过） | BK-S1-L3 |

题型分布：计算题 1 / 案例诊断题 2 / 情景题 5 / 判断题 2，共 10 题；「填空」0 题；全部题型落在 v1.4.2 `assessmentTypes`。
三道红线的题干场景互不相同，未用同一场景覆盖两条红线。

## 5. 三处口径收口（工单内暂无回复，按 M2 默认执行）

### 5.1 时长字段：以顶层 `minutes: 8` 为准

- 结构化版本 3 节均为 `minutes: 8`，合计 24；包级 `duration: {lessons:24, quiz:10, total:34}`。
- 校验闸 `verify_bk_dim2_content.mjs` 校验的是 `microLessons[].minutes === 8`，按 `duration.minutes` 读会取空。
- **已收口**：本节以结构化顶层 `minutes: 8` 为准；工单字面的 `duration.minutes` 作废，不再新增 `duration` 下未定义字段。

### 5.2 对齐矩阵：ITEM-10 只归 G3

- 原文 §3 将 ITEM-10 同时列在 G2 与 G3 行，矩阵合计会算成 11。
- 已从 G2 行删掉 ITEM-10；结构化的 `objectiveId` 为 `G3`、`competencyId` 为 `BK-S1-3`，题量仍为 10（G1 3 + G2 4 + G3 3）。
- 无内容改动，只修矩阵归属，评分与题量不受影响。

### 5.3 反馈粒度：沿用单个 `feedback`

- 每题一个 `feedback` 字符串，内含各选项对错理由（例：ITEM-01「A/C 未核资格即推进；D 伪造材料涉刑。B 同时说了差 4 个月、不承诺、官方口径」）。
- **待补**：若 v1.5 schema 要求 options 级 `optionFeedback`，按 schema 定义补齐，本单不擅自扩字段。

## 6. 评分复算与三层门槛

| 维度 | 2 档 | 1 档 | 0 档 | 追溯 |
| --- | ---: | ---: | ---: | --- |
| 资格核验 | 20 | 12 | 0 | G1 |
| 预算硬顶 | 20 | 12 | 0 | G2 |
| 时间线 | 15 | 9 | 0 | G2 |
| 决策链 | 25 | 15 | 0 | G3 |
| 复述确认 | 20 | 12 | 0 | G3 |
| 合计 | 100 | 60 | 0 | G1–G3 |

- 复算：`round(20×0.6)=12`、`round(15×0.6)=9`、`round(25×0.6)=15`；列合计 100 / 60 / 0，与表内一致。
- 否决：资格 / 预算 / 时间线 / 决策链任一 0 档 → 不通过；复述确认 0 档 → 不通过（必答）；其余总分 ≥80 为建议线。
- 三层门槛：知识（10 题 × 10 分，≥80）+ 行为（场景评分 ≥80 且无 0 档否决）+ 素养（3 题全对）；任一层不过即总评不过。

## 7. 数据与文风自检

| 项 | 结果 |
| --- | --- |
| `git diff --stat data/` | 空 |
| `courses.length` | 126，未新增/删除课号 |
| `packId` / `courseIds` | `PK-BK-DIM2` / `[BK-01, BK-02]`，未写入 `courses[]` |
| ID 存在性 | BK-S1-1/2/3、BK-S1-L1/L2/L3 均在 v1.4.2 |
| 红线计数 | BK-01 `literacyCount: 1`、BK-02 `literacyCount: 2`，合计 3 |
| 手册 §4 禁词 | md 与 JSON 均 0 命中 |
| 示范对话 | 421 字（400–600） |
| 消费者验证 | Kirkpatrick L1–L4 + 4 道消费者问句 + 样本 ≥30，标注「是方案，未执行」 |
| 来源 | 每题带来源，文末来源表带访问日期与「以当地最新为准」标注 |

## 8. 待确认与未解

1. ~~工单 `duration.minutes` 与顶层 `minutes` 的措辞对齐~~ 已收口：以顶层 `minutes: 8` 为准（见 §5.1）。
2. 是否需要在 v1.5 schema 增加 options 级 `optionFeedback`（见 §5.3）。
3. v1.4.3 冻结基线未逐字段复核，本单只依赖 BK-S1-1/2/3 与 L1–L3 的 ID 与文本。
4. 地方政策（社保年限、限购、学区/学位）不写死城市数值，以属地最新口径为准。
5. 消费者验证 n≥30 的前后测尚未执行，文中是方案，不是已验证结论。


## 9. 设计关远工补录（2026-12-21）

- 10/10 题有 `anchors.{zero,one,two}`（md §12.1）
- 10/10 题有 `sourceUrl`（md §12.3）
- 5/5 打分维度有 `anchors.{zero,one,two}`（md §12.2）
- 待泛化闸（小扣子 W1 第 5 处）回归：PK-BK-DIM2 → []；PK-BK-03 → []；PK-BK-04 → []
