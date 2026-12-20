# 复验报告：A1-final 双提交交付包（只读终验）

复验人：测试工程师（Li生哥团队）｜复验日：2026-12-20｜方式：只读，未合并、未推送、未部署

---

## 0. 结论

| 问题 | 结论 |
| :--- | :--- |
| 能否以 `b464e373`（tree `9f4887465d91998cc9a05ad38ededb2ac8e3fe42`）作为 A1 最终合并对象 | **可以**。6 个复验维度全部 PASS |
| 阻断项 | **0 项** |
| 非阻断项 | 6 项（N1–N6，见第 9 节），其中 N2 建议合并前顺手补 |
| 关键语义是否真的在 | **在**。503 `UPSTREAM_BUSY`+`Retry-After: 30`、400 三分支（空体/非法 JSON/缺 type）、health 降级 `d1_query_failed`、429 `rateLimitResponse` 均实测触发，且与 P0-2 基线逐项对比差异方向正确 |
| UA 矩阵 | 9 个搜索 UA × 4 页全 200 无 `X-Blocked`；GPTBot/Bytespider 403 `ai-scraper`；空 UA 403 `ua` |

**取件限制（N1，如实说明）**：`766be6e` 在本环境不可达（本地仓库、共享盘 9 个 bundle 均不含该对象），因此 `git diff b464e37 766be6e` **无法直接执行**。已按预案改用「补丁正文逐字节 + 独立重建树」双证据链，内容等价性成立，见第 2 节。

---

## 1. 复验环境

| 项 | 值 |
| :--- | :--- |
| 取件包 | `/trae/shared/agv2_6b2f11dec496d745d2025214df11a242eb5ed882/20261220_a1_two_commit_bundle/` |
| 复验副本 | `/tmp/a1/repo`（从工作区克隆、切 `900b596`、`git fetch <bundle> HEAD:refs/heads/a1-two`） |
| 重建副本 | `/tmp/a1/patched`（`git am` 0001→0002）、`/tmp/a1/route2`（老补丁 `git apply` 路线） |
| 探针 | 自建 `probe-a1.mjs`（503/400/health/429）、`probe-se-gate.mjs`（搜索 UA 路径/方法门禁）、上一轮 `probe.mjs`（UA×页面矩阵），均不引用开发方 harness |
| 运行时 | Node v22.23.4、Python 3.13.5；`npm ci` 成功（jsdom 测试可本地跑） |

> 工作区仓库在本轮期间被平台自动提交了一次（`216596f feat: update workspace`，内容＝上一轮复验目录，非本次操作）。A1 的比对基线仍是 `900b596`，不受影响。

---

## 2. 项 1：取件 sha 与提交链 —— PASS（含 1 项取件限制）

### 2.1 文件 sha（全部对）

| 文件 | 声明 | 实测 |
| :--- | :--- | :--- |
| `0001-0001-P0-2-UA-AI.patch` | 13,091 B / `c0dcb8c4…` | 13,091 B / `c0dcb8c4c9e2a6ba48515b20e4a6b4fdf31f4c440ce5da111d7e44fecf2d08ad` |
| `0002-0002-A1-final-UA.patch` | 222,051 B / `7f9b1c4f…` | 222,051 B / `7f9b1c4fe432421db3da8261d23caa8fb8411cb9524b6c544c47d911f329bb24` |
| `a1-two-commit.bundle` | 75,991 B / `0efac591…` | 75,991 B / `0efac5919f79c21d7d4730dea955506ca6ed586c3a0f736cd7b366d2f249a129` |
| `MANIFEST.md` | 8,377 B / `d4af3f65…` | 8,377 B / `d4af3f6500d190c06a538d811073566aae43cce3a646c2bd0ff208ec42b7f12b` |

`SHA256SUMS.txt` 自校验 4/4 `OK`（含 MANIFEST 自身）。

### 2.2 bundle 与提交链（全部对）

