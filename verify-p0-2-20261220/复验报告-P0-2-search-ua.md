# 复验报告：P0-2「搜索爬虫 403」修复包（只读复验）

复验人：测试工程师（Li生哥团队）｜复验日：2026-12-20｜方式：只读，未合并、未推送、未部署

---

## 0. 结论

| 问题 | 结论 |
| :--- | :--- |
| 能否以 `f2bad5d` 树合并 | **可以**。6 个复验维度全部 PASS，未发现功能回归与安全放松 |
| 阻断项 | **0 项** |
| 非阻断项 | 5 项（N1–N5，见第 8 节），均不阻碍合并 |
| 修复是否真解决 P0-2 | **是**。Baiduspider / Bingbot（含小写 `bingbot`）/ msnbot / msnbot-media / Sogou / 360Spider / HaosouSpider 在 `/`、`/knowledge/`、`/academy/`、`/wotu/` 四页全部 200 且无 `X-Blocked`；GPTBot / Bytespider 仍 403 `ai-scraper`；空 UA 仍 403 `ua` |

一处需要修正的是**文档表述**而非代码：开发方与需求的「先搜索放行 → 再 AI 拦截 → 最后空 UA」顺序，与代码实际顺序（空 UA/恶意 UA 最先判）不同。实测语义等价且代码写法更安全，判 PASS（详见第 4 节）。

---

## 1. 复验环境与方法

| 项 | 值 |
| :--- | :--- |
| 工作区 | `/workspace/fengsheng-tasks-tgo0lkj5`，HEAD=`900b59670fc3ab775c7e815acbf77d332236c45a`（即声明基线），工作树干净 |
| 复验工作副本 | `/tmp/verify/base`（本地克隆 + 切 `900b596` + `git apply` 补丁），**不动工作区仓库** |
| 改前 Worker | `git show 900b596:_worker.js`，sha256 `0f9ca0c9317d78366d89b984e31cb20cb19d9ded2b07dc5e4fb1b1df1993fe66`（与开发方报告声明的基线字节值一致） |
| 改后 Worker | 补丁应用产物，sha256 `90e96b8e43d9d1e812678e9bae23b15a00f3ce94a43e72782d1323739a7d0c3b`（与声明一致） |
| 探针 | **自建** `probe.mjs` / `probe-bypass2.mjs` / `robots-code-crosscheck.mjs`，不引用开发方 `harness/serve_worker.mjs`，避免「用被验方工具证明被验方」 |
| 运行时 | Node v22.23.4、Python 3.13.5 |

---

## 2. 逐项结论

| # | 复验项 | 结论 |
| :--- | :--- | :--- |
| 1 | 取件核 sha / 字节、`git apply --check`、diffstat、树内洁净度、结果 sha | **PASS**（含 1 项清单瑕疵 N1） |
| 2 | 双表结构、判定顺序、变体覆盖、无双重豁免 | **PASS**（叙述顺序偏差 N2） |
| 3 | 13 UA × 4 页 × 改前/改后 探针矩阵 | **PASS** |
| 4 | robots.txt 与代码搜索表双向一致 | **PASS**（残余不对称 N4） |
| 5 | 回归：CI 引用证据、`node --test`、arch、smoke、contract、范围边界 | **PASS** |
| 6 | 合并结论 | **可合并，阻断 0** |

---

## 3. 项 1：取件与完整性 —— PASS

