# P2 巡检批次 5 · rev2（按 106 v4 重定基）独立复验报告

- 复验人：测试工程师（独立复验，全程不采信包内 `verify/*.log`，全部命令与浏览器实测由本人在干净树上重跑）
- 日期：2026-12-19
- 复验基线：`c4f73eb`（main）
- P2 rev2 包：`changes.diff` sha256 `4496b81a82f7bc99d955dc08bcf3264ed743b82890df044c07c8c8ef0b24cec7`（8 文件 +67/−21）
- 106 v4：`ls11-106-canonical-description-v4.patch` sha256 `26d41b4755518671adc3fada680d0329e8f5b5209a1b875c8dd834b7287b9ffa`（15 文件 +90/−1）
- 环境：Node 22.23.4 / Chrome 157.0.8103.38（`/opt/google/chrome/chrome` headless + 自建 CDP 驱动）/ Python 3.13.5

## 结论：**PASS**（无阻断项；3 条非阻断观察见第五节）

---

## 一、打补丁顺序与越界（要求 1）

| 步骤 | 命令 | 结果 |
| --- | --- | --- |
| 干净树 | `git checkout -B v106 c4f73eb` + `git status` | 无脏文件 |
| 106 v4 `--check` / apply | `git apply --check` → `git apply` | exit 0 / exit 0，15 文件 +90/−1 |
| P2 rev2 `--check` / apply | 在 106 树上 | exit 0 / exit 0，**8 文件**（与 diffstat 完全一致） |
| P2 独立落 c4f73eb | 另行克隆纯基线 | exit 0（可单独合，description 等 106 到位） |
| 反向 P2 → 106 | 先 apply P2，再 `git apply --check` 106 | **失败**，`index.html:4` 上下文不匹配（106 期望 `canonical` 紧跟 `<style id="theme-vars">`，该位置已被 P2 的 OG 块占据）→ **"106 必须先合"的声明成立** |

**内容一致性**：8 个文件的 sha256 与 `MANIFEST.sha256` **逐条一致**（见下），说明包里没有清单外的隐性改动。

```
747aea57…  _worker.js
c76d461a…  academy/practice/index.html
dda8a8d6…  ai-advisor/index.html
48df42a7…  data/v3/packs.json
390e57f8…  evidence/index.html
a1c2828b…  index.html
4387b004…  reports/index.html
b84b09f8…  scripts/test_report_drafts.js
```

**越界检查**：`git status` 仅这 8 条；diff 头里 0 个 `new file` / `deleted file` / `rename` / `old mode` / `GIT binary`；路径全部在仓库内。

## 二、首页 description / OG（要求 2）

- DOM 实测：`meta[name=description]` **×1**；`og:description` ×1；`twitter:description` ×1；三者**字面完全相同**，且与 106 v4 插入的句子逐字一致（「居住服务者的能力标准与现场工具箱：测评、核心课、场景练习、岗位考核、能力画像、人岗匹配…」）。
- OG/Twitter 齐备：`og:type` / `og:site_name` / `og:locale` / `og:title` / `og:url` / `og:image`（1200×630 + alt）/ `twitter:card=summary_large_image` / `twitter:title` / `twitter:image` 各 1 条。
- 对照组（106 单包）：description 1 条，`og:title` / `twitter:card` 均为空 → P2 只补 OG/Twitter，未重复定义 description。
- 全站检索该句：仅 `index.html`（meta + og + twitter，同句三处，属同一份定义的三种输出）与 `tests/arch-validation.test.js:194`（断言用 pattern）；`index.html:391` 是正文文案，不是 meta 定义。**无第二处定义**。

## 三、`/reports/` 页面级 CSP（要求 3）

自建边缘模拟：真实 `_worker.js` + 本地 ASSETS，HTML 响应附加 `_headers` 全局 CSP（与线上两策略取交集一致），并在 `</body>` 前注入**每次随机内容**的内联脚本 + `beacon.min.js` 外链（模拟 Cloudflare 边缘注入，内容不固定）。

| 指标 | 修复后（106+P2） | 对照组（106 单包，旧哈希策略） |
| --- | --- | --- |
| CSP 拦截条数 | **0** | **1**（`script-src-elem`，blocked=inline） |
| 注入内联脚本是否执行 | **执行**（`__cfInlineRan=1`，`data-cf-inline` 随机 token 落地） | 未执行（`__cfInlineRan=0`） |
| `script-src` | `'self' 'unsafe-inline' https://static.cloudflareinsights.com` | `'self' … 'sha256-FNfx…'` |
| 约束保留 | `default-src 'none'`、`object-src 'none'`、`base-uri 'none'`、`form-action 'none'` 全部在 | — |
| 残留 sha256 | 无 | 有 |

三张样张（`sample-b3` / `sample-decor` / `sample-l2`）同样 0 拦截、注入脚本执行；`/reports/` 在 360px 下 `scrollWidth=clientWidth=360`、H1=1、无 JS 异常。

> 说明：`_worker.js`（c4f73eb 起既有逻辑 `allowFsViStyleInCsp`）会给页面 meta 的 `style-src` 追加一次 `'self'`，实测 CSP 出现重复 `'self'`，属无害冗余，与本包无关。

## 四、`/ai-advisor/` 追溯面板（要求 4）

| 状态 | 实测（P2） | 对照组（106 单包） |
| --- | --- | --- |
| 初始 | `等待用户问题…` / `等待…` / `待查证…` | `id=0 · title 关键词=undefined`、`— 红线拦截`、`— · 线上 7 维度可测评`、`0 条 …` |
| 未命中问法 | `未命中固定问法 · 通用答复` | — |
| 命中问法 | `命中问法「学区」` | `id=33 · title 关键词=学区` |