- `git bundle verify` 通过：「含有 b464e373… HEAD / 需要 900b59670…」（带前置，确认不能直接 clone）。
- fetch 到临时分支后：`b464e3736eb7ab4eeb6018d7b6c591351f4e5b14` → 父 `dff52442e213ac753c718c31ed87d60f4f4f4128` → 父 `900b59670fc3ab775c7e815acbf77d332236c45a`；`900b596..a1-two` 恰好 **2 个提交**，无夹带提交。
- `git rev-parse b464e37^{tree}` = **`9f4887465d91998cc9a05ad38ededb2ac8e3fe42`**（与 MANIFEST 一致）。
- `sha256sum _worker.js` = **`f94a0b556de6a0dcdd0ef885ce6482a9fae3bd35d50605ad79c1b18bb65de9c6`**（与声明一致）。
- `dff5244^{tree}` = `2db6c977…`，与「900b596 + P0-2 补丁」重建树完全相同（证明 0001 提交只含 P0-2 内容）。

### 2.3 `766be6e` 的替代证明（三条独立路线同树）

| 路线 | 操作 | 结果 tree |
| :--- | :--- | :--- |
| A（bundle） | `git fetch bundle` → `b464e37` | `9f48874…` |
| B（git am） | `900b596` + `git am 0001` + `git am 0002` | `9f48874…`，`_worker.js` `f94a0b55…` |
| C（老补丁 git apply） | `900b596` + 原 P0-2 补丁 + 旧 `a1-final-900b596-p0.patch` | `9f48874…`，`_worker.js` `f94a0b55…` |

配合第 3 节「0001/0002 正文逐字节等于旧交付」的结论：**待合并内容与上一版 A1-final 交付逐字节一致**，`git diff 766be6e b464e37` 为空这一断言在内容层面成立；仅「766be6e 对象本身」无法本地复验。

---

## 3. 项 2：两个补丁的内容同一性 —— PASS

### 3.1 0001 与原 P0-2 补丁：只有信封差异

| 比对对象 | sha256 | 结论 |
| :--- | :--- | :--- |
| 原 P0-2 补丁 diff 正文（从 `diff --git` 起） | `efda30de67f22d720c0f4f75932d23afde1ae01b1fe4c5fe891a276fe610cdb0` | 基准 |
| `0001` 补丁 diff 正文（剥掉 format-patch 尾部 `-- \n2.47.3\n\n` 12 字节） | `efda30de…cdb0` | **`cmp` 逐字节相同** |
| `git diff 900b596 dff5244`（提交区间导出） | `efda30de…cdb0` | **与两者都相同** |

文件大小 13,842 → 13,091 B 的差全部来自提交信封（Subject 编码头/日期/From），正文零差异。

### 3.2 0002 与 `7e7de0ab`：逐字节相同

| 比对对象 | sha256 | 结论 |
| :--- | :--- | :--- |
| 旧交付 `20261220_a1_final_900b596_p0/a1-final-900b596-p0.patch`（整文件） | `7e7de0ab…be8b` | 基准 |
| `0002` 补丁 diff 正文（剥信封） | `7e7de0ab…be8b` | **`cmp` 逐字节相同** |
| `git diff dff5244 b464e373` | `7e7de0ab…be8b` | **与两者都相同** |

### 3.3 diffstat 与 MANIFEST 一致

| 范围 | 文件 | 增删 |
| :--- | ---: | :--- |
| `900b596..dff5244`（0001） | 4 | +198 / −6 |
| `dff5244..b464e37`（0002） | 27 | +3,845 / −88 |
| `900b596..b464e37`（合计） | **29** | **+4,041 / −92** |

`numstat` 累加核对：`files=29 added=4041 deleted=92`，与 MANIFEST 完全一致。`_worker.js` 在 0002 内为 **+352 / −64**，与 MANIFEST §5.3 一致。

---

## 4. 项 3：503 / 400 / health / 429 四段逐段核 —— PASS