| 检查 | 期望 | 实测 | 结论 |
| :--- | :--- | :--- | :--- |
| 补丁 sha256 | `ddb0cdb4f8529f11de9e411c988d8a4afde2b5fd432533da60f602608d75573a` | 完全一致 | PASS |
| 补丁字节 | 13,842 B | 13,842 B | PASS |
| `SHA256SUMS.txt` 自校验 | 全 OK | 9/9 `OK` | PASS |
| `git apply --check`（干净 `900b596`） | rc=0 | rc=0，4 个补丁段全部可检查 | PASS |
| diffstat | 4 文件 +198/−6 | `.github/workflows/ci.yml +10/−0`、`_worker.js +36/−6`、`robots.txt +6/−0`、`tests/worker-search-ua.test.mjs +146/−0` = **4 文件 +198/−6** | PASS |
| 树内混入报告/补丁/日志 | 无 | `git status -uall` 仅上述 4 个文件；无 `.patch` / `REPORT` / `.log` / `evidence` / `harness` 混入 | PASS |
| `_worker.js` 结果 sha256 | `90e96b8e…0c3b` | `90e96b8e43d9d1e812678e9bae23b15a00f3ce94a43e72782d1323739a7d0c3b` | PASS |

**一个坑，已核实是表象不是缺陷**：`git apply` 后直接跑 `git diff --stat` 只显示 **3 文件 +52/−6**，因为新增文件 `tests/worker-search-ua.test.mjs` 以 untracked 形态落地，不进 `git diff`。执行 `git add -A` 后 `git diff --cached --stat` 得 **4 文件 +198/−6**，与声明完全吻合。

**N1（P3，非阻断）**：`SHA256SUMS.txt` 登记 9 个文件，包内实有 10 个，`evidence/harness-head.log`（65 B）未登记。补登记即可，不影响内容完整性判定。

---

## 4. 项 2：代码判定逻辑 —— PASS

### 4.1 两张表确实分开，且互斥

| 项 | 实测 |
| :--- | :--- |
| 搜索表 `SEARCH_ENGINE_UA_PATTERNS`（`_worker.js:78-86`） | 7 条：`Googlebot` / `Bingbot` / `msnbot` / `Baiduspider` / `Sogou` / `360Spider` / `HaosouSpider` |
| AI 表 `AI_SCRAPER_UA_PATTERNS`（`_worker.js:53-67`） | 52 条，含 `GPTBot` / `Bytespider` / `ClaudeBot` / `CCBot` / `PetalBot` 等 |
| `Baiduspider`、`Sogou`、`360Spider`、`HaosouSpider`、`Bingbot` 是否残留 AI 表 | 不残留（`sed -n '53,68p' \| grep -iE "googlebot\|bingbot\|msnbot\|baiduspider\|sogou\|360spider\|haosou"` → 无输出） |
| 双向正则互测（搜索表每条 × AI 表每条） | 0 命中，互斥性成立 |
| 是否存在「留 AI 表 + 再豁免」的双重逻辑 | **不存在**。AI 表已无搜索 token；`Layer 4` 只有 `!uaIsSearchEngine` 一个短路条件（`_worker.js:5121`）；`SEARCH_ENGINE_UA_PATTERNS` / `isSearchEngineUA` 全文件仅 3 处引用（定义 78、实现 315、调用 5118），无旁路 |

### 4.2 判定顺序：代码与需求文案不一致，但语义等价且更安全

代码实际顺序（`_worker.js:5110-5122`）：

```
Layer 3   恶意 UA + 空 UA  → 403 X-Blocked: ua      （最先）
Layer 3.5 isSearchEngineUA(ua) 计算
Layer 4   AI 训练爬虫     → 403 X-Blocked: ai-scraper（搜索 UA 跳过）
```

需求写的是「先搜索放行、再 AI 拦截、最后空 UA」。实测按代码顺序判 PASS，理由：

1. 「搜索放行」先于「AI 拦截」这一关键次序成立（3.5 → 4），这是本修复的实质。
2. 空 UA 放最前是**更安全**的写法：`isSearchEngineUA('')` 返回 `false`、`isAIScraper('')` 也返回 `false`，若真把空 UA 判到最后，空 UA 会一路放行到 200，反而造成「空 UA 破防」回归。当前写法结果 403 `ua`，符合期望。
3. 恶意 UA 仍先于搜索放行，所以「`Baiduspider` + `sqlmap` 混装」实测 403 `ua`（未被搜索放行洗白）。

