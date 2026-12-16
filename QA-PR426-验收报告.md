# PR #426 浏览器验收报告

- 验收对象：PR #426，head `0c47088`（`test(decor): exam/care 岗位兜底与五岗位真 DOM E2E`），base `c13c9cb`
- 代码范围：`git diff --stat c13c9cb 0c47088` 共 56 个文件、+7507/−816（任务说明的 72 files 为 GitHub 侧含重命名/删除计数口径）
- 验收方式：只读。本地静态服务 `http://127.0.0.1:8791` + 真实 Chrome 157.0.8103.38（`/opt/google/chrome/chrome`，headless=new），CDP 驱动
- 验收时间：2026-12-16
- 结论：**不通过**。P0 缺陷 4 项，且基线不可复现，按验收规则整批只能记“未验收”。

## 一句话结论

五岗位主框架、PROJ 6 阶段 / QA 4 阶段、练习落库、19 个练习入口、样板报告与响应式基本站得住；但 **PROJ 身份 Banner 被错写成“技术工人”**、**工作台“学”入口落到“课程不存在”**、**画像/结果层读不到新练习 journal**、**catalog 18 个场景 ID 与练习页 19 个入口不一一对应**，导致“测学练考评”闭环和“19 场景一一对应”均不成立。

## 环境与口径

| 项 | 值 |
|---|---|
| Node | v22.23.4（CI 固定 Node 20，本地偏高，已记录） |
| npm | 10.9.9 |
| Python | 3（`check_data_contract.py` 可跑） |
| Chrome | 157.0.8103.38 `/opt/google/chrome/chrome` |
| 静态服务 | `/tmp/qa426/server.mjs`，支持 clean URL 回退；`/api/event` 返回 204，其余 `/api/*` 未实现 |
| 数据口径 | `check_data_contract.py`：6413 条 / 37 域；`truth.entries.total=6413` |
| 基线 | 交付清单要求 `9d33a6d`，本仓库无该 commit 对象；实测 head `0c47088` / base `c13c9cb` |

控制台说明：目标页出现的 404 只有 `/api/event`、`/api/feedback-external` 两个埋点端点（静态服务未实现），**无 pageerror、无业务 JS 异常**。`frame-ancestors` meta 警告为 CSP 规范提示，非业务错误。

## 逐项验收

### 1. 五岗位入口与 PROJ 6 / QA 4 阶段 —— FAIL

| 断言 | 结果 | 证据 |
|---|---|---|
| 五入口齐全 | PASS | `/home-design/` `#tstep-role` 选项：DSGN 全案设计师 / PROJ 工长交付 / MGR 项目经理 / TRADES 技术工人 / QA 质检监理 |
| 阶段数正确 | PASS | DSGN 6、PROJ 6、MGR 4、TRADES 5、QA 4，合计 25 |
| 逐阶段点击无 404/空壳 | PASS | 25 个阶段逐一点击；阶段面板 259 条唯一链接全部 HTTP 200；学/练/测/考/评/报告均有内容 |
| PROJ 身份显示工长 | **FAIL** | `/home-design/?role=PROJ&stage=p3` 的 `#rb-name` = **“技术工人”**，应为“工长交付”。截图 `qa-evidence/home-design-PROJ.png` |
| QA 从 `tstep-role` 主入口切换 | PASS | `select#tstep-role` 切 QA 后 URL `?role=QA`、阶段 q1–q4 正常 |
| 技术工人 5 细分 | **FAIL** | TRADES t0–t4 均无 `#decor-trade-select`（`sel:false, opts:0`），无法切水电/瓦工/木工/油漆/防水 |

定位：`home-design/index.html:1290` 将 DOMAIN_CONFIG 的 3 个家装角色按下标映射到 `['DSGN','MGR','PROJ','TRADES']`，第 3 个角色“技术工人”被写进 PROJ；base 版本的映射只有 `['DSGN','MGR','TRADES']`，属本 PR 引入的回归。`qa-evidence/home-design-QA.png` 为 QA 对照。

