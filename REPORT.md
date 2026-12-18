# /wotu/ 路径不通 + 移动端顶栏塌陷 · 修复报告（P1-1 / P1-2 / P2）

## 0. 交付物与提交信息

| 项 | 值 |
| :--- | :--- |
| 仓库 | `fengsheng-tasks` |
| base（实测 `origin/main`） | `b7c1641dbf3e29e479f3c9797c75ddc0fb838f03`（`feat(reports): 提升报告正文专业排版并开放索引 (#486)`） |
| 分支 | `fix/wotu-jump-path-p1` |
| head（新提交） | `0f2c394bf3eb0aa2a6f88f4c617cbdae136eb164` |
| patch | `fix-wotu-redirect-query-and-topbar.patch`（`git format-patch -1` 生成，960 行） |
| 验证原始输出 | `verify.log`（189 行） |
| 部署/推送 | **均未执行**（按要求不 push、不 deploy） |

提交为单提交（P1-1 / P1-2 / P2 三组改动 + 三支测试同批），commit message 内按 P1-1/P1-2/P2 分段说明。

## 1. 改了哪些文件

| 文件 | 改动 |
| :--- | :--- |
| `_worker.js` | 新增 `fsNormalizeRedirect()`；把 7 处路径归一化 301 改为保留 `url.search` + 同源绝对 `Location`（+35 / −7） |
| `wotu/index.html` | 移动端补丁宽度规则收敛到顶栏容器；补 `popstate`；报名表单岗位默认值/取值修正（+49 / −6） |
| `tests/worker-redirect-query.test.mjs` | 新增，15 条断言（路由归一化 / query 保留 / 同源 / 不误伤 API 与静态资源） |
| `tests/wotu-topbar-viewport.test.mjs` | 新增，5 条断言（真 Chrome + CDP，360/390/480/500 四档实测 + 断点两侧一致性） |
| `tests/wotu-job-state.test.mjs` | 新增，4 条断言（popstate 后退重渲染 / 表单默认岗位 / 手选岗位不被覆盖） |

未改：`data/`、`domains/`、`_redirects`、`_headers`、`.github/workflows/*`、导航入口（按指示）。

---

## 2. P1-1 尾斜杠 301 丢查询串

### 2.1 根因

`_worker.js` 的 trailing-slash 归一化分支只拼 `pathname`：

```js
const trailingSlashRedirects = ['/knowledge', '/mentor', '/ip-design', '/s1-report', '/partner',
  '/care-test', '/quality-test', '/workspace', '/wotu'];
if (trailingSlashRedirects.includes(path)) {
  return Response.redirect(`https://fengsheng.tech${path}/`, 301);   // ← url.search 丢失
}
```

`/wotu?job=lease` 命中该分支 → `Location: https://fengsheng.tech/wotu/`，`?job=lease` 整条消失 → 落地页 `requestedJob = null` → 默认 `broker`（买卖经纪人）。`/knowledge?q=x` 同理吞掉搜索词。`/scene?dim=4`、`/about?x=1` 不在这张表里，由 Pages 静态托管出 308 并保留 query，所以对照正常。

### 2.2 审计结论：`_worker.js` 全部 301/308 归一化分支

| 行（修复后） | 分支 | 处置 |
| :--- | :--- | :--- |
| `fsNormalizeRedirect` | 新增统一出口 | 保留 `url.search`；`protocol/host/port` 强制为 `https://fengsheng.tech`（防协议相对路径 `//host` 把请求 Host 反射成开放重定向） |
| L4974 | `/knowledge/api` → `/knowledge/atlas/#api-open` | 改走新出口（query 放在 fragment 之前） |
| L4980 | 孤儿页 `/guide/`、`/clients/` 等 → `/` | 改走新出口 |
| L4987 / L4990 | `/practice`、`/quiz` → `/knowledge/quiz/` | 改走新出口 |
| L5007 | v16 路由收敛（`/assessment`、`/breeder`、`/skills`、`/methods`…） | 改走新出口 |
| **L5060** | **trailing-slash 归一化（`/wotu` 等 9 条）** | **改走新出口（本次主因）** |
| L5115 | 遗留 `.html` 收敛（`/knowledge.html` 等） | 改走新出口 |
| L5017 | `/evidence/ENTRY_ID` → `/evidence/?id=` | 原本已 `+ evQuery` 合并 query，未改 |
| L5027 | `/wotu/JOB` → `/wotu/?job=` | 原本已 `+ wotuQuery` 合并 query，未改 |
| L4802 | `/workspace/?domain=DECOR` → `/home-design/` | **不保留 query（有意）**：这条是「query 本身就是路由信号」的语义跳转，不是路径归一化；把 `?domain=DECOR` / `?m=DECOR` 带到 `/home-design/` 会把 workspace 内部模块开关泄进 home-design 的 URL 空间，代码注释也记着 workspace↔home-design 的回跳风险 |
| L5576 | `/gate/?next=` 302 | 未改：`next` 是自建参数，追加原始 search 会污染登录回跳地址 |

