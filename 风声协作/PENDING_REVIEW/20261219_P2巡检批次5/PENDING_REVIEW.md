PENDING_REVIEW

# 第五轮线上巡检 P2 批次（6 项）· rev2（对 106 v4 重定基）

状态：**PENDING_REVIEW**（本地自测通过，未推送、未部署、未开 PR）

- 代码基线：`main @ c4f73eb`
- 补丁基座：`c4f73eb + 106 v4`（本包 P2 的 diff 以该树为基准生成，见下"叠合顺序"）
- 106 v4 补丁：`ls11-106-canonical-description-v4.patch`
  sha256 `26d41b4755518671adc3fada680d0329e8f5b5209a1b875c8dd834b7287b9ffa`（两份共享盘副本校验一致）
- 改动规模：8 个文件，`67 insertions(+), 21 deletions(-)`

---

## 一、与 106 v4 的关系（本 rev 的核心调整）

1. **首页 description 以 106 v4 为准，P2 不再定义第二份。**
   106 v4 在 `index.html` 第 4-10 行插入 description（与我原 P2 同一行位，两边一起合必冲突），
   本 rev 删除 P2 自带的 description，只保留 OG/Twitter 标签；`og:description` / `twitter:description`
   也统一改成 106 的同一句，避免出现第二份口径：

   > 居住服务者的能力标准与现场工具箱：测评、核心课、场景练习、岗位考核、能力画像、人岗匹配，帮服务者变强、管理者找对人、消费者找对服务，每句话都能点开看依据。

2. **叠合顺序（已实测）**：

   | 顺序 | 结果 | 说明 |
   | --- | --- | --- |
   | 106 v4 → P2 | ✅ | **推荐顺序**。P2 的 index.html hunk 锚在 `canonical` 与 `<style id="theme-vars">` 之间，106 的锚在 `title` 与 `canonical` 之间，互不覆盖 |
   | 仅 P2 落在 c4f73eb | ✅ | 可单独合，只是首页 description 要等 106 到位（P2 不再自带） |
   | P2 → 106 v4 | ❌ | 106 的 hunk 尾部上下文会被 P2 的 OG 行顶掉，所以 **106 必须在 P2 之前** |
   | P2 ↔ 101（`w1-101-fix-v6.patch`） | ✅ 双向 | `_worker.js` hunk 区间不重叠（101 在 ≤5098，P2 在 5006-5055）；两包都改 `_worker.js`，但落点不同 |
   | P2 ↔ P1 round5（`p1-round5-5d203ac.patch`） | ✅ 双向 | 都改 `data/v3/packs.json`，P1 在 62-152 行（jobs 段），P2 在 34 行（packs PRE-BROKER DAY7），不重叠 |
   | worker-entry-query-404 包 | ⚠️ 需其 owner 重定基 | 该补丁在**纯 c4f73eb 上就失败**（补丁 index 为 `c82732e`，早于 12-16 SPA 软 404 扩展，目标行 5659 已移位），与 P2 无关；P2 的 worker hunk 与其目标区间相隔约 700 行 |

   实测记录：`verify/apply-order-checks.log`。

3. 未触碰：11 个页面的 canonical/description（106 v4 包）、词条页 canonical 与 query 软 404（worker 包）。

---

## 二、六项改动

### 1）`/reports/` 页面级 CSP 拦截 Cloudflare 注入脚本
- 根因：该页 script-src 用哈希白名单（`'sha256-FNfx...'`）锁死，Cloudflare 边缘注入的内联脚本内容不固定，必然对不上；
  且与 `_headers` 全局 CSP 取交集，全局的 `'unsafe-inline'` 被压掉。同目录三张样张本就用 `'unsafe-inline'`，index 是异类。
- 修法：把 index 收敛到与样张同一套策略——保留 `default-src 'none'` / `object-src 'none'` / `base-uri 'none'` / `form-action 'none'`，
  仅把 script-src 换成 `'self' 'unsafe-inline' https://static.cloudflareinsights.com`，并移除已无意义的 JSON-LD 哈希
  （哈希与 `'unsafe-inline'` 共存时浏览器会忽略后者，留哈希等于继续拦注入脚本）。
- 闸门同步：`scripts/test_report_drafts.js` 更新期望集合与反向自测夹具，并新增"不得残留 sha256"的反向断言（闸门未放宽，33/33 通过）。
- 证据：修复前对照组 `verify/headless-reports-before-fix.log`（1 条 CSP 拦截）→ 修复后 `verify/headless-pages.log`（0 条，注入脚本执行成功）。

### 2）`/ai-advisor/` 追溯面板外露 `id=0 · title 关键词=undefined`
- 修法：`updateTrace()` 只输出对外可读信息，空值走占位——`命中问法「学区」` / `未命中固定问法 · 通用答复` / `等待用户问题…` / `待查证…`；
  SOP、CAP-SKILL、词条数、红线检查不再透 `—`、`0`、`undefined`。
- 证据：`verify/headless-ai-advisor-trace.log`（匹配、未匹配两态均无内部字段）。

### 3）PRE-BROKER 页文案按 7 天口径
- 根因：Worker 渲染 `/wotu/PRE-BROKER/` 时只换 title 与 canonical，description 沿用 30 天口径；`data/v3/packs.json` DAY7 产出写「30 天学习建议」。
- 修法：`_worker.js` 的 PRE-BROKER 分支补 description 替换（7 天口径，无新增数字承诺）；`packs.json` DAY7 deliverable 改「考核结果、能力反馈与后续学习建议」。
- 证据：`verify/headless-pages.log`（description 含「7 天」不含「30 天」，页面无「30 天学习建议」）；`verify/smoke-worker.log`（`packs=1, days=7`）。