### 2. 测 → 学 → 练 → 考 → 评（PROJ p3 / QA q1）—— FAIL

| 环节 | PROJ p3 | QA q1 | 结论 |
|---|---|---|---|
| 测 `/care-test/` | `#position-hint`=“权威表待补…当前岗位：工长”；5 题完成，`fs_care_profile` 落库 | “权威表待补…当前岗位：质检监理”；5 题完成 | PASS |
| 学 `/academy/core-courses/learn/` | 工作台“🎓 补充：通用维度课”链接 → 页面正文 **“课程不存在 · 选择岗位任务课”** | 同左 | **FAIL** |
| 练 `/academy/practice/` | `decor-pressure-record` 3 轮、100/100；刷新列表“✓ 已练 · 最佳 100%”；journal 落库 | `decor-responsibility-sample` 100/100，journal 落库 | PASS |
| 考 `/academy/exam/` | `#position-exam-hint` 含“权威表待补｜当前岗位：工长”；DIM-5 5 题交卷，`fs_exam_results.DIM-5` 落库 | 同左，岗位“质检监理” | PASS |
| 评 `/academy/profile/` | 9 个岗位 tab，工长 `aria-pressed=true` | 质检 tab 显示“装修质检监理”，active 正确 | PASS（岗位解析） |
| 画像含练习记录 | **“尚无结构化练习；AI 对练不自动评分”** | 同左，尽管 journal 已有 100 分记录 | **FAIL** |
| 画像逐题回顾 | 无“逐题回顾”区块（`hasReview=false`） | 同左 | **FAIL** |

证据：
- 学入口断链 URL：`/academy/core-courses/learn/?domain=DECOR&position=FOREMAN&stage=p3&from=home-design&dim=DIM-5`，DOM 文本“课程不存在”。截图 `qa-evidence/PROJ_p3-learn-workbench-entry.png`。补 `course=decor-foreman-schedule` 后可正常学习并 `标记本节完成` 3/3。
- 练习落库：journal `fs_practice_journal_v1.domains.DECOR.decor-pressure-record` = `attempts:1, bestScore:100, contexts.FOREMAN__p3`；刷新后练习卡片“✓ 已练 · 最佳 100%”。截图 `qa-evidence/PROJ_p3-practice-end.png`。
- 画像错读：`academy/decor-scene-results.js:39-40` 只读 `fs_practice_done` / `fs_practice_records`，不读新 practice journal，导致 `PRAC-006/007` 直接失败。截图 `qa-evidence/profile-decor.png`。
- 课程口径不一致：工作台 p3 用 `decor-foreman-schedule`（`academy/decor-catalog.js:109`），场景层 p3 用 `decor-foreman-hidden`（`academy/decor-scene-map.js:96`），画像按后者显示课程 0/4，而学完的前者是 3/3。
- 画像顶部“岗位关键能力线”只有“通用（不选岗位）/室内设计师/项目经理/安装师傅”4 个，缺工长、质检监理；`?position=FOREMAN` 时 active 仍是“通用”。

### 3. 19 场景与练习入口 —— FAIL（一一对应不成立）

| 断言 | 结果 | 证据 |
|---|---|---|
| 注册表场景 | 26 个场景（25 阶段 + 1 深化） | `DecorSceneMap.SCENES.length=26` |
| 注册表引用的唯一练习 ID | **18** | 去重后 18 个 |
| 练习页入口 | **19** | `/academy/practice/?domain=DECOR&position=FOREMAN` 共 19 张 `.p-card` |
| catalog → 练习页缺失 | 0 | 18 个 ID 全部能在练习页找到 |
| 练习页 → catalog 多余 | **1** | `decor-empathy-budget`（“客户装修预算超了 8 万急哭了”）未被任何 catalog 场景引用 |
| 三个样板场景可进入 | PASS | `decor-briefing-confirm`→“📋 三方交底…”；`decor-pressure-record`→“💧 给水打压…”；`decor-rectification-review`→“🔎 整改复核…”，均 200 且标题/正文正常 |

