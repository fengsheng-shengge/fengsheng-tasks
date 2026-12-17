# 风声 W1「止血」· LS11-109 收口回归验收表

- 目标：**online** · `https://fengsheng.tech`
- 仓库：`a5b77dc` · 分支 `trae/agent-d10539ed23843067` · Node v22.23.4
- 基线状态：**未合并状态**（101/102/104/106 的修复包尚未合并到当前基线；104 按合并后目标判定，因此当前为 FAIL）。
- 生成时间：2026-12-17T21:35:03+08:00
- 判定汇总：PASS 6 · FAIL 8 · BLOCKED 6 · NOT_RUN 4
- 运行命令：`qa/w1-regression/run.sh --target online`
- 只读说明：线上只做页面导航（GET/HEAD）；`/api/event` 的 POST 由页面自带 tracker 触发，测试端不构造写请求、不提交表单、不改生产数据。

## 判定口径（写死）

- BLOCKED / NOT_RUN 均不算通过。
- 13 页任一次 /api/event 返回 503 → LS11-101 FAIL。
- /data/truth.json 与 /api/knowledge-stats、/api/entries 不一致 → LS11-109 的「口径一致」项 BLOCKED；证据里同时保留各数字与差值，不静默取一个。
- LS11-102 本批只有三条验收：借用内容打标且 counts_to_profile=false、87→0、首题避开禁用示例且带借用提示；相关词条类型分布仅作观测，不参与 102 判定。
- LS11-104 只看 5 域卡片 scenes / exam_qs 是否达到合并后目标（DECOR 19/240，SPECIAL 18/240，TRANSACTION/ASSET/AFTER 18/240）；基线未合并，当前判 FAIL。
- /entry/<不存在id> 必须返回 404；返回 200 → LS11-106 FAIL。
- LS11-109 收口结论：前置 105/107/108 未出包 → BLOCKED；前置满足后，有 FAIL → FAIL；否则有 BLOCKED/NOT_RUN → BLOCKED；全 PASS 才 PASS。

## 词条口径对照（不静默取值）

| 来源 | 值 | HTTP |
| :--- | ---: | ---: |
| /data/truth.json | 6413 | 200 |
| /api/knowledge-stats | 6427 | 200 |
| /api/entries?limit=1 | 6427 | 200 |
| 首页渲染值（data-truth） | 6413（raw=6,413） | 200 |

> ⚠️ 历史差异：truth=6413，接口=6427，差 14 条。按判定口径，LS11-109 口径项记 **BLOCKED**，不取任一值当结论。

## 验收表

