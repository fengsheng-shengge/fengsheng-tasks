# PR #426 浏览器验收报告（复验 e0a2709）

- 验收对象：PR #426，新 head `e0a2709`（`fix(decor): 四项 P0 收口并挂练习页 E2E 进 CI`），base `c13c9cb`
- 上一轮对象：`0c47088`（本报告保留其 91 条基线判定，仅按本轮实测更新结论）
- 增量：`0c47088..e0a2709` 9 文件，+821/−57；其中 4 项 P0 修复集中在 `home-design/index.html`、`academy/decor-scene-results.js`、`academy/decor-scene-map.js`、`academy/index.html`
- 验收方式：只读。本地静态服务 `http://127.0.0.1:8791` + 真实 Chrome 157.0.8103.38（`/opt/google/chrome/chrome`）
- 验收时间：2026-12-16（复验）

## 复验结论

**四个 P0 全部修复。9 个历史 FAIL 中 4 个转 PASS，剩 5 个 P1 结构化依据未闭合（按验收规则不阻断）。**

- 功能验收：**通过（附条件）**——P0 清零，练习页真 Chrome E2E 已进 CI，关键回归全绿。
- 整批验收：仍记 **“未验收”**——交付清单要求基线 `9d33a6d`，本仓库无该对象，44 条 BLOCKED 无法解除；本轮只证明 `e0a2709` 当前状态。
- 新增 1 条 P2：逐题回顾把 3 个“说话轮”错记成选择，页面显示“6 次选择”，其中 3 行是“未记录选项/未保存反馈”。

## 四项 P0 复验

| # | 断言 | 判定 | 证据 |
|---|---|---|---|
| 1 | `?role=PROJ&stage=p3` 的 `#rb-name` 为「工长交付」，其余入口仍正确 | **PASS** | PROJ=`工长交付`；DSGN=`全案设计师`；MGR=`项目经理`；TRADES=`技术工人`；QA=`质检监理`。阶段数 6/6/4/5/4。截图 `qa-evidence/role-PROJ.png` 等 5 张 |
| 2 | 工作台 learn 入口带 `course` 且落到真实课程页 | **PASS** | PROJ p3 href 含 `course=decor-foreman-schedule`，页面 200，`h1=工期节点与现场安全`，`notFound=false`；QA q1 href 含 `course=decor-qa_inspector-materials`，`h1=材料与成品进场验收`。截图 `qa-evidence/learn-PROJ.png`、`learn-QA.png` |
| 3 | 练一次后画像显示结构化练习与逐题回顾 | **PASS（附 P2）** | 完成 `decor-pressure-record` 100/100 后，画像“水电隐蔽与施工组织”行显示 `最近 100 分，最好 100 分，尝试 1 次`，并有可展开“最近一次逐题回顾”。截图 `qa-evidence/profile-after-practice.png`、`profile-review-open.png` |
| 4 | `decor-empathy-budget` 与 catalog 一一对应（19 条） | **PASS** | catalog 唯一场景 ID=19，练习页卡片=19，`missing=[] extra=[]`，`empathyReferenced=true` |

## 其余重点复验

| # | 断言 | 判定 | 证据 |
|---|---|---|---|
| 5 | `/academy/` 渲染后 58 章可见、推荐卡正常 | **PASS** | `#academy-course-counts` = “通用核心课 12 门 · 58 章…”；`[data-fs-count=core_chapters]`=58；推荐卡 3 张（学/练/考）标题与进度正常。截图 `qa-evidence/academy-counts.png` |
| 6 | TRADES t0–t4 都有工种子选择器且能切 | **PASS** | 5 个阶段均有 `#stage-learn-trade`，选项 5 个（水电/瓦工/木工/油漆/防水）；逐阶段切到非当前工种后，课程标题与 `course=` 均变化。例：t0 水电→油漆 `decor-painter-base`；t1 油漆→防水 `decor-waterproof-diagnosis`；t4 瓦工→油漆 `decor-painter-base`。截图 `qa-evidence/trade-switch-t0.png`、`trade-switch-t4.png` |

