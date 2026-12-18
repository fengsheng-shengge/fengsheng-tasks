# PENDING_REVIEW 两组补丁 · 独立复验报告

- 复验人：测试工程师
- 日期：2026-12-18
- 基座：`1da11be`（fix: 上线走查：话术风险边界、搜索错配与移动导航修复 #487）
- 复验原则：**不采信包内 `VERIFICATION.md` / `apply-check.log` / `tests.log`**，全部在本沙箱重新导出、重新执行、重新取证
- 结论：**两组补丁均通过，无阻断项**；另有 2 条口径/实现观察项（非阻断）、若干环境限制未覆盖项，见第 6 节

## 0. 复验环境与方法

| 项 | 做法 |
| :--- | :--- |
| 基座取得 | 本沙箱仓库初始只有 `5702f7a` 单提交，`1da11be` 不存在；执行 `git fetch origin 1da11be...` 后 `git archive` 导出纯净树 `/tmp/fsbase`（工作区未切换分支、未改任何文件） |
| 变体树 | 由同一份 base 各复制一份：`fs-acad`（学院包）、`fs-w1`（Worker 0001）、`fs-w2`（0002）、`fs-w12`（0001+0002）、`fs-all`（三包合并） |
| Worker 验证 | 用真实 `_worker.js` 起本地 HTTP 服务（`env.ASSETS` 用磁盘模拟 Pages 静态托管），**真实 `curl -A`** 打全链路（限流、UA 拦截、门禁、深链、静态兜底） |
| 学院页验证 | 真实 Chrome headless（`/opt/google/chrome/chrome`）+ CDP：1440×900 / 360×740，采集首屏文本、`scrollWidth`、console error、exception、4xx 响应、失败请求 |
| 补丁校验 | 自行 `sha256sum` 比对任务书前缀 |
| 环境 | Node v22.23.4 / Python 3.13.5 / Chrome 本机 headless |

原始证据见同仓 `复验证据_20261218/`（请求矩阵 TSV、浏览器测量 JSON、两个闸门日志）。

## 1. 补丁完整性与 `git apply --check`

| 补丁 | 实测 sha256 | 与任务书一致 | 单独 check | 合并 check |
| :--- | :--- | :--- | :--- | :--- |
| 学院 `0001-fix-academy-hero-position-combos.patch` | `699979a7767b93a0e4c40310f199202527edbcca22b77630ee70f43c61b5dcbe` | 是 | 0 | 0（三包合并） |
| Worker `0001-worker-baiduspider-allow-public.patch` | `c9e7147d7e5af83c69f9e69430db8b70b5e5f93c71a0534671de2ff2703a3dd4` | 是 | 0 | 0 |
| Worker `0002-worker-entry-deeplink-404.patch` | `4c00927715041411f4d3333cffd0524830f18ac76f87ce3df30789907e58857b` | 是 | 0 | 0 |

- Worker 两包正序（0001→0002）与反序（0002→0001）均 apply 成功，终态 `_worker.js` sha256 完全相同：`ae9c312ab7050f8789daf16179b18005c2ebc201f89d8f08898e2fb257c2899a`（与包内声明一致，但本值为我本地独立计算）。
- 学院包只改动 `academy/index.html` 与 `tests/fixtures/arch-contract-baseline.json` 两个文件（`diff -rq` 核实，无越界改动）。
- 三包合并态与 Worker 两包合并态的 `_worker.js` 相同（学院包不触 Worker），响应矩阵逐行 diff 完全一致。
- ESM 语法：五棵树 `_worker.js` 复制为 `.mjs` 后 `node --check` 全部通过。
- 顺带核对当前 main（`5702f7a`，含 #488）：三个补丁 `git apply --check` 同样全部 0，未因 #488 产生上下文冲突，可直接落到最新 main 再复跑闸门。

## 2. 一、学院岗位数补丁

### 2.1 首屏显示（真实 Chrome，未拦截任何请求）

| 视口 | hero-trust 实测文本 | `#heroPositionCombos` | 判定 |
| :--- | :--- | :--- | :--- |
| 1440×900 | `5 个服务领域 · 15 个领域岗位组合 · 硬 7 维 + 软 5 维 · 240 道考试题库` | `15` | 通过 |
| 360×740 | 同上 | `15` | 通过 |

### 2.2 横向溢出与控制台