19 个练习入口逐页打开，均 200 且标题非空，无“场景不存在/加载失败”。

### 4. `/reports/sample-decor` —— PASS（附打印说明）

| 断言 | 结果 | 证据 |
|---|---|---|
| 直接访问 | PASS | `GET /reports/sample-decor` → 200，标题“家装水电隐蔽验收记录 · d5（样例）” |
| 工作台进入 | PASS | `/home-design/?role=MGR&stage=m4` 有“查看家装隐蔽验收演示样例 →”，href `/reports/sample-decor.html?...`，进入 200 |
| 三段式 | PASS | “验收前 · 资料与交底 / 验收中 · 现场核查 / 验收后 · 整改与复验” |
| 六维 | PASS | “六维现场观察 · 只记录事实，不打分” |
| 证据 | PASS | “现场证据”“附录 · 证据链全量 17 条” |
| 待补 | PASS | 正文 14 处“待补”，含“竣工图与物业备案待施工方补” |
| 打印 | PASS（有前提） | `emulateMediaType('print')` 后样例徽标 `display:none`、打印页脚生效、正文完整（高 4645px）。样例页本身无“打印”按钮，需浏览器 Ctrl+P；报告中心草稿页有“打印 / PDF”按钮。截图 `qa-evidence/report-print.png` |
| 无 `renderAgentProof` | PASS | 页面 HTML 不含 `renderAgentProof` |
| 查看样例零写入 | PASS | 打开前/后 `localStorage.length` 均为 0 |

### 5. 口径、响应式与 JS 报错 —— FAIL（58 章缺失）

| 断言 | 结果 | 证据 |
|---|---|---|
| 外部推荐课 0 门空态 | PASS | `/academy/ext-courses/`：“当前已上架 0 门，暂无外部推荐课，绝不虚标数量” |
| 12 门核心课 | PASS | `/academy/`、`/academy/core-courses/` `[data-fs-count=core_courses]`=12 |
| 7+5 维 | PASS | `hard_dims=7`、`soft_dims=5`，两页一致 |
| 58 章 | **FAIL** | 源码有 `data-fs-count="core_chapters"`（`academy/index.html:468`），但 `/academy/` 渲染后该节点不存在；`/academy/core-courses/` 也无“58 章”可见文案。原因为 `academy/role-entry.mjs:150` 用新卡片整体重写 `#academy-recommendation-grid`，把带 `core_chapters` 的卡片覆盖掉 |
| 390px 横向溢出 | PASS | 10 页 `scrollWidth-innerWidth=0` |
| 1440px 横向溢出 | PASS | 10 页均为 0 |
| JS 报错 | PASS | 无 pageerror；仅 `/api/event`、`/api/feedback-external` 静态服务 404 |

实测页面：`/home-design/`、`/academy/`、`/academy/core-courses/`、`/academy/practice/`、`/academy/exam/`、`/academy/profile/`、`/academy/match/`、`/reports/sample-decor`、`/care-test/`、`/academy/ext-courses/`。

### 6. 91 条验收 —— 38 PASS / 9 FAIL / 44 BLOCKED

按“能跑多少跑多少”执行：静态审计（audit-map）、数据契约、漂移反例、Worker 冒烟、语法检查、diff 检查、真实浏览器 DOM/存储断言均已实跑。**BLOCKED 不计 PASS**，逐条原因见下表与“BLOCKED 归因”。