→ 判定 **PASS**，仅需按 N2 修文案（改 PR/报告的描述，**不要改代码顺序**）。

### 4.3 变体覆盖

`/Bingbot/i` 覆盖小写 `bingbot`；`/msnbot/i` 覆盖 `msnbot` 与 `msnbot-media`；`/Sogou/i` 覆盖 `Sogou web spider`。实测见第 5 节矩阵。

---

## 5. 项 3：自建探针矩阵 —— PASS

11 种必需 UA + 2 个补充项（`msnbot-media`、空串 UA），4 个页面，改前/改后各 52 行，共 104 行。

### 5.1 改后（`f2bad5d` 树）：状态码 / `X-Blocked` 原样

| UA | / | /knowledge/ | /academy/ | /wotu/ |
| :--- | :---: | :---: | :---: | :---: |
| Baiduspider | 200 | 200 | 200 | 200 |
| Bingbot | 200 | 200 | 200 | 200 |
| bingbot | 200 | 200 | 200 | 200 |
| msnbot | 200 | 200 | 200 | 200 |
| msnbot-media | 200 | 200 | 200 | 200 |
| Googlebot | 200 | 200 | 200 | 200 |
| Sogou | 200 | 200 | 200 | 200 |
| 360Spider | 200 | 200 | 200 | 200 |
| HaosouSpider | 200 | 200 | 200 | 200 |
| GPTBot | 403 ai-scraper | 403 ai-scraper | 403 ai-scraper | 403 ai-scraper |
| Bytespider | 403 ai-scraper | 403 ai-scraper | 403 ai-scraper | 403 ai-scraper |
| 空 UA（缺头） | 403 ua | 403 ua | 403 ua | 403 ua |
| 空串 UA | 403 ua | 403 ua | 403 ua | 403 ua |

### 5.2 改前（`900b596`）对照：证明 403 确实是本补丁修的

| UA | / | /knowledge/ | /academy/ | /wotu/ |
| :--- | :---: | :---: | :---: | :---: |
| Baiduspider | 403 ai-scraper | 403 ai-scraper | 403 ai-scraper | 403 ai-scraper |
| Bingbot | 403 ai-scraper | 403 ai-scraper | 403 ai-scraper | 403 ai-scraper |
| bingbot | 403 ai-scraper | 403 ai-scraper | 403 ai-scraper | 403 ai-scraper |
| msnbot | 200 | 200 | 200 | 200 |
| msnbot-media | 200 | 200 | 200 | 200 |
| Googlebot | 200 | 200 | 200 | 200 |
| Sogou | 403 ai-scraper | 403 ai-scraper | 403 ai-scraper | 403 ai-scraper |
| 360Spider | 403 ai-scraper | 403 ai-scraper | 403 ai-scraper | 403 ai-scraper |
| HaosouSpider | 403 ai-scraper | 403 ai-scraper | 403 ai-scraper | 403 ai-scraper |
| GPTBot / Bytespider | 403 ai-scraper | 403 ai-scraper | 403 ai-scraper | 403 ai-scraper |
| 空 UA / 空串 UA | 403 ua | 403 ua | 403 ua | 403 ua |

差异集合 = `{Baiduspider, Bingbot, bingbot, Sogou, 360Spider, HaosouSpider}` × 4 页，403→200，**无其他任何状态变化**（AI UA、空 UA、已在放行的 msnbot/Googlebot 全部保持原样），改动面收敛。

### 5.3 补充：搜索放行是否被滥用（每用例独立模块实例，隔离 IP 封禁状态）