### 4.1 区域哈希对账（MANIFEST 声明的行号区间，逐段重算）

| 区域 | 行号 | MANIFEST 声明 | 实测 sha256 | 结论 |
| :--- | :--- | :--- | :--- | :--- |
| 503 写入失败 | 1966–1974 | `69398d80…` | `69398d80…8757b` | 一致 |
| 503 外层 catch | 2006–2014 | `9b4f9627…` | `9b4f9627…27b0a` | 一致 |
| 非法 JSON → 400 | 1860–1900 | `9efc2bb7…` | `9efc2bb7…f6df3` | 一致 |
| health 标记定义 | 810–818 | `263f273e…` | `263f273e…3dfd2` | 一致 |
| health 降级判定 | 2994–3024 | `2b5804cb…` | `2b5804cb…52bda` | 一致 |
| 429 `rateLimitResponse` | 268–288 | `342911b9…` | `342911b9…d9d87` | 一致 |

### 4.2 行为实测（不采信口头声明，改前/改后同探针对打）

| 用例 | P0-2（`dff5244`） | A1（`b464e37`） | 判定 |
| :--- | :--- | :--- | :--- |
| `POST /api/events` 且 D1 batch 抛错 | 503 + `Retry-After: 30`，但响应体 **回显 `D1_ERROR: simulated batch failure`** | 503 `{"ok":false,"code":"UPSTREAM_BUSY"}` + `Retry-After: 30`，**无内部串** | A1 正确 |
| 空请求体 | **200 `{"ok":true}`**（坏请求被当成功） | 400 `empty request body` | A1 正确 |
| 非法 JSON | **503** + `Retry-After: 30`（坏请求排进退避队列） | 400 `request body is not valid JSON`，无 `Retry-After` | A1 正确 |
| 缺 `type` | **200 `{"ok":true,"stored":1}`**（静默写入） | 400 `event is missing type` | A1 正确 |
| `GET /api/stats/health` 且 D1 抛错 | 200 `status:"ok" / db_connected:true`（**health 撒谎**） | 200 `status:"degraded" / db:"error" / db_connected:false / error:"d1_query_failed"` | A1 正确 |
| `GET /api/stats/health` 且 D1 正常 | 200 ok | 200 ok | 无回归 |
| 普通 UA 第 121 次 `/search` | 429，**无 `Retry-After` / 无 scope**，裸 `{"error":…}` | 429 + `Retry-After: 60` + `X-RateLimit-Scope: global`，页面可读 HTML | A1 正确 |
| 搜索 UA 第 300/600 次 `/search` | 429（被 120 桶误伤） | 300/600 次均 200，**第 601 次**才 429 + `X-RateLimit-Scope: global-search-engine` | A1 正确 |
| `/api/health` 空 UA | 200（193 B） | 200（193 B） | 无回归 |

### 4.3 与 101 锁定件（`884e5ad9…`）语义一致性

本环境可取到锁定件 `w1-101-fix-v6-cb7ae8c.patch`，sha256 实测 `884e5ad9a5bfb4d69de8aade643d895c7a85c004c57c8232afd28513a41c7fd1`，与 MANIFEST 引用一致。逐条比对补丁内新增行：

| 语义 | 101 锁定件 | A1 终树 | 结论 |
| :--- | :--- | :--- | :--- |
| 503 通用码 | `{ ok:false, code:'UPSTREAM_BUSY' }, 503, { 'Retry-After': '30' }` | 同 | 一致 |
| 400 三分支 | `empty request body` / `request body is not valid JSON` / `event is missing type`，均不带 `Retry-After` | 同（实测 400 无 `Retry-After`） | 一致 |
| health 降级 | `_d1CaughtError` + `error:'d1_query_failed'` + `db_connected:false` | 同（实测命中） | 一致 |
| 429 | 裸 `jsonResponse(..., 429, {'Retry-After': String(60)})` | 统一走 `rateLimitResponse`，`Retry-After` 实测 60，另加 `X-RateLimit-Scope` 与 600 搜索桶 | **A1 为超集**，行为等价（`Retry-After` 同为 60），非漂移 |