`hash` 不参与服务端跳转（浏览器不上送），因此无需处理；`/api/*`、静态资源路径不经过上述任何分支（见测试 E 组）。

### 2.3 复现命令与结果

```bash
# 修复前（base 工作树 + 同一支新测试）：9 条失败
git worktree add -q /tmp/fs-base-verify b7c1641
cp tests/worker-redirect-query.test.mjs /tmp/fs-base-verify/tests/
( cd /tmp/fs-base-verify && node --test tests/worker-redirect-query.test.mjs )
# → not ok 1..7, 10, 15；Location 实际 https://fengsheng.tech/wotu/（无 query）

# 修复后：15/15 通过
node --test tests/worker-redirect-query.test.mjs
# → # tests 15 / # pass 15 / # fail 0
```

关键断言（`verify.log` 第 81–98 行）：`/wotu?job=lease` → `301` + `Location: https://fengsheng.tech/wotu/?job=lease`；`/knowledge?q=x`、`/mentor?x=1`、`/workspace?x=1`、`/partner?x=1` 同构；`/scene?dim=4` 不跳转且 query 原样进 ASSETS；打到 `https://evil.example/wotu?job=lease` 时 `Location` 仍是 `fengsheng.tech`。

---

## 3. P1-2 ≤480px 顶栏塌陷

### 3.1 根因

`wotu/index.html` 的 `#__fs_mobile_patch` 在 `@media (max-width:480px)` 里：

```css
.top-nav, .topbar, .fs-top-nav, .mentor-top-bar,
[class*="top-nav"], [class*="topbar"], [class*="fixed-top"], ... {
  width: 100% !important; max-width: 100vw !important; overflow-x: hidden !important;
}
```

`[class*="topbar"]` 是**属性子串**选择器，`.topbar-brand`、`.topbar-back` 的 class 都含 `topbar` → 子元素也被 `width:100%!important` 命中：品牌文字被压成 0px，返回按钮（`inline-flex` + `min-height:44px`）被拉成整块白条，顶栏高度从 66px 撑到 201.7px，Hero 被顶到 y≈271。

### 3.2 修复

1. 删除 `[class*="topbar"]`，宽度规则只保留 `.topbar` 等**容器**选择器（`[class*="top-nav"]`、`[class*="fixed-top"]` 保留，它们不命中本页任何子元素）。
2. 新增 `.top-nav > *, .topbar > *, .fs-top-nav > *, .mentor-top-bar > * { width:auto!important; max-width:100%!important; overflow-x:visible!important; }`，保证子元素恢复自身尺寸，不受外层规则牵连。

### 3.3 四档实测（真 Chrome 157 + CDP，390×844 同源）

| 视口 | 品牌宽/高（前 → 后） | 返回按钮（前 → 后） | 顶栏高（前 → 后） | Hero y（前 → 后） | 横向溢出 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 360px | **0×172.7** → 182.3×37.2 | **332×172.7** → 113.3×37.2 | 201.7 → 66.2 | **270.7** → 135.2 | 无 → 无 |
| 390px | **0×172.7** → 182.3×37.2 | **362×172.7** → 113.3×37.2 | 201.7 → 66.2 | **270.7** → 135.2 | 无 → 无 |
| 480px | **0×172.7** → 182.3×37.2 | **452×172.7** → 113.3×37.2 | 201.7 → 66.2 | **270.7** → 135.2 | 无 → 无 |
| 500px | 196.2×38.8（本来就正常） | 124.6×38.8 | 67.8 | 136.8 | 无 |

修复前 390px 实测 `back = 362×172.7`，与用户报告一致（`verify.log` 第 44 行）；修复后 `verify.log` 第 101–110 行。Hero 与顶栏之间 69px 是 `#job-tabs` 岗位条，属正常布局。

### 3.4 复现命令

```bash
# 修复前：用 base 版页面跑同一支测试（3 档失败，500px 通过）
git show b7c1641:wotu/index.html > .tmp_wotu_baseline.html
WOTU_PAGE='/.tmp_wotu_baseline.html?job=lease' node --test tests/wotu-topbar-viewport.test.mjs

# 修复后：5/5 通过
node --test tests/wotu-topbar-viewport.test.mjs
```

> 该补丁块在仓内 52 个页面重复存在。全站带 `topbar` 类名的只有 6 个文件（`wotu/`、`knowledge/`、`reply/`、`reports/`、2 个 prototype），其中同时含这段补丁的是 `wotu/` 与 `reply/`；`reply/` 的顶栏子元素是 `.back` / `.title`（类名不含 `topbar`），不会被该子串选择器命中，`knowledge/`、`reports/` 没有这段补丁。因此本次只改 `wotu/index.html`，其余页面无此塌陷。

