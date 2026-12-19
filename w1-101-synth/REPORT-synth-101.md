READY_FOR_REVIEW

# synth 链 + 101 最终合成报告

## 输入

| 项 | 值 |
| :--- | :--- |
| base | `0109c641f55d375a5570e773d1c169c1becd421d` |
| synth 链 | `20261219_worker_wotu_synth_0109c64/0001–0004` |
| synth 终态 worker | `ed4a2456c9f98b9f0eb5c7858e2e1c1c8c60a1e0a4d322963b29670789fe07b2`（复现一致） |
| 101 | `w1-101-fix-v6-cb7ae8c.patch`，sha256 `884e5ad9a5bfb4d69de8aade643d895c7a85c004c57c8232afd28513a41c7fd1` |

## 逐步 rc（干净 `0109c64`）

| 步骤 | `git apply` rc |
| :--- | ---: |
| 0001-worker-baiduspider-ua-ratelimit | 0 |
| 0002-worker-entry-deeplink-404 | 0 |
| 0003-worker-entry-query-404 | 0 |
| 0004-worker-wotu-merged-synth | 0 |
| 101（6 文件直接应用 + `_worker.js` 1 块冲突） | 见下 |

## 冲突处理（`_worker.js:5320–5334`）

唯一冲突块：Layer 2 全局限流的 429 返回。synth 已是

```js
const globalLimit = checkGlobalRateLimit(request);
if (!globalLimit.allowed) {
  return rateLimitResponse(request, { scope: globalLimit.scope, retryAfter: globalLimit.retryAfter, message: '请求过于频繁，请稍后再试' });
}
```

`rateLimitResponse`（`_worker.js:264`）自带 `Retry-After` / `Cache-Control: no-store` / `X-RateLimit-Scope`，且区分 API JSON 与页面 HTML，属 101 该块的超集。故**丢弃 101 的 429 hunk**，保留 synth 实现；101 的其余 `_worker.js` 改动全部并入（`code:'UPSTREAM_BUSY'` 503 + `Retry-After: 30`、非法 JSON/缺字段 400、`handleStatsCached` opts/`noStore`/`bypassWhen`、health 降级 `BYPASS`、`_d1CaughtError`）。101 的 `scripts/`、`tests/`、workflow 文件全部作为增量文件保留。

## 产出

| 项 | 值 |
| :--- | :--- |
| 合成补丁 | `w1-101-synth-0109c64.patch` |
| 字节 | **215249** |
| sha256 | `16b0b5f9433ab89b834ef85633049af427a9ef16bbbb06616a06765a24722825` |
| 规模 | 26 文件，**+3763 / −88**，删除 0 |
| 干净 `0109c64` 上 `git apply --check` | **rc=0**（并可复现出同 sha 的 `_worker.js`） |
| 最终 `_worker.js` sha256 | `4f847200584c443170dadd2e47b0cf1b228d7de7d128741c22b2334b9fbe0190` |

## 测试（Node v20.19.0；viewport 用 Node v22.23.4）

| 套件 | 结果 |
| :--- | :--- |
| event-status | 6 / 0 |
| tracker-dedup | 6 / 0 |
| health-degraded-cache | 3 / 0 |
| rate-limit-response | 8 / 0 |
| route（worker-redirect-query） | 23 / 0 |
| entry（worker-entry-query-404 + wotu-entry-links） | 3 / 0、7 / 0 |
| viewport（wotu-topbar-viewport，Node 22 + Chrome） | 6 / 0 |
| seo（seo-canonical-sitemap） | 29 / 0 |
| prebroker（wotu-prebroker） | 3 / 0 |
| stats-sources | 7 / 0 |
| arch | 72 / 0（总计 72，未放宽） |
| 冒烟（scripts/smoke_test_worker.mjs） | 全部通过 |
| 数据契约（scripts/check_data_contract.py） | 通过（6427 条 / 37 域） |

说明：worktree 内需 `npm ci --ignore-scripts` 提供 `jsdom`，否则 prebroker 报 `Cannot find module 'jsdom'`（依赖问题，非代码问题）。
