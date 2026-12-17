# 风声 W1「止血」· LS11-109 收口回归验收表

- 目标：**online** · `https://fengsheng.tech`
- 仓库：`c90c324` · 分支 `trae/agent-d10539ed23843067` · Node v22.23.4
- 生成时间：2026-12-17T21:21:45+08:00
- 判定汇总：PASS 9 · FAIL 8 · BLOCKED 3 · NOT_RUN 4
- 运行命令：`qa/w1-regression/run.sh --target online`
- 只读说明：线上只做页面导航（GET/HEAD）；`/api/event` 的 POST 由页面自带 tracker 触发，测试端不构造写请求、不提交表单、不改生产数据。

## 判定口径（写死）

- BLOCKED / NOT_RUN 均不算通过。
- 13 页任一次 /api/event 返回 503 → LS11-101 FAIL。
- /data/truth.json 与 /api/knowledge-stats、/api/entries 不一致 → LS11-102 与 LS11-109 的「口径一致」项 BLOCKED；证据里同时保留各数字与差值，不静默取一个。
- /entry/<不存在id> 必须返回 404；返回 200 → LS11-106 FAIL。
- LS11-109 收口结论：有 FAIL → FAIL；否则有 BLOCKED/NOT_RUN → BLOCKED；全 PASS 才 PASS。

## 词条口径对照（不静默取值）

| 来源 | 值 | HTTP |
| :--- | ---: | ---: |
| /data/truth.json | 6413 | 200 |
| /api/knowledge-stats | 6427 | 200 |
| /api/entries?limit=1 | 6427 | 200 |
| 首页渲染值（data-truth） | 6413（raw=6,413） | 200 |

> ⚠️ 历史差异：truth=6413，接口=6427，差 14 条。按判定口径，LS11-102 / LS11-109 口径项记 **BLOCKED**，不取任一值当结论。

## 验收表

| 工单号 | 验收项 | 判定 | 证据字段 | 时间戳 |
| :--- | :--- | :---: | :--- | :--- |
| LS11-109 | scripts/check_data_contract.py 退出码=0 | **PASS** | exit=0; manifest: total=6427 domains=37 shards=6427 entries=6427; log=check_data_contract.log | 2026-12-17T21:21:45+08:00 |
| LS11-109 | scripts/smoke_test_worker.mjs 退出码=0 | **PASS** | exit=0; checks_pass=6; checks_fail=0; log=smoke_test_worker.log | 2026-12-17T21:21:45+08:00 |
| LS11-101 | 13 页 /api/event 无 503 | **FAIL** | 503_pages=11; 503_hits=11; not_sent_pages=/reports/; no_request_pages=/reports/; sent_no_response=none; no_request_bad=none; isolated_sessions=true; /=200; /scene/=503; /knowledge/=503; /knowledge/quiz/=503; /knowledge/atlas/=503; /academy/=503; /academy/exam/=503; /academy/practice/=503; /dictionary/=503; /entry/?id=PRE-CONT-001=503; /trust-package/=503; /about/=503; /reports/=none | 2026-12-17T21:21:45+08:00 |
| LS11-101 | 页面无 /api/event 503 控制台告警 | **FAIL** | alerts=11; /scene/: warning: [tracker] /api/event 503：进入 30s 退避，退避结束后补发 pending \| /knowledge/: warning: [tracker] /api/event 503：进入 30s 退避，退避结束后补发 pending \| /knowledge/quiz/: warning: [tracker] /api/event 503：进入 30s 退避，退避结束后补发 pending | 2026-12-17T21:21:45+08:00 |
| LS11-102 | 词条口径 truth/stats/entries/页面 四处一致 | **BLOCKED** | truth=6413(HTTP 200); stats=6427(HTTP 200); entries=6427(HTTP 200); page=6413(raw=6,413); delta_truth_stats=14 | 2026-12-17T21:21:45+08:00 |
| LS11-102 | 借用内容标注：related 每条有 reference 布尔且同类型≤2 | **FAIL** | HTTP 200; count=10; annotated=10; max_same_type=7; types=LAW:7,RISK:1,PROC:2 | 2026-12-17T21:21:45+08:00 |
| LS11-102 | 画像隔离：clientType 过滤抽样无串画像 | **PASS** | buyer:HTTP200/total=3516/sampled=20/bad=0; renter:HTTP200/total=863/sampled=20/bad=0; seller:HTTP200/total=1695/sampled=20/bad=0; landlord:HTTP200/total=1990/sampled=20/bad=0 | 2026-12-17T21:21:45+08:00 |
| LS11-103 | W1 工单验收项（任务书未提供口径） | **NOT_RUN** | 任务说明只给出 101/102/104/105/106/107/108，103 无验收口径，未擅自假设 | 2026-12-17T21:21:45+08:00 |
| LS11-104 | /academy/ 卡片数字读 data/academy-counts.json | **PASS** | HTTP 200; slots=7; rendered=hard_dims=7,soft_dims=5,core_courses=12,core_chapters=58,ext_courses=0; config=core_courses:12,core_chapters:58,hard_dims:7,soft_dims:5,ext_courses:0; mismatched=none; missing=none | 2026-12-17T21:21:45+08:00 |
| LS11-104 | /academy/ 无计数占位符残留 | **PASS** | placeholder_left=0; slots=7 | 2026-12-17T21:21:45+08:00 |
| LS11-105 | 交互四项（触控/页签/跳转等） | **NOT_RUN** | 需人工或交互脚本；本包只做只读加载回归，105 尚未出包 | 2026-12-17T21:21:45+08:00 |
| LS11-106 | 13 页 canonical 存在（/reports/ 按 #449 例外） | **FAIL** | present=10/13; missing=/scene/,/trust-package/; exempt=/reports/ | 2026-12-17T21:21:45+08:00 |
| LS11-106 | 13 页 meta description 非空 | **FAIL** | present=11/13; missing=/,/trust-package/ | 2026-12-17T21:21:45+08:00 |
| LS11-106 | /entry/<不存在id> 页面级真 404 | **FAIL** | GET /entry/LS11-109-NO-SUCH-ID → HTTP 200; final=https://fengsheng.tech/entry/LS11-109-NO-SUCH-ID | 2026-12-17T21:21:45+08:00 |
| LS11-106 | /api/entry?id=<不存在id> 接口级 404 | **PASS** | GET /api/entry?id=LS11-109-NO-SUCH-ID → HTTP 404; body={"error":"Entry not found","id":"LS11-109-NO-SUCH-ID"} | 2026-12-17T21:21:45+08:00 |
| LS11-107 | 考核岗位区性能（TTFB/DCL/Load 观测） | **NOT_RUN** | 无性能阈值且 107 未出包；ttfb=235ms; dcl=2452ms; load=2454ms | 2026-12-17T21:21:45+08:00 |
| LS11-108 | 考试刷新提示 | **NOT_RUN** | 需交互验证刷新/离开提示；108 未出包 | 2026-12-17T21:21:45+08:00 |
| LS11-109 | 13 页状态码均 200 | **PASS** | ok=13/13; non200=none | 2026-12-17T21:21:45+08:00 |
| LS11-109 | 13 页 console error 总数=0 | **FAIL** | errors=11; pages=/scene/:1,/knowledge/:1,/knowledge/quiz/:1,/knowledge/atlas/:1,/academy/:1,/academy/exam/:1,/academy/practice/:1,/dictionary/:1,/entry/?id=PRE-CONT-001:1,/trust-package/:1,/about/:1; sample=/scene/: network: Failed to load resource: the server responded with a status of 503 () \| /knowledge/: network: Failed to load resource: the server responded with a status of 503 () \| /knowledge/quiz/: network: Failed to load resource: the server responded with a status of 503 () \| /knowledge/atlas/: network: Failed to load resource: the server responded with a status of 503 () | 2026-12-17T21:21:45+08:00 |
| LS11-109 | sitemap 逐条状态码无 4xx/5xx/超时 | **PASS** | sitemap HTTP 200; total=38; 200=38; 3xx=0; 4xx=0; 5xx=0; timeout/err=0; non200=none | 2026-12-17T21:21:45+08:00 |
| LS11-109 | 词条口径三处一致（truth/stats/页面） | **BLOCKED** | truth=6413(HTTP 200); stats=6427(HTTP 200); entries=6427(HTTP 200); page=6413(raw=6,413); delta_truth_stats=14 | 2026-12-17T21:21:45+08:00 |
| LS11-109 | 历史差异 6,413 vs 6,427 已显式登记 | **PASS** | truth=6413; api=6427; delta=14; 两值均保留，未静默取一个 | 2026-12-17T21:21:45+08:00 |
| LS11-109 | 收口前置：105/107/108 已出包并合并 | **BLOCKED** | 任务说明明确 105/107/108 尚未出包；109 不得在缺项时判通过 | 2026-12-17T21:21:45+08:00 |
| LS11-109 | W1 收口结论 | **FAIL** | 除本行外 FAIL=7; BLOCKED/NOT_RUN=7; 明细见本表；日期=2026-12-17T21:21:45+08:00 | 2026-12-17T21:21:45+08:00 |

