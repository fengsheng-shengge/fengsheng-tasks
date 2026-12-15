# A+B 测试环境 · B 段（本地 stub）验证记录

- 日期：2026-12-15
- 仓库：`fengsheng-tasks`
- 基线：`main` @ `c6709847c7e9229b2faca6005a2f9b62b28e2cd1`（Merge PR #377）
- 工作分支：`trae/agent-b13673a16616ac9c`（未提交、未 push）
- 运行时：Node `v22.23.4`；wrangler `4.173.1`；Miniflare `5.20261208.1`
- 结论：**B 段本地 stub 可用**。Worker 以 `wrangler dev --local`（Miniflare 内核）启动，D1 migrations 001–009 已在本地执行，D1/KV 各写入 1 条测试记录，`/api/entries` 与 `/api/entry` 均返回 200；全部本地 state 落在 `.wrangler/`，未连接生产资源。

---

## 1. 交付物

| 文件 | 说明 |
| :--- | :--- |
| `scripts/testenv-b/wrangler.testenv.toml` | 本地 wrangler 配置：`_worker.js` 主体、`[assets]`、D1/KV 占位绑定 |
| `scripts/testenv-b/_common.sh` | 公共变量与封装：强制 `--local`、剥离 Cloudflare 凭据 |
| `scripts/testenv-b/init_local.sh` | 初始化：复制静态数据副本 + 执行 migrations 001–009 |
| `scripts/testenv-b/start_local.sh` | 启动本地 Worker（127.0.0.1:8788） |
| `scripts/testenv-b/seed_local.sh` | 写入 2 条测试记录（D1 1 条、KV 1 条） |
| `scripts/testenv-b/verify_local.sh` | 只读接口 + 本地读回 + 隔离/卫生校验（12 项） |
| `scripts/testenv-b/cleanup_local.sh` | 清理本地 state 与临时资源副本 |
| `report_testenv-b_20261215.md` | 本验证记录 |

脚本均未提交（`git status` 仅显示 `?? scripts/testenv-b/`），未改 `data/`、`domains/`、`知识底座生产/`，未 push、未开 PR、未 deploy。

---

## 2. 本地环境设计

```
┌──────────────────────────────┐
│ wrangler dev --local (8788)  │
│  _worker.js (Pages Worker)   │
├──────────────────────────────┤
│ env.DB                       │──> .wrangler/state/v3/d1（本地 sqlite）
│ env.PARTNER_LEADS            │──> .wrangler/state/v3/kv（本地 KV）
│ env.PAYMENT_ORDERS           │──> .wrangler/state/v3/kv（本地 KV）
│ env.ASSETS                   │──> .wrangler/testenv-b/assets（data 副本）
└──────────────────────────────┘
```

关键点：

1. 生产 Worker 是 Cloudflare Pages 的 `_worker.js`，依赖 `env.ASSETS` 读取 `/data/domains/*`、`/data/alias/*`。
2. 本地用 `wrangler dev --local` 运行；必须在配置里声明 `[assets] binding = "ASSETS"`，仅用 CLI `--assets` 时 `env.ASSETS` 为 `undefined`（实测报错 `Cannot read properties of undefined (reading 'fetch')`）。
3. 静态数据只读复制到 `.wrangler/testenv-b/assets`（`data/domains` + `data/alias`，约 18 MB），不改源目录。
4. D1/KV 全部使用本地占位 ID，`d1 execute` / `kv` 命令统一追加 `--local --persist-to .wrangler/state`。
5. `_common.sh` 主动 `unset CLOUDFLARE_API_TOKEN / CLOUDFLARE_API_KEY / CLOUDFLARE_EMAIL / CLOUDFLARE_ACCOUNT_ID`，即使外部注入了生产凭据也不会被这些命令使用。

---

## 3. 可复现命令

### 3.1 一次性准备（仅本机工具目录，不入仓库）

```bash
npm install --prefix /tmp/fs-b-tools wrangler@4.173.1
```

> 其他环境若已安装 `wrangler` 可跳过；脚本默认按 `WRANGLER_BIN` → `PATH` → `npx wrangler@4.173.1` 依次回退。

### 3.2 初始化 → 启动 → 写入 → 校验