| 工单号 | 验收项 | 判定 | 证据字段 | 时间戳 |
| :--- | :--- | :---: | :--- | :--- |
| LS11-109 | scripts/check_data_contract.py 退出码=0 | **PASS** | exit=0; manifest: total=6427 domains=37 shards=6427 entries=6427; log=check_data_contract.log | 2026-12-17T21:35:03+08:00 |
| LS11-109 | scripts/smoke_test_worker.mjs 退出码=0 | **PASS** | exit=0; checks_pass=6; checks_fail=0; log=smoke_test_worker.log | 2026-12-17T21:35:03+08:00 |
| LS11-101 | 13 页 /api/event 无 503 | **FAIL** | 503_pages=10; 503_hits=10; not_sent_pages=/scene/,/reports/; no_request_pages=/reports/; sent_no_response=/scene/; no_request_bad=none; isolated_sessions=true; /=200; /scene/=none; /knowledge/=503; /knowledge/quiz/=503; /knowledge/atlas/=503; /academy/=503; /academy/exam/=503; /academy/practice/=503; /dictionary/=503; /entry/?id=PRE-CONT-001=503; /trust-package/=503; /about/=503; /reports/=none | 2026-12-17T21:35:03+08:00 |
| LS11-101 | 页面无 /api/event 503 控制台告警 | **FAIL** | alerts=10; /knowledge/: warning: [tracker] /api/event 503：进入 30s 退避，退避结束后补发 pending \| /knowledge/quiz/: warning: [tracker] /api/event 503：进入 30s 退避，退避结束后补发 pending \| /knowledge/atlas/: warning: [tracker] /api/event 503：进入 30s 退避，退避结束后补发 pending | 2026-12-17T21:35:03+08:00 |
| LS11-102 | 借用内容打标且 counts_to_profile=false | **BLOCKED** | 待 102 合并后复验；线上 related 字段=id,name,oneLineAnswer,relation,weight,entryType,severity,priority,layer,subScene,reference; counts_to_profile_present=no | 2026-12-17T21:35:03+08:00 |
| LS11-102 | 借用内容计数 87→0 | **BLOCKED** | 待 102 合并后复验；线上无 87 计数口径，需开发给出合并前后计数证据 | 2026-12-17T21:35:03+08:00 |
| LS11-102 | 首题避开禁用示例且带借用提示 | **BLOCKED** | 待 102 合并后复验；需首题样本与借用提示的页面/接口证据 | 2026-12-17T21:35:03+08:00 |
| LS11-103 | W1 工单验收项（任务书未提供口径） | **NOT_RUN** | 任务说明只给出 101/102/104/105/106/107/108，103 无验收口径，未擅自假设 | 2026-12-17T21:35:03+08:00 |
| LS11-104 | 5 域卡片 scenes 达到合并后目标（DECOR 19；其余 18） | **FAIL** | actual_scenes=DECOR:6,SPECIAL:4,TRANSACTION:18,ASSET:18,AFTER:18; expected_scenes=DECOR:19,SPECIAL:18,TRANSACTION:18,ASSET:18,AFTER:18; mismatched=DECOR:6≠19,SPECIAL:4≠18; note=基线为未合并状态，当前为合并前值 | 2026-12-17T21:35:03+08:00 |
| LS11-104 | 5 域卡片 exam_qs 达到合并后目标（均 240） | **FAIL** | actual_exam=DECOR:120,SPECIAL:30,TRANSACTION:240,ASSET:240,AFTER:240; expected_exam=均240; mismatched=DECOR:120≠240,SPECIAL:30≠240; note=基线为未合并状态，当前为合并前值 | 2026-12-17T21:35:03+08:00 |
| LS11-105 | 交互四项（触控/页签/跳转等） | **NOT_RUN** | 需人工或交互脚本；本包只做只读加载回归，105 尚未出包 | 2026-12-17T21:35:03+08:00 |
| LS11-106 | 13 页 canonical 存在（/reports/ 按 #449 例外） | **FAIL** | present=10/13; missing=/scene/,/trust-package/; exempt=/reports/ | 2026-12-17T21:35:03+08:00 |
| LS11-106 | 13 页 meta description 非空 | **FAIL** | present=11/13; missing=/,/trust-package/ | 2026-12-17T21:35:03+08:00 |
| LS11-106 | /entry/<不存在id> 页面级真 404 | **FAIL** | GET /entry/LS11-109-NO-SUCH-ID → HTTP 200; final=https://fengsheng.tech/entry/LS11-109-NO-SUCH-ID | 2026-12-17T21:35:03+08:00 |
| LS11-106 | /api/entry?id=<不存在id> 接口级 404 | **PASS** | GET /api/entry?id=LS11-109-NO-SUCH-ID → HTTP 404; body={"error":"Entry not found","id":"LS11-109-NO-SUCH-ID"} | 2026-12-17T21:35:03+08:00 |
| LS11-107 | 考核岗位区性能（TTFB/DCL/Load 观测） | **NOT_RUN** | 无性能阈值且 107 未出包；ttfb=510ms; dcl=2444ms; load=2445ms | 2026-12-17T21:35:03+08:00 |
| LS11-108 | 考试刷新提示 | **NOT_RUN** | 需交互验证刷新/离开提示；108 未出包 | 2026-12-17T21:35:03+08:00 |
| LS11-109 | 13 页状态码均 200 | **PASS** | ok=13/13; non200=none | 2026-12-17T21:35:03+08:00 |
| LS11-109 | 13 页 console error 总数=0 | **FAIL** | errors=10; pages=/knowledge/:1,/knowledge/quiz/:1,/knowledge/atlas/:1,/academy/:1,/academy/exam/:1,/academy/practice/:1,/dictionary/:1,/entry/?id=PRE-CONT-001:1,/trust-package/:1,/about/:1; sample=/knowledge/: network: Failed to load resource: the server responded with a status of 503 () \| /knowledge/quiz/: network: Failed to load resource: the server responded with a status of 503 () \| /knowledge/atlas/: network: Failed to load resource: the server responded with a status of 503 () \| /academy/: network: Failed to load resource: the server responded with a status of 503 () | 2026-12-17T21:35:03+08:00 |
| LS11-109 | sitemap 逐条状态码无 4xx/5xx/超时 | **PASS** | sitemap HTTP 200; total=38; 200=38; 3xx=0; 4xx=0; 5xx=0; timeout/err=0; non200=none | 2026-12-17T21:35:03+08:00 |
| LS11-109 | 词条口径三处一致（truth/stats/页面） | **BLOCKED** | truth=6413(HTTP 200); stats=6427(HTTP 200); entries=6427(HTTP 200); page=6413(raw=6,413); delta_truth_stats=14 | 2026-12-17T21:35:03+08:00 |
| LS11-109 | 历史差异 6,413 vs 6,427 已显式登记 | **PASS** | truth=6413; api=6427; delta=14; 两值均保留，未静默取一个 | 2026-12-17T21:35:03+08:00 |
| LS11-109 | 收口前置：105/107/108 已出包并合并 | **BLOCKED** | 任务说明明确 105/107/108 尚未出包；109 不得在缺项时判通过 | 2026-12-17T21:35:03+08:00 |
| LS11-109 | W1 收口结论 | **BLOCKED** | 前置=105/107/108未出包→BLOCKED; 除本行外 FAIL=8; BLOCKED/NOT_RUN=9; 明细见本表；日期=2026-12-17T21:35:03+08:00 | 2026-12-17T21:35:03+08:00 |

