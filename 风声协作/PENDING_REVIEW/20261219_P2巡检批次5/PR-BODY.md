# P2 第五轮巡检修复包（6 项）· 对 106 v4 重定基

> 代码基座：`main @ c4f73eb` ｜ 状态：PENDING_REVIEW 已复验 PASS ｜ 规模：8 文件 `+67 / −21`

## 合并前置（必须）

**106 v4 必须先合，本包后合。** 本包 diff 以「`c4f73eb + 106 v4`」为基座生成。

- 106 v4 补丁：`ls11-106-canonical-description-v4.patch`
  sha256 `26d41b4755518671adc3fada680d0329e8f5b5209a1b875c8dd834b7287b9ffa`
- 顺序不可颠倒的原因：106 在 `index.html` 的 `title` 与 `canonical` 之间插入 description，本包在 `canonical` 与 `<style id="theme-vars">` 之间插入 OG；反序时 106 的尾部上下文会被 OG 行顶掉。
- 已实测：106 → P2 ✅；P2 单独落 c4f73eb ✅；P2 → 106 ❌。
- 与 101（`w1-101-fix-v6.patch`）双向可叠，`_worker.js` hunk 区间不重叠；与 P1 round5 双向可叠，`data/v3/packs.json` 不重叠。
- `worker-entry-query-404` 包在本基线上自身就失败（其 index `c82732e` 早于 12-16 SPA 软 404 扩展，目标行已移位），与本包无关，需其 owner 重定基。

## 六项改动

1. **`/reports/` 页面级 CSP 拦截 Cloudflare 注入脚本**
   页面 script-src 原用哈希白名单（`'sha256-FNfx...'`），与 Cloudflare 边缘注入的内联脚本必然对不上，且与 `_headers` 全局 CSP 取交集压掉了 `'unsafe-inline'`。
   收敛为与三张报表样张同一套策略：保留 `default-src 'none'` / `object-src 'none'` / `base-uri 'none'` / `form-action 'none'`，script-src 改为 `'self' 'unsafe-inline' https://static.cloudflareinsights.com`，移除已无意义的 JSON-LD 哈希。
   同步更新既有闸门 `scripts/test_report_drafts.js`（期望集合 + 反向自测夹具 + 新增"不得残留 sha256"断言，闸门未放宽）。
   实测：修复前 1 条 CSP 拦截 → 修复后 0 条，注入脚本正常执行。

2. **`/ai-advisor/` 追溯面板外露 `id=0 · title 关键词=undefined`**
   `updateTrace()` 改为只输出对外可读信息，空值走占位：`命中问法「学区」` / `未命中固定问法 · 通用答复` / `等待用户问题…` / `待查证…`；SOP、CAP-SKILL、词条数、红线检查不再透 `—`、`0`、`undefined`。

3. **PRE-BROKER 页文案按 7 天口径**
   Worker 渲染 `/wotu/PRE-BROKER/` 时只换 title/canonical，description 沿用 30 天口径 → 补 description 替换（7 天口径，无新增数字承诺）。
   `data/v3/packs.json` DAY7 产出「30 天学习建议」→「考核结果、能力反馈与后续学习建议」。

4. **410 页缺 viewport（移动端按 980px 渲染）**
   Worker 410 响应体补 `width=device-width, initial-scale=1` 与基础移动样式（去 body 边距、`overflow-wrap:anywhere`、600px 以下收窄 padding 与字号），文案不变。

5. **`/academy/practice/`、`/evidence/` 缺 H1**
   只补语义化 H1、不动视觉层级：practice 页面壳加 `.sr-only` H1（视觉标题仍是 `.pg-h` 的 h2）；evidence 加载态与 4 个错误态各补 `.sr-only` H1，目录态/条目态可见 H1 不变。
   线上 `/evidence/` 走 Worker 内嵌 HTML，故 `evidence/index.html` 与内嵌副本两份同步。

6. **首页 description / OG**
   **首页 description 交回 106 v4，本包不再定义第二份**；本包只补 OG/Twitter 基础标签（type/site_name/locale/title/description/url/image/宽高/alt + twitter card），
   且 `og:description` / `twitter:description` 与 106 的 description 同一句，全站不出现第二份首页描述口径。

## 未触碰

- 11 个页面的 canonical/description（106 v4 包）
- 词条页 canonical 与 query 软 404（worker 包）

## 验收摘要（在「c4f73eb + 106 v4」树上重跑）

| 项 | 结果 |
| --- | --- |
| 7 页 console 错误 | **0**（`/`、`/reports/`、`/ai-advisor/`、`/wotu/PRE-BROKER/`、`/academy/practice/`、`/evidence/`、410 页） |
| `/reports/` CSP | 修复前 1 条 → 修复后 0 条，注入脚本执行成功 |
| 410 页 360px | `scrollWidth = clientWidth = 360`，无横向溢出，viewport 存在 |
| H1 | practice / evidence（含条目态、不存在态）各 1 个 |
| 首页标签 | description ×1（= 106 文案）、og:title ×1，全站 40 个带描述页面零重复 |
| `node --test` | **63 pass / 8 fail**，与「106 单包」失败集合**完全一致**（7 项 prototype/verify + reports noindex 用例，均既有） |
| 架构交叉验证 | **72 / 72** |
| 报表页闸门 | **33 / 33** |
| 数据契约 | PASS（6427 条 / 37 域，分片一致） |
| Worker 冒烟 | 全过（PRE-BROKER days=7、6 条 410 路由） |

## 文件清单（8 个，sha256 为应用本包且 106 在前后的最终内容）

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

> `ai-advisor/index.html`、`evidence/index.html`、`index.html` 的 sha 含 106 v4 的 head 行，属预期。

## 复现命令

```bash
git checkout -b p2-round5 c4f73eb
git apply ls11-106-canonical-description-v4.patch
git apply changes.diff
node --test                      # 63 pass / 8 fail（与 106 单包一致）
node tests/arch-validation.test.js
node scripts/test_report_drafts.js
python3 scripts/check_data_contract.py
node scripts/smoke_test_worker.mjs
```
