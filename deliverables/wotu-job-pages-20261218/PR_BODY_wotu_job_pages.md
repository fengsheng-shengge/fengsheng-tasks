# feat(wotu): 新增买卖/租赁独立岗位页，并打通学习成长中心入口

## 概述

为「沃土计划」补齐可直接访问、可收录、可报名的独立岗位页，并在校园招募三处页面加入「进入学习成长中心」入口，让招募对象从宣传页能直接进入实际系统。

- 新增 `/wotu/broker/`、`/wotu/lease/` 两个独立岗位页
- 调整 `_worker.js`：broker/lease 返回静态页，`new_home` 301 回 `/wotu/`
- `sitemap.xml` 收录两个岗位页
- `/wotu/`、`/wotu/broker/`、`/wotu/lease/` 三处新增「进入学习成长中心」入口
- 未修改 `/academy/` 页面本身，未修改 `data/`
- 报名 CTA 三处均保留

## 基座

- 补丁基于 **`b7c1641`**（`feat(reports): 提升报告正文专业排版并开放索引 (#486)`，即本环境 `origin/main`）。
- 任务书提到的 `36cebf5` 在当前仓库对象库中不存在，无法作为基座；如目标环境确为 `36cebf5`，合并前需先 rebase / `git apply --3way` 复核。
- 已在基于 `b7c1641` 的干净 worktree 执行 `git apply --check`，退出码 0，随后实际应用并复跑验证。

## 改动清单

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| `_worker.js` | +16 / -6 | 独立岗位页路由 + KNOWN_ROUTES 白名单 |
| `sitemap.xml` | +2 | 新增两条岗位页 URL |
| `wotu/broker/index.html` | 新增 81 行 | 买卖经纪人独立页 |
| `wotu/lease/index.html` | 新增 81 行 | 租赁管家独立页 |
| `wotu/job-page.css` | 新增 378 行 | 复用 `/wotu/index.html` 现有样式与移动端适配 |
| `wotu/job-page.js` | 新增 287 行 | 读取 `packs.json` 渲染岗位页并固定报名 job |
| `wotu/index.html` | +1 | 落地页 hero 增加学习成长中心入口 |

合计：7 个文件，+846 / -6。

## 学习成长中心入口（academy）

三处入口位置均在 hero 报名 CTA 下方，沿用现有 `.hero-cta-small` 样式，文案统一为：

```text
🎓 进入学习成长中心：课程 · 练习 · 考试 · 能力画像 →
href="/academy/"
```

- `/wotu/index.html`：`renderHero()` 内插入；原「🎯 我要报名」CTA 保留。
- `/wotu/broker/`、`/wotu/lease/`：共享 `wotu/job-page.js` 的 `renderHero()` 内插入；报名 CTA 保留。
- 报名仍 POST `/api/wotu/signup`，两页分别固定 `job=broker`、`job=lease`。
- 未改 `/academy/`、未改 `data/`；不新增空壳功能。

## 路由行为

| 请求 | 结果 |
| --- | --- |
| `GET /wotu/broker/` | 200，买卖经纪人独立页 |
| `GET /wotu/broker` | 200，内部改写目录首页，不再 301 到 `?job=` |
| `GET /wotu/lease/` | 200，租赁管家独立页 |
| `GET /wotu/lease` | 200 |
| `GET /wotu/new_home`、`/wotu/new_home/` | 301 → `/wotu/` |
| `GET /wotu/` | 200，原落地页不受影响 |
| `GET /academy/` | 200，学习成长中心原页面 |

两页 head 中 `title`、`description`、`canonical` 静态唯一：

- `https://fengsheng.tech/wotu/broker/`
- `https://fengsheng.tech/wotu/lease/`

## sitemap 新增 URL

- https://fengsheng.tech/wotu/broker/
- https://fengsheng.tech/wotu/lease/

## 验证结果