```bash
cd /workspace/fengsheng-tasks-t3n6oqs6
export WRANGLER_BIN=/tmp/fs-b-tools/node_modules/.bin/wrangler

# 1) 初始化本地 D1 与静态资源副本
bash scripts/testenv-b/init_local.sh

# 2) 启动本地 Worker（前台运行，Ctrl+C 停止）
bash scripts/testenv-b/start_local.sh

# 3) 另开终端：写入 2 条测试记录
bash scripts/testenv-b/seed_local.sh

# 4) 校验只读接口与本地读写/隔离
bash scripts/testenv-b/verify_local.sh

# 5) 清理（先停掉 start_local.sh）
bash scripts/testenv-b/cleanup_local.sh
```

### 3.3 手工抽查命令（等价于脚本内动作）

```bash
# 只读接口（本地假 Token：testenv-b-local-token）
curl -sS --noproxy '*' -H 'Authorization: Bearer testenv-b-local-token' \
  'http://127.0.0.1:8788/api/entries?limit=2'
curl -sS --noproxy '*' -H 'Authorization: Bearer testenv-b-local-token' \
  'http://127.0.0.1:8788/api/entry?id=OWN-DSP-014'

# 本地 D1
wrangler d1 execute DB --local --config scripts/testenv-b/wrangler.testenv.toml \
  --persist-to .wrangler/state \
  --command "SELECT id, name, intent_type FROM partner_intents"

# 本地 KV
wrangler kv key get 'pi:testenv-b:20261215' --binding PARTNER_LEADS --local \
  --config scripts/testenv-b/wrangler.testenv.toml --persist-to .wrangler/state
```

---

## 4. D1 迁移执行结果

执行方式：`wrangler d1 execute DB --local --persist-to .wrangler/state --file=migrations/00X_*.sql`

| 迁移 | 结果 | 说明 |
| :--- | :--- | :--- |
| 001_create_events.sql | OK | 建 `events` 表与 5 个索引 |
| 002_create_partner_intents.sql | OK | 建 `partner_intents` |
| 003_create_leads.sql | OK | 建 `leads` |
| 004_create_stats_rollup.sql | OK | 建物化层 6 表 + 2 索引 + 2 触发器 |
| 005_rebuild_stats_rollup.sql | OK | 空库全量重算并置 `rollup_ready` |
| 006_verify_stats_rollup.sql | 预期失败 | 空库下 `SUM(stats_uid.pv)` 为 `NULL`，`NULL = 0` 不成立，`CHECK(ok = 1)` 必然失败；该文件是生产非空库的对账闸门，不影响表结构 |
| 007_add_events_query_indexes.sql | OK | 补 `idx_events_page_created`、`idx_events_created_at_event_type` |
| 008_verify_events_indexes.sql | OK | 两条索引硬校验通过 |
| 009_probe_events_query_plan.sql | 预期失败 | 诊断件，用 `RAISE(ABORT, EVIDENCE|...)` 输出取证信息；脚本已捕获并清理残留 `_plan_probe` / `_plan_raise` |

实际取证输出（009）：

```
[EXPECTED-FAIL] 009_probe_events_query_plan.sql（诊断件，预期失败）
  EVIDENCE|索引清单: idx_events_uid,idx_events_event_type,idx_events_product,idx_events_ts,idx_events_created_at,idx_events_page_created,idx_events_created_at_event_type|events_rows: 0|distinct_page: 0|distinct_uid: 0|page分布:
```

初始化后本地表清单：

```
events, leads, partner_intents, stats_meta, stats_product,
stats_totals, stats_uid, stats_uid_prod, stats_uid_prod_pv
```

> 006 的根因是迁移脚本对空库不健壮（`SUM()` 空集返回 `NULL`）。建议后续单独 PR 用 `COALESCE(SUM(...), 0)` 修正；本次按任务边界未修改迁移文件。

---

## 5. 测试数据（2 条）

### 5.1 记录 1 · D1

- 写入方式：`POST /api/partner-intent`（走 Worker 真实写路径）
- 响应：`{"ok":true,"submitted":true,"id":"pi_1797303920427_c0bbdl","message":"感谢您的合作意向，我们将尽快与您联系！"}`
- 落库位置：本地 `partner_intents`

```json
{
  "id": 1,
  "intent_type": "edu",
  "name": "testenv-b-d1",
  "org": "local-stub",
  "contact": "13800000000",
  "created_at": 1797303920
}
```

全表计数：`SELECT COUNT(*) AS d1_rows FROM partner_intents` → `d1_rows = 1`。

### 5.2 记录 2 · KV

- 命名空间：`PARTNER_LEADS`
- Key：`pi:testenv-b:20261215`
- 写入方式：`wrangler kv key put --local --binding PARTNER_LEADS`

