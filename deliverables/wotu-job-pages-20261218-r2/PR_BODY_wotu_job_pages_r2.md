# feat(wotu): 独立岗位页 + 学习成长中心入口（适配 #491 / 68746f5）

## 概述

在 #491（补齐 PRE-BROKER 岗位包并下线三个旧路由）之后，补齐仍缺失的能力：

- `/wotu/broker/`、`/wotu/lease/` 两个可直接访问、可收录、可报名的独立岗位页
- `/wotu/broker`、`/wotu/lease` 不再 301 到 `?job=`，直接返回静态页
- `sitemap.xml` 增加 broker / lease 两条 URL（保留 #491 的 PRE-BROKER）
- `/wotu/` 与两个独立岗位页加入「进入学习成长中心」入口
- 报名 CTA 全部保留；未改 `/academy/`、未改 `data/`

## 基座

- 新 base head：**`68746f575c4c8c5c9ae1b05172e6574265a4f132`（`68746f5`）**
- 父提交：`6feb850`（#490）
- 旧补丁 base `b7c1641` 已过期，旧补丁在 68746f5 上 `git apply --check` rc=1；本 PR 使用重新生成的 `wotu-job-pages-68746f5.patch`
- 新补丁已在干净 68746f5 worktree 上 `git apply --check` rc=0，并实际应用后完成全部验收

## 与 #491 的关系（原 101 v6）

#491 已落地，本补丁直接叠在 #491 之后，无剩余合并冲突。逐 hunk 结论：

- `_worker.js` 旧 301 路由块：#491 在其前面插入 410 块与 PRE-BROKER 路由，旧 hunk 失配；本补丁在新位置重写，保留 broker/lease 静态页与 new_home 301。
- `_worker.js` `assetRequest` 改写： #491 无等价逻辑，原样保留。
- `_worker.js` KNOWN_ROUTES： #491 只改 `VALID_WOTU_JOBS`，未加 broker/lease 白名单，原样保留。
- `sitemap.xml`： #491 改了 `/wotu/` lastmod 并插入 PRE-BROKER，旧上下文失配；本补丁在 PRE-BROKER 后插入 broker/lease。
- `wotu/index.html`：旧补丁只覆盖 30 天 hero；#491 新增 PRE-BROKER 7 天 hero，本补丁在两套 hero 都加入 academy 入口。
- 新增岗位页 / CSS / JS： #491 未覆盖，原样保留。

结论：**没有 hunk 被 #491 完整吃掉**，属于上下文适配 + 新 hero 补充，不是整包作废。

## 改动清单

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| `_worker.js` | +16 / -6 | 保留 #491 的 410 与 PRE-BROKER 路由；broker/lease 静态页；new_home 301 `/wotu/`；KNOWN_ROUTES |
| `sitemap.xml` | +2 | broker / lease 两条 URL |
| `wotu/broker/index.html` | 新增 81 行 | 买卖经纪人独立页 |
| `wotu/lease/index.html` | 新增 81 行 | 租赁管家独立页 |
| `wotu/job-page.css` | 新增 378 行 | 复用现有样式与移动端适配 |
| `wotu/job-page.js` | 新增 287 行 | 读取 `packs.json`，固定报名 job，含 academy 入口 |
| `wotu/index.html` | +2 | 30 天 hero 与 PRE-BROKER 7 天 hero 各加一条 academy 入口 |

合计：7 个文件，+847 / -6。

## 学习成长中心入口（academy）

四处入口位置均在 hero 报名 CTA 下方，沿用 `.hero-cta-small` 样式，文案统一：

```text
🎓 进入学习成长中心：课程 · 练习 · 考试 · 能力画像 →
href="/academy/"
```

- `/wotu/`：30 天 hero 与 `/wotu/PRE-BROKER/`（#491 新增 isV2 hero）都显示入口；原报名 CTA 保留。
- `/wotu/broker/`、`/wotu/lease/`：共享 `wotu/job-page.js` 渲染，报名 CTA 保留。
- 报名仍 POST `/api/wotu/signup`，两页分别固定 `job=broker`、`job=lease`。
- 未修改 `/academy/`、未修改 `data/`；不新增空壳功能。

## 路由行为