| 用例 | 改前 | 改后 | 判定 |
| :--- | :--- | :--- | :--- |
| Baiduspider + `sqlmap` 混装 `GET /` | 403 `ua` | 403 `ua` | 恶意 UA 层未被搜索放行绕过 |
| Baiduspider `GET /wp-admin/` | 403 `ai-scraper` | 403 `exploit-path` | 漏洞路径层仍生效（改前只是被 AI 层抢先拦） |
| Baiduspider `GET /hidden-link` | 403 `ai-scraper` | 403 `honeypot` | 蜜罐层仍生效 |
| Baiduspider `GET /?f=/etc/passwd` | 403 `ai-scraper` | 403 `suspicious-query` | 可疑 query 层仍生效 |
| Baiduspider `GET /api/entries` | 401 | 401 | API 鉴权不受影响 |
| 空 UA / 浏览器 UA `GET /api/health` | 200（193 B） | 200（193 B） | health 口径零变化 |

结论：搜索 UA 只豁免 Layer 4（AI 层），WAF 其余各层逐条复测仍拦截，未扩大暴露面。

---

## 6. 项 4：robots.txt 与代码名单双向一致 —— PASS

独立脚本解析 robots 分组 + 从 `_worker.js` 提取两张表的正则字面量做双向匹配：

| 方向 | 覆盖 | 结果 |
| :--- | :--- | :--- |
| A：robots `Allow: /` 的 UA → 能否在代码搜索表命中 | 7 / 7 | 全部 PASS（Googlebot、Bingbot、Baiduspider、Sogou、360Spider、HaosouSpider、msnbot） |
| B：代码搜索表每条 → 是否有 robots `Allow` 对应 | 7 / 7 | 全部 PASS，无「代码放行但 robots 未登记」的孤儿 |
| 互斥：搜索表规则是否仍被 AI 表覆盖 | 7 / 7 | 全部无覆盖 |
| C：robots `Disallow: /` 的 UA → 能否被 AI 表拦截 | 25 / 25 | 全部 PASS（含 `Anthropic-AI` 由 `/Anthropic/i` 覆盖） |
| **合计严重不一致** | — | **0 条** |

说明：robots 的 `User-agent` 匹配按规范大小写不敏感，`/Bingbot/i` 同时覆盖 robots 的 `Bingbot` 与线上小写 `bingbot`，不构成缺口。

**N4（P2，非阻断，既有问题）**：反方向存在 27 条不对称——AI 表有、robots 未显式 `Disallow`。其中 `exabot`、`YandexBot`、`YoudaoBot` 本身是搜索引擎，被 robots 末尾 `User-agent: * / Allow: /` 放行，却在 Worker 回 403 `ai-scraper`——**与 P0-2 是同一类口径矛盾**，本补丁未引入也未修复。建议下一轮按同一思路裁决（放行或补 Disallow），不建议在本包扩范围。

---

## 7. 项 5：回归与闸门 —— PASS

### 7.1 测试是否真被 CI 引用（grep 证据）

| 证据 | 位置 |
| :--- | :--- |
| job `arch-validation` 定义 | `.github/workflows/ci.yml:228`（`name:` 229） |
| step「搜索爬虫 UA 回归（P0-2）」 | `.github/workflows/ci.yml:258`（`run:` 259-266） |
| `node --check` / `node --test` 引用 | `.github/workflows/ci.yml:264` / `:265`（`grep -n "worker-search-ua" .github/workflows/ci.yml` → 264、265 两行命中） |
| `set -o pipefail` | `:263`（本地验证：注入失败用例时 pipefail 退出码=1，失败不会被 `tee` 吞掉） |
| 日志标记 `SEARCH_UA_DONE` | `:266` |
| 是否新增 job / check 名 | 否。`ci-result.needs` 未改，`arch-validation` 已在 needs 内，故本 step 失败会使既有 required 汇总失败 |
| YAML 有效性 | `yaml.safe_load` 解析通过；新 step 位于 `arch-validation.steps[5]`，缩进与同级一致 |
| 无依赖耦合 | 该 step 排在 `npm ci` 之前，测试零第三方依赖（只用 `node:test` + 本地文件 ASSETS 桩） |

