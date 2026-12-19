PENDING_REVIEW

# Worker 后续小包：/wotu 岗位 URL 大小写归位 + BAIDU_BLOCKED_PREFIXES 死条件清理

状态：**PENDING_REVIEW**（本地验证通过；未推送、未部署、未开 PR）
基座：`7799b36` + `20261219_worker_ua_ratelimit_merged/0001→0002→0003`
分支头 `_worker.js` sha256：`6c052e706896237e4d1aa3cd07cacc7f0ca09c75d3f434720f05cb208efc260f`
本补丁：`0001-worker-wotu-case-baidu-prefixes.patch`
补丁 sha256：`a915b7e8bb815b66979b4760e3ca463d9253d71e6596c58f4b58295ceac309c9`（48 行，只改 `_worker.js`）
补丁后 `_worker.js` sha256：`a0dc7eab7ff4e7f3a49d4d0e231fc536d816b7d4fcb7cd97aae0ac5cb8971f13`

---

## 0. 依赖与不回退声明

- 本补丁**只**能 apply 在上面那个 worker 合并包的分支头上（`_worker.js` = `6c052e70…efc260f`）。
- 补丁只包含 3 个 hunk，全部在原文件对应位置做增量；没有删除、重排或回退合并包里的
  0001（百度/引擎白名单）、0002（词条深链 404）、0003（词条 query 404）任何内容。
- 干净树上 `git apply --check` 与应用均 rc=0，见 `verify/apply-check.log`。
- 补丁后全文仍通过 `node --check`。

## 1. 变更一：/wotu 岗位 URL 大小写不敏感归位（301）

### 现象与根因

线上 `/wotu/PRE-BROKER/` 正常 200，`/wotu/pre-broker/` 404。根因是 Worker 里两处判定都是**大小写敏感字面量**：

- PRE-BROKER：`if (path === '/wotu/PRE-BROKER' || path === '/wotu/PRE-BROKER/')`；
- broker/lease/new_home：`path.match(/^\/wotu\/(broker|lease|new_home)\/?$/)` 无 `i`。

静态目录名只有大写 `wotu/PRE-BROKER`，所以小写路径既没命中 Worker 分支，也命不中静态资源 → 404。
`/wotu/broker/`、`/wotu/lease/` 是同一类问题（大写/混合大小写都是 404），本次一并收口。

### 改动（`_worker.js` L5402–5408、L5429–5439）

1. 在既有 PRE-BROKER 分支前加一段归位：正则 `/^\/wotu\/(pre-broker)(\/?)$/i`，
   路径不是规范大小写时 `301` 到 `/wotu/PRE-BROKER` + 原尾斜杠 + `url.search`（query 原样保留）；
   规范大小写仍走原渲染分支，行为不变。
2. broker/lease/new_home 的既有正则加 `i`，捕获值 `toLowerCase()`；301 目标与既有小写路径完全一致
   （`/wotu/?job=broker|lease|new_home`），**单跳、不新增中转**。

规范形态：

| 入口 | 规范路径 | 归位方式 |
| --- | --- | --- |
| PRE-BROKER | `/wotu/PRE-BROKER/`（独立页，大写） | 大小写不符 → 301 到规范大小写，保留尾斜杠形态 |
| broker | `/wotu/?job=broker` | 大小写不符 → 301 直达该 query URL（与小写路径的既有 301 目标一致） |
| lease | `/wotu/?job=lease` | 同上 |
| new_home | `/wotu/?job=new_home` | 同上（同一正则，顺手一致） |

边界：不触碰 `/wotu/` 以外任何路径；正则全部整段锚定（`^…$`），`/wotu/broker/extra/` 仍是 404；
既有 `/wotu/PRE-BROKER`（无尾斜杠）仍 200，不做强制补斜杠，避免改动已工作的线上 URL。

## 2. 变更二：BAIDU_BLOCKED_PREFIXES 删掉 `/api/`、`/mentor-api/`（行为不变）

### 死条件证据链（补丁后行号）

| 位置 | 内容 |
| --- | --- |
| `_worker.js` L5193 | `const isAPIPath = path.startsWith('/api/') || path.startsWith('/mentor-api/');` |
| `_worker.js` L5245 | Layer 4 整体入口：`if (!isAPIPath && !isIpDesignApi && (isBaiduSpider(ua) || uaIsVerifiedSearchEngine))` |
| `_worker.js` L5250 | `isBaiduBlockedPath(path)` 的**唯一**调用点，位于上述 `!isAPIPath` 分支内部 |
| `_worker.js` L375–380 | `isBaiduBlockedPath` 只遍历 `BAIDU_BLOCKED_PREFIXES` |