## 9 个历史 FAIL 逐条复核

| 用例 | 上轮 | 本轮 | 证据 |
|---|---|---|---|
| ROLE-001 | FAIL | **PASS** | PROJ Banner 已为“工长交付”；五入口与 25 阶段均正常 |
| ROLE-003 | FAIL | **PASS** | t0–t4 选择器齐全，5 工种可切且课程随动 |
| PRAC-001b | FAIL | **FAIL** | 反馈仍只有 `fbText`，DOM 无 `/entry/` 链接、无 `data-entry-id` |
| PRAC-002b | FAIL | **FAIL** | 同上，压力场景选项无结构化 entryId/evidence |
| PRAC-003b | FAIL | **FAIL** | 同上，整改复核选项无结构化依据 |
| PRAC-004b | FAIL | **FAIL** | 结算逐选项复盘仍为自由文本，无结构化依据 |
| PRAC-005b | FAIL | **FAIL（部分改善）** | journal `lastAttempt.entryIds[]` 已有阶段词条；但 `choices[]` 仍只有 `idx/text/feedback/fbText`，无逐选项 entryId/evidence |
| PRAC-006 | FAIL | **PASS** | 已练阶段显示最近/最好分与尝试次数，不再“尚无结构化练习” |
| PRAC-007 | FAIL | **PASS（附 P2）** | 九岗位 tabs、场景分数、逐题回顾均可展开；但回顾内容有脏行，见下 |

说明：未练过的阶段仍显示“尚无结构化练习”，这是正确空态；本轮只针对已练的“水电隐蔽与施工组织”验证。

## 新增缺陷（P2，不阻断）

**逐题回顾把说话轮记成选择**

- 现象：`decor-pressure-record` 实际 3 个选择轮，回顾摘要显示“最近一次逐题回顾（6 次选择）”；第 1/3/5 行是“选择：未记录选项 / 反馈：未保存反馈”。
- 根因：`academy/practice/index.html:1734` 以 `state.choices[state.turnIdx]` 写入，说话轮留下空洞；`practice-journal.mjs` 对空洞仍生成 `{idx:null,text:'',feedback:'bad'}`，回顾层按 turn 全量渲染。
- 影响：PRAC-004a/007 的“逐题回顾”可读性受损，不构成 P0；建议过滤无 text 的轮次或按 `choiceTurns` 渲染。

## 回归结果（e0a2709）

| 检查 | 结果 |
|---|---|
| `python3 scripts/check_data_contract.py` | exit 0；6413/37、分片并集=主库、字段级 SHA 通过 |
| `node scripts/test_decor_practice_e2e.mjs` | exit 0（新增真 Chrome 练习页 E2E） |
| `node scripts/test_decor_scene_closure.mjs` | exit 0 |
| `node scripts/test_decor_stage_loop.mjs` | exit 0 |
| `node scripts/test_decor_five_roles.mjs` | exit 0 |
| `node scripts/test_decor_role_curriculum.mjs` | exit 0 |
| `node scripts/test_profile_learning_records.mjs` | exit 0 |
| 目标页控制台 | 无 pageerror；仅 `/api/event`、`/api/feedback-external` 静态服务 404 |

## 91 条判定更新

- 上轮：38 PASS / 9 FAIL / 44 BLOCKED
- 本轮：**42 PASS / 5 FAIL / 44 BLOCKED**
- 转 PASS：ROLE-001、ROLE-003、PRAC-006、PRAC-007
- 仍 FAIL：PRAC-001b、PRAC-002b、PRAC-003b、PRAC-004b、PRAC-005b（均 P1，不阻断）
- BLOCKED 保留原原因，不记 PASS