结论：四段语义是 A1 携带 101 语义的增量，与 P0-2 比必然不是空 diff——MANIFEST §5.2 的说明**属实**。唯一 A1 自有增量是 429 统一出口与搜索桶，属收敛而非放开（`Retry-After` 从「无」变为「60」，是修复）。

### 4.4 附带发现（正向）：A1 收紧搜索 UA 的暴露面

A1 删除 Baiduspider 专用豁免，改为对**所有**搜索 UA 统一门禁（`_worker.js:368-381` 定义 `SEARCH_ENGINE_BLOCKED_PREFIXES`，`:5345` 生效）：

| 用例 | P0-2 | A1 |
| :--- | :--- | :--- |
| Baiduspider `GET /dashboard/` | 302 → `/gate/` | 403 `search-engine-protected` |
| Baiduspider `GET /migrations/`、`/docs/`、`/风声管理/` | 404（靠「不存在」兜底） | 403 `search-engine-protected` |
| Baiduspider `POST /` | **200** | 403 `search-engine-method` |
| Googlebot `GET /dashboard/` | 302 | 403 `search-engine-protected` |
| 普通浏览器 `GET /dashboard/` | 302 → `/gate/` | 302 → `/gate/`（不影响人类） |
| GPTBot `GET /dashboard/` | 403 `ai-scraper` | 403 `ai-scraper` |

A1 中被删除的安全相关行：**0 条**（`git diff dff5244 b464e37 -- _worker.js | grep "^-"` 无 `X-Blocked` / `isAIScraper` / `isMalicious` / `isExploit` / `isHoneypot` 命中），只有新增与收紧。

---

## 5. 项 4：最终 head 的 UA 矩阵 —— PASS

自建探针，13 UA（11 必需 + `msnbot-media` + 空串 UA）× 4 页，共 52 行，`X-Blocked` 原样：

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

与期望逐条一致；9 个搜索 UA 的 36 个组合全部 `200` 且 `X-Blocked` 为 `null`。

---

## 6. 项 5：回归与 CI 闸门 —— PASS（附 1 项覆盖缺口 N2）

### 6.1 CI 挂载点与置红链路（逐行核）

| 检查 | 实测 |
| :--- | :--- |
| `ci.yml:228` job `arch-validation` | 存在，name「架构断言（硬编码计数 / atlas 16 槽位 / legalRef 兼容）」 |
| `ci.yml:258` step | 「搜索爬虫 UA 回归（P0-2 + A1-final 表互斥静态断言）」 |
| `ci.yml:266` | `node --test tests/worker-search-ua.test.mjs 2>&1 \| tee search-ua.log` |
| `ci.yml:268` | `node --test tests/worker-ua-tables-exclusive.test.mjs 2>&1 \| tee ua-tables-exclusive.log` |
| `set -o pipefail` | 264 行，`node --test \| tee` 失败不会被吞（本地已用失败用例验证退出码=1） |
| 结束标记 | 269 行 `SEARCH_UA_DONE` |
| `continue-on-error` | **全文件 0 处** |
| `ci.yml:372` `ci-result` | `needs` 含 `arch-validation`（374 行）；382-410 行逐项判 `success`/`skipped`/其它，任一其它即 `exit 1` |
| 新增 job / check 名 | 无，`ci-result.needs` 未变 |
| YAML 有效性 | `yaml.safe_load` 通过；`ci.yml` 9 个 job、`ops-503-alert.yml` 1 个 job 均解析成功 |

→ 新 step 失败 ⇒ job 失败 ⇒ `ci-result` 红，链路真实存在。

### 6.2 闸门实跑

