# PR #426 浏览器验收报告（main 收尾复验 906291f）

- 验收对象：当前 main `906291f`（`merge(#444): D5 人岗匹配按权威岗位表重做`）
- 关键前置：`#434`（`68b88d8` 练习反馈挂词条证据）、`#435`（`d308db4` 工长/质检纳入权威岗位表）、`#436`（`505e159` 结算证据链复用）、`#438`（`3514de6` F 区去重）
- 验收方式：只读。本地静态服务 `http://127.0.0.1:8791` + 真实 Chrome 157.0.8103.38（`/opt/google/chrome/chrome`）；`/api/entry` 用 `data/entries.json` 做只读桩
- 验收时间：2026-12-16

## 结论

**上一轮剩余 5 个 FAIL 全部销账，P0/P1 功能项清零。**

- 判定：**47 PASS / 0 FAIL / 44 BLOCKED**（上轮 42/5/44）
- 功能验收：**通过**——反馈、结算、逐选项复盘三处证据链同源，`/entry/` 深链与 `data-entry-id` 齐全，词条标题与主库一致；空壳行不再出现。
- 整批验收：仍记 **“未验收”**——交付清单要求基线 `9d33a6d`，仓库无该对象；44 条 BLOCKED 原因不变，不计 PASS。

## 5 条逐项结论

| # | 用例 | 判定 | 证据 |
|---|---|---|---|
| 1 | PRAC-001b / 002b / 003b / 004b：反馈与逐题复盘出现 `/entry/` 深链与 `data-entry-id`，点进去词条名与主库一致 | **PASS** | 三支样板：交底 3 轮×4 条、打压 3 轮×4 条、复核 3 轮×3 条；结算 `.result-evidence` 分别为 4/4/3 条；复盘每行 `.review-evidence` 为 4/4/3 条。取 `JZ-P4-002` 点入 `/entry/?id=JZ-P4-002`，200，`h1=中期验收标准：隐蔽工程验收`，与 `/api/entry` 的 `name` 完全一致 |
| 2 | PRAC-005b：逐选项 evidence 已展示 | **PASS** | 结算复盘 3 行，每行 evidence 数 4/4/3；三处（反馈、结算摘要、逐选项复盘）使用同一 `sceneEvidenceIds`，ID 集合一致。注：journal 仍为阶段级 `entryIds[]`，未逐选项落库 |
| 3 | 空壳行不再出现；结算页“本阶段依据”带 `data-entry-id` | **PASS** | 三支样板 `dirtyRows=false`，无“未记录选项/未保存反馈”；画像回顾 3 行（摘要“3 次选择”），无空壳。结算证据块实际文案为“📗 依据：”，class `.result-evidence`，每条链接均带 `data-entry-id` |
| 4 | 回归抽查 42 个 PASS 关键项 | **PASS** | 五岗位 Banner：全案设计师/工长交付/项目经理/技术工人/质检监理；阶段 6/6/4/5/4；learn 带 `course=decor-foreman-schedule` 落到“工期节点与现场安全”；画像回顾 3 行；19 场景=19 入口、无缺无多；`/academy/` 显示“12 门 · 58 章”；TRADES 5 工种可切（水电→油漆 `decor-painter-base`）；ABIL-AZ-001 F 区正文仅 1 次，`fabe-dedup` 3/3 通过 |
| 5 | BLOCKED 保持 | **维持 BLOCKED（44 条）** | 未改判、不计 PASS；基线、fixture、未执行三类原因见文末 |

## 证据链明细

| 场景 | 反馈 evidence | 结算 evidence | 复盘行数 | 每行 evidence | 空壳行 |
|---|---|---|---|---|---|
| `decor-briefing-confirm` 三方交底 | 4 / 4 / 4 | 4 | 3 | 4 / 4 / 4 | 无 |
| `decor-pressure-record` 给水打压 | 4 / 4 / 4 | 4 | 3 | 4 / 4 / 4 | 无 |
| `decor-rectification-review` 整改复核 | 3 / 3 / 3 | 3 | 3 | 3 / 3 / 3 | 无 |

- 反馈区：`.feedback .fback-evidence a[data-entry-id]`
- 结算摘要：`.feedback .result-evidence a[data-entry-id]`
- 逐选项复盘：`.review-row .review-evidence a[data-entry-id]`
- 词条一致性：`JZ-P4-002` 页面 `h1` 与 `/api/entry?id=JZ-P4-002` 的 `name` 一致
- 画像回顾：`.profile-review-row` 3 行，摘要“最近一次逐题回顾（3 次选择）”；画像回顾当前不带 evidence 链接（观察项，不阻断）