```json
{"t":"partner_intent","type":"edu","name":"testenv-b-kv","org":"local-stub","contact":"13900000000","note":"B段本地KV测试记录","ts":1765800000000}
```

`kv key list --binding PARTNER_LEADS` 仅返回该 1 个 key。`PAYMENT_ORDERS` 未写业务数据，仅验证绑定可用（`key list` → `[]`）。

---

## 6. 只读接口验证

请求均带本地假 Token，结果来自本地 Worker + 本地静态资源副本。

### 6.1 `GET /api/entries?limit=2`

```json
{
  "total": 6413,
  "returned": 2,
  "offset": 0,
  "limit": 2,
  "ids": ["OWN-DSP-014", "OWN-DSP-015"],
  "names": ["房屋漏水找物业还是找楼上邻居", "买卖合同签了对方反悔怎么办"]
}
```

`total=6413` 来自本地 `data/domains/_manifest.json`（v2.0，updated_at 2026-12-10），说明读取的是本地副本，不是生产接口。

### 6.2 `GET /api/entry?id=OWN-DSP-014`

```json
{
  "id": "OWN-DSP-014",
  "name": "房屋漏水找物业还是找楼上邻居",
  "domain": "OWN",
  "subScene": "纠纷",
  "severity": "medium",
  "relatedEntries": ["OWN-REN-032", "OWN-DSP-015"],
  "lastVerified": "2026-07-22"
}
```

### 6.3 `/api/health`

```json
{"status":"ok","db":"connected","db_connected":true,"circuit_breaker":"closed","degraded_mode":false,"error_count":0,"events_24h":0,"events_count":0}
```

接口鉴权未被绕过：不带 Token 访问 `/api/entries?limit=1` 返回 `401`，说明本地环境与线上同一套 API Auth 网关，只通过本地注入的假 `API_BEARER_TOKEN` 放行。

---

## 7. 隔离证明（只落本地 state）

| 证据 | 结果 |
| :--- | :--- |
| wrangler 命令资源位置 | `Resource location: local` + `Use --remote if you want to access the remote instance.` |
| D1 database_id | `00000000-0000-0000-0000-0000000000b1`（占位，非生产） |
| PARTNER_LEADS id | `aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1`（占位） |
| PAYMENT_ORDERS id | `bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2`（占位） |
| Cloudflare 凭据 | 脚本运行时 `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` 均为空 |
| D1 实体 | `.wrangler/state/v3/d1/miniflare-D1DatabaseObject/d85d2e4d…sqlite`（143,360 字节） |
| KV 实体 | `.wrangler/state/v3/kv/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1/blobs/…`（153 字节） |
| dev 日志 | `Ready on http://127.0.0.1:8788`，请求仅本机 IP |

`verify_local.sh` 汇总：**PASS=12 FAIL=0**。

```
== A. Worker 只读接口 ==
  [PASS] GET /api/entries?limit=2 → 200，total=6413，returned=2，id=OWN-DSP-014
  [PASS] GET /api/entry?id=OWN-DSP-014 → 200，name=房屋漏水找物业还是找楼上邻居，relatedEntries=2
  [PASS] 无 Token 访问 /api/entries → 401（API Auth 网关生效）
== B. 本地读回（读写均落本地 state）==
  [PASS] 本地 D1 partner_intents 查到测试记录 testenv-b-d1
  [PASS] 本地 KV PARTNER_LEADS 读到测试记录 pi:testenv-b:20261215
  [PASS] 本地 KV PAYMENT_ORDERS 绑定可用（namespace 列表：[]）
== C. 隔离与仓库卫生 ==
  [PASS] .wrangler/state 已被 .gitignore 覆盖
  [PASS] data/、知识底座生产/ 无任何改动
  [PASS] git status 中没有 .wrangler 相关文件
  [PASS] D1 本地 sqlite 落在 /workspace/fengsheng-tasks-t3n6oqs6/.wrangler/state
  [PASS] wrangler 配置使用本地占位 D1/KV ID（无生产 Resource ID）
  [PASS] 运行时无 Cloudflare 凭据（脚本已主动 unset）

== 汇总：PASS=12 FAIL=0 ==
```

---

## 8. `.gitignore` 覆盖检查

```
$ git check-ignore -v .wrangler/state
.gitignore:10:.wrangler/	.wrangler/state
$ git check-ignore -v .wrangler/testenv-b/assets
.gitignore:10:.wrangler/	.wrangler/testenv-b/assets
$ git check-ignore -v .wrangler/testenv-b/dev.log
.gitignore:10:.wrangler/	.wrangler/testenv-b/dev.log
```