| 闸门 | 结果 |
| :--- | :--- |
| `node --test tests/worker-search-ua.test.mjs` | 5/5 |
| `node --test tests/worker-ua-tables-exclusive.test.mjs`（A1 新增） | 6/6 |
| `node --test tests/arch-validation.test.js` | 1/1 |
| `node --test tests/tracker-dedup.test.js`（A1 改） | 6/6（含「429 尊重 Retry-After」） |
| `node --test tests/worker-redirect-query.test.mjs` | 23/23 |
| `node --test tests/wotu-entry-links.test.mjs` | 7/7 |
| `node --test tests/wotu-topbar-viewport.test.mjs` | 6/6（jsdom，本地 `npm ci` 后跑通） |
| `node --test tests/wotu-job-state.test.mjs` | 8/8 |
| `node scripts/smoke_test_worker.mjs` | 全绿（total=6427 / domains=37） |
| `python3 scripts/check_data_contract.py` | ✅ 通过（6427 / 37 / shards 6427） |
| `scripts/alert_event_503.mjs --mock ok/alert/flaky/mixed429 --dry-run` | DECISION 分别 NO_ALERT / ALERT(exit 2) / NO_ALERT / NO_ALERT，判定逻辑可用 |
| `scripts/verify_migration_010.mjs`（无凭据） | 输出 `UNVERIFIED: …`，**exit=3**（与声明口径一致） |

### 6.3 覆盖缺口（N2，P2，不阻断）

A1 新增 10 个测试文件，CI 仅挂载其中 6 个（`worker-search-ua`、`worker-ua-tables-exclusive`、`worker-redirect-query`、`wotu-entry-links`、`wotu-topbar-viewport`、`wotu-job-state`）+ 改 1 个（`tracker-dedup`）。以下 **4 个新增测试全仓库无任何 workflow 引用**（`grep -rn` 覆盖 `.github/workflows/` 全部 32 个文件）：

| 文件 | 本地实测 |
| :--- | :--- |
| `tests/event-status.test.mjs` | 6/6 pass（正是 503/400 的护栏） |
| `tests/health-degraded-cache.test.mjs` | 3/3 pass（正是 health 降级的护栏） |
| `tests/rate-limit-response.test.mjs` | 8/8 pass（正是 429 / 600 搜索桶的护栏） |
| `tests/worker-entry-query-404.test.js` | 3/3 pass（词条 query 404 护栏） |

影响：本次四段语义**没有 CI 回归保护**，后续改动若回退 503/400/health/429，闸门不会红。测试本身零第三方依赖且已本地跑通，挂到 `arch-validation` 现有 step 内即可（不新增 check 名）。建议合并前顺手补，或明确留作后续任务。

---

## 7. 项 6：范围与洁净度 —— PASS（附 2 项文档偏差 N3/N4）

### 7.1 规模属实

`29 文件 +4,041 / −92` ✓（`900b596..b464e37`，numstat 累加核对）。

### 7.2 `data/`、`migrations/` 零改动

`git diff --name-only 900b596 b464e37 | grep -E "^(data/|migrations/)"` → **ZERO**。`scripts/verify_migration_010.mjs` 只是复核脚本，不是 migration 文件。

### 7.3 树内无夹带

- 29 个改动文件中 `.md` 文件数 = **0**；新增文件全为 `*.mjs` / `*.js` / `*.css` / `*.html` / `*.yml`。
- 无 `.patch` / `.bundle` / `.log` / `evidence/` / `harness/` 目录混入（本包的报告、补丁、bundle 全在共享盘，未进树）。
- 新增行密钥扫描：仅命中文档占位（`https://…/hook/<token>` 说明、`env.CF_*`、`process.env.CLOUDFLARE_API_TOKEN`），**无硬编码密钥**。

### 7.4 分类抽查