`/api/`、`/mentor-api/` 命中 `isAPIPath` 时，Layer 3/4 的 UA 判定整段被跳过，
`isBaiduBlockedPath` 对这两类路径永远不会执行——两项是永不生效的死条件。
API 的鉴权（401）与路由（404）在 API 段独立处理，不依赖这张表。

改动：删两行 + 改上方注释说明原因，其余 13 项前缀一字未动。行为等价性由状态码矩阵第 3 组
（`/api/entries`、`/api/no-such-route`、`/mentor-api/no-such-route`，含 Baiduspider UA）实测对照。

### 2.1 行为等价全量对照（72 行全等）

`verify/dump_protected.mjs` 对 **24 条受保护/内部路径 × 3 种 UA（人类 / Baiduspider / Googlebot）= 72 行**
输出 `path / UA / status / X-Blocked / Location`，在补丁前后两棵树上各跑一遍：

```
diff -u verify/protected-before.tsv verify/protected-after.tsv   # 退出码 0，无任何差异
```

完整记录见 `verify/protected-diff.log`（含前后两份原始矩阵）。这条覆盖 `/dashboard/`、`/management/`、
`/agent-assessment/`、`/gate/`、`/design-prototype/`、`/dashboard-manager/`、`/docs/`、`/风声管理/`、
`/工单/`、`/知识底座生产/`、`/小马丫交接区/`、`/ralph_memory/`、`/org-rules/`、`/prototype/`、
`/migrations/`、`/ops/`、`/fs-mini-program/`、`/data/entries.json`、`/wp-admin`、`/api/entries`、
`/api/no-such-route`、`/mentor-api/no-such-route`、`/wotu/`、`/`。

## 3. 状态码矩阵（真实本地运行，补丁前 → 补丁后）

完整输出见 `verify/baseline-before.log`（补丁前，13 项红）与 `verify/route-matrix-after.log`（补丁后全绿）。

| 请求 | 补丁前 | 补丁后 |
| --- | --- | --- |
| `GET /wotu/PRE-BROKER/` | 200 | 200（不变） |
| `GET /wotu/PRE-BROKER` | 200 | 200（不变） |
| `GET /wotu/pre-broker/` | **404** | 301 → `https://fengsheng.tech/wotu/PRE-BROKER/` |
| `GET /wotu/pre-broker` | **404** | 301 → `https://fengsheng.tech/wotu/PRE-BROKER` |
| `GET /wotu/Pre-Broker/` | **404** | 301 → `/wotu/PRE-BROKER/` |
| `GET /WOTU/pre-broker/` | **404** | 301 → `/wotu/PRE-BROKER/` |
| `GET /wotu/pre-broker/?job=x&utm_source=abc` | **404** | 301 → `/wotu/PRE-BROKER/?job=x&utm_source=abc`（query 保留） |
| `Baiduspider GET /wotu/pre-broker/` | **404** | 301（公开页不被 403 误伤） |
| 跟随 301 后的 `/wotu/PRE-BROKER/` | 200 | 200（含 `id="pkg-section"`、PRE-BROKER 标题与 canonical） |
| `GET /wotu/broker/` | 301 → `/wotu/?job=broker` | 301 → `/wotu/?job=broker`（不变） |
| `GET /wotu/BROKER/`、`/wotu/Broker` | **404** | 301 → `/wotu/?job=broker` |
| `GET /wotu/lease/` | 301 → `/wotu/?job=lease` | 301 → `/wotu/?job=lease`（不变） |
| `GET /wotu/LEASE/`、`/wotu/Lease/` | **404** | 301 → `/wotu/?job=lease` |
| `GET /wotu/NEW_HOME/`、`/WOTU/BROKER/` | **404** | 301 → `/wotu/?job=new_home` / `?job=broker` |
| `GET /wotu/BROKER/?utm_source=abc&x=1` | **404** | 301 → `/wotu/?job=broker&utm_source=abc&x=1`（query 保留） |
| `GET /wotu/broker/extra/` | 404 | 404（不误伤） |
| `GET /api/entries`（无 Origin/Token） | 401 | 401（不变） |
| `Baiduspider GET /api/entries` | 401 | 401（不是 403） |
| `GET /api/entries`（同源浏览器） | 200 | 200 |
| `GET /api/no-such-route` | 404 | 404 |
| `Baiduspider GET /api/no-such-route` | 404 | 404 |
| `GET /mentor-api/no-such-route` | 404 | 404 |
| `Baiduspider GET /dashboard/` | 403 `baidu-protected` | 403 `baidu-protected` |
| `Googlebot GET /dashboard/` | 403 `search-engine-protected` | 403 `search-engine-protected` |
| `Baiduspider GET /management/` | 403 | 403 |
| `Baiduspider GET /gate/` | 403 | 403 |
| 人类 `GET /data/entries.json` | 403 | 403 |
| 人类 `GET /wp-admin` | 403 `exploit-path` | 403 `exploit-path` |
| `Baiduspider GET /wotu/` | 200 | 200 |
| `Googlebot GET /` | 200 | 200 |
| `GPTBot GET /` | 403 `ai-scraper` | 403 `ai-scraper` |