## 回归结果

| 检查 | 结果 |
|---|---|
| `python3 scripts/check_data_contract.py` | exit 0；6413/37、分片并集=主库、字段级 SHA 通过 |
| `node --test scripts/test_decor_practice_e2e.mjs` | exit 0（真 Chrome 练习页 E2E） |
| `node --test scripts/test_decor_five_roles.mjs` | exit 0 |
| `node --test scripts/test_decor_scene_closure.mjs` | exit 0 |
| `node --test tests/fabe-dedup.test.js` | 3/3 通过；ABIL-AZ-001 F 区正文计数 1 |
| 目标页控制台 | 无 pageerror；仅静态服务缺 `/api/event`、`/api/feedback-external` 的 404 |

## 判定更新

- 上轮：42 PASS / 5 FAIL / 44 BLOCKED
- 本轮：**47 PASS / 0 FAIL / 44 BLOCKED**
- 转 PASS：PRAC-001b、PRAC-002b、PRAC-003b、PRAC-004b、PRAC-005b
- BLOCKED 原样保留，不记 PASS

## 截图索引

均在 `qa-evidence/`：

- `decor-briefing-confirm.png` / `decor-pressure-record.png` / `decor-rectification-review.png`：三支样板证据链与结算复盘
- `entry-evidence.png`：`/entry/?id=JZ-P4-002` 词条页
- `profile-review.png`：画像逐题回顾 3 行
- `fabe.png`：ABIL-AZ-001 F 区

| 用例 | 判定 | 证据/原因 |
|---|---|---|
| ENV-001 | BLOCKED | 交付清单要求 HEAD=9d33a6d，仓库无该对象；实测 main 906291f，pre-round 不可复现 |
| ENV-002 | BLOCKED | 无 pre-round 快照，无法按 §2.4 还原 |
| ENV-003 | BLOCKED | prerequisite 包未随包独立交付，无法核对复制/解压 |
| ENV-004 | BLOCKED | 缺 pre-round 清单，无法做字段级归属台账 |
| ENV-005 | BLOCKED | 无 pre/post 逐文件 SHA-256 清单 |
| ENV-006 | PASS | Node v22.23.4、Python3 可用；CI 固定 Node20，已记录偏差 |
| ENV-007 | PASS | 静态服务 8791 启动，目标页 200；仓库无 wrangler 配置 |
| ENV-008 | PASS | 源码核对存储键：fs_decor_learning_progress / fs_practice_journal_v1 / fs_exam_results / fs_care_profile |
| ENV-009 | BLOCKED | patch/未跟踪文件不可得，无法证明归属 |
| ENV-010 | BLOCKED | prerequisite manifest 缺失，无法做缺失/恢复两次启动 |
| ROLE-001 | PASS | 五入口齐全；PROJ=工长交付、DSGN/MGR/TRADES/QA 正确；阶段 6/6/4/5/4 |
| ROLE-002 | PASS | 25 阶段唯一、26 场景、9 岗位；页面阶段合计 25 |
| ROLE-003 | PASS | TRADES t0–t4 均有 5 工种选择器；切到油漆后 course=decor-painter-base |
| ROLE-004 | PASS | QA 4 节点齐全，均有报告草稿入口 |
| ROLE-005 | PASS | 25 阶段六环入口齐全；259 条唯一链接全 200，无空壳 |
| ROLE-006 | PASS | 9/9 深链复原 role/stage；六跳保留上下文 |
| ROLE-007 | PASS | 通用测考标“非阶段专属”，AI-only 阶段标“AI 对话不自动评分” |
| MAP-001 | PASS | audit-map.cjs failures=0；26 场景/25 阶段/9 岗位/49 课可序列化 |
| MAP-002 | PASS | 25 阶段键唯一、26 场景（含 1 深化）、9 岗位；页面计数一致 |
| MAP-003 | PASS | 唯一课程 49，id 唯一且挂阶段 |
| MAP-004 | PASS | entry-refs.csv 261 条引用，断链 0 |
| MAP-005 | PASS | closure-matrix.csv 156 格全部有目标值，无 undefined/null |
| MAP-006 | BLOCKED | 未执行页面推荐数组全量静态审计 |
| MAP-007 | BLOCKED | 未按 10 条抽样打开 /entry/ 核对标题（仅验证 200） |
| MAP-008 | PASS | 9/25/26/49/3/3 齐全；练习页 19、报告 7 符合 v1.2 覆盖条款 |
| RES-001 | BLOCKED | 交付包未提供 F-DECOR-BASE |
| RES-002 | BLOCKED | 交付包未提供 F-PRAC-TWO |
| RES-003 | BLOCKED | 交付包未提供 F-DECOR-BASE |
| RES-004 | BLOCKED | 交付包未提供 F-GENERAL 隔离 fixture |
| RES-005 | BLOCKED | 同 RES-004，无法隔离通用考核 |
| RES-006 | BLOCKED | 交付包未提供固定低分基线 |
| RES-007 | BLOCKED | F-EMPTY 未提供，未做独立空态注入 |
| PRAC-001a | PASS | 三方交底 3 轮/每轮 3 选项，反馈含依据，结算 100/100、复盘 3 条 |
| PRAC-001b | PASS | 反馈每轮 4 条 evidence、结算 4 条、复盘每行 4 条，均带 data-entry-id 与 /entry/ 深链 |
| PRAC-002a | PASS | 给水打压 3 轮，题面含 0.8MPa/30min，结算 100/100 |
| PRAC-002b | PASS | 打压 3 轮×4 条 evidence，结算 4 条；JZ-P4-002 词条名与主库一致 |
| PRAC-003a | PASS | 整改复核 3 轮，含复核结论，结算 100/100 |
| PRAC-003b | PASS | 复核 3 轮×3 条 evidence，结算 3 条，复盘每行 3 条 |
| PRAC-004a | PASS | 结算逐选项复盘 3 行；空壳行已过滤，dirtyRows=false |
| PRAC-004b | PASS | 每行 .review-evidence 4/4/3 条，均带 data-entry-id |
| PRAC-005a | PASS | 刷新后列表“✓ 已练 · 最佳 100%”；journal attempts=1/best=100 一致 |
| PRAC-005b | PASS | 逐选项 evidence 已在结算复盘展示（每行 4/4/3 条）；journal 仍为阶段级 entryIds[] |
| PRAC-006 | PASS | 画像水电隐蔽行显示“最近 100 分/最好 100 分/尝试 1 次” |
| PRAC-007 | PASS | 九岗位 tabs、场景分数、逐题回顾 3 行；无空壳行 |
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
| ISO-001 | PASS | 9/9 深链复原 role/stage；六跳保留上下文 |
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
| CAL-004 | PASS | truth=6413/37；/academy/ 显示“12 门 · 58 章” |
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
| REG-008 | PASS | 变更 js/mjs node --check 全过；目标页无致命错误 |
| REG-009 | PASS | git diff --check 0 条空白/冲突标记 |
| REG-010 | PASS | smoke_test_worker 5/5：knowledge-stats/entries/entry/search/domain |
| REG-011 | BLOCKED | scene_closure 原仓库 exit=0；未做 /tmp 副本变异证明非空跑 |