| 视口 | innerWidth | docScrollWidth | bodyScrollWidth | 溢出元素数 | console error | JS exception | 4xx 响应 | 失败请求 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1440×900 | 1440 | 1425 | 1425 | 0 | 0 | 0 | 0 | 0 |
| 360×740 | 360 | 360 | 360 | 0 | 0 | 0 | 0 | 0 |

`1425 < 1440` 为滚动条占位，非溢出。360 档 `scrollWidth == innerWidth`，无横向滚动。

### 2.3 取不到 `dimensions_multi.json` 时回退 15（两种失效方式都测）

| 失效方式 | 视口 | 组合数显示 | 溢出 | console error | 备注 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 服务端对该 JSON 返回 404 | 360×740 | `15` | 无 | 0 | 仅 1 条 404 资源记录（资源真缺失时的原生表现），无 JS 异常 |
| 服务端对该 JSON 返回 404 | 1440×900 | `15` | 无 | 0 | 同上 |
| 浏览器网络层阻断（`Network.setBlockedURLs`） | 360×740 | `15` | 无 | 0 | 2 条 `blockedReason: inspector` 记录，属阻断本身 |

结论：断网/读不到时回退 15 成立，且不产生 JS 报错。

### 2.4 运行时绑定证明（排除「只是静态 15 恰好相等」）

在**测试服务端**对同一 URL 注入第 16 条岗位（仅改测试响应，未改仓库 `data/`）：

| 场景 | 首屏显示 |
| :--- | :--- |
| 正常（权威表 15） | `15 个领域岗位组合` |
| 测试注入 16 条 | `16 个领域岗位组合` |

证明数字确实来自 `data/v3/dimensions_multi.json` 的运行时统计，静态 15 只作兜底；`5 个服务领域` 保持静态属已登记口径。

### 2.5 学院包相关回归

| 命令 | 结果 |
| :--- | :--- |
| `node tests/arch-validation.test.js`（base 与打补丁树各跑一次） | 均 72 通过 / 0 失败（含「硬编码计数未绑定且未登记必须为零」与更新后的 `arch-contract-baseline.json` 条目） |
| `python3 scripts/check_data_contract.py` | 通过（total=6427 / domains=37 / shards=6427） |

## 3. 二、Worker 补丁 0001（Baiduspider 放行）

UA：`Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)`

### 3.1 公开内容页放行（通过）

| 请求 | 基座 `1da11be` | 打 0001 | 判定 |
| :--- | :--- | :--- | :--- |
| GET `/` | 403 `ai-scraper` | **200** | 通过 |
| GET `/wotu/` | 403 `ai-scraper` | **200** | 通过 |
| GET `/knowledge/` | 403 `ai-scraper` | **200** | 通过 |
| GET `/entry/OWN-DSP-014` | 403 `ai-scraper` | **200** | 通过 |
| GET `/entry/OWN-DSP-014/`（尾斜杠） | 403 | **200** | 通过 |
| HEAD `/wotu/` | — | **200** | 通过 |
| GET `/robots.txt`、`/sitemap.xml`、`/academy/`、`/about/`、`/knowledge/atlas/` | — | 均 200 | 通过 |

### 3.2 受保护 / 管理 / 内部路径仍拦截（通过）

| 请求（UA=Baiduspider） | 基座 | 打 0001 |
| :--- | :--- | :--- |
| `/dashboard`、`/dashboard/`、`/management`、`/management/` | 403 `ai-scraper` | **403 `baidu-protected`** |
| `/gate/`、`/design-prototype/`、`/dashboard-manager/`、`/agent-assessment/` | 403 | **403 `baidu-protected`** |
| `/docs/README.md`、`/fs-mini-program/package.json`、`/ralph_memory/`、`/ops/`、`/风声管理/`（URL 编码） | 403 | **403 `baidu-protected`** |
| POST `/wotu/`、PUT `/wotu/` | 403 `ai-scraper` | **403 `baidu-method`** |

### 3.3 其他 UA 规则未放宽（通过）

| 请求 | 基座 | 打 0001 |
| :--- | :--- | :--- |
| GPTBot `/wotu/` | 403 `ai-scraper` | 403 `ai-scraper` |
| python-requests `/wotu/` | 403 `ai-scraper` | 403 `ai-scraper` |
| Sogou spider `/wotu/` | 403 `ai-scraper` | 403 `ai-scraper` |
| sqlmap `/wotu/` | 403 `ua` | 403 `ua` |