## 4. 雾霾测试（冒烟 / 契约 / arch）

| 项目 | 命令 | 结果 | 日志 |
| --- | --- | --- | --- |
| 限流/UA 契约 | `node --test tests/rate-limit-response.test.mjs` | 8/8 PASS | `verify/test-ratelimit.log` |
| 词条 query 404 | `node --test tests/worker-entry-query-404.test.js` | 3/3 PASS | `verify/test-entry-query.log` |
| Worker 冒烟 | `node scripts/smoke_test_worker.mjs` | 全项通过 | `verify/smoke.log` |
| 数据契约 | `python3 scripts/check_data_contract.py` | 通过（6427 / 37 域） | `verify/contract.log` |
| 架构校验 | `node --test tests/arch-validation.test.js` | 1/1 PASS | `verify/arch.log` |
| 语法 | `node --check`（`_worker.js` 副本） | PASS | `verify/node-check.log` |

## 5. 验证载体说明

工作区是 `d9e77bd` 单提交快照，本地没有 `7799b36` 历史对象，无法直接检出基座。
验证树按下列方式构造，保证与本补丁的上下文逐字节一致：

1. `git archive HEAD`（快照 `d9e77bd`）解包到干净目录；
2. 用合并包 `20261219_worker_ua_ratelimit_merged/final-tree/` 覆盖 5 个文件
   （`_worker.js`、`package.json`、`scripts/probe_rate_limit_403.mjs`、两个测试），
   得到分支头树，`_worker.js` sha256 复核为 `6c052e70…efc260f`（与合并包声明一致）；
3. 在该树上 `git apply` 本补丁（rc=0），补丁后 sha256 `a0dc7eab…971f13`；
4. 全部测试在上述补丁后树上执行。

树快照的数据是 12-19 的 6427 条 / 37 域（分支头基座为 6413），本补丁不触碰 `data/`、`domains/`、
`_redirects` 或测试，只改 `_worker.js`；契约校验比对 entries 与分片一致性，与本次改动无关。

## 6. 文件清单

```
0001-worker-wotu-case-baidu-prefixes.patch   补丁（apply 到分支头）
PENDING_REVIEW.md                            本文（PR 正文）
MANIFEST.sha256                              除自身外全部文件的 sha256
final-tree/_worker.js                        补丁后全文快照（sha256 a0dc7eab…971f13）
verify/verify_routes.mjs                     路由矩阵取证脚本（可直接复跑）
verify/dump_protected.mjs                    受保护路径 × UA 行为快照脚本
verify/protected-before.tsv                  补丁前 72 行快照
verify/protected-after.tsv                   补丁后 72 行快照
verify/protected-diff.log                    前后 diff（空，退出码 0）
verify/baseline-before.log                   补丁前基线（13 项红，复现 404）
verify/route-matrix-after.log                补丁后矩阵（全绿）
verify/apply-check.log                       git apply --check / apply 记录
verify/node-check.log                        语法校验
verify/test-ratelimit.log                    8/8
verify/test-entry-query.log                  3/3
verify/smoke.log                             Worker 冒烟
verify/contract.log                          数据契约
verify/arch.log                              架构校验
```

在包根执行 `sha256sum -c MANIFEST.sha256` 可逐项校验。

## 7. 应用方式与回滚

```bash
# 在 worker 合并包的分支头上（_worker.js = 6c052e70…）
git apply --check 0001-worker-wotu-case-baidu-prefixes.patch
git apply 0001-worker-wotu-case-baidu-prefixes.patch
sha256sum _worker.js   # 期望 a0dc7eab7ff4e7f3a49d4d0e231fc536d816b7d4fcb7cd97aae0ac5cb8971f13
```

回滚：`git checkout -- _worker.js`（或 revert 该提交）。补丁无数据、无配置、无迁移副作用。

## 8. 建议 PR 信息

- 标题：`fix(worker): /wotu 岗位 URL 大小写归位 + 清理 BAIDU_BLOCKED_PREFIXES 死条件`
- 分支：`fix/worker-wotu-case-baidu-prefixes`（基于 worker 合并包分支）
- 正文：本文（首行 `PENDING_REVIEW`）
- 评审重点：① 301 目标与既有小写行为是否一致；② 受保护页 403 与 API 401/404 是否有任何放宽