- 通过 38：ENV-006/007/008、ROLE-002/004/005/006/007、MAP-001~005/008、PRAC-001a/002a/003a/004a/005a、RPT-001/003/004/010、BND-001/002、ISO-001、CAL-001/002/004/006/007/008、REG-005~010
- 失败 9：ROLE-001、ROLE-003、PRAC-001b/002b/003b/004b/005b、PRAC-006、PRAC-007
- 阻断 44：基线不可复现、fixture 未提供、未执行项（详见下文）

## 缺陷清单（建议开发修复）

### P0

1. **PROJ 身份错写为“技术工人”**
   - 现象：`/home-design/?role=PROJ&stage=p3` Banner 名称/描述显示技术工人。
   - 定位：`home-design/index.html:1290` `['DSGN','MGR','PROJ','TRADES'][i]` 与 `js/domain-config.js` DECOR 仅 3 个角色（设计师/项目经理/技术工人）错位；base `c13c9cb` 为 3 元素映射，因此属本 PR 回归。
   - 影响：五岗位身份、工长/质检岗位验收、画像“工长显示工长”全部受质疑。
2. **工作台“学”入口落到“课程不存在”**
   - 现象：PROJ p3 / QA q1 的“🎓 补充：通用维度课”打开 `/academy/core-courses/learn/?domain=DECOR&position=...&stage=...&dim=...`，页面显示“课程不存在 · 选择岗位任务课”。
   - 定位：`home-design/index.html:2276` 生成 learn 链接时未带 `course`/`learnRole`；学习页需要 `course=...` 才能定位课程。
   - 影响：测学练考评的“学”断裂，ROLE-005/006 的六环入口不成立。
3. **画像/场景结果层不读新练习 journal**
   - 现象：练习已完成且刷新后“✓ 已练”，但 `/academy/profile/` 的“当前岗位相关场景结果”仍显示“尚无结构化练习”，无最好/最近分，无逐题回顾。
   - 定位：`academy/decor-scene-results.js:39-40` 只读 `fs_practice_done` / `fs_practice_records`；新练习页只写 `fs_practice_journal_v1`。
   - 影响：PRAC-006、PRAC-007 P0 失败；“练习落库后画像仍有记录”不成立。
4. **19 场景与 catalog 不一一对应**
   - 现象：catalog 引用 18 个唯一场景 ID，练习页 19 个入口；多余 `decor-empathy-budget`。
   - 定位：`academy/practice/index.html` 软技能场景 `decor-empathy-budget` 未被 `academy/decor-scene-map.js` 任一场景引用。
   - 影响：任务项 3 的“一一对应”不成立（MAP-008 允许页面总量 19，但“catalog ID ↔ 练习入口一一对应”仍缺 1 条映射）。

### P1

5. **技术工人工种选择器被覆盖**：`home-design/index.html` 经典渲染写入的 `#decor-trade-select` 在 `:2268-2277` 被模块渲染整体替换 `#lc-learn` 后消失；t0–t4 均无选择器，5 个工种不可寻址（ROLE-003）。
6. **58 章不可见**：`academy/role-entry.mjs:150` 重写推荐卡，`core_chapters` 节点丢失；数据源 `data/academy-counts.json` 仍为 58。
7. **深度练习无结构化依据**：三个样板场景反馈/结算只含自由文本 `fbText`，DOM 无 `/entry/` 链接、无 `data-entry-id`；journal `choices` 键为 `idx/text/feedback/fbText`。PRAC-001b/002b/003b/004b/005b 全 FAIL（按裁定 P1 不阻断）。
8. **画像顶部岗位选择缺工长/质检**：`#position-career-selector` 只有“通用 + 室内设计师 + 项目经理 + 安装师傅”，`position=FOREMAN/QA_INSPECTOR` 不生效，active 仍“通用”。
9. **p3 课程口径打架**：工作台 p3 任务课 `decor-foreman-schedule`，场景层 p3 `decor-foreman-hidden`；画像按后者统计为 0/4，与已完成的 3/3 不一致。

### 既有问题（非本 PR 引入，供参考）