### 3.4 普通 UA 对保护页仍 302 `/gate/`（通过）

| 请求（Chrome UA） | 结果 |
| :--- | :--- |
| `/dashboard` | 302 → `https://fengsheng.tech/gate/?next=%2Fdashboard%2F` |
| `/management` | 302 → `https://fengsheng.tech/gate/?next=%2Fmanagement%2F` |
| `/gate/`、`/`、`/wotu/`、`/knowledge/`、`/entry/OWN-DSP-014`、`/entry/` | 200 |

### 3.5 `/api/` 口径：**不是 403，但也不是本补丁放宽的**

| 请求（UA=Baiduspider） | 基座 `1da11be` | 打 0001 | 说明 |
| :--- | :--- | :--- | :--- |
| GET `/api/` | 404 JSON | 404 JSON | API 路径在 Layer 0.5 就 `isAPIPath=true`，UA 拦截整段跳过 |
| GET `/api/entries` | 401 JSON | 401 JSON | 走 Layer 8 鉴权，非 403 |
| GET `/mentor-api/ping` | 404 JSON | 404 JSON | 同上 |

即：验收表述「`/api/` 等仍 403」与实现/基线不符——API 路径从来不由 UA 层判定，实际是 401（鉴权）/404（兜底）。**这是基线既有语义，补丁未改动，不构成回归**；但补丁注释「私有 API 前缀仍 403」以及 `BAIDU_BLOCKED_PREFIXES` 里的 `/api/`、`/mentor-api/` 两项对 `/api/...` 实际永不生效（`!isAPIPath` 先行短路），属注释/清单与代码不一致，见第 6 节观察项 1。

## 4. 二、Worker 补丁 0002（`/entry/<id>` 真 404）

### 4.1 行为（普通 Chrome UA，合并态实测）

| 请求 | 基座 | 打 0002 | 判定 |
| :--- | :--- | :--- | :--- |
| GET `/entry/FS-NOT-EXIST-9999` | 200（软 404） | **404** | 通过 |
| GET `/entry/FS-NOT-EXIST-9999/`（尾斜杠） | — | **404** | 通过 |
| GET `/entry/OWN-DSP-014`（有效） | 200 | **200**，正文仍是词条详情页（`<title>风声聚匠星云 · 词条详情</title>`） | 通过 |
| HEAD `/entry/OWN-DSP-014` | — | **200** | 通过 |
| GET `/entry/`（无 id） | 200 | **200** | 通过 |
| 合并态：Baiduspider 请求不存在 id | 403（基座 UA 拦截所致） | **404**（与普通 UA 一致） | 通过 |

### 4.2 404 响应头与正文（实测抓包）

| 项 | 实测值 |
| :--- | :--- |
| 状态行 | `HTTP/1.1 404 Not Found` |
| `content-type` | `text/html; charset=utf-8` |
| `cache-control` | `no-cache` |
| `x-robots-tag` | `noindex, nofollow` |
| 安全头 | CSP / `x-frame-options: DENY` / HSTS / `x-content-type-options: nosniff` 等齐全 |
| 正文 noindex | `<meta name="robots" content="noindex, nofollow">` |
| 知识底座入口 | `href="/knowledge/"` |
| 搜索入口 | `href="/search/?q=FS-NOT-EXIST-9999"` |
| 回显 id | `<code>FS-NOT-EXIST-9999</code>`（HTML 已转义；路径正则只允许 `[A-Za-z0-9._-]`，注入面收窄） |

### 4.3 fail-open 不误杀（两种数据层故障分别验证）

| 故障注入 | `/entry/OWN-DSP-014` | `/entry/FS-NOT-EXIST-9999` |
| :--- | :--- | :--- |
| manifest 与全部分片均 500 | **200** | **200**（不误判 404） |
| 仅分片 500、manifest 正常（覆盖 `scanned < manifest.total` 分支） | **200** | **200** |

结论：分片不可用时回到原 200 链路，未把有效词条误杀，也未把无效词条错判。

## 5. 通用部署闸门（六种状态全跑）

