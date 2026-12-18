# fix(worker): 词条深链真 404 + 放开 Baiduspider 抓公开内容页

> 基线：`1da11be`（main）。改动文件仅 `_worker.js`，未动 `data/`、`domains/`、`robots.txt`、`sitemap.xml`。
> 状态：PENDING_REVIEW。补丁按关注点拆成两个，可各自单独 `git apply`，正序/反序均验证通过。

## 背景

1. `/entry/<不存在 id>` 返回 200（软 404）：Worker 把深链改写成 `/entry/?id=<id>` 后直接吐静态词条页，页面再在前端拿不到词条显示空态。搜索引擎看到 200，无效页被当有效页收录，长期堆积低质收录。
2. Baiduspider 被 403：`_worker.js` 的 `AI_SCRAPER_UA_PATTERNS` 含 `/Baiduspider/i`，而 `robots.txt`（`User-agent: Baiduspider / Allow: /`）与 `sitemap.xml` 都允许抓取。结果是新页提交后百度长期抓不到，SEO 链路自相矛盾。

## 改动一：`/entry/<id>` 真 404（0002）

- 新增 `entryIdExists(env, id)`：按 manifest 逐批扫描域分片、命中即提前返回；返回 `true / false / null`。
- 新增 `entryNotFoundResponse(id)`：404 HTML，`<meta name="robots" content="noindex, nofollow">` + `X-Robots-Tag: noindex, nofollow`，提供「返回知识底座」`/knowledge/` 与「搜索 <id>」`/search/?q=<id>` 入口，仍走 `applySecurityHeaders`。
- 深链分支先校验：`false` → 404；`true` / `null` → 维持原 `200 + /entry/?id=<id>`。
- **fail-open**：`manifest` 或分片不可用时返回 `null`，不判 404，避免数据层抖动误杀有效词条。

## 改动二：放开 Baiduspider 抓公开内容页（0001）

- 从 `AI_SCRAPER_UA_PATTERNS` 移除 `/Baiduspider/i`；新增 `isBaiduSpider()`、`isBaiduBlockedPath()`。
- Layer 4 单独分支：仅 `GET/HEAD` 放行公开内容页（`/`、`/wotu/`、`/knowledge/`、`/entry/*`、`/robots.txt`、`/sitemap.xml` 等）；命中受保护/管理/内部前缀仍 403（`X-Blocked: baidu-protected`），非 GET/HEAD 403（`X-Blocked: baidu-method`）。
- 拦截前缀：`/dashboard`、`/management`、`/agent-assessment`、`/gate`、`/design-prototype`、`/dashboard-manager`、`/api/`、`/mentor-api/`、`/docs/`、`/风声管理/`、`/工单/`、`/知识底座生产/`、`/小马丫交接区/`、`/ralph_memory/`、`/org-rules/`、`/prototype/`、`/migrations/`、`/ops/`、`/fs-mini-program/`。
- 其他 UA 规则一行未改：GPTBot / python-requests / Sogou / sqlmap 实测仍 403。

## 验证

- `curl -A Baiduspider` → `/`、`/wotu/`、`/knowledge/`、`/entry/OWN-DSP-014`、`/entry/OWN-DSP-014/`、`HEAD /wotu/`、`/robots.txt`、`/sitemap.xml` 全部 200。
- `/entry/FS-NOT-EXIST-9999` → 404，HTML + `noindex` + 知识底座/搜索入口；`/entry/`（无 id）与有效 id 仍 200。
- 受保护/内部路径（Baiduspider）403；普通 UA `/dashboard/` 仍 302 → `/gate/`，内部路径仍 404。
- fail-open：`/data/domains/*` 全 500 时，有效 id 仍 200、无效 id 不误判 404。
- `scripts/check_data_contract.py` ✅；`scripts/smoke_test_worker.mjs` ✅（两个补丁单独与合并状态均通过）。
- `node --test tests/*.test.js`：34 pass / 3 fail，与基线 worktree 完全一致（既有失败，非本次引入）。
- 性能（本地模拟）：冷 isolate 首个有效 id ~69ms，热 ~6ms；首个无效 id ~196ms（扫全 37 分片），同类后续 ~1.5ms。`/entry/` 页面本身会 XHR `/api/entry`，数据读取量同阶，本次只是前移。

## 已知边界（本次未扩范围）

1. `/entry/?id=<不存在 id>`（query 形式，页面 canonical 用的就是它）仍为 200 + 前端空态。要彻底统一需另开任务。
2. Sogou / 360Spider / Bingbot 同样在 `robots.txt` 里是 `Allow`，但仍被 AI 爬虫规则 403，属同类矛盾，是否一并放开需产品/SEO 决策。
3. 404 页只提供搜索跳转，搜索页本身行为未改。
4. 若后续给错误页加 CDN 缓存，需确认 `X-Robots-Tag` 不被缓存层剥离；当前是 `no-cache`。

## 与 101 v6（503/health 区）的合并顺序

- 无 hunk 重叠：本补丁落在 `L52 / L294 / L3086 / L4873 / L5557` 附近，101 v6 在 503/health 区（Layer 0.7 降级页、ASSETS 异常 503、crash shield、`handleStatsHealth`）。
- 建议**先合 101 v6，再 apply 本 PR 的两个补丁**；若顺序相反，用 `git apply --3way`。
- 需人工 rebase 的唯二情形：① 101 把 503 HTML 抽成共享函数并插到 Layer 4 与词条深链块之间，改写了本补丁上下文；② 101 也改 `AI_SCRAPER_UA_PATTERNS` 或 `/entry/` 深链块。

## 回滚

两个补丁各自独立，`git apply -R` 单撤即可；无数据迁移、无 schema 变更、无配置变更。