| 用例 | 判定 | 证据/原因 |
|---|---|---|
| ENV-001 | BLOCKED | 交付清单要求 HEAD=9d33a6d，仓库无该对象；实测 e0a2709/base c13c9cb，pre-round 不可复现 |
| ENV-002 | BLOCKED | 无 pre-round 快照，无法按 §2.4 还原 |
| ENV-003 | BLOCKED | prerequisite 包未随 PR 独立交付，无法核对复制/解压 |
| ENV-004 | BLOCKED | 缺 pre-round 清单，无法做字段级归属台账 |
| ENV-005 | BLOCKED | 无 pre/post 逐文件 SHA-256 清单 |
| ENV-006 | PASS | Node v22.23.4、Python3 可用；CI 固定 Node20，已记录偏差 |
| ENV-007 | PASS | 静态服务 8791 启动，目标页 200；仓库无 wrangler 配置 |
| ENV-008 | PASS | 源码核对存储键：fs_decor_learning_progress / fs_practice_journal_v1 / fs_exam_results / fs_care_profile |
| ENV-009 | BLOCKED | patch/未跟踪文件不可得，无法证明归属 |
| ENV-010 | BLOCKED | prerequisite manifest 缺失，无法做缺失/恢复两次启动 |
| ROLE-001 | PASS | 五入口齐全；PROJ Banner=工长交付，DSGN/MGR/TRADES/QA 均正确；阶段 6/6/4/5/4 |
| ROLE-002 | PASS | 25 阶段唯一、26 场景、9 岗位；页面阶段合计 25 |
| ROLE-003 | PASS | TRADES t0–t4 均有 #stage-learn-trade（5 工种），逐阶段切换后课程标题与 course 均变化 |
| ROLE-004 | PASS | QA 4 节点齐全，均有报告草稿入口 |
| ROLE-005 | PASS | 25 阶段六环入口齐全；259 条唯一链接全 200，无空壳 |
| ROLE-006 | PASS | 9/9 深链复原 role/stage；PROJ p3 六跳保留上下文 |
| ROLE-007 | PASS | 通用测考标“非阶段专属”，AI-only 阶段标“AI 对话不自动评分” |
| MAP-001 | PASS | audit-map.cjs failures=0；26 场景/25 阶段/9 岗位/49 课可序列化 |
| MAP-002 | PASS | 25 阶段键唯一、26 场景（含 1 深化）、9 岗位；页面计数一致 |
| MAP-003 | PASS | 唯一课程 49，id 唯一且挂阶段 |
| MAP-004 | PASS | entry-refs.csv 261 条引用，断链 0 |
| MAP-005 | PASS | closure-matrix.csv 156 格全部有目标值，无 undefined/null |
| MAP-006 | BLOCKED | 未执行页面推荐数组全量静态审计 |
| MAP-007 | BLOCKED | 未按 10 条抽样打开 /entry/ 核对标题（仅验证 200） |
| MAP-008 | PASS | 9/25/26/49/3/3 齐全；练习页 19、报告类型 7 符合 v1.2 覆盖条款 |
| RES-001 | BLOCKED | 交付包未提供 F-DECOR-BASE |
| RES-002 | BLOCKED | 交付包未提供 F-PRAC-TWO |
| RES-003 | BLOCKED | 交付包未提供 F-DECOR-BASE |
| RES-004 | BLOCKED | 交付包未提供 F-GENERAL 隔离 fixture |
| RES-005 | BLOCKED | 同 RES-004，无法隔离通用考核 |
| RES-006 | BLOCKED | 交付包未提供固定低分基线 |
| RES-007 | BLOCKED | F-EMPTY 未提供，未做独立空态注入 |
| PRAC-001a | PASS | 三方交底 3 选择轮/每轮 3 选项，反馈含依据，结算 100/100、复盘 3 条 |
| PRAC-001b | FAIL | 反馈/结算仍无结构化 entryId/evidence，0 个 /entry/ 链接；仅 fbText |
| PRAC-002a | PASS | 给水打压 3 轮，题面含 0.8MPa/30min，结算 100/100 |
| PRAC-002b | FAIL | 压力/时长选项无逐选项 entryId/evidence |
| PRAC-003a | PASS | 整改复核 3 轮，含复核结论，结算 100/100 |
| PRAC-003b | FAIL | 复核选项无结构化 entryId/evidence |
| PRAC-004a | PASS | 结算逐选项复盘可展开（附 P2：说话轮被渲染为“未记录选项”） |
| PRAC-004b | FAIL | 复盘无结构化 entryId/evidence、无 /entry/ 链接 |
| PRAC-005a | PASS | 刷新后列表“✓ 已练 · 最佳 100%”；journal attempts=1/best=100 一致 |
| PRAC-005b | FAIL | lastAttempt.entryIds[] 已有；但 choices[] 仅 idx/text/feedback/fbText，无逐选项 entryId/evidence |
| PRAC-006 | PASS | 画像水电隐蔽行显示“最近 100 分/最好 100 分/尝试 1 次”，不再“尚无结构化练习” |
| PRAC-007 | PASS | 九岗位 tabs、场景分数、逐题回顾可展开；附 P2 回顾脏行 |
| PRAC-008 | BLOCKED | 缺交易课程统计 fixture，无法注入前后对照 |
| PRAC-009 | BLOCKED | 未执行双击结算计数测试 |
| RPT-001 | PASS | 报告中心 7 类模板可见 |
| RPT-002 | BLOCKED | 未执行知识底座阶段入口到报告链路 |
| RPT-003 | PASS | /reports/sample-decor 200；三段/六维/证据 17 条/待补 14 处齐全 |
| RPT-004 | PASS | 打开样例前后 localStorage 均 0 键，零写入 |
| RPT-005 | BLOCKED | 缺 F-DECOR-BASE，未核对保存草稿写入边界 |
| RPT-006 | BLOCKED | 未执行空白草稿保存测试 |
| RPT-007 | BLOCKED | 入口可达且预填按钮存在，但预填值与 storage 未逐项核对 |
| RPT-008 | BLOCKED | 未记录报告页打开前后草稿写入快照 |
| RPT-009 | BLOCKED | 缺高分 fixture |
| RPT-010 | PASS | 3 类家装草稿 + generic 均 200，均有预填与打印/PDF |
| RPT-011 | BLOCKED | 报告模型字段审计未执行 |
| BND-001 | PASS | 通用测考阶段显示“非本阶段专属/通用维度” |
| BND-002 | PASS | AI-only 阶段显示“AI 对话不自动评分” |
| BND-003 | BLOCKED | 未执行隐私/敏感字段静态审计 |
| BND-004 | BLOCKED | 5 页+3 报告可访问，但隐私披露未逐条核对 |
| BND-005 | BLOCKED | 样例标“样例·非客户正式报告”，但零写入/授权边界未全量核对 |
| BND-006 | BLOCKED | 未执行 3 类报告+样例边界文案审计 |
| ISO-001 | PASS | 9/9 深链复原 role/stage；PROJ p3 六跳保留上下文 |
| ISO-002 | BLOCKED | 未执行同浏览器装饰→交易隔离复测 |
| ISO-003 | BLOCKED | 未记录交易存储键注入前基线 |
| ISO-004 | BLOCKED | 未覆盖全部参数形态 |
| ISO-005 | BLOCKED | 依赖草稿写入未测 |
| ISO-006 | BLOCKED | 未做 setInterval/自动推进页面审计 |
| ISO-007 | BLOCKED | 未执行完整装饰流程后的存储隔离检查 |
| ISO-008 | BLOCKED | 未做双标签页并发测试 |
| ISO-009 | BLOCKED | 依赖全量六跳链接收集，未完成 |
| CAL-001 | PASS | /api/entries total=6413；entries.json=6413；truth=6413 |
| CAL-002 | PASS | manifest/knowledge-stats/truth/分片 domains 均 37 |
| CAL-003 | BLOCKED | truth.json 无 95.6% 字段，按裁定 BLOCKED/N/A |
| CAL-004 | PASS | truth=6413/37；5 页无旧值；/academy/ 已显示“12 门 · 58 章” |
| CAL-005 | BLOCKED | 未逐页执行 truth-loader 渲染值与 truth 比对 |
| CAL-006 | PASS | 注册表 25/26/49/3/3；页面练习 19、报告 7 符合 v1.2 覆盖条款 |
| CAL-007 | PASS | check_data_contract exit=0：6413/37、并集=主库、字段级 SHA 通过 |
| CAL-008 | PASS | 390/1440 下 10 页横向溢出 0；无 pageerror |
| REG-001 | BLOCKED | degraded 模式，不得记 PASS；未跑 deploy.yml 同命令 TAP 149 |
| REG-002 | BLOCKED | degraded 模式，23 条报告基线不可复现 |
| REG-003 | BLOCKED | degraded 模式；单独 exit=0 但不记 PASS |
| REG-004 | BLOCKED | degraded 模式；单独 exit=0 但不记 PASS |
| REG-005 | PASS | check_data_contract exit=0，6413/37 |
| REG-006 | PASS | test_data_contract_drift exit=0，漂移反例均被捕获 |
| REG-007 | PASS | test_knowledge_city_visibility 10 tests OK |
| REG-008 | PASS | 变更 js/mjs node --check 全过；10 个 HTML 浏览器加载无致命错误 |
| REG-009 | PASS | git diff --check 0 条空白/冲突标记 |
| REG-010 | PASS | smoke_test_worker 5/5：knowledge-stats/entries/entry/search/domain |
| REG-011 | BLOCKED | scene_closure 原仓库 exit=0；未做 /tmp 副本变异证明非空跑 |