| 状态 | `check_data_contract.py` | `smoke_test_worker.mjs` |
| :--- | :--- | :--- |
| 基座 `1da11be` | 通过（exit 0） | 通过（exit 0，5 条断言全绿） |
| 学院包单独 | 通过（exit 0） | 通过（exit 0） |
| Worker 0001 单独 | 通过（exit 0） | 通过（exit 0） |
| Worker 0002 单独 | 通过（exit 0） | 通过（exit 0） |
| Worker 0001+0002 | 通过（exit 0） | 通过（exit 0） |
| 三包合并 | 通过（exit 0） | 通过（exit 0） |

契约口径：manifest `total=6427` / `domains=37` / `shards=6427`；冒烟五条：`/api/knowledge-stats`、`/api/entries?limit=10000`、`/api/entry?id=`、`/api/search?q=`、`/api/entries?domain=` 均 200 且数量与 manifest 对齐。

## 6. 复验结论

### 6.1 判定：**两组补丁均通过**，无阻断项

- 学院包：首屏 1440/360 均显示 15；360 无横向溢出；控制台 0 报错、0 异常、0 4xx；断网与服务端 404 两种失效方式均回退 15；另行用注入 16 条证明数字来自运行时读取；`arch-validation` 72/72。
- Worker 0001：四个公开页 200，受保护/管理/内部路径与写方法仍 403，其他爬虫/恶意 UA 与普通 UA 门禁行为逐项与基线一致。
- Worker 0002：无效深链真 404 且带 `noindex` 与知识底座/搜索入口；有效 id 与 `/entry/` 无 id 仍 200；两种数据层故障均 fail-open。
- 单包、双包、三包合并的 `git apply --check` 与两道闸门全部 0/通过；Worker 两包顺序无关。

### 6.2 观察项（非阻断，建议随包修正或另立任务）

1. **`/api/` 的 403 表述不成立，且清单项是死代码**：`BAIDU_BLOCKED_PREFIXES` 里 `/api/`、`/mentor-api/` 两项在 `/api/...` 上永不生效（`isAPIPath` 已先行短路），实际由鉴权返 401、兜底返 404；补丁注释「私有 API 前缀仍 403」与 `VERIFICATION.md` 表述需修正，避免后续维护误判。若确实要求 Baiduspider 拿 API 403，需另立任务改动鉴权层，不在本包范围。
2. **前缀匹配无边界**：`/gate`、`/dashboard`、`/management` 等按 `startsWith` 匹配，未来若新增 `/gateway`、`/dashboard-xxx` 之类公开页会被 Baiduspider 误 403。当前无此类路径，属提示项，新增页面时留意。
3. **学院页数字抖动**：脚本在页尾执行，若权威表将来从 15 变为其他值，首屏会有一瞬兜底 15 再被覆盖。当前权威表恒为 15，不显现；如在意可把兜底值改为 `—` 或提前执行。

### 6.3 未覆盖（环境限制，非判定依据）

- `jsdom` 未安装（`node_modules` 为空），`scripts/test_academy_role_paths.mjs` 无法运行；`node --test tests/*.test.js` 全量前端单测同理未跑。学院包主回归已由 `arch-validation`（72/72）+ 真实浏览器覆盖。
- 未接 D1 / KV / Coze / 支付链路；未验证真实 Cloudflare Pages 运行时与 CDN 缓存行为（本次只做 Worker 逻辑层复验）。
- 本次未 commit、未 push、未 deploy，未改动任何被测代码与数据；所有改动仅存在于 `/tmp` 独立导出树。

## 7. 证据文件

| 文件 | 内容 |
| :--- | :--- |
| `复验证据_20261218/out-base.tsv` | 基座请求矩阵（35 条） |
| `复验证据_20261218/out-w1.tsv` / `out-w2.tsv` / `out-w12.tsv` / `out-all.tsv` | 各补丁态与合并态请求矩阵 |
| `复验证据_20261218/out-failopen.tsv` | 数据层故障注入矩阵 |
| `复验证据_20261218/acad-1440.json` / `acad-360.json` | 正常态首屏测量 |
| `复验证据_20261218/acad-fallback-1440.json` / `acad-fallback-360.json` | 服务端 404 回退测量 |
| `复验证据_20261218/acad-blocked-360.json` | 网络层阻断回退测量 |
| `复验证据_20261218/acad-inflate-360.json` | 注入 16 条的运行时绑定证明 |
| `复验证据_20261218/contract-*.log` / `smoke-*.log` | 六种状态的闸门原始输出 |
