# P1 学习双轨内容缺口清单（岗位任务课 / 外部推荐课）

- 日期：2026-12-29
- 范围：学习成长中心「学」环节的三条轨——通用核心课、岗位任务课、外部推荐课
- 基线：`/api/entries` 6,427 条 / 36 域，字典 v1.4.3（`data/academy-v1.4.3.json`）
- 本文件只记缺口与供给口径，不含任何编造的课程正文、题目或推荐文案

## 一、本次已接通的部分（有真实内容支撑）

| 轨 | 页面 | 数据来源（既有契约） | 状态 |
| --- | --- | --- | --- |
| 通用核心课 | `/academy/core-courses/` | `academy/core-courses/learn/index.html` 的 `COURSES` | 原本已上线，未改结构 |
| 岗位任务课 | `/academy/role-courses/`（本次新增） | 字典 `positions[].stages[].competencies[].courseId` + `academy/pack-registry.mjs` | 课程列表 / 空态 / 进度接通 |
| 外部推荐课 | `/academy/ext-courses/`（本次填实） | 原课程页「站外精选」卡片的逐条迁移 | 条目列表接通 |

口径说明：

1. **一门岗位任务课是否可学，只看有没有登记学习包**（`CONTENT_PACKS`）。没登记的课照常列出，入口关闭并标「课件待补」，不拿通用核心课冒充岗位专属课。
2. **进度只统计本站内容**：micro 小节完成数取自 `fs_pack_micro_<packId>`，考核成绩取自台账 `fs_academy_ledger_v1` 中 `mode=<packId>` 的记录；外部推荐资源**不记学时、不计入画像**。
3. **家装不走本页的新课表**：家装已有 entry 级岗位任务课（`academy/decor-catalog.js`，九类学习身份共 49 门，课件由知识底座词条组成）并在课程专区上线，本页只做入口，不重建第二套课表。

## 二、岗位任务课缺口（字典口径 126 门）

| 领域 | 岗位数 | 字典课程 | 已有学习包 | 待补 |
| --- | ---: | ---: | ---: | ---: |
| 交易服务 | 3 | 31 | 6 | 25 |
| 资产运营 | 2 | 8 | 0 | 8 |
| 家装服务 | 9 | 55 | 0 | 55（家装另有 entry 级任务课 49 门已上线，见 §四） |
| 后市场 | 2 | 13 | 0 | 13 |
| 特殊居住 | 3 | 19 | 0 | 19 |

> 口径说明：本表按**领域唯一课号**计，五域合计 31+8+55+13+19=126，与 `academy-counts` 的 `role_courses` 一致。资产运营的两个岗位按岗位计是 7+6=13 门次，因存在跨岗位共享课，字典唯一课号只有 8 门，故记 8。

### 2.1 已有课件的课（可直接学）

`BK-01`、`BK-02`（合在 `PK-BK-DIM2`）、`BK-03`、`BK-04`、`BK-07`、`BK-09`。

### 2.2 交易·买卖经纪人待补的 6 门（最接近补齐的岗位）

| 阶段 | 课号 | 课程名（字典原名） |
| --- | --- | --- |
| S0 获客与内容 | BK-10 | 存量客户分层与激活 |
| S0 获客与内容 | BK-11 | 内容获客：选题与留资 |
| S0 获客与内容 | BK-12 | 转介绍机制设计 |
| S3 带看 | BK-05 | 带看动线与抗性识别 |
| S4 议价 | BK-06 | 议价撮合与差价红线 |
| S6 交易履约 | BK-08 | 交易履约全流程跟单 |

> `BK-08`、`BK-10`、`BK-11` 三包的内容源草稿在内容分支（`docs/academy-demand-insight-v1`）上，**main 的 `docs/academy-content/` 里没有这三包**；且 R11 来源体检未清零（见 `docs/academy-audit/20261224-R5-source-backfill-checklist.md`），**不能算课件上线**；补源并合入后才可登记学习包。

### 2.3 其余岗位缺口（按岗位，全部为课号级缺口）

| 领域 | 岗位 | 待补门数 |
| --- | --- | ---: |
| 交易 | 新房顾问 | 10 |
| 交易 | 租赁管家 | 9 |
| 资产 | 资管经理 | 7 |
| 资产 | 租赁管家（资产侧） | 6 |
| 后市场 | 维修师傅 | 7 |
| 后市场 | 家政保洁 | 6 |
| 特殊居住 | 适老顾问 | 7 |
| 特殊居住 | 旅居顾问 | 6 |
| 特殊居住 | 商业地产顾问 | 6 |
| 家装 | 室内设计师 / 项目经理 / 工长 / 质检监理 / 五个工种 | 55（见 §四，口径待并档） |

