# _worker.js 线上小修 · PENDING_REVIEW

- 基线：`fengsheng-tasks` main `1da11be504fbfe151ce04165f14150c97534cdf4`（fix: 上线走查：话术风险边界、搜索错配与移动导航修复 (#487)）
- 改动范围：仅 `_worker.js`；未动 `data/`、`domains/`、`robots.txt`、`sitemap.xml`
- 交付状态：**PENDING_REVIEW**。工作区已应用两处改动（未 commit、未 push、未 deploy）；补丁按关注点拆成两个，可各自单独 `git apply`
- 基线 `_worker.js` sha256：`c91c0f8682fdb7fe749a363f9477768eef7f9af310aad7521049633a34fb16f9`
- 打完两个补丁后 `_worker.js` sha256：`ae9c312ab7050f8789daf16179b18005c2ebc201f89d8f08898e2fb257c2899a`

## 1. 改动摘要

### 0001 — 放开 Baiduspider 抓公开内容页（保留受保护/管理路径拦截）

| 位置 | 内容 |
| :--- | :--- |
| `_worker.js` L52-L61 | 从 `AI_SCRAPER_UA_PATTERNS` 移除 `/Baiduspider/i`，加注释说明改由专用判定 |
| `_worker.js` L299-L325 | 新增 `BAIDU_SPIDER_RE`、`isBaiduSpider()`、`BAIDU_BLOCKED_PREFIXES`、`isBaiduBlockedPath()` |
| `_worker.js` L4950-L4963（Layer 4） | Baiduspider 单独分支：仅 `GET/HEAD` 放行；命中受保护/管理/内部/私有 API 前缀仍 403（`X-Blocked: baidu-protected`），写方法 403（`X-Blocked: baidu-method`）；其余 UA 规则一行未改 |

`BAIDU_BLOCKED_PREFIXES`：`/dashboard`、`/management`、`/agent-assessment`、`/gate`、`/design-prototype`、`/dashboard-manager`、`/api/`、`/mentor-api/`、`/docs/`、`/风声管理/`、`/工单/`、`/知识底座生产/`、`/小马丫交接区/`、`/ralph_memory/`、`/org-rules/`、`/prototype/`、`/migrations/`、`/ops/`、`/fs-mini-program/`。

### 0002 — `/entry/<不存在 id>` 改为真 404 + 友好错误页

| 位置 | 内容 |
| :--- | :--- |
| `_worker.js` L3116-L3146 | 新增 `entryIdExists(env, id)`：逐批扫描域分片并提前退出，返回 `true / false / null`；扫描条数少于 `manifest.total`（分片读取失败）时返回 `null` |
| `_worker.js` L3148-L3170 | 新增 `entryNotFoundResponse(id)`：404 HTML，`<meta name="robots" content="noindex, nofollow">` + `X-Robots-Tag`，入口「返回知识底座」`/knowledge/` 与 `搜索 <id>` `/search/?q=<id>`，仍走 `applySecurityHeaders` |
| `_worker.js` L5646-L5660 | 深链分支先校验：`false` → 返回 404；`true` / `null` → 维持原 `200 + /entry/?id=<id>` 改写 |

**fail-open 设计**：`manifest` 或分片不可用（`entryIdExists` 返回 `null`）时不判定 404，回到原 200 链路，避免数据层抖动把有效词条误杀。已用「分片接口全 500」场景实测（见 2.3）。

## 2. 验证记录

### 2.0 验证环境与方法

- 直接 `import` 真实 `_worker.js`（复制为 `.mjs`），`env.ASSETS` 用本地磁盘模拟 Cloudflare Pages 静态托管：目录自动补 `index.html`、按扩展名给 Content-Type、缺文件 404。
- 请求带 `Host: fengsheng.tech`，通过真实 Worker 全链路（含 rate limit、UA 拦截、受保护门禁、词条深链、静态兜底）。
- 脚本：本目录 `verify_worker.mjs`（normal 模式覆盖 2.1/2.2，failopen 模式覆盖 2.3）。
- 复现：`node verify_worker.mjs normal` / `node verify_worker.mjs failopen`（脚本内 `ROOT` 指向仓库根）。

### 2.1 Baiduspider 放行（UA: `Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)`）

| 请求 | 结果 |
| :--- | :--- |
| `GET /` | 200 |
| `GET /wotu/` | 200 |
| `GET /knowledge/` | 200 |
| `GET /entry/OWN-DSP-014`（有效 id） | 200 |
| `GET /entry/OWN-DSP-014/`（带尾斜杠） | 200 |
| `HEAD /wotu/` | 200 |
| `GET /robots.txt`、`GET /sitemap.xml` | 200 |

### 2.2 受保护 / 管理 / 内部路径仍拦截 + 其他 UA 未放宽

| 请求（UA=Baiduspider） | 结果 |
| :--- | :--- |
| `/dashboard/`、`/dashboard-manager/`、`/management/`、`/agent-assessment/` | 403 `X-Blocked: baidu-protected` |
| `/gate/`、`/design-prototype/` | 403 `baidu-protected` |
| `/docs/README.md`、`/风声管理/团队规范.md`、`/fs-mini-program/package.json` | 403 `baidu-protected` |
| `POST /wotu/` | 403 `X-Blocked: baidu-method` |

| 对照请求 | 结果 |
| :--- | :--- |
| GPTBot `/wotu/` | 403 `ai-scraper`（未放宽） |
| python-requests `/wotu/` | 403 `ai-scraper`（未放宽） |
| Sogou `/wotu/` | 403 `ai-scraper`（未放宽，本次未涉及） |
| sqlmap `/wotu/` | 403 `ua`（未放宽） |
| 普通 Chrome UA `/docs/README.md` | 404（内部路径仍屏蔽） |
| 普通 Chrome UA `/dashboard/` | 302 → `/gate/?next=%2Fdashboard%2F`（门禁不变） |

### 2.3 词条 404

| 请求 | 结果 |
| :--- | :--- |
| `GET /entry/FS-NOT-EXIST-9999` | **404**，`Content-Type: text/html; charset=utf-8`，`Cache-Control: no-cache` |
| 同上响应头 | `X-Robots-Tag: noindex, nofollow`，CSP 与安全头齐全（`X-Frame-Options: DENY` 等） |
| 同上响应体 | 含 `<meta name="robots" content="noindex, nofollow">`、`<code>FS-NOT-EXIST-9999</code>`、`href="/knowledge/"`、`/search/?q=FS-NOT-EXIST-9999` |
| `GET /entry/FS-NOT-EXIST-9999`（UA=Baiduspider） | 404（与普通 UA 一致） |
| `GET /entry/OWN-DSP-014` | 200（有效 id 不变） |
| `GET /entry/`（无 id） | 200（空态由页面自己提示，不改） |
| fail-open：`/data/domains/*` 全部返回 500 | `/entry/OWN-DSP-014` → 200；`/entry/FS-NOT-EXIST-9999` → 200（不误判 404） |

### 2.4 部署闸门与单测

- `python3 scripts/check_data_contract.py` → ✅ 通过（manifest total=6427 / domains=37 / shards=6427）
- `node scripts/smoke_test_worker.mjs` → ✅ 全部通过（4 条接口 + domain 过滤；补丁单独与合并两种状态均通过）
- `node --test tests/*.test.js` → 34 pass / 3 fail，与基线 worktree（`git worktree add --detach /tmp/base-worker 1da11be`）**同样 3 fail**：`fabe-dedup`、`quiz-shard-failure`、`reports noindex 用例`，属基线既有问题（本地缺前端测试依赖），本次改动未新增失败。

### 2.5 性能影响（本地模拟，含磁盘读）

| 场景 | 耗时 |
| :--- | :--- |
| 冷 isolate 首个 `/entry/<有效 id>`（命中首个分片） | ~69 ms |
| 同 isolate 后续 `/entry/<有效 id>` | ~6 ms |
| 冷 isolate 首个 `/entry/<无效 id>`（须扫全 37 分片） | ~196 ms，之后同类请求 ~1.5 ms |

说明：`/entry/` 页面本身会 XHR `/api/entry`，该接口同样要 `loadAllEntries`，故总数据读取量同阶，本次只是把读取前移到首跳。域分片有 10 分钟 isolate 级缓存，稳态开销可忽略。

## 3. 与 101 v6（503/health 区）的冲突风险

- 101 v6 改的是 503/health 相关区域（Layer 0.7 降级页 ~L4876、ASSETS 异常 503 ~L5588、crash shield 503、`handleStatsHealth`）。本次两个补丁的 hunk 分别在 L52、L294、L3086、L4873、L5557 附近，**无 hunk 重叠**。
- hunk 5（L5557 词条深链）与 ASSETS 异常 503 块（L5588）相距 ~30 行，git 3 行上下文不交叉；即使 101 在该区新增行，`git apply` 按上下文匹配、行号自动偏移，通常可直接落地。
- 真实冲突风险只有两种：
  1. 101 若把 503 HTML 抽成**共享函数/常量并插入到 Layer 4（~L4873）与深链（~L5557）之间**，导致本次 hunk 上下文行被改写 → 需要手工 rebase；
  2. 101 若同时改动 `AI_SCRAPER_UA_PATTERNS` 或 `/entry/` 深链块（当前计划没有），则 hunk 3/1 需合并。
- 建议合入顺序：先合 101 v6，再 apply 本目录补丁；若顺序相反，用 `git apply --3way` 处理即可。两补丁内互不依赖，正序、反序均验证通过。

## 4. 边界与后续建议（本次未做，避免扩大范围）

1. **`/entry/?id=<不存在 id>`（query 形式）仍为 200 + 页面空态**：本次按任务范围只处理 `/entry/<id>` 深链。query 形式是 canonical 地址（`entry/index.html` 运行时生成），若要彻底统一收口，建议另开任务把同一校验接到 query 形式。
2. **Sogou / 360Spider / Bingbot 仍被 AI 爬虫规则 403**，而 `robots.txt` 对它们都是 `Allow`，属同类矛盾。本次只放开 Baiduspider，其余保持原状，是否一并放开需产品/SEO 决策。
3. **404 页未做站内搜索真实接入验证**：错误页只提供 `/search/?q=<id>` 跳转，搜索页行为未改。
4. 若后续把错误页做成可缓存（CDN），需要同时确认 `X-Robots-Tag` 不被缓存层剥离；当前用 `no-cache`。

## 5. 文件清单

| 文件 | 说明 |
| :--- | :--- |
| `0001-worker-baiduspider-allow-public.patch` | Baiduspider 放行（含受保护路径拦截） |
| `0002-worker-entry-deeplink-404.patch` | `/entry/<id>` 真 404 + 友好错误页 |
| `apply_check.log` | 单补丁 apply / 语法校验 / 冒烟 / 闸门 / 顺序无关性实测输出 |
| `verify_worker.mjs` | 行为验证脚本（normal / failopen 两模式） |
| `sha256sums.txt` | 上述文件 sha256 |