| MANIFEST 分类 | 声明 | 实测 | 结论 |
| :--- | :--- | :--- | :--- |
| 运行时（13） | `_worker.js`、`tracker.js`、`robots.txt`、`package.json`、`sitemap.xml`、`care-test/index.html`、`reports/sample-l2.html`、`workspace/index.html`、`wotu/index.html`、`wotu/broker|lease/index.html`、`wotu/job-page.css|js` | 根目录/页面 8 + `wotu/` 5 = **13** | 对得上 |
| CI（表列 13，但正文写 14） | 2 个 workflow + 11 个 tests | 实测 workflow 2 + tests 11 = **13** | 表对、正文算术错（N3） |
| 文档 / 工具（3） | `alert_event_503.mjs`、`probe_rate_limit_403.mjs`、`verify_migration_010.mjs` | 3 个 scripts/ 新增文件，逐一实存且可跑 | 对得上 |
| 合计 | 29 | 13 + 13 + 3 = **29** | 对得上 |

N3：MANIFEST §3 写的「`tests/*` 共 12 项，加 2 个 workflow 文件 = 14」与实际 11 + 2 = 13 不符（总数 29 仍正确）。
N4：MANIFEST §3 把 `package.json` 的改动描述为「依赖声明：jsdom 等测试依赖」，实际 diff 只新增了一行脚本 `"test:rate-limit": "node --test tests/rate-limit-response.test.mjs"`；jsdom 在 `900b596` 基线已声明。

---

## 8. 其它一致性抽查（通过）

| 项 | 结果 |
| :--- | :--- |
| A1 是否二次改动 `robots.txt` | 否（`dff5244..b464e37` 不含 `robots.txt`），P0-2 的 robots 对齐保持 |
| 搜索判定是否单点 | 是：`checkGlobalRateLimit` 与 UA 拦截层同用 `isSearchEngineUA()`（`_worker.js:320`、`5348`），`BAIDU_SPIDER_RE` 专用分支已删除 |
| 新 workflow `ops-503-alert.yml` | cron `*/30`、`workflow_dispatch`（`mock` 输入 4 档）、`permissions: contents: read`、未配置 webhook 时一行 `SKIP` + exit 0 |
| 提交作者 | author `fengsheng-agent <agent@fengsheng.local>`，committer `trae-solo-agent`（N6） |

---

## 9. 非阻断项

| 编号 | 级别 | 内容 | 建议 |
| :--- | :--- | :--- | :--- |
| N1 | 取件限制 | `766be6e` 对象不可达，`git diff b464e37 766be6e` 无法执行 | 内容已由三条独立重建路线证明同树；若要求签名级证明，请补一个含 `766be6e` 的 bundle |
| N2 | **P2** | 4 个新增测试未挂任何 workflow：`event-status`、`health-degraded-cache`、`rate-limit-response`、`worker-entry-query-404` | 挂进 `arch-validation` 现有 step（零依赖、已本地绿），否则 503/400/health/429 无闸门保护 |
| N3 | P3 | MANIFEST CI 分类算术「12 项 + 2 = 14」应为「11 项 + 2 = 13」 | 改文档 |
| N4 | P3 | MANIFEST 称 `package.json` 改「依赖声明」，实为新增 `test:rate-limit` 脚本 | 改文档 |
| N5 | P3 | 提交标题带 `0001` / `0002` 前缀（`git am` 残留），committer 为 `trae-solo-agent` | 合并时 squash 或改写标题，保留作者归属 |
| N6 | P3 | `alert_event_503.mjs` 无 webhook 时 `--mock` 也短路（只打 `SKIP`），演练需配 `--dry-run` | 改脚本头注释或让 `--mock` 绕过 webhook 短路 |

---

## 10. 复现命令

