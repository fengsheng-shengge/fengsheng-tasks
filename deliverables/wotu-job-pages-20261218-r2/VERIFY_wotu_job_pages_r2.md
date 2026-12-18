# 沃土计划独立岗位页 · 68746f5 适配复验记录（r2）

- 状态：**PENDING_REVIEW**（未部署、未推 main、未创建 PR）
- 日期：2026-12-18
- 旧补丁：`wotu-job-pages-20261218.patch`（base `b7c1641`，sha256 `0b4fea4d…`）
- 新补丁：`wotu-job-pages-68746f5.patch`
- 新 base head：`68746f575c4c8c5c9ae1b05172e6574265a4f132`（`68746f5`）
- 新 patch sha256：`27fb04170a1aa853954b3ef071c5a544833635e7b6a3bb45b068906dc1898161`
- 数据改动：无（补丁不修改 `data/`、`domains/`、`academy/`）

## 1. #491 实际改动（6feb850 → 68746f5）

`git show 68746f5` / `git diff 6feb850 68746f5` 核对结果：

- `_worker.js`
  - `VALID_WOTU_JOBS` 增加 `PRE-BROKER`。
  - 新增 `gonePageRoutes`：`/quality-test`、`/survey`、`/shuowenjiedao` 及其变体统一 410（即“下线三个旧路由”）。
  - 新增 `/wotu/PRE-BROKER`、`/wotu/PRE-BROKER/` 直出路由：从 `/wotu/` 取静态页，带 `?job=PRE-BROKER`，并替换 title/canonical。
  - 原 `/wotu/(broker|lease|new_home)` 301 到 `?job=` 的旧逻辑仍然保留，没有被删除。
- `wotu/index.html`
  - 增加 v2.1 七日岗位包样式与渲染分支。
  - `packs[]` 合并进 `jobs` 视图；新增 `isV2` 的 PRE-BROKER hero、7 天日程、阶段考核、收益/导师/FAQ 分支。
  - 增加 `updateCanonical()`，PRE-BROKER 页面 title/canonical 动态切换。
- `data/v3/packs.json`
  - 升到 2.1，新增 `PRE-BROKER` 岗位包；`jobs` 中 `broker`、`lease` 保留兼容。
- `sitemap.xml`
  - 新增 `PRE-BROKER`，`/wotu/` lastmod 改为 2026-12-18，移除 quality-test / shuowenjiedao。
- 未新增 `wotu/broker/`、`wotu/lease/` 静态页；`/wotu/broker`、`/wotu/lease` 仍是 301 到 `?job=`。

## 2. 旧补丁逐 hunk 对照

| 旧补丁 hunk | 内容 | #491 是否已覆盖 | 结论与处理 |
| --- | --- | --- | --- |
| `_worker.js` `@@ -4996,15` | 删除旧 301 块，broker/lease 返回静态页，new_home 301 `/wotu/` | 否 | 旧 hunk 因 #491 在它前面插入 410 块与 PRE-BROKER 路由而失配；语义仍需保留，已后移到新位置重写 |
| `_worker.js` `@@ -5558,6` | `assetRequest` 改写 `/wotu/<job>/` 目录首页 | 否 | #491 无等价逻辑；已原样保留，应用位置后移 |
| `_worker.js` `@@ -5637,6` | KNOWN_ROUTES 增加 `/wotu/broker`、`/wotu/lease` 及其尾斜杠 | 否 | #491 只改 `VALID_WOTU_JOBS`，未加这些白名单；已保留 |
| `sitemap.xml` `@@ -7,6` | 增加 broker/lease 两条 URL | 否（但上下文冲突） | #491 改了 `/wotu/` lastmod 并插入 PRE-BROKER，旧上下文不匹配；已在 PRE-BROKER 后重新插入 broker/lease |
| `wotu/index.html` `@@ -616,6` | 老 30 天 hero 报名 CTA 下加 academy 入口 | 否 | 旧 hunk 可应用（偏移 54 行）；已保留。另因 #491 新增 `isV2` PRE-BROKER hero，补充了第二条 academy 入口，避免 `/wotu/PRE-BROKER/` 进不去学习成长中心 |
| 新增 `wotu/broker/index.html` | 买卖经纪人独立页 | 否 | 原样保留（81 行） |
| 新增 `wotu/lease/index.html` | 租赁管家独立页 | 否 | 原样保留（81 行） |
| 新增 `wotu/job-page.css` | 岗位页共享样式 | 否 | 原样保留（378 行） |
| 新增 `wotu/job-page.js` | 岗位页渲染 + academy 入口 + 报名 | 否 | 原样保留（287 行） |
| `data/v3/packs.json` | 旧补丁未改 | #491 已改 | 无冲突；新页读取 `jobs.broker/lease`，#491 明确保留兼容 |

**结论：没有任何 hunk 被 #491 完整吃掉。** 2 处是上下文失配（worker 路由、sitemap），1 处需要适配 #491 新增的 PRE-BROKER hero，其余内容仍完整保留。旧补丁整体仍可补足 #491 未覆盖的能力：broker/lease 独立页、broker/lease 直接路由、broker/lease sitemap、三处 academy 入口。