- “🎓 进入学习成长 →”CTA 指向 `/entry/?id=<首个词条>`（`home-design/index.html:2294`），base 已存在，标签与目标不符。

## 91 条逐项判定

| 用例 | 判定 | 证据/原因 |
|---|---|---|
| ENV-001 | BLOCKED | 交付清单要求 HEAD=9d33a6d，但本仓库无该对象；实测 PR head=0c47088 / base=c13c9cb，pre-round 快照不可复现 |
| ENV-002 | BLOCKED | 无 pre-round 快照，无法按 §2.4 还原 |
| ENV-003 | BLOCKED | prerequisite 包未随 PR 独立交付，无法核对复制/解压步骤 |
| ENV-004 | BLOCKED | 缺 pre-round 清单，无法做字段级归属台账 |
| ENV-005 | BLOCKED | 无 pre/post 逐文件 SHA-256 清单 |
| ENV-006 | PASS | Node v22.23.4、npm 10.9.9、Python3 可用（CI 固定 Node20，本地为 22，已记录偏差） |
| ENV-007 | PASS | 静态服务 http://127.0.0.1:8791 启动，目标页均 200；仓库无 wrangler 配置 |
| ENV-008 | PASS | 源码核对存储键：fs_decor_learning_progress / fs_practice_journal_v1 / fs_exam_results / fs_care_profile |
| ENV-009 | BLOCKED | patch / 未跟踪文件不可得，无法证明本轮与前序归属 |
| ENV-010 | BLOCKED | prerequisite manifest 缺失，无法做缺失/恢复两次启动 |
| ROLE-001 | FAIL | 五入口可进入，但 PROJ 身份 Banner 显示“技术工人”（应“工长交付”）；技术工人入口无 5 细分选择器 |
| ROLE-002 | PASS | 注册表 25 阶段唯一、26 场景、9 岗位；页面阶段数 DSGN6/PROJ6/MGR4/TRADES5/QA4=25 |
| ROLE-003 | FAIL | TRADES 的 t0–t4 页面均无 #decor-trade-select，5 个细分不可寻址；切换均落到“泥瓦”内容 |
| ROLE-004 | PASS | QA 4 节点 q1–q4 齐全，均有报告草稿入口（generic/decor_hidden/decor_rectification） |
| ROLE-005 | PASS | 25 阶段均渲染学/练/测/考/评/报告；阶段面板 259 条唯一链接全部 200，无空壳 |
| ROLE-006 | PASS | 9/9 深链复原岗位+阶段；PROJ p3 六跳 URL 均保留 position/stage/scene |
| ROLE-007 | PASS | 通用测考标“非阶段专属/通用维度”，AI-only 阶段标“AI 对话不自动评分” |
| MAP-001 | PASS | audit-map.cjs 对 PR head 运行 failures=0；7 类信息齐全；26 场景/25 阶段/9 岗位/49 课可序列化 |
| MAP-002 | PASS | 25 阶段键唯一、26 场景（含 1 深化）、9 岗位；页面计数一致 |
| MAP-003 | PASS | 唯一课程 49，courses.csv 50 行（含表头）；id 唯一且挂阶段 |
| MAP-004 | PASS | entry-refs.csv 261 条引用，audit 断链 0 |
| MAP-005 | PASS | closure-matrix.csv 156 格（25×6+1×6）全部有目标值，无 undefined/null |
| MAP-006 | BLOCKED | 未执行页面推荐数组的全量静态审计 |
| MAP-007 | BLOCKED | 未按 10 条抽样打开 /entry/ 核对标题（仅验证链接 200） |
| MAP-008 | PASS | 计数 9 岗位/25 阶段/26 场景/49 课/3 深度练习/3 家装报告；练习页实测 19（v1.2 允许） |
| RES-001 | BLOCKED | 交付包未提供 F-DECOR-BASE fixture |
| RES-002 | BLOCKED | 交付包未提供 F-PRAC-TWO fixture |
| RES-003 | BLOCKED | 交付包未提供 F-DECOR-BASE fixture |
| RES-004 | BLOCKED | 交付包未提供 F-GENERAL 隔离 fixture |
| RES-005 | BLOCKED | 同 RES-004，无法隔离通用考核 |
| RES-006 | BLOCKED | 交付包未提供固定低分基线 fixture |
| RES-007 | BLOCKED | F-EMPTY 未提供；未做独立空态注入 |
| PRAC-001a | PASS | 三方交底：进度 6/6，3 个选择轮、每轮 3 选项，反馈含“依据 JZ-D4-001”，结算 100/100、逐选项复盘 3 条 |
| PRAC-001b | FAIL | 反馈/结算无结构化 entryId/evidence，0 个 /entry/ 链接；仅自由文本“依据 JZ-D4-001” |
| PRAC-002a | PASS | 给水打压：3 选择轮，题面含 0.8MPa/30min，反馈含 GB 50242 依据，结算 100/100、复盘 3 条 |
| PRAC-002b | FAIL | 压力/时长选项无结构化 entryId/evidence 字段 |
| PRAC-003a | PASS | 整改复核：进度 6/6，3 选择轮，含复核结论，结算 100/100、复盘 3 条 |
| PRAC-003b | FAIL | 复核结论选项无结构化 entryId/evidence 字段 |
| PRAC-004a | PASS | 结算页 3 条逐选项复盘，含我的选择/反馈/依据文字 |
| PRAC-004b | FAIL | 结算复盘无结构化 entryId/evidence，无 /entry/ 链接 |
| PRAC-005a | PASS | 刷新后练习列表显示“✓ 已练 · 最佳 100%”，journal attempts=1/best=100 与结算一致 |
| PRAC-005b | FAIL | journal lastAttempt.choices 键仅 idx/text/feedback/fbText，无结构化依据 |
| PRAC-006 | FAIL | 画像“当前岗位相关场景结果”显示“尚无结构化练习”，未读取 journal，最好/最近缺失 |
| PRAC-007 | FAIL | 九岗位 tabs 与交易统计在，但场景结果无本次分数、无逐题回顾（hasReview=false） |
| PRAC-008 | BLOCKED | 缺交易课程统计 fixture，无法做注入前后对照；仅见交易分区存在 |
| PRAC-009 | BLOCKED | 未执行双击结算计数测试 |
| RPT-001 | PASS | 报告中心 7 类模板可见（商圈/楼盘/六维带看/家装三方交底/隐蔽/整改/通用） |
| RPT-002 | BLOCKED | 未执行知识底座阶段入口到报告链路 |
| RPT-003 | PASS | /reports/sample-decor 200；三段式（验收前/中/后）、六维、证据链 17 条、待补 14 处均成立 |
| RPT-004 | PASS | 打开样例前后 localStorage 均为 0 键，零写入 |
| RPT-005 | BLOCKED | 缺 F-DECOR-BASE，未核对保存草稿写入边界 |
| RPT-006 | BLOCKED | 未执行空白草稿保存测试 |
| RPT-007 | BLOCKED | 工作台/画像入口可达且预填按钮存在，但四类预填值与 storage 未逐项核对 |
| RPT-008 | BLOCKED | 未记录报告页打开前后的草稿写入快照 |
| RPT-009 | BLOCKED | 缺高分 fixture |
| RPT-010 | PASS | 3 类家装草稿 + generic 均 200，均有“读取本机训练记录”和“打印/PDF” |
| RPT-011 | BLOCKED | RPT-010 模型可读，但报告模型字段审计未执行 |
| BND-001 | PASS | 通用测考阶段显示“非本阶段专属/通用维度”，无静默缺失 |
| BND-002 | PASS | AI-only 阶段显示“AI 对话不自动评分” |
| BND-003 | BLOCKED | 未执行隐私/敏感字段静态审计 |
| BND-004 | BLOCKED | 5 页+3 报告可访问，但未做隐私披露逐条核对 |
| BND-005 | BLOCKED | 样例可见“样例·非客户正式报告”，但未做零写入/授权边界全量核对 |
| BND-006 | BLOCKED | 未执行 3 类报告+样例的边界文案审计 |
| ISO-001 | PASS | 9/9 深链（DSGN/PROJ/QA ×3 阶段）复原 role/stage；PROJ p3 六跳均保留上下文 |
| ISO-002 | BLOCKED | 未执行同浏览器装饰→交易跨域隔离复测 |
| ISO-003 | BLOCKED | 未记录交易存储键注入前基线 |
| ISO-004 | BLOCKED | 未覆盖 scene=DSGN:d4 / QA:q2 / decor:d4 等全部参数形态 |
| ISO-005 | BLOCKED | 依赖 RPT-004 之外的草稿写入未测 |
| ISO-006 | BLOCKED | 未做 setInterval/自动推进页面审计 |
| ISO-007 | BLOCKED | 未执行完整装饰流程后的存储隔离检查 |
| ISO-008 | BLOCKED | 未做双标签页并发测试 |
| ISO-009 | BLOCKED | 依赖 ISO-001 全量六跳链接收集，未完成 |
| CAL-001 | PASS | /api/entries total=6413；data/entries.json=6413；truth.entries.total=6413 |
| CAL-002 | PASS | manifest domains=37、knowledge-stats=37、truth domains=37、分片=37 |
| CAL-003 | BLOCKED | truth.json 无 95.6% 对应字段，按裁定 BLOCKED/N/A，转数据侧补 field |
| CAL-004 | PASS | 实测 truth=6413/37；5 页无 6368/6259/6318 可见旧值（仅注释示例） |
| CAL-005 | BLOCKED | 未逐页执行 truth-loader 渲染值与 truth.json 比对 |
| CAL-006 | PASS | 按 v1.2 覆盖条款：注册表 25/26/49/3/3；页面练习 19、报告类型 7 为允许口径 |
| CAL-007 | PASS | check_data_contract.py exit=0：6413/37、分片并集=主库、字段级 SHA 通过 |
| CAL-008 | PASS | 390/1440 下 10 页横向溢出均为 0；无 pageerror |
| REG-001 | BLOCKED | degraded 模式，按规则不得记 PASS；未跑 deploy.yml 同命令 TAP 149 |
| REG-002 | BLOCKED | degraded 模式，23 条报告测试基线不可复现 |
| REG-003 | BLOCKED | degraded 模式；test_truth_loader.js 单独 exit=0，但不能记 PASS |
| REG-004 | BLOCKED | degraded 模式；test_truth_loader_inline.js 单独 exit=0，但不能记 PASS |
| REG-005 | PASS | check_data_contract.py exit=0，6413/37 |
| REG-006 | PASS | test_data_contract_drift.py exit=0；漂移反例均被捕获（1 条浅克隆跳过已说明） |
| REG-007 | PASS | test_knowledge_city_visibility.py 10 tests OK |
| REG-008 | PASS | 本轮变更 js/mjs 全部 node --check 通过；10 个 HTML 浏览器加载无致命错误 |
| REG-009 | PASS | git diff --check c13c9cb..0c47088 exit=0，0 条空白/冲突标记 |
| REG-010 | PASS | smoke_test_worker.mjs 5/5：knowledge-stats/entries/entry/search/domain，6413 |
| REG-011 | BLOCKED | test_decor_scene_closure.mjs 原仓库 exit=0；未做 /tmp 副本变异证明非空跑 |