## 观测项（非本批验收）

| 观测项 | 结果 | 证据字段 | 时间戳 |
| :--- | :---: | :--- | :--- |
| 相关词条类型分布（LAW 7/10，同类型≤2 未生效） | 观测 | HTTP 200; count=10; annotated=10; max_same_type=7; types=LAW:7,RISK:1,PROC:2; 说明=该口径不属于 W1-102 本批验收，仅作现状观测 | 2026-12-17T21:35:03+08:00 |
| 画像隔离：clientType 过滤抽样无串画像（非 102 本批三条验收） | 观测 | buyer:HTTP200/total=3516/sampled=20/bad=0; renter:HTTP200/total=863/sampled=20/bad=0; seller:HTTP200/total=1695/sampled=20/bad=0; landlord:HTTP200/total=1990/sampled=20/bad=0; overall=no_cross_profile_in_sample | 2026-12-17T21:35:03+08:00 |

> 观测项不参与 LS11-102 判定，也不计入 PASS/FAIL/BLOCKED/NOT_RUN 汇总。

## 13 页探测明细

| 页面 | 路径 | 状态码 | /api/event | canonical | description | console error | truth 渲染 | TTFB/DCL/Load (ms) |
| :--- | :--- | ---: | :--- | :---: | :---: | ---: | ---: | :--- |
| 首页 | `/` | 200 | 200 | 有 | 无 | 0 | 6,413|6,413 | 1464/3130/3911 |
| 场景导航 | `/scene/` | 200 | none | 无 | 有 | 0 | — | 653/966/1125 |
| 知识底座 | `/knowledge/` | 200 | 503 | 有 | 有 | 1 | 6,413 | 496/1220/3153 |
| 知识测验 | `/knowledge/quiz/` | 200 | 503 | 有 | 有 | 1 | — | 239/756/1012 |
| 知识图谱 | `/knowledge/atlas/` | 200 | 503 | 有 | 有 | 1 | 6,413|6,413|6,413|6,413|6,413|6,413|6,413|6,413|6,413|6,413 | 242/3185/3186 |
| 学习成长中心 | `/academy/` | 200 | 503 | 有 | 有 | 1 | — | 443/3143/3144 |
| 岗位考核 | `/academy/exam/` | 200 | 503 | 有 | 有 | 1 | — | 510/2444/2445 |
| 场景练习 | `/academy/practice/` | 200 | 503 | 有 | 有 | 1 | — | 236/1754/1764 |
| 数据字典 | `/dictionary/` | 200 | 503 | 有 | 有 | 1 | 6,413|6,413 | 238/2288/2294 |
| 词条详情（PRE-CONT-001） | `/entry/?id=PRE-CONT-001` | 200 | 503 | 有 | 有 | 1 | — | 244/2053/2274 |
| 信任包 | `/trust-package/` | 200 | 503 | 无 | 无 | 1 | — | 452/1340/1515 |
| 关于 | `/about/` | 200 | 503 | 有 | 有 | 1 | 6,413 | 451/912/1103 |
| 场景报告 | `/reports/` | 200 | none | 无 | 有 | 0 | — | 308/4521/4522 |

## sitemap 统计

- sitemap HTTP：200
- 条数：38 · 200：38 · 3xx：0 · 4xx：0 · 5xx：0 · 超时/错误：0
- 非 200：无

## 仓库闸门输出

```text
$ python3 scripts/check_data_contract.py  → exit 0
manifest: total=6427 domains=37 shards=6427 entries=6427
新域字段: subScene=6427, trade_class=0, trade_parent=0, domain_source=0, dispute_not_migrated=0（缺失 trade_class,trade_parent,domain_source,dispute_not_migrated，迁移期允许）
✅ 数据契约校验通过

$ node scripts/smoke_test_worker.mjs  → exit 0
manifest total=6427 domains=37 first=OWN
  ✅ GET /api/knowledge-stats: HTTP 200, total_entries=6427, domains=37
  ✅ GET /api/entries?limit=10000: HTTP 200, total=6427, entries=6427
  ✅ GET /api/entry?id=: HTTP 200, id=OWN-DSP-014
  ✅ GET /api/search?q=: HTTP 200, q=房屋, total=2192
  ✅ GET /api/entries?domain=: HTTP 200, domain=OWN, total=174

✅ Worker 冒烟测试全部通过
```

> 原始数据：`raw.json`；逐页：`page-probes.csv`；sitemap 逐条：`sitemap-status.csv`；观测项：`observations.csv`；脚本日志：`logs/`。
