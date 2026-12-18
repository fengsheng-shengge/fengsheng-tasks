# 沃土计划独立岗位页 + 学习成长中心入口 · 交付验证记录

- 状态：**PENDING_REVIEW**（未部署、未推 main、未创建 PR）
- 日期：2026-12-18（第二轮补充）
- 任务：`/wotu/broker/`、`/wotu/lease/` 独立岗位页 + Worker 路由 + sitemap + 三处「进入学习成长中心」入口
- 补丁：`wotu-job-pages-20261218.patch`（同一补丁已更新）
- 数据改动：无（未修改 `data/`、`domains/`、`知识底座生产/`；未改 `/academy/` 页面本身）

## 1. 基座说明（重要）

- 任务书写明基座为 main `36cebf5`。
- 本环境 `git fetch origin main` 后，`origin/main` = `b7c1641`（`feat(reports): 提升报告正文专业排版并开放索引 (#486)`）。
- `36cebf5` 在本仓库对象库中不存在（`git cat-file -t 36cebf5` 报 malformed object name），工作区也没有该提交。
- 因此补丁以 **`b7c1641`（当前 origin/main）** 为基座生成，`git apply --check` 已在基于 `b7c1641` 的干净 worktree 通过。
- 第二轮工作区被环境自动生成快照提交 `6b247e6 feat: update workspace`（内容为当前文件）；补丁通过 `git diff b7c1641` 生成，不依赖该快照提交。
- 若 `36cebf5` 存在于另一套环境，需要先把本补丁 rebase/`git apply --3way` 到该基座再复核；本记录不声称已在 `36cebf5` 上验证。

## 2. 改动清单

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| `_worker.js` | +16 / -6 | `/wotu/broker`、`/wotu/lease`（含尾斜杠）返回静态页；`new_home` 301 到 `/wotu/`；KNOWN_ROUTES 增补 |
| `sitemap.xml` | +2 | 新增两条岗位页 URL |
| `wotu/broker/index.html` | 新增 81 行 | 买卖经纪人独立页 |
| `wotu/lease/index.html` | 新增 81 行 | 租赁管家独立页 |
| `wotu/job-page.css` | 新增 378 行 | 从 `/wotu/index.html` 样式块提取，保持现有视觉与移动端适配 |
| `wotu/job-page.js` | 新增 287 行 | 读取 `/data/v3/packs.json`，渲染 hero / 3 包 / 收益 / 导师 / FAQ / 报名 + 学习成长中心入口 |
| `wotu/index.html` | +1 | 落地页 hero 报名 CTA 下增加学习成长中心入口 |

合计：7 个文件，+846 / -6。

## 3. 功能与路由

### 3.1 学习成长中心入口（第二轮新增）

三处均新增同一个入口，位置在 hero 报名 CTA 下方，沿用现有 `.hero-cta-small` 样式：

```text
🎓 进入学习成长中心：课程 · 练习 · 考试 · 能力画像 →
href="/academy/"
```

- `/wotu/index.html`：在 `renderHero()` 中插入，报名 CTA `🎯 我要报名` 保留。
- `/wotu/broker/`、`/wotu/lease/`：在共享 `wotu/job-page.js` 的 `renderHero()` 中插入，报名 CTA 保留。
- 未改 `/academy/` 页面本身，未改 `data/`。

### 3.2 路由行为

| 请求 | 结果 |
| --- | --- |
| `GET /wotu/broker/` | 200，买卖经纪人独立页 |
| `GET /wotu/broker` | 200，返回同一岗位页（内部改写目录首页，不再 301 到 `?job=`） |
| `GET /wotu/broker/index.html` | 200 |
| `GET /wotu/lease/` | 200，租赁管家独立页 |
| `GET /wotu/lease` | 200 |
| `GET /wotu/new_home`、`/wotu/new_home/` | 301 → `https://fengsheng.tech/wotu/` |
| `GET /wotu/` | 200，原落地页不受影响 |
| `GET /academy`、`GET /academy/` | 200，学习成长中心原页面 |
| `POST /api/wotu/signup` | 200，`job=broker` / `job=lease` 均正确落库/日志 |

两页 head 中 title、description、canonical 均为静态唯一值：

- broker：`https://fengsheng.tech/wotu/broker/`
- lease：`https://fengsheng.tech/wotu/lease/`

页面文案全部来自 `packs.json` 现有字段（`name`、`tagline`、`duration_days`、`stipend_yuan`、`tuition_yuan`、`packages`、`common.certificate`、`common.mentor`、`common.criteria`、`common.faq`），未新增卖点；包数量、收益数量由数据长度渲染。

## 4. 验证命令与结果

### 4.1 语法

```text
$ cp _worker.js /tmp/worker-check.mjs && node --check /tmp/worker-check.mjs
$ node --check wotu/job-page.js
=> SYNTAX_OK
```

（`_worker.js` 是 ESM 且仓库 `package.json` 为 commonjs，直接 `node --check _worker.js` 会报 `Unexpected token 'export'`，沿用 `smoke_test_worker.mjs` 的复制为 `.mjs` 校验方式。）

### 4.2 数据契约

