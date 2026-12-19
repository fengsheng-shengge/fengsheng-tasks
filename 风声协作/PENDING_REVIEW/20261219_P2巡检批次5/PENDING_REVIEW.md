# PENDING_REVIEW · 第五轮线上巡检 P2 批次（6 项）

- 状态：**PENDING_REVIEW**（只本地自测，不推送、不部署、不开 PR）
- 基线：`main @ c4f73eb`（chore(dashboard): 看板v7.107 · 20261218）
- 改动文件：8 个（源码），diff 见 `changes.diff`，sha256 见 `MANIFEST.sha256`
- 评审包本身不参与上线：合并时只取 `changes.diff` 里的 8 个文件

---

## 一、逐项改动

### 1）`/reports/` 页面级 CSP 拦截 Cloudflare 注入脚本

- 现象：每次加载固定 1 条 `Executing inline script violates ... Content Security Policy`。
- 根因：`reports/index.html` 的页面级 CSP 用「哈希白名单」锁死 script-src
  （`script-src 'self' https://static.cloudflareinsights.com 'sha256-FNfx...'`）。
  Cloudflare 边缘注入的内联脚本内容不固定，哈希必然对不上；且页面级 CSP 与 `_headers` 全局 CSP
  同时生效（取交集），全局策略里的 `'unsafe-inline'` 被页面策略压掉。
  同目录三张样张（sample-b3 / sample-decor / sample-l2）本来就用 `'unsafe-inline'`，只有 index 是异类。
- 修法：**把 index 的 CSP 收敛到与三张样张同一套策略**——保留 `default-src 'none'`、`object-src 'none'`、
  `base-uri 'none'`、`form-action 'none'` 的收紧，只把 script-src 换成 `'self' 'unsafe-inline' https://static.cloudflareinsights.com`，
  并同步移除已无意义的 JSON-LD 哈希。
  注意：CSP 里只要同时存在哈希，浏览器会忽略 `'unsafe-inline'`，所以不能再留哈希（已在闸门里写成反向断言）。
- 连带改动：`scripts/test_report_drafts.js`（该页 CSP 的既有闸门）同步更新期望集合、反向自测夹具与哈希断言，闸门没有放宽（33/33 通过）。
- 证据：
  - 修复前（对照组，回放 HEAD 版本 + 模拟边缘注入）：`verify/headless-reports-before-fix.log` → **1 条 CSP 拦截**。
  - 修复后：`verify/headless-pages.log` → `/reports/` **console 0 错误**，注入脚本 `cfInjected=1` 正常执行，
    响应头 CSP 仍在，页面渲染完整（60 个 id 节点、无 undefined）。

### 2）`/ai-advisor/` 追溯面板外露 `id=0 · title 关键词=undefined`

- 根因：`updateTrace()` 无条件拼接 `id=` 与 `title 关键词=`，未命中固定问法时 `match.id=0`、
  `Object.keys(QMAP).find(...)` 返回 `undefined`，直接透到界面上；首屏初始化也走同一个函数。
- 修法：追溯面板只输出对外可读信息，空值走占位：
  - 命中固定问法 → `命中问法「学区」`
  - 未命中但有兜底答复 → `未命中固定问法 · 通用答复`
  - 首屏未提问 → `等待用户问题…` / `等待…` / `待查证…`
  - SOP、CAP-SKILL、词条数、红线检查同样不再出现 `—`、`0` 等内部值。
- 证据：`verify/headless-ai-advisor-trace.log`（匹配问法、未匹配问法两种交互态，页面全文无 `undefined` / `id=0` / `title 关键词`）。

### 3）PRE-BROKER 页文案按 7 天口径

- 根因两处：
  1. `/wotu/PRE-BROKER/` 由 Worker 渲染 `/wotu/` 时只替换了 title 与 canonical，`meta description` 沿用 30 天岗位页口径
     （"0 基础入行房产服务，30 天从校园到上岗…"）。
  2. `data/v3/packs.json` DAY7 产出写的是「考核结果、能力反馈与 **30 天**学习建议」，7 天岗位包里残留 30 天口径。