### 7.2 测试非空转（负向对照）

| 树 | 结果 |
| :--- | :--- |
| 改前 `900b596`（换上改前 `_worker.js` + `robots.txt`） | **3 pass / 2 fail**——失败项正是「搜索 UA 应 200」（`Baiduspider 应为 200，实际 403（x-blocked=ai-scraper）`）与「robots Allow 逐条实测 200」 |
| 改后 `f2bad5d` 树 | **5 pass / 0 fail**（15.2 s） |

说明该测试能真实拦住本次回归，不是恒真断言。

### 7.3 各闸门实跑结果

| 闸门 | 结果 |
| :--- | :--- |
| `node --test tests/worker-search-ua.test.mjs` | 5/5 pass |
| `node --test tests/arch-validation.test.js` | 1/1 pass |
| `node scripts/smoke_test_worker.mjs` | 全绿；manifest total=6427 / domains=37；`/api/knowledge-stats`、`/api/entries`、`/api/entry`、`/api/search`、`/api/wotu/packs`、`/wotu/`、410 弃用页全部符合 |
| `python3 scripts/check_data_contract.py` | ✅ 通过：total=6427 / domains=37 / shards=6427 / entries=6427 |
| 附加：`python3 scripts/build_quiz_shards.py --check` | ✅ 分片产物与源题库一致（35 文件） |
| 附加：`node scripts/check-truth.mjs` | ✅ 四口径一致、五条不变量通过 |
| `node --check _worker.js` | 不适用（该文件是 ESM 但扩展名 `.js` 且根 `package.json` 无 `type:module`，直接 `--check` 按 CJS 解析报 `export` 错误；CI 无此步，测试通过复制成 `.mjs` 再 import，属既有约定，非本包问题） |

### 7.4 范围边界（未越界）

| 检查 | 结果 |
| :--- | :--- |
| 是否触碰 `data/`、`migrations/` | 未触碰（变更文件仅 4 个，`grep -E "data/\|migrations/"` 无命中） |
| 补丁新增行是否含 503 / health / degraded 逻辑 | 无（`grep -E "^\+.*(503\|health\|isDegraded\|applySecurityHeaders)"` 无命中） |
| `/api/health` 行为 | 改前/改后均 200（193 B），空 UA 与浏览器 UA 一致 |
| 降级 503 分支 | 未改（Layer 0.7 段零 diff） |
| 百度站点校验文件前置返回 | 仅注释改写（`_worker.js:5061-5063`），`return` 逻辑与 token 常量不变 |

---

## 8. 非阻断项（建议修，不阻碍合并）

| 编号 | 级别 | 内容 | 建议 |
| :--- | :--- | :--- | :--- |
| N1 | P3 | `SHA256SUMS.txt` 漏登 `evidence/harness-head.log` | 补登，让包内 10 文件全部可校验 |
| N2 | P3 | PR 正文/报告写「先搜索放行 → 再 AI 拦截 → 最后空 UA」，代码实际是「空 UA/恶意 UA 最先 → 搜索判定 → AI 拦截」 | **只改文案，不要改代码顺序**（改成「空 UA 放最后」会把空 UA 放到 200） |
| N3 | P2 | 搜索白名单从 1 个 token（Googlebot）扩到 7 个，且 Worker 无 CF Verified Bots / IP 反查校验，UA 完全可伪造 | 后续加 verified bot 校验或搜索专用限流桶（synth 包里的 `RATE_MAX_GLOBAL_SEARCH_ENGINE` 思路），本包不必扩范围 |
| N4 | P2 | robots 与 AI 表存在 27 条不对称，`YandexBot` / `YoudaoBot` / `exabot` 属搜索引擎，robots 通配 Allow 而 Worker 403 | 下一轮统一裁决，与 P0-2 同类 |
| N5 | 提示 | 与 A1-final 合成包 `16b0b5f9…`（`w1-101-synth-0109c64.patch`）在 AI 表、Layer 4 两处文本冲突 | 合并顺序按开发报告 §4 处理：后合并方以「保留本包 `/msnbot/i` + robots 两段（或保留 synth 路径/限流语义）」方式解冲突 |