### 4）410 页缺 viewport
- 修法：Worker 410 响应体补 `width=device-width, initial-scale=1` 与基础移动样式（去 body 边距、`overflow-wrap:anywhere`、600px 以下收窄 padding 与字号），文案不变。
- 证据：`verify/headless-pages.log` → 360×740 下 `scrollWidth = clientWidth = 360`，viewport 存在，H1 仍 1 个。

### 5）`/academy/practice/`、`/evidence/` 缺 H1
- 修法：只补语义化 H1，不动视觉层级。practice 页面壳加 `.sr-only` H1（视觉标题仍是 `.pg-h` 的 h2）；
  evidence 的加载态与 4 个错误态各补 `.sr-only` H1，目录态/条目态可见 H1 不变；线上 `/evidence/` 走 Worker 内嵌 HTML，故 `evidence/index.html` 与内嵌副本两份同步。
- 证据：`verify/headless-pages.log`（两页 H1 各 1，含 evidence 条目态/不存在态）。

### 6）首页 description / OG
- 修法：description **由 106 v4 提供**，P2 只补 OG/Twitter 基础标签（type/site_name/locale/title/description/url/image/宽高/alt + twitter card），
  OG 描述与 106 的 description 同一句，全站不出现第二份首页描述定义。
- 证据：`verify/headless-pages.log`（首页 description ×1、og:title ×1，值即 106 文案）；本地全站 40 个带 description 的页面两两不重复（0 组重复）。

---

## 三、回归结果（**在 106 v4 已应用的树上**跑）

| 验收项 | 结果 | 证据 |
| --- | --- | --- |
| 7 页 console 0 错误 | PASS | `verify/headless-pages.log` |
| `/reports/` CSP 拦截 | PASS（修复前 1 → 修复后 0） | `verify/headless-reports-before-fix.log` / `verify/headless-pages.log` |
| 410 页 360px 无横向溢出 | PASS（360=360） | `verify/headless-pages.log` |
| practice / evidence H1 各 1 | PASS | `verify/headless-pages.log` |
| 首页标签唯一（且为 106 文案） | PASS | `verify/headless-pages.log` |
| `node --test` 不退步 | PASS：63 pass / 8 fail，与「106 单包」失败集合**完全一致**（7 项 prototype/verify + reports noindex 用例） | `verify/node-test.log` |
| 架构交叉验证 | PASS 72/72 | `verify/arch-validation.log` |
| 报表页闸门 | PASS 33/33 | `verify/report-drafts-gate.log` |
| 数据契约 | PASS（6427 条 / 37 域，分片一致） | `verify/data-contract.log` |
| Worker 冒烟 | PASS（PRE-BROKER days=7、6 条 410 路由） | `verify/smoke-worker.log` |
| 补丁叠合顺序 | 见上表 | `verify/apply-order-checks.log` |

透明记录：
- 410 页自身返回 410，浏览器必然记一条主文档状态日志，harness 已与页面报错区分（`status of 410 (Gone)` + 自身 URL 不计入）。
- 本地复测用真实 `_worker.js`（ASSETS 读本地文件），`/api/*` 代理线上，HTML 响应补 `_headers` 全局 CSP 并模拟 Cloudflare 边缘注入；`/api/event` 按线上正常态返回 204。
- `tests/seo-canonical-sitemap.test.js` 的「reports 为 noindex 内部页」用例在 **106 单包树上同样失败**，本批未改，避免与 106/页面声明撞车。

---

## 四、文件清单 + sha256（= 应用本补丁、且 106 在前的最终内容）

```
747aea577257ca7c0bca472990e832595c686f6115d38a8e9ef628970b54f898  _worker.js
c76d461a555398039b232126231f350532c916b797080e455d093ef7964e30b6  academy/practice/index.html
dda8a8d67743f9c515bb3f769fcdb43d5fa5fd5bd2e375c7a8d7224f14a238a5  ai-advisor/index.html
48df42a79e87df68788e5f6c26a48f19edaf5440d88f501d82662079ea2b2f82  data/v3/packs.json
390e57f871772edb7410ac074ac7fbe3a4a4f0a14a92e6580f6daeb79ece67d4  evidence/index.html
a1c2828b8695c80c278ca32010d12adbd8e93e76d9aea19aa98c84210797ec92  index.html
4387b0048b226606b76985d7c1c0ed87ce201f8904c20d6e6e8d1b8bbffe638b  reports/index.html
b84b09f86b8bc81fae1078b2c28e930478f80997551cf725c01725951a2f6773  scripts/test_report_drafts.js
```

> 注：`ai-advisor/index.html`、`evidence/index.html`、`index.html` 三个 sha 含 106 v4 的 head 行，属预期（补丁基座是 106 树）。

评审包结构：

```
20261219_P2巡检批次5/
├── PENDING_REVIEW.md          # 本文件（首行 PENDING_REVIEW）
├── changes.diff               # P2 相对「c4f73eb + 106 v4」的 8 文件 diff
├── MANIFEST.sha256            # 上表 8 个文件的 sha256
└── verify/
    ├── headless-pages.log                    # 7 页 console/H1/meta/360px（106+P2 树）
    ├── headless-reports-before-fix.log       # 对照组：修复前 1 条 CSP 拦截
    ├── headless-ai-advisor-trace.log         # 追溯面板两态
    ├── apply-order-checks.log                # 与 106/101/P1/worker404 的叠合检查
    ├── node-test.log
    ├── arch-validation.log
    ├── report-drafts-gate.log
    ├── data-contract.log
    └── smoke-worker.log
```
