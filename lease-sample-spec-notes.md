# 租赁首次看房（l2）报告内容定义 · 一页说明

配套文件：[lease-sample-spec.json](computer:///workspace/fengsheng-tasks-cukv8w7t/lease-sample-spec.json)（`fs.report.sample.v2` 结构，17 条真实词条）
范围：只出定义，不改线上页面、不新增路由、不提交、不合并。

## 1. 场景假设

| 项 | 取值 |
| :--- | :--- |
| 场景 | 租赁首次看房，经纪人带租客看房 |
| 客户 | 租客 A（首次在京租房，无姓名/电话/单位） |
| 房源 | 望京板块某小区 · 1 室 1 厅 · 60㎡ · 中楼层板楼 · 南向（门牌与业主脱敏） |
| 场次 | 首看，现场约 65 分钟（15:00–16:05），租客本人到场 |
| 三段 | 看房前（需求、预算、入住时间、资质）→ 看房中（房屋状况、费用、权属、设施、安全健康）→ 看房后（异议、待补、签约动作） |
| 六维分布 | 安全/健康/费用/权属/设施 落在「看房中」现场观察；合约 落在「看房后」签约动作前条款预审（5+1） |
| 凭证 | 只给槽位：照片 `PH-xx`、读数 `RD-xx`、记录号 `REC-xx`；`样例`=结构演示不填数值，`待补`=现场或第三方未取得 |

## 2. 编码对齐

| 字段 | 取值 | 依据 |
| :--- | :--- | :--- |
| `domain` | `TRANSACTION` | [domain-config.js](file:///workspace/fengsheng-tasks-cukv8w7t/js/domain-config.js#L88-L97) 仅 TRANSACTION/DECOR/SPECIAL 三域，租赁管家 `R-lease` 的 `posKey=LEASE` 挂在 TRANSACTION；`data/v3/dimensions_multi.json` 的 `TRANSACTION.positions` 同样含 `LEASE` |
| `position` | `LEASE` | 同上；对应岗位「租赁管家」 |
| `scene` | `l2` | [service_stages.v1.json](file:///workspace/fengsheng-tasks-cukv8w7t/data/dictionaries/service_stages.v1.json) 租赁线 `l1–l6`，`l2=租赁带看`，`status=provisional`；`data/truth.json` 中 `l2` 命中 336 条 |
| `library` | 6413 条 / 37 域 / 2026-12-16 | `data/entries.json` 实际条目数与 `data/truth.json` 一致，不另写数字 |

假设与偏差说明：
- **首看 = l2**（租赁带看），不是 l1（获客与需求匹配）、也不是 l3（条件磋商）；若业务口径把首看并入 l1，只需改 `scene/sceneName`，条目与六维不动。
- `l1–l6` 状态是 `provisional`，名称是当前工作定义，编码本身已可用（字典 notes 原文）。
- 仓库**没有** `data/domains/租赁.json`：租赁词条分布在 `租住.json`(200)、`租房.json`(20)、`房东出租.json`(25)。本次 17 条落在 `租住.json`(14) 与 `房东出租.json`(3)。
- 仓库只注册了 `/reports/sample-b3` 路由，没有租赁样例页；本文件是定义稿，不对应线上 URL。

## 3. 六维（结论 / 判断口径 / 凭证槽位）

| 维度 | 结论（现场口径） | 判断口径 entry id | 凭证槽位 | 段 |
| :--- | :--- | :--- | :--- | :--- |
| 安全 | 门禁与单元门可闭合、疏散通道可用；燃气软管与热水器排烟目测无破损，配电箱未见私拉 | RENT-095、RENT-106 | 照片 PH-01（样例） | 看房中 |
| 健康 | 南向客厅采光覆盖主要活动区；临街关窗仍有车流声，夜间复听；新装修提示甲醛自测 | RENT-057 | 读数 RD-02（待补） | 看房中 |
| 费用 | 物业费/采暖费/水电气计价当场问清，三表底数抄录并双方签字 | RENT-011、RENT-022 | 记录 REC-03（样例） | 看房中 |
| 权属 | 产权人与签约人一致、转租有书面授权；查档与欠费未取前不下「无瑕疵」结论 | RENT-040、P1-A4-017 | 记录 REC-04（待补） | 看房中 |
| 设施 | 空调/洗衣机/热水器/燃气灶按清单试机，品牌成色拍照，配置写进合同附件 | RENT-090 | 照片 PH-05（样例） | 看房中 |
| 合约 | 一律书面 + 六项必备条款逐条过；押金写明金额、退还节点与扣减情形 | OWN-LND-016、OWN-LND-013、OWN-LND-014 | 记录 REC-06（样例） | 看房后 |

每维均给出「结论（observation）→ 判断口径（basis 真实 entry id + basis_detail 的 name/authority/lastVerified）→ 现场凭证（field 槽位）」，与 rev3 的「判断口径与现场证据分开」一致；无凭证的维度不写结论，直接标待补。`basis_detail` 由 `data/entries.json` 程序化回填，与 `basis` 逐条对齐，避免两处漂移。

## 4. 条目清单（17 条，按段）

| entry id | 名称 | 类型 | authority | lastVerified | 段 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| RENT-018 | 第一次租房要注意什么 | PROC | derived | 2026-09-08 | 看房前 |
| RENT-009 | 租房押金一般多少 | TERM | industry | 2026-09-08 | 看房前 |
| RENT-162 | 租房子能不能要求免租期 | PROC | derived | 2026-09-08 | 看房前 |
| RENT-082 | 租房为什么房东要求看征信 | TERM | industry | 2026-09-08 | 看房前 |
| P1-A4-017 | 遇到二房东租房怎么保护自己 | RISK | court | 2026-08-04 | 看房前 |
| RENT-106 | 租房前要不要自己先体检房子（验房清单） | PROC | derived | 2026-09-08 | 看房中 |
| RENT-011 | 租房要交物业费吗 | TERM | industry | 2026-09-08 | 看房中 |
| RENT-022 | 租房水电气怎么算合理 | RISK | derived | 2026-09-08 | 看房中 |
| RENT-040 | 租房怎么核验房源真实性防诈骗 | RISK | derived | 2026-09-08 | 看房中 |
| RENT-090 | 租房空调洗衣机等可以要求房东配吗 | PROC | derived | 2026-09-08 | 看房中 |
| RENT-057 | 租房家具甲醛超标怎么办 | RISK | derived | 2026-09-08 | 看房中 |
| RENT-095 | 租房期间煤燃气泄漏的紧急处理 | RISK | derived | 2026-09-08 | 看房中 |
| RENT-078 | 租房交定金没签合同能退吗 | RISK | derived | 2026-09-08 | 看房后 |
| RENT-023 | 租房网签备案有什么好处 | POL | official | 2026-09-08 | 看房后 |
| OWN-LND-016 | 租赁合同必备条款有哪些 | LAW | official | 2026-08-05 | 看房后 |
| OWN-LND-013 | 租赁合同必须书面吗 | LAW | official | 2026-08-05 | 看房后 |
| OWN-LND-014 | 押金收多少合理 | LAW | official | 2026-08-05 | 看房后 |

权威度分布：official 4、court 1、industry 3、derived 9（derived 逐条在 `evidence[].derived` 标 `true`，并在 JSON 里保留 authority 原值）。租赁线官方/法院词条集中在合同、押金、备案，看房现场操作类目前多为 derived——这是库内分布事实，未为凑比例改写来源。

## 5. 待补（3 项，与需求示例一致）

| 编号 | 待补项 | 缺口 | 阻塞 | 补齐形式 |
| :--- | :--- | :--- | :--- | :--- |
| P-01 | 产权核验 | 未取得不动产查档回执与权属页，抵押/查封/共有无法确认 | 定金与签约动作 | 查档回执编号（记录号槽位） |
| P-02 | 物业欠费 | 未取得物业费结清证明与历史欠费记录 | 合同费用条款锁定 | 结清证明编号（记录号槽位） |
| P-03 | 燃气过户 | 户名过户与表底确认未办理 | 入住交接清单 | 过户单号 + 表底（记录号/读数槽位） |

## 6. entry id 校验结果（全部通过）

校验口径：`data/entries.json`（6413 条）+ `data/domains/*.json` 分片双查，name/authority/lastVerified 原样取自库内，非改写。

| 校验项 | 结果 |
| :--- | :--- |
| 17 个 id 在 `data/entries.json` 存在 | 17/17 PASS |
| 17 个 id 在 domains 分片存在 | 17/17 PASS（租住 14 + 房东出租 3） |
| evidence 与 sections 引用 id 完全一致 | PASS（无多余、无缺失） |
| 每段条目数 ≥3 | PASS（5 / 7 / 6） |
| 六维齐全且每维有 observation + basis + field | PASS（安全/健康/费用/权属/设施/合约） |
| 六维 `basis_detail` 与 `basis` 一致、且 name/authority 与库内相同 | PASS |
| 条目既有依据或显式待补 | PASS |
| 凭证槽位无具体测量数值（dB/m³/lx/mg/元） | PASS（只写槽位与「样例/待补」） |
| 无真实姓名、电话、门牌、业主信息 | PASS（租客 A / 望京板块某小区 / 门牌脱敏） |

> 输出路径说明：按交付约束写在当前工作区 `/workspace/fengsheng-tasks-cukv8w7t/lease-sample-spec.json`；请求中的 `/workspace/lease-sample-spec.json` 为同一文件的根目录简写。