## 13 页探测明细

| 页面 | 路径 | 状态码 | /api/event | canonical | description | console error | truth 渲染 | TTFB/DCL/Load (ms) |
| :--- | :--- | ---: | :--- | :---: | :---: | ---: | ---: | :--- |
| 首页 | `/` | 200 | 200 | 有 | 无 | 0 | 6,413|6,413 | 1014/4297/5750 |
| 场景导航 | `/scene/` | 200 | 503 | 无 | 有 | 1 | — | 463/1206/1382 |
| 知识底座 | `/knowledge/` | 200 | 503 | 有 | 有 | 1 | 6,413 | 260/1761/2367 |
| 知识测验 | `/knowledge/quiz/` | 200 | 503 | 有 | 有 | 1 | — | 236/714/894 |
| 知识图谱 | `/knowledge/atlas/` | 200 | 503 | 有 | 有 | 1 | 6,413|6,413|6,413|6,413|6,413|6,413|6,413|6,413|6,413|6,413 | 244/1974/1979 |
| 学习成长中心 | `/academy/` | 200 | 503 | 有 | 有 | 1 | — | 230/3271/3272 |
| 岗位考核 | `/academy/exam/` | 200 | 503 | 有 | 有 | 1 | — | 235/2452/2454 |
| 场景练习 | `/academy/practice/` | 200 | 503 | 有 | 有 | 1 | — | 234/1357/1366 |
| 数据字典 | `/dictionary/` | 200 | 503 | 有 | 有 | 1 | 6,413|6,413 | 433/1161/1163 |
| 词条详情（PRE-CONT-001） | `/entry/?id=PRE-CONT-001` | 200 | 503 | 有 | 有 | 1 | — | 237/1233/1813 |
| 信任包 | `/trust-package/` | 200 | 503 | 无 | 无 | 1 | — | 234/799/979 |
| 关于 | `/about/` | 200 | 503 | 有 | 有 | 1 | 6,413 | 228/965/1156 |
| 场景报告 | `/reports/` | 200 | none | 无 | 有 | 0 | — | 239/4349/4350 |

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

> 原始数据：`raw.json`；逐页：`page-probes.csv`；sitemap 逐条：`sitemap-status.csv`；脚本日志：`logs/`。