---

## 4. P2-1 无 `popstate` 监听（已修）

- 现象：切到 broker 后按浏览器后退，地址回到 `?job=lease`，页面仍停在买卖经纪人。
- 修复：新增 `window.addEventListener('popstate', ...)`，读 `location.search` 的 `job` → 命中 `packs.json` 则 `currentJobId` 更新并 `renderAll()`；未命中按首屏同一规则回落首个岗位并 `replaceState` 收敛地址（避免历史条目里的非法值反复触发）。
- 实测（修复后）：`?job=broker` → `history.back()` → URL/标题/页签三者同步回到 `lease`。
- 修复前对比：`verify.log` 第 60–62 行（url=`?job=lease`，标题仍是「买卖经纪人」，页签 broker）。

## 5. P2-2 表单岗位下拉默认值与提交取值（已修）

- 现象：下拉默认恒为第一个岗位 `broker`；提交时 `data.job = currentJobId` 覆盖用户手选。
- 修复：`buildSignupForm()` 给当前岗位加 `selected`；提交改为读 `FormData` 实际值（`data.job = data.job || currentJobId` 仅兜底）；埋点 `job_name` 同步用 `packsData.jobs[data.job]`；`switchJob` / `popstate` 时若表单已展开则同步下拉值。
- 实测：`/wotu/?job=lease` 打开表单 → 下拉默认 `lease`；手选 `broker` 提交 → 落库 `job: "broker"`。
- 修复前对比：下拉默认 `broker`；手选 broker 提交仍落库 `lease`（`verify.log` 第 67–71 行）。

```bash
node --test tests/wotu-job-state.test.mjs                       # 修复后 4/4
WOTU_PAGE='/.tmp_wotu_baseline.html?job=lease' \
  node --test tests/wotu-job-state.test.mjs                     # 修复前 1/4（3 条失败）
```

---

## 6. P2 只给结论（未改代码）

### 6.1 全站入口：39 页零指向 `?job=lease`

实测口径：`sitemap.xml` 共 **39** 条 URL（与「39 页」一致）。扫描全部 HTML 的 `href`：

- 含 `/wotu` 的链接只有 **3 条，全部在首页**（`/wotu/`，无 `job` 参数）；
- 其余 **38 个** sitemap 页面**零** `/wotu` 入口；
- 全站 `href` 中含 `job=lease` 的链接 **0 条**。

> 注意顺序：P1-1 修复前，任何带 `?job=lease` 的入口都会在 301 处被抹掉，入口工作等于白做；本次修复后入口才能生效。

建议加的位置（均未改动，等内容/产品定）：

| 优先级 | 页面 | 建议位置 | 建议写法 |
| :--- | :--- | :--- | :--- |
| P0 | `/` 首页 | 现有 3 处 `/wotu/` 中的主 CTA「校园招募」 | 其中 1 处改 `/wotu/?job=lease`，另一处保留通用 `/wotu/` 做岗位分流 |
| P0 | `/reports/`（样板报告索引） | `l2 租赁首次看房` 样板卡下方 | 「想接这类单？30 天入行租赁 →」`/wotu/?job=lease` |
| P0 | `/care-test/`（能力测评） | 测评结果卡下方（结果域为租赁时） | `/wotu/?job=lease` |
| P0 | `/workspace/`（工作台） | 租赁域（l 线）场景/岗位卡底部 | `/wotu/?job=lease` |
| P1 | `/academy/` | `.fs-top-links` 之后或岗位选择器选 lease 时的推荐位 | `/wotu/?job=lease` |
| P1 | `/knowledge/` | `.topbar` 右侧 `nav-note`「服务者工作台 →」旁加次级入口 | `/wotu/?job=lease` |
| P1 | `/scene/` | 租赁场景详情页尾 CTA | `/wotu/?job=lease` |
| P1 | `/mentor/` | 导师列表按岗位筛（lease）后的卡片底部 | `/wotu/?job=lease` |
| P2 | `/dictionary/` | 租赁类词条侧栏「实战 30 天」 | `/wotu/?job=lease` |
| P2 | `/ai-advisor/` | 租赁话术场景结束后 | `/wotu/?job=lease` |
| P2 | `/partner/` | 高校/就业办合作区块（便于分岗位统计来源） | `/wotu/?job=lease` |

不建议加：`/home-design/`（家装域，`packs.json` 只有 broker/lease，无对应岗位，硬加会落到默认买卖经纪人，等于二次误导）。

### 6.2 `job` 大小写敏感与非法值回落（保持现状，等拍板）

现状规则（全部实测，`verify.log` 第 134–140 行）：

