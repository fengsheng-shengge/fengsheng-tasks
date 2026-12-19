READY_FOR_REVIEW

# A1-final 重定基报告（base = `900b596` + P0-2）

## 1. 基线与应用顺序

| 步骤 | 内容 | rc / 结果 |
| :--- | :--- | :--- |
| base | `900b596`（clean worktree） | — |
| 1 | `p0-search-ua-split-20261220.patch`（sha `ddb0cdb4…`） | `git apply` **rc=0**，`_worker.js` = `90e96b8e43d9d1e812678e9bae23b15a00f3ce94a43e72782d1323739a7d0c3b`（与预期一致） |
| 2 | 本补丁 `a1-final-900b596-p0.patch` | `git apply --check` **rc=0**，应用后 `_worker.js` = `f94a0b556de6a0dcdd0ef885ce6482a9fae3bd35d50605ad79c1b18bb65de9c6` |

> 本补丁是**相对「`900b596` + P0-2」的增量**，不含 P0-2 自身改动；P0-2 仍用其原补丁。

## 2. 产出

| 项 | 值 |
| :--- | :--- |
| 补丁 | `a1-final-900b596-p0.patch` |
| 字节 | **219065** |
| sha256 | `7e7de0abbcb54a1e38b3ed400f55c7581123607d3b1e58b23b2a0a27a598be8b` |
| 规模 | **27 文件，+3845 / −88**，删除 0 |
| 最终 `_worker.js` | `f94a0b556de6a0dcdd0ef885ce6482a9fae3bd35d50605ad79c1b18bb65de9c6` |

## 3. 冲突解法（只动 worker 搜索区）

1. **删除 `BAIDU_SPIDER_RE` 与 `isBaiduSpider()`**：百度不再有专用豁免分支。
2. **删除重复 pre-broker 分支**：原「Baiduspider 一套 + `isVerifiedSearchEngineUA` 一套」合并为**一处** `isSearchEngineUA()` 判定，`VERIFIED_SEARCH_ENGINE_UA_PATTERNS` / `isVerifiedSearchEngineUA` 一并移除（并入搜索表，避免两表漂移）。
3. **`checkGlobalRateLimit`**：搜索 UA 判定改为 `isSearchEngineUA(ua)`，与拦截层同源（原为 `isVerifiedSearchEngineUA || isBaiduSpider`）。
4. **保留 403 语义**：搜索 UA 写方法 → `X-Blocked: search-engine-method`；受保护/管理/内部路径 → `X-Blocked: search-engine-protected`（原 `baidu-*` 前缀统一）。路径表更名 `SEARCH_ENGINE_BLOCKED_PREFIXES`，条目未增删。
5. **未动 503 / health**：`code:'UPSTREAM_BUSY'` + `Retry-After: 30`、非法 JSON 400、`handleStatsCached` 的 `noStore`/`bypassWhen`、health 降级 `BYPASS`、`_d1CaughtError` 全部保持 A1 语义。
6. **429**：沿用 `rateLimitResponse`（`Retry-After` / `Cache-Control: no-store` / `X-RateLimit-Scope`），本补丁同时恢复该出口在全局限流层的接线（P0-2 基线仍是裸 `jsonResponse 429`）。

## 4. 新增静态断言（同一补丁内，不单开 workflow）

`tests/worker-ua-tables-exclusive.test.mjs`（6 条）：两张表非空、源码层无同一正则双登记、搜索 UA 不命中 AI 表、AI UA 不命中搜索表、双向交叉验证、`BAIDU_SPIDER_RE`/`isBaiduSpider` 已删除且 `isSearchEngineUA()` 被复用。
CI 挂进既有「搜索爬虫 UA 回归」步骤（`ci.yml` 同 job，未新增 job / check 名）。

## 5. 测试结果（Node v20.19.0）

| 套件 | 结果 |
| :--- | :--- |
| P0-2 UA 矩阵（9 搜索 UA 200、GPTBot/Bytespider/ClaudeBot/CCBot 403、空 UA 403、robots Allow/Disallow 双向） | 5 / 0 |
| UA 表互斥静态断言（新增） | 6 / 0 |
| rate-limit-response（含搜索 UA 受保护路径/写方法 403） | 8 / 0 |
| route（worker-redirect-query） | 23 / 0 |
| entry（worker-entry-query-404 + wotu-entry-links） | 3 / 0、7 / 0 |
| seo（seo-canonical-sitemap） | 29 / 0 |
| prebroker（wotu-prebroker） | 3 / 0 |
| event-status / tracker-dedup / health-degraded-cache | 6 / 0、6 / 0、3 / 0 |
| arch | 72 / 0（总计 72，未放宽） |
| 冒烟 / 数据契约 | 全部通过 / 通过（6427 条、37 域） |

viewport（`wotu-topbar-viewport`，需 Node 22 + Chrome）：**6 / 0**（Node v22.23.4 实跑）。

## 6. 待确认

- 本补丁未含 P0-2；合并顺序须先 P0-2 再本补丁。
- `.github/workflows/ci.yml` 有改动，推送需 `workflow` scope，当前 PAT 无此 scope。