## BLOCKED 归因（44 条）

| 原因 | 用例 | 解除条件 |
|---|---|---|
| 基线不可复现：交付清单要求 `9d33a6d`，本仓库无该对象，且无 pre-round 快照 / 逐文件 SHA / prerequisite manifest | ENV-001/002/003/004/005/009/010、REG-001/002/003/004/011 | 交付方提供可在本仓库取得的 `9d33a6d` 或完整 pre-round 快照、patch、未跟踪包与 SHA 清单 |
| 验收 fixture 未随交付包提供（`F-DECOR-BASE` / `F-PRAC-TWO` / `F-GENERAL` / `F-EMPTY`） | RES-001~007、PRAC-008、RPT-005/006/009/011 | 提供 `$E/fixtures/*.json` 与注入脚本 |
| 未执行（本轮时间/范围未覆盖） | MAP-006/007、RPT-002/007/008、BND-003/004/005/006、ISO-002~009、CAL-003/005 | 按用例步骤补跑；CAL-003 按裁定 N/A，需数据侧补 95.6% 字段 |

说明：
- `REG-001~004` 虽单独运行 `test_truth_loader.js`、`test_truth_loader_inline.js` 均 exit=0，但按验收 §1.3/§0.0 第 5 条，degraded 模式下 149/23/41+122 不得记 PASS，只能 BLOCKED。
- 静态服务未实现 `/api/*` 业务接口；`REG-010` 的 Worker 冒烟由仓库脚本自行启动，5/5 通过，不受静态服务影响。