## 3. 新补丁内容（基于 68746f5）

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| `_worker.js` | +16 / -6 | 保留 #491 的 410 与 PRE-BROKER 路由；broker/lease 走静态页；new_home 301 `/wotu/`；KNOWN_ROUTES 增补 |
| `sitemap.xml` | +2 | 保留 #491 的 PRE-BROKER，新增 broker/lease |
| `wotu/broker/index.html` | 新增 81 行 | 买卖经纪人独立页 |
| `wotu/lease/index.html` | 新增 81 行 | 租赁管家独立页 |
| `wotu/job-page.css` | 新增 378 行 | 复用现有样式与移动端适配 |
| `wotu/job-page.js` | 新增 287 行 | 渲染岗位页、固定报名 job、academy 入口 |
| `wotu/index.html` | +2 | 老 30 天 hero 与 #491 新增的 PRE-BROKER 7 天 hero 各加一条 academy 入口 |

合计：7 个文件，+847 / -6。旧补丁为 +846 / -6，新增的 1 行用于覆盖 #491 的 PRE-BROKER hero。

## 4. 应用与验收结果

### 4.1 Apply

旧补丁在 68746f5 上：

```text
$ git apply --check --verbose wotu-job-pages-20261218.patch
错误：打补丁失败：_worker.js:4996
错误：打补丁失败：sitemap.xml:7
exit=1
```

新补丁在干净的 68746f5 worktree 上：

```text
$ git apply --check wotu-job-pages-68746f5.patch
exit=0
$ git apply wotu-job-pages-68746f5.patch
APPLIED
```

### 4.2 路由验收（29 项全过）

原始输出：`verify/test-wotu-68746f5.log`

```text
✅ /wotu/broker/、/wotu/broker 200，不再跳 ?job=
✅ /wotu/lease/、/wotu/lease 200
✅ /wotu/PRE-BROKER、/wotu/PRE-BROKER/ 200
✅ PRE-BROKER title = 风声聚匠星云 · 预备经纪人 7 天训练
✅ PRE-BROKER canonical = https://fengsheng.tech/wotu/PRE-BROKER/
✅ /wotu/new_home、/wotu/new_home/ 301 → /wotu/
✅ /wotu/、/academy/ 200
✅ POST /api/wotu/signup job=broker / lease / PRE-BROKER 均 200
✅ sitemap 含 broker / lease / PRE-BROKER
ALL PASS
```

### 4.3 浏览器验收（43 项全过，360×800）

原始输出：`verify/cdp-wotu-68746f5.log`

```text
✅ broker / lease / /wotu/ / /wotu/?job=PRE-BROKER 四处 360px 均 scrollWidth=360，无横向溢出
✅ broker / lease title、canonical 各自唯一
✅ broker / lease 渲染 3 包、4 项收益、导师、5 条 FAQ
✅ broker 报名 job=broker、lease 报名 job=lease
✅ /wotu/、broker、lease、PRE-BROKER 四处 academy 入口可见、href=/academy/、可点击
✅ 四处 /academy/ 均返回 200
✅ PRE-BROKER title / canonical 正确
✅ 控制台 JS 错误 0 条
✅ 实际点击入口可跳转 /academy/
ALL PASS
```

说明：静态预览服务器无法直接模拟 Worker 的 `/wotu/PRE-BROKER/` 直出路由，因此浏览器用 `/wotu/?job=PRE-BROKER` 验证新 hero 与 academy 入口；`/wotu/PRE-BROKER/` 的 200、title、canonical 由 4.2 的 Worker 路由验收覆盖。

### 4.4 其他闸门

```text
$ python3 scripts/check_data_contract.py
manifest: total=6427 domains=37 shards=6427 entries=6427
✅ 数据契约校验通过
exit=0

$ node scripts/smoke_test_worker.mjs
✅ Worker 冒烟测试全部通过
exit=0
```

### 4.5 语法

`_worker.js` 复制为 `.mjs` 后 `node --check` 通过；`wotu/job-page.js` 通过。

## 5. 与 #491 / 旧 101 v6 的关系

- 此前所称“101 v6 补丁”即本次落地的 **#491**（补齐 PRE-BROKER、下线三个旧路由）。
- 旧补丁与 #491 的冲突点已全部在本 r2 补丁中解决：worker 路由块后移、sitemap 重新插入、academy 入口覆盖两套 hero。
- 本补丁以 68746f5 为 base，直接叠在 #491 之后，无剩余合并冲突；不需要再与 #491 做 `--3way`。
- 若后续再出现同区域改动，仍需优先保留：broker/lease 静态页 + new_home 301 + PRE-BROKER 直出 + 两套 hero 的 academy 入口。

## 6. 交付路径

工作区：

- `deliverables/wotu-job-pages-20261218-r2/wotu-job-pages-68746f5.patch`
- `deliverables/wotu-job-pages-20261218-r2/VERIFY_wotu_job_pages_r2.md`
- `deliverables/wotu-job-pages-20261218-r2/PR_BODY_wotu_job_pages_r2.md`
- `deliverables/wotu-job-pages-20261218-r2/SHA256SUMS.txt`

共享盘：

- `/trae/shared/agv2_6b2f11dec496d745d2025214df11a242eb5ed882/wotu-job-pages-20261218-r2/`

旧目录 `wotu-job-pages-20261218/` 保留作历史对照，旧补丁不要再用在 68746f5 上。