`.wrangler/` 已在 `.gitignore:10` 覆盖，本地 state、静态资源副本、dev 日志，以及 wrangler 以配置文件为基准生成的 `scripts/testenv-b/.wrangler/tmp` 临时 bundle 均不会入库。无需新增 ignore 规则。

---

## 9. 清理方式与清理结果

```bash
# 1) 先停止 start_local.sh（Ctrl+C）
# 2) 执行清理
bash scripts/testenv-b/cleanup_local.sh
```

清理脚本行为：

1. 若 `http://127.0.0.1:8788/api/health` 仍可访问，拒绝清理并提示先停服务；确需强删可加 `--force`。
2. 删除 `.wrangler/testenv-b`（assets + dev.log）、`.wrangler/state`（D1/KV）、`.wrangler/cache`，以及 `scripts/testenv-b/.wrangler`（wrangler 以配置文件为基准生成的临时 bundle 目录）。
3. 若根 `.wrangler` 为空则一并删除。
4. 复核 `git status` 无 `.wrangler` 残留。

本次实际清理输出（合并两次执行；第一次在停止服务后，第二次补删 wrangler 临时 bundle 与 cache）：

```
清理本地 state：
  [REMOVED] /workspace/fengsheng-tasks-t3n6oqs6/.wrangler/testenv-b
  [REMOVED] /workspace/fengsheng-tasks-t3n6oqs6/.wrangler/state
  [REMOVED] /workspace/fengsheng-tasks-t3n6oqs6/.wrangler/cache
  [REMOVED] /workspace/fengsheng-tasks-t3n6oqs6/.wrangler
  [REMOVED] /workspace/fengsheng-tasks-t3n6oqs6/scripts/testenv-b/.wrangler

清理后核对：
  [OK] git status 无 .wrangler 残留
  data/、知识底座生产/ 未改动
```

> 安全闸门实测：服务仍在运行时执行 `cleanup_local.sh` 返回 `[STOP] 本地 Worker 仍在 http://127.0.0.1:8788 运行...` 且退出码 1。

清理后仓库状态：

```
$ git status --short
?? scripts/testenv-b/

$ git status --porcelain -- data 知识底座生产 | wc -l
0
```

---

## 10. 已知限制与注意事项

1. **006 空库不适用**：见第 4 节。它不影响本地表结构与环境可用性；生产非空库可正常通过。
2. **009 预期失败**：这是取证设计，不是环境故障；脚本会提取 `EVIDENCE|...` 并清理残留对象。
3. **API Auth**：本地通过 `--var API_BEARER_TOKEN:testenv-b-local-token` 注入假 Token，仅本地有效；不涉及任何线上 Secret。
4. **ASSETS 绑定**：Pages 的 `env.ASSETS` 在 `wrangler dev` 下需要 `[assets]` 配置显式声明，CLI `--assets` 单独使用不产生该绑定。
5. **静态数据副本**：`data/domains` 更新后需重跑 `init_local.sh`，否则本地接口读到旧副本。
6. **端口**：默认 `8788`，可用 `TESTENV_B_PORT` 覆盖；`seed_local.sh` / `verify_local.sh` 会自动读取同一变量。
7. **wrangler 版本**：本次固定 `4.173.1`；脚本无 PATH 依赖时回退 `npx wrangler@4.173.1`。CI 基线 Node 20 与本地 Node 22 均满足要求。
8. **wrangler 临时目录**：使用 `--config scripts/testenv-b/wrangler.testenv.toml` 时，wrangler 会在配置目录旁生成 `scripts/testenv-b/.wrangler/tmp`（bundle 临时文件，约 868 KB）；已被 `.gitignore` 的 `.wrangler/` 覆盖，并由 `cleanup_local.sh` 删除。
9. **未做事项**：未提交、未 push、未开 PR、未 deploy；未改动 `data/`、`domains/`、`知识底座生产/`、`migrations/`、`_worker.js`。

---

## 11. 复现结论

- B 段本地 stub 具备完整闭环：初始化 → 启动 → 写入 → 只读接口 → 清理。
- D1 migrations 001–009 全部实际执行；006/009 的失败符合其设计（空库对账闸门 / 诊断取证件）。
- D1 与 KV 各 1 条测试记录，读回一致；所有 state 位于 `.wrangler/`，`.gitignore` 已覆盖。
- 全程 `--local`，未使用任何生产 D1/KV/凭据，可安全用于 A+B 联调的本地基线。