## 回归与脚本原始结果

| 脚本 | 结果 |
|---|---|
| `python3 scripts/check_data_contract.py` | exit 0；`manifest: total=6413 domains=37 shards=6413 entries=6413`；✅ 通过 |
| `python3 scripts/test_data_contract_drift.py` | exit 0；漂移反例全部被捕获；1 条“浅克隆无 a5451a8”已说明跳过 |
| `python3 scripts/test_knowledge_city_visibility.py` | 10 tests OK |
| `node scripts/smoke_test_worker.mjs` | 5/5 通过；`/api/entries` total=6413、domains=37 |
| `node audit/audit-map.cjs`（REPO=PR head） | failures=0；25 阶段 / 26 场景 / 9 岗位 / 49 课 / 156 closure cells |
| `node --check`（本轮全部 js/mjs） | 0 语法错误 |
| `git diff --check c13c9cb 0c47088` | exit 0，0 条空白/冲突标记 |
| 15 个 decor/learning/exam/profile 相关 `.mjs` 测试 | 全部 exit 0 |
| `scripts/test_domain_fields.mjs` | exit 1；**非本 PR 变更文件**，断言仍写死 `total=6368`，实际 6413，属既有测试基线过期 |

## 截图索引

均在 `qa-evidence/`：

- `home-design-PROJ.png`：PROJ 身份 Banner 显示“技术工人”
- `home-design-QA.png`：QA 四阶段对照
- `PROJ_p3-learn-workbench-entry.png`：工作台学入口“课程不存在”
- `PROJ_p3-practice-end.png`：练习结算 100/100 与逐选项复盘
- `profile-decor.png`：画像 9 tab 与“尚无结构化练习”
- `report-print.png`：样板报告打印态
- `deep-decor-pressure-record.png`：给水打压深度练习

## 复核建议（不替代修复）

1. 先修 P0-1/P0-2/P0-3：Banner 映射改为按 `posKey` 查表而非下标；learn 链接带 `course`；`decor-scene-results.js` 增读 `fs_practice_journal_v1`。
2. 补 `decor-empathy-budget` 的 catalog 场景映射，或在 catalog 中显式声明“练习页额外场景”。
3. 修 `role-entry.mjs` 覆盖推荐卡时保留 `data-fs-count` 节点；恢复技术工人工种选择器。
4. 修复后需重跑：本报告 9 条 FAIL + 受影响邻接用例（ROLE-001/003、PRAC-006/007、CAL-004、任务项 1/2/3/5），并提供 `9d33a6d` 基线或书面确认 degraded 结论仅证明当前状态。
