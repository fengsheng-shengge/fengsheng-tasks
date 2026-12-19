# P2 第五轮巡检修复包（6 项）· 基座 cb7ae8c + 106 v5

> 代码基座：`main @ cb7ae8c` ｜ 状态：PENDING_REVIEW 复验 PASS ｜ 规模：8 文件 `+67 / −21`

## 合并前置（必须）

**106 v5 先合，本包后合。** 本包 diff 以「`cb7ae8c + 106 v5`」为基座生成。

- 106 v5 补丁：`ls11-106-v5-cb7ae8c.patch`
  sha256 `6c69aa752a81a218adec6c3507cdc43d0f8bb7ccbc10513edf2fd1fa4b0bc4da`
- 实测 rc（干净 cb7ae8c）：`git apply 106-v5` → 0；`git apply changes.diff` → 0；P2 单独落 cb7ae8c → 0；反序（P2 先→106 后）失败于 `index.html:4`。
- 原因：106 在 `title` 与 `canonical` 之间插 description，本包在 `canonical` 与 `<style id="theme-vars">` 之间插 OG；反序会顶掉 106 的尾部上下文。

## 六项改动

1. **`/reports/` 页面级 CSP 拦截 Cloudflare 注入脚本**
   原 script-src 用哈希白名单（`'sha256-FNfx...'`），与边缘注入的内联脚本必然对不上，且与 `_headers` 全局 CSP 取交集压掉 `'unsafe-inline'`。
   收敛为与三张报表样张同套策略：保留 `default-src 'none'` / `object-src 'none'` / `base-uri 'none'` / `form-action 'none'`，script-src 改 `'self' 'unsafe-inline' https://static.cloudflareinsights.com`，移除已无意义的 JSON-LD 哈希。
   同步更新既有闸门 `scripts/test_report_drafts.js`（期望集合、反向夹具、新增"不得残留 sha256"断言，闸门未放宽）。
   实测：修复前 1 条 CSP 拦截 → 修复后 0 条，注入脚本执行成功。
2. **`/ai-advisor/` 追溯面板** 去 `id=0 · title 关键词=undefined`，空值走占位（`命中问法「学区」` / `未命中固定问法 · 通用答复` / `等待用户问题…` / `待查证…`）。
3. **PRE-BROKER 7 天口径**：Worker 渲染 `/wotu/PRE-BROKER/` 补 description 替换；`data/v3/packs.json` DAY7「30 天学习建议」→「考核结果、能力反馈与后续学习建议」。
4. **410 页**：补 `viewport` 与基础移动样式（去 body 边距、`overflow-wrap:anywhere`、600px 以下收窄），文案不变。
5. **`/academy/practice/`、`/evidence/` 补语义化 H1**：只加 `.sr-only` H1（practice 页面壳；evidence 加载态 + 4 个错误态），可见 H1 与视觉层级不变；evidence 走 Worker 内嵌 HTML，两处同步。
6. **首页 description / OG**：description 交回 106，本包不再定义第二份；只补 OG/Twitter 基础标签，`og:description` / `twitter:description` 与 106 的 description 同一句。

未触碰：11 个页面 canonical/description（106 包）、词条页 canonical 与 query 软 404（worker 包）。

## 验收摘要（cb7ae8c + 106 v5 + P2）

| 项 | 结果 |
| --- | --- |
| 7 页 console 错误 | **0**（`/`、`/reports/`、`/ai-advisor/`、`/wotu/PRE-BROKER/`、`/academy/practice/`、`/evidence/`、410 页） |
| `/reports/` CSP | 修复前 1 条 → 修复后 0 条，`cfInjected=1` |
| 410 页 360px | `scrollWidth = clientWidth = 360`，无横向溢出，viewport 存在 |
| H1 | practice / evidence 各 1 个 |
| 首页标签 | description ×1（= 106 文案）、og:title ×1，与其余页不重复 |
| `node --test` | **74 pass / 7 fail**，与「106 v5 单包」失败集合完全一致（仅 7 个 prototype/verify 需起服务） |
| 架构交叉验证 | 全部通过 |
| 报表页闸门 | **33 / 33** |
| 数据契约 | PASS（6427 条 / 37 域，分片一致） |
| Worker 冒烟 | 全过（PRE-BROKER days=7、6 条 410 路由） |

## 文件清单（8 个，sha256 = 106 v5 在前 + P2 后的最终内容）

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

## 复现

```bash
git checkout -b p2-round5 cb7ae8c
git apply ls11-106-v5-cb7ae8c.patch     # rc=0
git apply changes.diff                  # rc=0
node --test                             # 74 pass / 7 fail（与 106 v5 单包一致）
node tests/arch-validation.test.js
node scripts/test_report_drafts.js
python3 scripts/check_data_contract.py
node scripts/smoke_test_worker.mjs
```