## BLOCKED 归因（44 条，保留）

| 原因 | 用例 | 解除条件 |
|---|---|---|
| 基线不可复现：要求 `9d33a6d`，仓库无该对象，且无 pre-round 快照 / 逐文件 SHA / prerequisite manifest | ENV-001/002/003/004/005/009/010、REG-001/002/003/004/011 | 交付方提供可取得的 `9d33a6d` 或完整 pre-round 快照、patch、未跟踪包与 SHA 清单 |
| 验收 fixture 未随包提供（F-DECOR-BASE / F-PRAC-TWO / F-GENERAL / F-EMPTY） | RES-001~007、PRAC-008、RPT-005/006/009/011 | 提供 `$E/fixtures/*.json` 与注入脚本 |
| 未执行（本轮范围未覆盖） | MAP-006/007、RPT-002/007/008、BND-003/004/005/006、ISO-002~009、CAL-003/005 | 按用例步骤补跑；CAL-003 按裁定 N/A，需补 95.6% 字段 |

## 截图索引（本轮）

均在 `qa-evidence/`：

- `role-DSGN.png` / `role-PROJ.png` / `role-MGR.png` / `role-TRADES.png` / `role-QA.png`：五岗位 Banner 与阶段
- `learn-PROJ.png` / `learn-QA.png`：带 `course` 的真实课程页
- `profile-after-practice.png`：画像场景分数与逐题回顾入口
- `profile-review-open.png`：展开后的逐题回顾（含 P2 脏行）
- `academy-counts.png`：`12 门 · 58 章` 与 3 张推荐卡
- `trade-switch-t0.png` / `trade-switch-t4.png`：工种子切换前后

## 复核建议

1. 合并前只剩 P1 结构化依据：给 `turns[].choices[]` 补 `entryId`/`evidence`，并写入 journal `choices[]`；PRAC-001b~005b 即可转 PASS。
2. 修逐题回顾脏行：过滤 `text` 为空的说话轮，或按 `choiceTurns` 渲染；摘要改“3 次选择”。
3. 基线问题需交付方提供 `9d33a6d` 或书面确认“仅验当前状态”，否则 44 条 BLOCKED 不能销账。