1. 页面用 `Object.keys(packs.json.jobs)` **精确匹配**（区分大小写），当前只有 `broker`、`lease`。
2. 不匹配即回落 `validJobs[0]`（= `broker`，取决于 `packs.json` 键序），并用 `history.replaceState` 把地址改写成 `?job=broker`；**全程无任何提示**。
3. 实测：`?job=Lease`、`?job=LEASE`、`?job=decor` 三种输入页面最终都是 `job=broker`，且地址被静默改写（分享出去的原始参数丢失）。
4. `_worker.js` 的 `/wotu/<job>` 友好 URL 白名单是固定的 `['broker','lease','new_home']`，而 `packs.json` 已无 `new_home` → `/wotu/new_home` 会 301 到 `?job=new_home` 再静默回落 `broker`，属**双重死链**（建议与 6.2 方案一起清理，或把 `new_home` 补回配置——按「schema 变更与读取方同批提交」纪律一次改完）。

建议方案（未实施）：

- **归一**：读取时 `job.trim().toLowerCase()` 再匹配，命中则 301/`replaceState` 到小写 canonical，避免同一岗位产生多个 URL；埋点保留原始输入便于统计来源写法。
- **非法值**四选一，需产品拍板：a) 维持静默回落；b) 回落 + 页面顶部一行轻提示「未识别岗位，已展示默认岗位」（推荐 b，改动最小且不新增岗位）；c) 返回 404/专用兜底页（SEO 最干净但会切断分享链）；d) 展示全部岗位 tab 并高亮默认。
- 若选 b，建议同时**去掉** `replaceState` 改写（保留用户原始 URL），否则提示与地址不一致。
- 本次不擅自加提示、不加新岗位、不改白名单——按指示只给结论。

---

## 7. 验证汇总

| 项 | 命令 | 结果 |
| :--- | :--- | :--- |
| Worker 语法 | `cp _worker.js /tmp/_worker_check.mjs && node --check /tmp/_worker_check.mjs` | ✅（仓库 `package.json` 为 commonjs，直接 `node --check _worker.js` 会误报 `export`，改用 .mjs 副本；此为既有现象） |
| 页面内联脚本语法 | 抽出 `<script>` 后 `node --check` | ✅ |
| 新增路由测试 | `node --test tests/worker-redirect-query.test.mjs` | ✅ 15/15（修复前 6/15） |
| 新增视口测试 | `node --test tests/wotu-topbar-viewport.test.mjs` | ✅ 5/5（修复前 1/5） |
| 新增岗位状态测试 | `node --test tests/wotu-job-state.test.mjs` | ✅ 4/4（修复前 1/4） |
| 架构断言 | `node --test tests/arch-validation.test.js` | ✅ 1/1 |
| 埋点去重 | `node --test tests/tracker-dedup.test.js` | ✅ 5/5 |
| 分片失败 | `node --test tests/quiz-shard-failure.test.js` | ✅ 3/3 |
| FABE 去重 | `node --test tests/fabe-dedup.test.js` | ✅ 3/3 |
| canonical/sitemap | `node --test tests/seo-canonical-sitemap.test.js` | ⚠️ 28/29：`reports 为 noindex 内部页` 一条失败，**在 base `b7c1641` 上同样失败**（既有问题，与本改动无关） |
| 数据契约 | `python3 scripts/check_data_contract.py` | ✅ 6427 条 / 37 域 |
| Worker 冒烟 | `node scripts/smoke_test_worker.mjs` | ✅ 5 项全过 |

复跑全部：`bash /tmp/run_verify.sh`（脚本逻辑等价于本报告第 2.3 / 3.4 / 5 节的命令，输出即 `verify.log`）。

三支新测试零第三方依赖（`node:test` + `node:fs`，视口测试用本机 Chrome/CDP），**未接入 `ci.yml`**（不新增 check 名，避免动分支保护必过清单）；如要纳管，建议挂到现有 `Architecture Validation` job 的步骤里，由产品/品控定。

## 8. 风险与未做事项

- 未推送、未部署、未改 `_redirects` / `_headers` / `ci.yml` / `data/`。
- `#__fs_mobile_patch` 在 52 个页面重复，本次仅改 `wotu/index.html`；若后续把补丁抽成公共文件，注意 `.topbar` 容器规则与 `.topbar > *` 子元素规则要成对保留。
- P1-1 修复后，301 会携带原始 query 落到目标页；目标页（如 `/knowledge/`、`/mentor/`）本身不消费未知参数，属无害透传，也与 Pages 308 的既有行为一致。
- `job` 大小写与非法值行为未改（等产品拍板）；`/wotu/new_home` 死链未改（需与配置同批处理）。
- 入口铺设未做（P2 结论），P1-1 已为其解除阻塞。