### 2.4 每门待补课需要的字段（与既有学习包契约一致，不新增结构）

内容源放 `docs/academy-content/`，产出登记到 `data/academy-pk-*.json` 并在 `academy/pack-registry.mjs` 增登记：

- 包级：`packId`、`courseIds`、`domainCode`、`positionCode`、`dimensionCode`、`dataVersion`、`duration{lessons,quiz,total}`
- 目标：`objectives[]{id,text,competencyId}`（一条目标对一个能力项，`competencyId` 必须来自字典该岗位 `stages[].competencies[].id`）
- 学：`microLessons[]{id,title,minutes,focus,keyPoints[],check}`
- 范：`demoDialogue[]{speaker,text,tag}`
- 练：`main{id,title,hiddenInfo[],rounds[]}` 与 `variants[]`
- 考：`items[]{id,prompt,options[],answer,feedback,source,competencyId,assessmentType}`，**一题一源**，`source` 只写外部可核文件（禁 `BK-S*`/`DIM-*` 等内部 ID）
- 素养门：`literacyGate[]` + `literacyIds[]`（题数必须相等）
- 软技能探针：`softProbes[]`（不计入 100 分）

机检：`node academy/pack-config-validator.mjs --r5 <pack.content.json>`（R11 命中 0）→ `node scripts/check_pack_release_gate.mjs`（errors 为空）→ 才允许登记注册表。

## 三、外部推荐课缺口

已收录 16 条站外资源（视频 / 图文 / 深度报道 / 官方媒体），按四个学习主题分组，覆盖 DIM-1、DIM-2、DIM-4、DIM-7、SOFT-1、SOFT-2、SOFT-5。

**待补的五个维度**：DIM-3 专业方案、DIM-5 交易履约、DIM-6 售后复购、SOFT-3 责任担当、SOFT-4 职业素养。

**另一个需要裁决的缺口（本次未动）**：仓库里同时存在两份站外资源清单——

1. 独立精选 16 条（原课程页卡片，已迁到 `/academy/ext-courses/`）
2. 课程章节内联的 27 处外部链接（`academy/core-courses/learn/index.html` 的 `chapters[].ext[]`，含 B 站 / 媒体 / 住建部与民法典等官方文件）

两份清单来源重叠但没有共同主键。要长期维护，建议产品裁决并档成一份数据契约（**这会新增数据结构，本次按纪律未自行创建**），建议字段：

```
id            唯一串（如 EXT-BILI-001）
title         资源标题
platform      平台/机构（B站 / 搜狐 / 住建部 …）
type          类型（视频课 / 图文专栏 / 深度报道 / 官方文件）
dimensions[]  对应能力维度（DIM-1..7 / SOFT-1..5），允许一对多
url           原始链接（https）
why           推荐理由（一句话，客服可读）
sourceCourse  出处章节（可空）
accessDate    核验日期（YYYY-MM-DD）
verifiedBy    核验人
```

## 四、需要产品裁决的两处口径（不属于本次可自行扩的范围）

1. **家装课程口径并行**：字典 v1.4.3 给家装 9 岗位 55 门课（DC-*），而线上家装任务课是 `decor-catalog.js` 的 49 门 entry 级课程。两套课号无法一一对应，需要裁决「字典课号是否是家装对外口径」，再决定是否为 DC-* 建学习包。
2. **外部资源并档**：见 §三，需裁决是否建立 `data/academy-ext-courses.json` 这类新数据契约。

## 五、供给方建议（按现有分工，非最终派单）

| 内容 | 建议供给方 | 理由 |
| --- | --- | --- |
| 岗位任务课正文与题目（`docs/academy-content/` → 学习包 JSON） | 产品（小扣子）主笔 + 内容生产配合，品控终审（小酒窝儿） | 学习包是 Web 端学习资产，历史五个包同一条生产线 |
| 外部推荐资源筛选与核验 | 产品（小扣子）筛选，推广（小眼镜）复核对外宣称 | 站外资源涉及对外推荐与版权，需守信任红线 |
| 字典课号 / 能力项 / 阶段调整 | 产品（小扣子）走 PR + review-approved | `data/` 属受控区，禁止直推 main |
| 家装口径并档裁决 | 生哥（L3） | 涉及对外口径与内容资源投入 |

## 六、本次未做（明确边界）

- 未新建任何课程正文、题目、推荐文案；未新增数据契约文件。
- 未改动 `data/entries.json`、`domains/` 分片与字典 v1.4.3。
- 未为缺课件的课程生成占位正文（页面入口关闭 + 明示待补）。