```bash
D=/trae/shared/agv2_6b2f11dec496d745d2025214df11a242eb5ed882/20261220_a1_two_commit_bundle
P0D=/trae/shared/agv2_6b2f11dec496d745d2025214df11a242eb5ed882/20261220_p0_search_ua
OLD=/trae/shared/agv2_6b2f11dec496d745d2025214df11a242eb5ed882/20261220_a1_final_900b596_p0

# 0) 取件
(cd $D && sha256sum -c SHA256SUMS.txt)

# 1) bundle 与提交链
rm -rf /tmp/a1 && mkdir -p /tmp/a1 && cd /tmp/a1
git clone -q --no-hardlinks /workspace/fengsheng-tasks-tgo0lkj5 repo && cd repo && git checkout -q 900b596
git bundle verify $D/a1-two-commit.bundle
git fetch -q $D/a1-two-commit.bundle HEAD:refs/heads/a1-two
git rev-parse a1-two a1-two^{tree} a1-two^          # b464e37 / 9f48874… / dff5244
git cat-file -p a1-two:_worker.js | sha256sum        # f94a0b55…

# 2) 补丁正文同一性
awk 'f||/^diff --git/{f=1;print}' $P0D/p0-search-ua-split-20261220.patch > /tmp/a1/p0.body
awk 'f||/^diff --git/{f=1;print}' $D/0001-0001-P0-2-UA-AI.patch | head -c -12 > /tmp/a1/0001.diff
cmp /tmp/a1/p0.body /tmp/a1/0001.diff && echo BODY_0001_IDENTICAL
awk 'f||/^diff --git/{f=1;print}' $D/0002-0002-A1-final-UA.patch | head -c -12 > /tmp/a1/0002.diff
cmp $OLD/a1-final-900b596-p0.patch /tmp/a1/0002.diff && echo BODY_0002_IDENTICAL

# 3) 三条独立重建路线同树
git checkout -b p900 900b596 && git am $D/0001-0001-P0-2-UA-AI.patch && git am $D/0002-0002-A1-final-UA.patch
git rev-parse HEAD^{tree}                            # 9f48874…
git checkout -q -B route2 900b596
git apply $P0D/p0-search-ua-split-20261220.patch && git apply $OLD/a1-final-900b596-p0.patch
git add -A && git write-tree                         # 9f48874…

# 4) 四段区域哈希（与 MANIFEST §5.1 对账）
git checkout -q a1-two
for spec in "1966 1974" "2006 2014" "1860 1900" "810 818" "2994 3024" "268 288"; do
  set -- $spec; sed -n "$1,$2p" _worker.js | sha256sum
done

# 5) 行为探针（自建，改前/改后对打）
node /workspace/fengsheng-tasks-tgo0lkj5/verify-a1-20261220/probe-a1.mjs /tmp/a1/w-head.mjs /tmp/a1/repo
node /workspace/fengsheng-tasks-tgo0lkj5/verify-a1-20261220/probe-se-gate.mjs

# 6) UA 矩阵（最终 head）
node /workspace/fengsheng-tasks-tgo0lkj5/verify-p0-2-20261220/probe.mjs /tmp/a1/w-head.mjs   # ROOT 需指向 /tmp/a1/repo

# 7) 闸门
node --test tests/worker-search-ua.test.mjs && node --test tests/worker-ua-tables-exclusive.test.mjs
node --test tests/arch-validation.test.js && node scripts/smoke_test_worker.mjs
python3 scripts/check_data_contract.py
grep -n "worker-search-ua\|worker-ua-tables-exclusive" .github/workflows/ci.yml   # 265-268
grep -n "continue-on-error" .github/workflows/ci.yml || echo "NONE"
```

---

## 11. 附件（同目录）

| 文件 | 内容 |
| :--- | :--- |
| `matrix-head.tsv` | 最终 head 的 13 UA × 4 页矩阵原始输出 |
| `probe-head.txt` / `probe-p02.txt` | 503/400/health/429 行为对比（A1 vs P0-2）原始输出 |
| `se-gate.txt` | 搜索 UA 路径/方法门禁对比原始输出 |
| `probe-a1.mjs` / `probe-se-gate.mjs` | 自建探针源码 |
| `gates.log` | 十道闸门一次性实跑日志 |