```text
$ python3 scripts/check_data_contract.py
manifest: total=6427 domains=37 shards=6427 entries=6427
✅ 数据契约校验通过
exit=0
```

### 4.3 Worker 冒烟回归

```text
$ node scripts/smoke_test_worker.mjs
✅ GET /api/knowledge-stats / /api/entries / /api/entry / /api/search
✅ Worker 冒烟测试全部通过
exit=0
```

### 4.4 路由级验证（本地加载 `_worker.js` + 仓库静态文件模拟 ASSETS）

23 项全部通过，原始输出见 `verify/test-wotu-worker.log`。关键项：

```text
✅ /wotu/broker/ HTTP 200
✅ /wotu/broker HTTP 200（无尾斜杠）
✅ /wotu/broker/index.html HTTP 200
✅ lease 页面 canonical 绝对地址
✅ /wotu/new_home 301 → /wotu/
✅ /wotu/new_home/ 301 → /wotu/
✅ /wotu/ 落地页仍 200
✅ POST /api/wotu/signup job=broker / job=lease
✅ /wotu/ 落地页 含学习成长中心入口
✅ 岗位页脚本 含学习成长中心入口
✅ /academy HTTP 200
✅ /academy/ HTTP 200
✅ sitemap 含 broker / lease
ALL PASS
```

### 4.5 浏览器验证（Chrome 157 headless，视口 360×800，CDP，基于已应用补丁的 worktree）

37 项全部通过，原始输出见 `verify/cdp-wotu.log`。关键项：

```text
✅ /wotu/broker/ 360px 无横向溢出 — scrollWidth=360，越界元素 0
✅ /wotu/lease/ 360px 无横向溢出 — scrollWidth=360，越界元素 0
✅ /wotu/ 落地页 360px 无横向溢出 — scrollWidth=360，越界元素 0
✅ 两页 title / canonical 各自唯一
✅ 两页均渲染 3 个 pkg-card、4 项收益、导师文案、5 条 FAQ
✅ broker 页面报名 POST job=broker
✅ lease 页面报名 POST job=lease
✅ broker / lease / 落地页 三处学习成长中心入口均可见、href="/academy/"、可点击
✅ 三处 /academy/ 均返回 HTTP 200
✅ 页内链接 broker → lease → /wotu/ 均可达
✅ 控制台无 JS 错误（0 条）
✅ 落地页入口实际点击后跳转 /academy/
ALL PASS
```

### 4.6 补丁可应用性

```text
$ git apply --check wotu-job-pages-20261218.patch
exit=0
```

在基于 `b7c1641` 的干净 worktree 中执行；随后实际 `git apply` 成功，并在该 worktree 重跑路由验证（23 项）、浏览器验证（37 项）、契约校验与语法校验，全部通过。

## 5. 与「101 v6 补丁」的叠加冲突点

101 v6 补丁不在本任务环境内，无法直接对它的 diff 做实测；按任务说明它也修改 `_worker.js`，叠加时按以下顺序处理：

1. **`_worker.js` 沃土路由段（最高概率冲突）**：本补丁替换原 K-12 `/wotu/JOB → /wotu/?job=JOB` 301 块（现 L4999–L5010 附近）。若 101 v6 也动这段，冲突解决语义应为：broker/lease 走静态页，new_home 301 到 `/wotu/`，101 v6 的新增路由并入同一 `wotuMatch` 分支。
2. **`_worker.js` KNOWN_ROUTES 沃土条目（L5645 附近）**：本补丁新增 `/wotu/broker`、`/wotu/broker/`、`/wotu/lease`、`/wotu/lease/`。若 101 v6 同区域也加白名单，取并集。
3. **`sitemap.xml` `/wotu/` 行附近**：本补丁插入 broker/lease 两行；若 101 v6 也改同区域，取并集。
4. **`wotu/index.html` hero 区（第二轮新增改动）**：本补丁只在 `renderHero()` 的报名按钮后插入一行学习成长中心链接。若 101 v6 也改同一段 hero CTA / 报名区，属文本冲突；解决时保留双方：报名 CTA + 学习成长中心入口 + 101 v6 的新增内容。
5. **同名新文件**：若 101 v6 也新增 `wotu/broker/index.html`、`wotu/lease/index.html` 或 `wotu/job-page.js`，属于文件级冲突。以本补丁的独立岗位页为基座，把 101 v6 的功能改动合并进这些文件。

建议合并顺序：以当前 main `b7c1641` 为共同基座，先合任一补丁，另一方用 `git apply --3way`；冲突预计只落在上述 4 处文本 + 可能的同名新文件。

## 6. 范围说明 / 待确认

- `/wotu/` 落地页的页内岗位 tab 仍保持原有切换逻辑，未改为跳转独立 URL；本次只按要求补「进入学习成长中心」入口。如果产品希望 tab 直接跳 `/wotu/<job>/`，需要另开小改动。
- `new_home` 在 `packs.json` 中无数据，按任务要求 301 到 `/wotu/`，未新增空页。
- 报名 CTA 在三处均保留。
- 未推送、未部署、未创建 PR；等待 review。
