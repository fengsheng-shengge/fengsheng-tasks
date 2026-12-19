PENDING_REVIEW

# 第五轮线上巡检 P2 批次（6 项）· rev3（基座 cb7ae8c + 106 v5）

状态：**PENDING_REVIEW**（本地自测通过，未推送、未部署、未开 PR）

- 代码基座：`main @ cb7ae8c`（`fix(q6): 批量挂载 CAP-SKILL + Q5 口径 bug + Q6 分层豁免 → 3677 缺口清零 (#514)`）
- 补丁基座：`cb7ae8c + 106 v5`（本包 P2 的 diff 以该树生成）
- 106 v5 补丁：`ls11-106-v5-cb7ae8c.patch`
  sha256 `6c69aa752a81a218adec6c3507cdc43d0f8bb7ccbc10513edf2fd1fa4b0bc4da`
- 规模：8 个文件，`67 insertions(+), 21 deletions(-)`

---

## 一、逐步 apply rc（干净 cb7ae8c，git worktree 隔离，见 `verify/apply-order-checks.log`）

| 步骤 | 命令 | rc |
| --- | --- | --- |
| 1 | `git apply ls11-106-v5-cb7ae8c.patch` | **0** |
| 2 | `git apply changes.diff`（叠在 106 v5 之后） | **0** |
| 3 | `git apply changes.diff`（P2 单独落 cb7ae8c，未合 106） | **0** |
| 4 | 反序：P2 先 → 106 v5 后 | **失败**于 `index.html:4`（106 尾部上下文被 OG 行顶掉） |

结论：**106 v5 必须先合，P2 后合**；P2 也可单独落（此时首页 description 由 106 提供，P2 不自带）。
本 rev 无需改 P2 内容即可在新基座上零冲突落地（`_worker.js` hunk 全部按偏移应用，`reports/packs/practice/evidence/ai-advisor/test_report_drafts` 亦全部 rc=0）。

## 二、六项改动（与 rev2 口径一致，未改语义）

1. **`/reports/` 页面级 CSP 拦截 Cloudflare 注入脚本**
   原 script-src 用哈希白名单 `'sha256-FNfx...'`，与 Cloudflare 边缘注入的内联脚本必然对不上，且与 `_headers` 全局 CSP 取交集压掉 `'unsafe-inline'`。
   收敛为与三张报表样张同套策略：保留 `default-src 'none'` / `object-src 'none'` / `base-uri 'none'` / `form-action 'none'`，script-src 改 `'self' 'unsafe-inline' https://static.cloudflareinsights.com`，移除已无意义的 JSON-LD 哈希。
   同步更新闸门 `scripts/test_report_drafts.js`（期望集合、反向自测夹具、新增"不得残留 sha256"断言），闸门未放宽。
   实测：修复前 1 条 CSP 拦截 → 修复后 0 条，注入脚本执行成功。
2. **`/ai-advisor/` 追溯面板** 不再外露 `id=0 · title 关键词=undefined`：空值走占位（`命中问法「学区」` / `未命中固定问法 · 通用答复` / `等待用户问题…` / `待查证…`）。
3. **PRE-BROKER 7 天口径**：Worker 渲染 `/wotu/PRE-BROKER/` 时补 description 替换；`data/v3/packs.json` DAY7 deliverable「30 天学习建议」→「考核结果、能力反馈与后续学习建议」。
4. **410 页**：Worker 410 响应体补 `viewport` 与基础移动样式（去 body 边距、`overflow-wrap:anywhere`、600px 以下收窄 padding 与字号），文案不变。
5. **`/academy/practice/`、`/evidence/` 补语义化 H1**：只加 `.sr-only` H1（practice 页面壳、evidence 加载态 + 4 个错误态），可见 H1 与视觉层级不变；evidence 线上走 Worker 内嵌 HTML，两处同步。
6. **首页 description / OG**：description 交回 106（本包不定义第二份）；本包只补 OG/Twitter 基础标签，`og:description` / `twitter:description` 与 106 的 description 同一句。

未触碰：11 个页面 canonical/description（106 包）、词条页 canonical 与 query 软 404（worker 包）。

## 三、回归（cb7ae8c + 106 v5 + P2）

| 项 | 结果 | 证据 |
| --- | --- | --- |
| 7 页 console 错误 | **0** | `verify/headless-pages.log` |
| `/reports/` CSP | 修复前 1 → 修复后 0，`cfInjected=1` | `verify/headless-reports-before-fix.log` / `headless-pages.log` |
| 410 页 360px | `scrollWidth = clientWidth = 360`，viewport 存在 | `headless-pages.log` |
| H1 | practice / evidence 各 1 | `headless-pages.log` |
| 首页标签 | description ×1（= 106 文案）、og:title ×1，与其余页不重复 | `headless-pages.log` |
| `node --test` | **74 pass / 7 fail**，与「106 v5 单包」失败集合**完全一致**（仅 7 个 prototype/verify 需起服务） | `verify/node-test.log` |
| 架构交叉验证 | **全部通过** | `verify/arch-validation.log` |
| 报表页闸门 | **33 / 33** | `verify/report-drafts-gate.log` |
| 数据契约 | PASS（6427 条 / 37 域，分片一致） | `verify/data-contract.log` |
| Worker 冒烟 | 全过（PRE-BROKER days=7、6 条 410 路由） | `verify/smoke-worker.log` |

透明记录：410 页自身返回 410，浏览器必然记一条主文档状态日志，harness 已与页面报错区分；本地用真实 `_worker.js`（ASSETS 读本地文件）、`/api/*` curl 代理线上、HTML 补 `_headers` 全局 CSP 并模拟 Cloudflare 注入、`/api/event` 按线上 204 处理。

## 四、文件清单 + sha256（= 106 v5 在前 + P2 后的最终内容）

```
6178ac004bfee02c9a9f805f82975d6683724c9fc2300b248203f55e81ac0013  _worker.js
c76d461a555398039b232126231f350532c916b797080e455d093ef7964e30b6  academy/practice/index.html
dda8a8d67743f9c515bb3f769fcdb43d5fa5fd5bd2e375c7a8d7224f14a238a5  ai-advisor/index.html
48df42a79e87df68788e5f6c26a48f19edaf5440d88f501d82662079ea2b2f82  data/v3/packs.json
390e57f871772edb7410ac074ac7fbe3a4a4f0a14a92e6580f6daeb79ece67d4  evidence/index.html
d82f39d9ac0ada39bb03744788b89b63e44750e4a71ab27fd34ffab4bcdaf0e4  index.html
16fe52026249e9681ff4fc23255aff6d91f5220e1367806036cc14a4722eff2b  reports/index.html
b84b09f86b8bc81fae1078b2c28e930478f80997551cf725c01725951a2f6773  scripts/test_report_drafts.js
```

> `ai-advisor/index.html`、`evidence/index.html`、`index.html`、`_worker.js` 的 sha 含 106 v5 / cb7ae8c 的内容，属预期（基座即 106 树）。

评审包结构：

```
20261219_P2巡检批次5/
├── PENDING_REVIEW.md      # 首行 PENDING_REVIEW
├── PR-BODY.md             # 可直接粘的 PR 正文
├── changes.diff           # P2 相对「cb7ae8c + 106 v5」的 8 文件 diff
├── MANIFEST.sha256
└── verify/
    ├── headless-pages.log
    ├── headless-reports-before-fix.log
    ├── apply-order-checks.log
    ├── node-test.log
    ├── arch-validation.log
    ├── report-drafts-gate.log
    ├── data-contract.log
    └── smoke-worker.log
```
