# 家装水电隐蔽工程验收样板 · 内容定义说明

**交付文件**：`/workspace/decor-sample-spec.json`（与 `/workspace/fengsheng-tasks-vosi6ewh/decor-sample-spec.json` 同内容，后者可预览）
**结构基准**：[sample-b3.html](file:///workspace/fengsheng-tasks-vosi6ewh/reports/sample-b3.html) + [rpt-see-broker-b3-20261216-001.json](file:///workspace/fengsheng-tasks-vosi6ewh/data/v3/report-samples/rpt-see-broker-b3-20261216-001.json)（rev3，`fs.report.sample.v2`）
**边界**：只做内容定义。未改线上页面，未提交，未合并。

## 一、场景假设与编码对齐

| 维度 | 请求 | 仓库实际 | 处理 |
| :-- | :-- | :-- | :-- |
| domain | 家装服务 | 词条 `domain` 为中文「家装服务」，模块码 `DECOR`（`data/dictionaries/domains.v1.json`） | 报告用 `DECOR`，另存 `domainName=家装服务` |
| position | PM_DECOR | `js/domain-config.js` 家装项目经理 `posKey=PM_DECOR`，有效 | 原样保留 |
| scene | b3 | `b3` 属 BROKER 带看线（b1–b6）；家装线只有 d1–d6，其中 `d5` 施工跟进（provisional）、`d6` 验收交付 | 按 d5 对齐（水电隐蔽验收是封槽前的中期节点，落在施工跟进），`meta.resolutionNote` 已注明；若团队把「隐蔽验收」单列节点，需同步更新 `service_stages` 字典 |

场景假设：北京望京板块某小区 90㎡ 两居，业主自住改善，水电改造完工待封槽；项目经理到场验收，业主与工长在场，设计师远程确认点位图。

## 二、字段：rev3 为渲染源，别名为定义源

| 请求字段 | 实际字段 | 说明 |
| :-- | :-- | :-- |
| report_id | `id` | 同时输出 `report_id` 同名值 |
| title / subtitle / generated_at | 同名 | 直接用 |
| sample | `badge` / `badgeNote` / `sample` | 渲染读前两个，`sample` 为脱敏声明 |
| client | `client` | 姓名「业主 A」，`masked=true` |
| project | `project` + `property` 镜像 | 家装语义用 `project`，`property` 为 rev3 渲染兼容镜像（同源同值） |
| source_snapshot | `source_snapshot` + `library` 镜像 | 6413 条 / 37 域 / 2026-12-16，取自 `data/entries.json` 与分片实测 |
| summary | `summary` + `conclusion` | `conclusion` 供 rev3 首屏渲染 |
| sections | `sections` | pre / during / post |
| dimensions | `sections[1].dimensions` + 根级索引 | 渲染以段内为准，根级只做索引 |
| pending | `pending` + 各节点 `pendingReason` | 汇总视图 3 条 |
| citations | `citations` + `evidence` | `evidence` 供 rev3 附录渲染，`citations` 带 authority |

实测 rev3 渲染器可直接吃这份 JSON：`ledger` 缺省时台账块自动隐藏，其余区块（首屏、三段、六维、分组引用、附录、页脚）均有数据。

## 三、三段结构

| 段 | 标题 | 条目 | 判断口径（去重） |
| :-- | :-- | :-- | :-- |
| pre | 验收前 · 资料与点位核对 | 3 条 + 1 待补 | 5 条 |
| during | 验收中 · 现场实测与六维观察 | 4 条 + 1 待补，另 6 维 | 11 条 |
| post | 验收后 · 整改、复验与交付 | 4 条 + 1 待补 | 9 条 |

## 四、六维（结论 → 判断口径 → 现场凭证槽位）

| 维度 | 结论要点 | 判断口径 | 凭证槽位 |
| :-- | :-- | :-- | :-- |
| 安全 | 回路标识齐全、漏保接地按图、强弱电分槽，无私拉乱接 | JZ-STD-ACC-015、JZ-D4-002 | PH-04 配电箱（样例）、PH-05 强弱电间距（样例） |
| 健康 | 卫生级给水管材、通水冲洗列入验收，水质报告待补 | JZ-STD-HYD-003、JZ-STD-ACC-016 | PH-06 管材标识（样例）、RD-03 通水流量水压（待补） |
| 功能 | 打压与通断已执行，结果以仪表读数为准；冷热/排水试用正常 | JZ-STD-HYD-001、LIV-DEC-007 | RD-04 打压通断结果（待补）、REC-05 试水记录（待补） |
| 工艺 | 开槽、管卡间距、穿线占空、接头处理抽检合格 | JZ-D4-002、JZ-STD-ACC-015 | PH-07 开槽管卡（样例）、PH-08 穿线占空（样例） |
| 材料 | 品牌规格与合同清单一致，进场单与合格证按批归档 | JZ-STD-ACC-005、LIV-DEC-007 | REC-06 进场验收单（待补）、PH-09 线材标识（样例） |
| 交付 | 验收记录与影像归档，签字待双方确认；保修口径已说明 | JZ-STD-ACC-006、JZ-STD-ACC-009 | REC-07 签字页（样例）、PH-10 影像目录（样例） |

读数一律只留槽位、不填数值，因此报告结论写「未判定合格 / 不合格」，不用样例数字冒充实测结果。

## 五、17 条判断口径（全部库内真实词条）

| # | entry id | 名称 | authority | lastVerified | 段 |
| :-: | :-- | :-- | :-- | :-- | :-- |
| 1 | JZ-STD-ACC-005 | JGJ/T 304-2013验收程序与交工资料清单 | official | 2026-11-26 | pre |
| 2 | JZ-P4-002 | 中期验收标准：隐蔽工程验收 | derived（已标注） | 2026-11-25 | pre |
| 3 | JZ-D4-001 | 三方交底注意事项（设计师+工长+业主） | derived（已标注） | 2026-11-25 | pre |
| 4 | LIV-DEC-039 | 装修设计图和实际不一样怎么办 | derived（已标注） | 2026-07-21 | pre |
| 5 | LIV-DEC-011 | 隐蔽工程验收看什么 | industry | 2026-07-21 | pre |
| 6 | JZ-STD-HYD-001 | 室内给水管道打压试验标准（国标原文） | official | 2026-11-24 | during |
| 7 | JZ-STD-ACC-016 | T/CIDAA 007-2025给排水与地暖验收硬数值 | official | 2026-11-28 | during |
| 8 | JZ-STD-ACC-015 | T/CIDAA 007-2025电路改造验收硬数值 | official | 2026-11-28 | during |
| 9 | LIV-DEC-007 | 水电改造要注意什么 | industry | 2026-07-21 | during |
| 10 | JZ-D4-002 | 水电改造强制规范（国标摘要） | derived（已标注） | 2026-11-25 | during |
| 11 | JZ-STD-HYD-003 | 给水系统交付前必须通水试验并记录 | official | 2026-11-24 | during |
| 12 | JZ-STD-ACC-009 | T/CIDAA 007-2025新版验收交付标准与四类模板 | official | 2026-11-28 | during |
| 13 | JZ-STD-ACC-006 | 交付两书三层依据与保修期口径 | official | 2026-11-26 | during |
| 14 | LIV-DEC-023 | 装修验收不合格怎么办 | official | 2026-07-21 | post |
| 15 | LIV-DEC-CASE-088 | 隐蔽工程验收签字后漏水装修公司还管吗 | court | 2026-07-28 | post |
| 16 | JZ-RULE-002 | 隐蔽工程相邻损害警示：闭水试验与证据固定 | official | 2026-11-26 | post |
| 17 | JZ-POST-002 | 装修质保期限：法定 2 年 + 防水 5 年（最低） | official | 2026-11-30 | post |

结构：official 10 / industry 2 / court 1 / derived 4。derived 全部来自 `家装服务` 域，已在表中与 JSON `authority` 字段标注。

## 六、待补 3 项

| 编号 | 段 | 事项 | 原因 | 责任 | 期限 |
| :-- | :-- | :-- | :-- | :-- | :-- |
| P-01 | pre | 原始水电竣工图与物业改动备案 | 图纸在物业或原施工单位 | 业主 / 物业 | 复验前 |
| P-02 | during | 燃气管道改动书面确认 | 需燃气公司上门确认 | 业主 / 燃气公司 | 封槽前 |
| P-03 | post | 整改完成回执与复验排期 | 施工方未书面回执 | 施工方 | 整改后 48h 内 |

## 七、校验结果（全部通过）

- **entry id**：17/17 命中 `data/entries.json`；17/17 命中 `data/domains/家装服务.json`；无缺失、无分片错位；名称与库内逐字一致。
- **结构**：三段 `pre/during/post`；六维 `safety/health/function/craft/material/delivery`；每段判断口径 5 / 11 / 9 条（均 ≥3）。
- **证据拆分**：`evidence` 17 条，`source_url=/entry/{id}`，`definition` 均 ≥8 字，`lastVerified` 全为 `YYYY-MM-DD`。
- **凭证槽位**：全部标注「样例」或「待补」，`pending` 槽位不含 MPa/MΩ/mA 等读数，未编造数值。
- **待补节点**：3 个（`basis` 与 `field` 均空且带 `pendingReason`），与 `summary.pending_count`、`pending` 汇总一致。
- **脱敏**：无手机号、无门牌/单元/室号；客户「业主 A」、项目「望京板块某小区 · 90㎡ 两居」、编号 `FS-BJ-DECOR-XXXX`。
- **数字口径**：`library.total=6413`、`domains=37` 与 `_manifest.json`、分片实测一致。

复跑命令：`python3 /tmp/validate_decor_spec.py`（临时校验脚本，未入库）。