- 修法：
  - `_worker.js` 的 PRE-BROKER 分支增加 description 替换，改为 7 天口径（每日任务与产出、3 项阶段考核、门店导师反馈），未新增任何数字型承诺。
  - `data/v3/packs.json` DAY7 deliverable 改为「考核结果、能力反馈与后续学习建议」。
- 证据：`verify/headless-pages.log` → `<meta name="description">` 含「7 天」、不含「30 天」；页面全文无「30 天学习建议」，DAY7 显示新文案；
  `verify/smoke-worker.log` → `GET /wotu/PRE-BROKER/` 200、`packs=1, days=7`；`tests/wotu-prebroker.test.js` 3/3 通过。

### 4）410 页缺 viewport（移动端按 980px 渲染）

- 根因：Worker 里 410 响应体的 HTML 只有 `<meta charset>` + `<meta name="robots">`，没有 viewport，正文靠 inline style。
- 修法：在 `_worker.js` 的 410 响应体里补 `width=device-width, initial-scale=1` 与一小段基础移动样式
  （body 去边距、`overflow-wrap:anywhere`、600px 以下收窄 padding/margin 与字号），正文与文案不变。
- 证据：`verify/headless-pages.log` → 360×740 视口下 `scrollWidth=360 = clientWidth=360`（无横向溢出）、viewport 存在、H1 仍为 1。

### 5）`/academy/practice/`、`/evidence/` 缺 H1

- 修法：只补语义化 H1，不动视觉层级——
  - `/academy/practice/`：页面壳静态层加一个 `.sr-only` 的 `<h1>场景练习 · 风声聚匠星云</h1>`（读屏/抓取可见，视觉标题仍是 `.pg-h` 的 h2）。
  - `/evidence/`：加载态与三个错误态（缺 ID / 未找到 / 加载失败 / 目录统计失败）各补一个 `.sr-only` H1；
    目录态与条目态的**可见** H1 保持不变。线上 `/evidence/` 是 Worker 内嵌 HTML（`evHtmlBinary`），
    因此同步改 `evidence/index.html` 与 Worker 内嵌副本两份，保持 H1 结构一致。
- 证据：`verify/headless-pages.log` → 两页 H1 各 1 个；条目态 `?id=ABIL-AZ-001` H1="图纸与安装说明识读"、不存在态 H1 为 sr-only 版本（`verify/headless-pages.log` 同批次 extra 检查已并入）。

### 6）首页缺 description / OG

- 修法：`index.html` 补 1 条唯一 description + OG 基础标签（type/site_name/locale/title/description/url/image/宽高/alt）+ twitter 卡片。
  描述里**不写死条目数**，改用能力口径（测评、练习、考核、画像、人岗匹配、知识底座）。
- 证据：全站 40 个带 description 的页面两两不重复（0 组重复）；首页 description / og:title 各 1 条；
  `verify/headless-pages.log` 断言 description 唯一且不含「xxx 条」。

---

## 二、验收结果（本地，headless Chrome 157）

| 验收项 | 结果 | 证据 |
| --- | --- | --- |
| 各页 console 0 错误 | PASS（`/`、`/reports/`、`/ai-advisor/`、`/wotu/PRE-BROKER/`、`/academy/practice/`、`/evidence/`、410 页） | `verify/headless-pages.log` |
| `/reports/` CSP 拦截复核 | PASS（修复前 1 条 → 修复后 0 条，注入脚本正常执行） | `verify/headless-reports-before-fix.log` / `verify/headless-pages.log` |
| 410 页 360px 无横向溢出 | PASS（360 = 360） | `verify/headless-pages.log` |
| practice / evidence H1 各 1 个 | PASS（含 evidence 条目态/错误态） | `verify/headless-pages.log` |
| 首页标签唯一 | PASS（description ×1、og:title ×1，全站无重复描述） | `verify/headless-pages.log` |
| `node --test` 不退步 | PASS（46 pass / 8 fail，与基线同集合；失败项为 prototype/verify 7 项 + reports noindex 用例，均为既有失败） | `verify/node-test.log` |
| 架构交叉验证 | PASS 72/72 | `verify/arch-validation.log` |
| 报表页闸门 | PASS 33/33（按新 CSP 契约更新） | `verify/report-drafts-gate.log` |
| 数据契约 | PASS（6427 条 / 37 域 / 分片一致） | `verify/data-contract.log` |
| Worker 冒烟 | PASS（含 PRE-BROKER 7 天包、6 条 410 路由） | `verify/smoke-worker.log` |