| 请求 | 结果 |
| --- | --- |
| `GET /wotu/broker/`、`/wotu/broker` | 200，买卖经纪人独立页 |
| `GET /wotu/lease/`、`/wotu/lease` | 200，租赁管家独立页 |
| `GET /wotu/PRE-BROKER/`、`/wotu/PRE-BROKER` | 200，#491 保留的 7 天岗位包直出 |
| `GET /wotu/new_home`、`/wotu/new_home/` | 301 → `/wotu/` |
| `GET /wotu/` | 200 |
| `GET /academy/` | 200 |

两页 head 中 title、description、canonical 静态唯一：

- `https://fengsheng.tech/wotu/broker/`
- `https://fengsheng.tech/wotu/lease/`

## sitemap 新增 URL

- https://fengsheng.tech/wotu/broker/
- https://fengsheng.tech/wotu/lease/

（`https://fengsheng.tech/wotu/PRE-BROKER/` 已由 #491 收录，本 PR 保留。）

## 验证结果

- `git apply --check`：rc=0（干净 68746f5 worktree）
- 路由验收：29 项全过
- 浏览器验收：43 项全过（Chrome headless，360×800）
- `check_data_contract.py`：通过（6427 条 / 37 域）
- `smoke_test_worker.mjs`：全部通过
- broker / lease / `/wotu/` / PRE-BROKER 四处 360px 均 `scrollWidth=360`，无横向溢出
- 四处 academy 入口可见、可点击；`/academy/` 均返回 200；控制台 JS 错误 0 条
- 报名参数：`job=broker`、`job=lease`（PRE-BROKER 报名也验证 200）
- PRE-BROKER 的 title/canonical 未被本补丁破坏

## 部署后需验证项（一行一条）

- `GET https://fengsheng.tech/wotu/broker/` 返回 200，title 为「买卖经纪人 30 天实训 · 沃土计划 · 风声聚匠星云」
- `GET https://fengsheng.tech/wotu/lease/` 返回 200，title 为「租赁管家 30 天实训 · 沃土计划 · 风声聚匠星云」
- `GET https://fengsheng.tech/wotu/broker` 返回 200，且不跳转 `?job=broker`
- `GET https://fengsheng.tech/wotu/lease` 返回 200，且不跳转 `?job=lease`
- `GET https://fengsheng.tech/wotu/PRE-BROKER/` 返回 200，title 为「风声聚匠星云 · 预备经纪人 7 天训练」
- `GET https://fengsheng.tech/wotu/PRE-BROKER/` 的 canonical 为 `https://fengsheng.tech/wotu/PRE-BROKER/`
- `GET https://fengsheng.tech/wotu/new_home` 返回 301，Location 为 `https://fengsheng.tech/wotu/`
- `GET https://fengsheng.tech/wotu/` 返回 200，30 天 hero 正常
- `GET https://fengsheng.tech/academy/` 返回 200
- `/wotu/` 的 30 天 hero 出现「进入学习成长中心：课程 · 练习 · 考试 · 能力画像」且可点击
- `/wotu/PRE-BROKER/` 的 7 天 hero 出现同一入口且可点击
- `/wotu/broker/` hero 出现同一入口且可点击
- `/wotu/lease/` hero 出现同一入口且可点击
- `/wotu/broker/`、`/wotu/lease/`、`/wotu/`、`/wotu/PRE-BROKER/` 在 360px 下无横向滚动
- `/wotu/broker/` 报名请求中 `job=broker`
- `/wotu/lease/` 报名请求中 `job=lease`
- 四处页面浏览器控制台无 JS 报错
- `https://fengsheng.tech/sitemap.xml` 包含 `https://fengsheng.tech/wotu/broker/`
- `https://fengsheng.tech/sitemap.xml` 包含 `https://fengsheng.tech/wotu/lease/`
- `https://fengsheng.tech/sitemap.xml` 仍包含 `https://fengsheng.tech/wotu/PRE-BROKER/`
- 两个岗位页 canonical 分别指向自身绝对地址

## 交付物

- `wotu-job-pages-68746f5.patch`（sha256 `27fb04170a1aa853954b3ef071c5a544833635e7b6a3bb45b068906dc1898161`）
- `VERIFY_wotu_job_pages_r2.md`
- `SHA256SUMS.txt`

状态：**PENDING_REVIEW**（未部署、未推 main）