## BLOCKED 归因（44 条，保持）

| 原因 | 用例 | 解除条件 |
|---|---|---|
| 基线不可复现：要求 `9d33a6d`，仓库无该对象，且无 pre-round 快照 / 逐文件 SHA / prerequisite manifest | ENV-001/002/003/004/005/009/010、REG-001/002/003/004/011 | 交付方提供可取得的 `9d33a6d` 或完整 pre-round 快照、patch、未跟踪包与 SHA 清单 |
| 验收 fixture 未随包提供（F-DECOR-BASE / F-PRAC-TWO / F-GENERAL / F-EMPTY） | RES-001~007、PRAC-008、RPT-005/006/009/011 | 提供 `$E/fixtures/*.json` 与注入脚本 |
| 未执行（本轮范围未覆盖） | MAP-006/007、RPT-002/007/008、BND-003/004/005/006、ISO-002~009、CAL-003/005 | 按用例步骤补跑；CAL-003 按裁定 N/A，需补 95.6% 字段 |

## 遗留观察（不阻断）

1. 画像“逐题回顾”当前只显示选择与反馈，不带 `/entry/` 证据链接；结算复盘已带。若要画像也可追溯词条，可复用 `.review-evidence` 组件。
2. `PRAC-005b` 的 journal 仍只存阶段级 `entryIds[]`，逐选项 evidence 只在 DOM/结算层展示；若后续要做“历史逐题证据回放”，需把 per-choice `entryId` 落库。

## 复核建议

1. 合并前无 P0/P1 功能阻塞；建议把本轮 `decor-practice-e2e` 与 `fabe-dedup` 保持在 CI required check。
2. 基线问题仍需交付方提供 `9d33a6d` 或书面确认“仅验当前状态”，否则 44 条 BLOCKED 不能销账。