复测说明（透明记录）：
- 410 页本身返回 410，浏览器必然记一条主文档状态日志，harness 已把它与页面报错区分开（`status of 410 (Gone)` + 自身 URL 不计入错误）。
- 本地复测用真实 `_worker.js` 跑（ASSETS 读本地文件），`/api/*` 代理到线上，HTML 响应补 `_headers` 全局 CSP 并模拟 Cloudflare 边缘注入，
  以还原线上控制台条件；`/api/event` 埋点按线上正常态返回 204，避免代理噪声。

---

## 三、未触碰 / 已知遗留（供评审判断，不在本批处理）

- 11 个页面的 canonical/description（106 v4 包）、词条页 canonical 与 query 软 404（worker 包）**未改动**。
- `/evidence/`：Worker 内嵌 HTML 是 `evidence/index.html` 的旧快照（缺目录视图等），本批只按同一套 H1 结构改两份，未做整体同步；
  两份内容漂移属既有问题，建议单独立项评估"是否改为直接走 Pages 静态资源"。
- `reports/sample-*.html` 同源 CSP 已是 `'unsafe-inline'`，无拦截问题，本批未动。
- `tests/seo-canonical-sitemap.test.js` 中「reports 为 noindex 内部页」用例为既有失败（该用例期望 reports 无 canonical + noindex，
  与当前页面 canonical/index 声明冲突），本批未改，避免与 106 v4 包撞车。

---

## 四、文件清单 + sha256

```
747aea577257ca7c0bca472990e832595c686f6115d38a8e9ef628970b54f898  _worker.js
c76d461a555398039b232126231f350532c916b797080e455d093ef7964e30b6  academy/practice/index.html
7a10aad56223d52cc6281ef622e796564c04e113fc3e578ed7eb9d41fd111ba4  ai-advisor/index.html
48df42a79e87df68788e5f6c26a48f19edaf5440d88f501d82662079ea2b2f82  data/v3/packs.json
b600f15ad3a63166d7d548d0afa50b9ac3191f91fe23ebb92bfbc27841cc77f3  evidence/index.html
84145cb377b84ba0c2520682c810e3fd2db7d6a22acc3e0e00bfb0722b67b135  index.html
4387b0048b226606b76985d7c1c0ed87ce201f8904c20d6e6e8d1b8bbffe638b  reports/index.html
b84b09f86b8bc81fae1078b2c28e930478f80997551cf725c01725951a2f6773  scripts/test_report_drafts.js
```

评审包结构：

```
20261219_P2巡检批次5/
├── PENDING_REVIEW.md          # 本文件
├── changes.diff               # 8 个源码文件的 git diff（基线 c4f73eb）
├── MANIFEST.sha256            # 改动文件 sha256
└── verify/
    ├── headless-pages.log     # 7 页 console/H1/meta/360px 复测
    ├── headless-reports-before-fix.log  # 对照组：修复前 1 条 CSP 拦截
    ├── headless-ai-advisor-trace.log    # 追溯面板匹配/未匹配两态
    ├── node-test.log
    ├── arch-validation.log
    ├── report-drafts-gate.log
    ├── data-contract.log
    └── smoke-worker.log
```