---

## 9. 复现命令

```bash
# 0) 准备干净基线（不复用工作区仓库）
rm -rf /tmp/verify && mkdir -p /tmp/verify && cd /tmp/verify
git clone --no-hardlinks /workspace/fengsheng-tasks-tgo0lkj5 base && cd base
git checkout 900b596
git apply --check --verbose /trae/shared/agv2_6b2f11dec496d745d2025214df11a242eb5ed882/20261220_p0_search_ua/p0-search-ua-split-20261220.patch

# 1) 完整性
sha256sum -c /trae/shared/agv2_6b2f11dec496d745d2025214df11a242eb5ed882/20261220_p0_search_ua/SHA256SUMS.txt
git apply /trae/shared/agv2_6b2f11dec496d745d2025214df11a242eb5ed882/20261220_p0_search_ua/p0-search-ua-split-20261220.patch
git add -A && git diff --cached --stat          # 期望 4 files, +198 −6
sha256sum _worker.js                            # 期望 90e96b8e…0c3b

# 2) 探针矩阵（自建，改前/改后各一次；脚本见附件）
git show 900b596:_worker.js > /tmp/verify/pre/_worker.js
git show 900b596:robots.txt > /tmp/verify/pre/robots.txt
cp _worker.js /tmp/verify/post/_worker.js && cp robots.txt /tmp/verify/post/robots.txt
node /workspace/fengsheng-tasks-tgo0lkj5/verify-p0-2-20261220/probe.mjs /tmp/verify/pre/_worker.js  > /tmp/pre.tsv
node /workspace/fengsheng-tasks-tgo0lkj5/verify-p0-2-20261220/probe.mjs /tmp/verify/post/_worker.js > /tmp/post.tsv

# 3) robots ↔ 代码双向核对
node /workspace/fengsheng-tasks-tgo0lkj5/verify-p0-2-20261220/robots-code-crosscheck.mjs   # 期望 exit 0、不一致 0

# 4) 回归与闸门
node --test tests/worker-search-ua.test.mjs
node --test tests/arch-validation.test.js
node scripts/smoke_test_worker.mjs
python3 scripts/check_data_contract.py
grep -n "worker-search-ua" .github/workflows/ci.yml     # 期望 264/265

# 5) 负向对照（测试非空转）
cp /tmp/verify/pre/_worker.js _worker.js && cp /tmp/verify/pre/robots.txt robots.txt
node --test tests/worker-search-ua.test.mjs             # 期望 2 fail
cp /tmp/verify/post/_worker.js _worker.js && cp /tmp/verify/post/robots.txt robots.txt
```

---

## 10. 附件（同目录）

| 文件 | 内容 |
| :--- | :--- |
| `probe.mjs` | 自建 UA × 页面矩阵探针（13 UA × 4 页） |
| `probe-bypass2.mjs` | 每用例独立模块实例的滥用/绕过探针（隔离 IP 封禁） |
| `robots-code-crosscheck.mjs` | robots.txt ↔ 代码两张表双向核对脚本 |
| `pre-matrix.tsv` / `post-matrix.tsv` | 改前 / 改后矩阵原样输出（52 行/份） |
| `bypass3.tsv` | 蜜罐 / 可疑 query / 漏洞路径补充实测 |
| `robots-crosscheck.txt` | 双向核对完整输出（A/B/互斥/C 四组） |
| `gates.log` | 五道闸门一次性实跑日志（含 manifest 6427/37 口径） |

生产环境未做任何写入、部署或外网探测；本报告所有结论均可由第 9 节命令在本地复现。