- `check_data_contract.py`：通过（6427 条 / 37 域）
- `smoke_test_worker.mjs`：全部通过
- 路由级验证：23 项全部通过
- Chrome headless 360×800 浏览器验证：37 项全部通过
- 三个页面 360px 下 `scrollWidth=360`，无横向溢出
- 三处学习成长中心入口均可见、`href="/academy/"`、可点击；实际点击可跳转 `/academy/`
- `/academy/` 返回 200；控制台 JS 错误 0 条
- 报名 POST 参数分别为 `job=broker`、`job=lease`
- `git apply --check` 退出码 0

## 与 101 v6 补丁的叠加冲突点

101 v6 同样修改 `_worker.js`，两边叠加时重点处理：

1. **`_worker.js` 沃土路由段（最高概率）**：本补丁替换原 `/wotu/JOB → /wotu/?job=JOB` 301 块。冲突解决语义固定为：broker/lease 返回静态页，new_home 301 到 `/wotu/`，101 v6 的新增路由并入同一 `wotuMatch` 分支。
2. **`_worker.js` KNOWN_ROUTES 沃土白名单**：本补丁新增 `/wotu/broker`、`/wotu/broker/`、`/wotu/lease`、`/wotu/lease/`；与 101 v6 同区域改动取并集。
3. **`sitemap.xml` `/wotu/` 行附近**：本补丁插入 broker/lease 两行；同区域改动取并集。
4. **`wotu/index.html` hero 区**：本补丁只在报名按钮后插入一行学习成长中心入口；若 101 v6 也改 hero CTA/报名区，合并时保留：报名 CTA + 学习成长中心入口 + 101 v6 新增内容。
5. **同名新文件**：若 101 v6 也新增 `wotu/broker/index.html`、`wotu/lease/index.html` 或 `wotu/job-page.js`，属文件级冲突；以本补丁的独立岗位页为基座，把 101 v6 功能合并进去。

**建议合并顺序**：先合本补丁（已验证、改动集中在沃土路由与页面），再合 101 v6，并用 `git apply --3way` 处理上述 4 处文本 + 可能的同名新文件；若 101 v6 已先合，则本补丁 rebase 到最新 main 后按同样语义解决冲突。

## 部署后需验证项（一行一条）

- `GET https://fengsheng.tech/wotu/broker/` 返回 200，页面 title 为「买卖经纪人 30 天实训 · 沃土计划 · 风声聚匠星云」
- `GET https://fengsheng.tech/wotu/lease/` 返回 200，页面 title 为「租赁管家 30 天实训 · 沃土计划 · 风声聚匠星云」
- `GET https://fengsheng.tech/wotu/broker` 返回 200，且不跳转 `?job=broker`
- `GET https://fengsheng.tech/wotu/lease` 返回 200，且不跳转 `?job=lease`
- `GET https://fengsheng.tech/wotu/new_home` 返回 301，Location 为 `https://fengsheng.tech/wotu/`
- `GET https://fengsheng.tech/wotu/new_home/` 返回 301，Location 为 `https://fengsheng.tech/wotu/`
- `GET https://fengsheng.tech/wotu/` 仍返回 200，原落地页正常
- `GET https://fengsheng.tech/academy/` 返回 200，学习成长中心正常打开
- `/wotu/` hero 出现「进入学习成长中心：课程 · 练习 · 考试 · 能力画像」且可点击进入 `/academy/`
- `/wotu/broker/` hero 出现同一入口且可点击进入 `/academy/`
- `/wotu/lease/` hero 出现同一入口且可点击进入 `/academy/`
- 三处页面在 360px 宽度下无横向滚动
- `/wotu/broker/` 报名提交网络请求中 `job=broker`
- `/wotu/lease/` 报名提交网络请求中 `job=lease`
- 浏览器控制台无 JS 报错
- `https://fengsheng.tech/sitemap.xml` 包含 `https://fengsheng.tech/wotu/broker/`
- `https://fengsheng.tech/sitemap.xml` 包含 `https://fengsheng.tech/wotu/lease/`
- 两个岗位页 canonical 分别指向自身绝对地址

## 交付物

- `wotu-job-pages-20261218.patch`
- `VERIFY_wotu_job_pages.md`
- `SHA256SUMS.txt`

状态：**PENDING_REVIEW**（未部署、未推 main）