全页 `innerText` 扫描 `id=0` / `undefined` / `null` / `title 关键词`：**命中 0 次**（初始态、命中态各扫一次）。

## 五、PRE-BROKER 7 天口径（要求 5）

- 服务端渲染 `meta description` = 「7 天完成从行业认知到带看演练的入职前训练…」；`title` = 「预备经纪人 7 天训练」（对照：106 单包仍是 30 天口径描述）。
- `data/v3/packs.json` DAY7 `deliverable` = 「考核结果、能力反馈与后续学习建议」；全库检索「30 天学习建议」**0 命中**。
- 渲染态：7 天 ×9 处、day-card 7 张；「30 天」仅剩 1 处且是合法跨链「查看 30 天买卖经纪人实训 →」，**不存在口径打架**。
- 冒烟：`/api/wotu/packs` → `packs=1, days=7`。

## 六、410 页与 H1（要求 6）

| 项 | 修复后 | 对照组 |
| --- | --- | --- |
| `/quality-test/` 360×800 | `scrollWidth=360 = clientWidth=360`，`viewport=width=device-width, initial-scale=1`，H1=1 | `980 = 980`（按 980 渲染）、`viewport=null` |
| `/academy/practice/` | H1=**1**（`.sr-only`，视觉层级不变，可见 H1=0），360 下无横向溢出 | H1=**0** |
| `/evidence/`（Worker 内嵌，线上路径） | 条目态 1 / 缺 ID 1 / 未找到 1 / 网络失败 1 | 条目态 1 / 其余 **0** |

静态副本 `evidence/index.html` 另含目录态 H1，6 个 H1 按状态互斥渲染；Worker 内嵌副本 5 个（无目录态，与线上路由一致）。加载态 H1 已在源码层确认（`.sr-only`），限速复测时接口秒回未捕获到骨架态。

## 七、闸门（要求 7，均在 106+P2 树上重跑）

| 闸门 | 结果 |
| --- | --- |
| `python3 scripts/check_data_contract.py` | **通过**：`total=6427 domains=37 shards=6427 entries=6427` |
| `node scripts/smoke_test_worker.mjs` | **全部通过**（6427/37、search 2192、PRE-BROKER `packs=1 days=7`、6 条 410 路由） |
| `node --test` | 71 项：**63 pass / 8 fail** |
| `node tests/arch-validation.test.js` | **72/72** |
| `node scripts/test_report_drafts.js` | **33/33** |

`node --test` 失败集合（P2 树）与 106 单包树**逐条相同**：
`prototype/verify/{browser_test.cjs, client_test.mjs, deep_test.mjs, feedback_test.mjs, full_test.cjs, sheet_click_test.mjs, vip_test.mjs}` + `reports 为 noindex 内部页`。**无不退步**。

## 八、叠合（要求 8）

| 顺序 | `--check` | 实际 apply |
| --- | --- | --- |
| 106 → P2 → 101 v6 | 0 | 0 |
| 106 → 101 v6 → P2 | 0 | 0 |
| 106 → P2 → P1 round5 | 0 | 0 |
| 106 → P1 round5 → P2 | 0 | 0 |

- 叠合后 P2 的 `_worker.js` / `reports/index.html` / `academy/practice/index.html` sha256 保持不变，`packs.json` DAY7 未被 P1 覆盖 —— 两个方向都**真叠合、无静默丢改动**。
- 取证说明：任务指定目录下只有 `w1-101-fix.patch`（旧版），101 v6 实际取自验证方共享盘 `agv2_527f…/w1-101-fix/w1-101-fix-v6.patch`（sha256 `7f14d738…`，8 文件，含 `.github/workflows/ops-503-alert.yml`）。

---

## 九、非阻断观察（不影响本次 PASS，建议记录）

1. **`/ai-advisor/` 追溯第 4 行语义误标**：知识底座返回 0 条（未降级）时显示「红线拦截 · 零知识调用」，但该问法并未触发红线（第 5 行同时显示「零命中 · 正常输出」）。106 单包上同样存在，P2 未触碰 `updateTraceStep4`，属存量问题。
2. **`/reports/` 安全取舍**：`script-src` 收为 `'unsafe-inline'` 后，该页任意内联脚本都会被放行（换来边缘注入可用），其余限制未放宽；同时 `scripts/test_report_drafts.js` 删掉了 JSON-LD 哈希钉，今后改结构化数据不会再被闸门拦下。
3. **叠合后的数据口径未验**：101 v6 带 workflow 文件（合入需 workflow scope），P1 改 `data/entries.json` + `domains` 分片 + `data/v3/split`；本次只验证 apply 通过，三包合并后仍需重跑数据契约与同义对写闸门。

## 十、复现要点

```bash
git clone <repo> /tmp/v && cd /tmp/v && git checkout c4f73eb
git apply --check /path/ls11-106-canonical-description-v4.patch && git apply …
git apply --check /path/changes.diff && git apply …      # 8 文件
sha256sum _worker.js academy/practice/index.html …       # 对 MANIFEST
python3 scripts/check_data_contract.py && node scripts/smoke_test_worker.mjs
node --test && node tests/arch-validation.test.js && node scripts/test_report_drafts.js
```

浏览器侧：本地边缘模拟服务（真实 `_worker.js` + 本地 ASSETS + `_headers` 全局 CSP + 随机内联注入 + beacon 外链），Chrome headless CDP 采集 `securitypolicyviolation`、`scrollWidth/clientWidth`、H1 计数与 `#trace-body` 文本；同一 harness 对 106 单包树做对照组，逐项差异即本包效果。

> 本报告为复验产物，未改动任何代码；复验树均在 `/tmp` 独立克隆中完成。
