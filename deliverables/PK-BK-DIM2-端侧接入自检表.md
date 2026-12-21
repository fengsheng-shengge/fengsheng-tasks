# PK-BK-DIM2 端侧接入自检表

- 工单：#541 M2 → 端侧接入（小扣子）
- 内容源：`docs/academy-demand-insight-v1` HEAD `a30b6b9`（PR #554，3 个文件）
- 端侧基线：`origin/main` `898f7ba`
- 分支：`feat/academy-pk-bk-dim2-20261221`（本地，未 push）
- 提交：`696fdf4`
- 核验：2026-12-21

## 1. PR base 结论

**用 `main`。** 端侧接入是生产代码，不走 docs 分支。

`main` 上没有 `docs/academy-content/`，所以补丁把运行时需要的 JSON 从内容源复制为 `data/academy-pk-bk-dim2.json`（与 `...content.json` 逐字节相同，sha256 `e298f884…eb67524c`）。**md 与 selfcheck 不进入 main**，继续留在 `a30b6b9` 作为内容源。

## 2. academy 现有加载路径核查

| 数据 | 现有路径 | 读取方 |
| --- | --- | --- |
| v1.4.2 课程 / 岗位 / 维度 | `data/academy-v1.4.2.json` | `academy/v142-mainline.mjs`、`academy/dimension-model.mjs`、`academy/dimensions/index.html` |
| 题库 | `data/v3/quiz.json` | `academy/exam/index.html` |
| 岗位权威配置 | `data/v3/dimensions_multi.json` | `academy/role-entry.mjs`、课程 / 练习 / 画像页 |

结论：仓库没有内容包 loader。本次按现有 `data/academy-*.json` 平铺约定新增 `data/academy-pk-bk-dim2.json`，由新增 `academy/content-pack.mjs` 读取，**没有新造无人读取的目录**。

## 3. 交付文件与 sha256

| 文件 | 作用 | 字节 | sha256 |
| --- | --- | ---: | --- |
| `data/academy-pk-bk-dim2.json` | 运行时学习包（3 micro / 10 题 / 3 红线门 / 评分） | 15,759 | `e298f88437146d537340703deaedcd773087a484d77fcd28a3487cd2eb67524c` |
| `academy/content-pack.mjs` | 加载、v1.4.2 契约校验、知识 / 红线 / 行为三层评分纯函数 | 9,876 | `995c2a1a65b9a2ead9bc1a3e6aa68a3740b174d909661143315558fee2e1cf2e` |
| `academy/pack/index.html` | 接入页：学 / 练 / 考 / 门 / 评 | 25,745 | `3ff64711ebb8f0de64633210c8ff2cca04c4ac241b04fa2428ff6df77aa6ac72` |
| `academy/dimensions/index.html` | DIM-2 卡片挂学习包入口 | — | `c67009a1ac988bdcf4cee794fc89736addd1651cd38fc75dc5475e1772127489` |
| `academy/core-courses/learn/index.html` | DIM-2 课程页挂学习包入口 | — | `0ffdcd2b8b7b8338ee40d997b09f5f9f8bb37632d7cfe36115ee810250883b8d` |
| `scripts/test_academy_content_pack.mjs` | 内容包契约与评分单测 | 6,274 | `912e12d1a1e8127dbe3d0bb932f1cac30ee99e754ae92ffb12688eb76f8d5ec8` |
| `deliverables/0001-academy-PK-BK-DIM2-frontend.patch` | 可应用到 `main` 的补丁 | 65,006 | `f3ec9310cf29664880c02015eb9fed3d382cb7958012e646a8c1cc71ecb9e063` |

提交只含以上 6 个代码 / 数据文件；`git show --name-only 696fdf4` 无 `docs/`、无 md、无 selfcheck。

## 4. apply 结果

在 `origin/main`（`898f7ba`）的干净 worktree 上：

```bash
git apply --check deliverables/0001-academy-PK-BK-DIM2-frontend.patch   # rc=0
git apply        deliverables/0001-academy-PK-BK-DIM2-frontend.patch   # rc=0
node --test scripts/test_academy_content_pack.mjs                       # 8 pass / 0 fail
node -e "require('./data/academy-v1.4.2.json').courses.length"          # 126
```

## 5. 自检表

| # | 要求 | 实现 | 证据 |
| --- | --- | --- | --- |
| 1 | PR base 用 `main` | 分支基于 `origin/main` `898f7ba`；patch 在该基线 apply rc=0 | §4 |
| 2 | 不带 md / selfcheck 进 main | 提交 6 文件，均在 `academy/`、`data/`、`scripts/` | `git show --name-only 696fdf4` |
| 3 | 只带运行时实际读取的 JSON | `data/academy-pk-bk-dim2.json` 由页面与 loader 读取；路径登记在 `CONTENT_PACKS` | 页面 network 200；`packPath()` 单测 |
| 4 | 走现有 `data/` 约定 | `data/academy-*.json` 平铺命名，与 `academy-v1.4.2.json` 同层 | 文件路径 + loader 常量 |
| 5 | `packId = PK-BK-DIM2` | 页头、meta、校验器一致 | 截图；`validateContentPack` |
| 6 | `courseIds = [BK-01, BK-02]` | 包内 courseIds 与路由表一致 | 单测；页头“课程 BK-01 / BK-02” |
| 7 | 3 节 micro | 3 节 × 8 分钟 = 24 分钟 | `microLessons.length=3`；浏览器 `[data-micro]`=3 |
| 8 | 10 题 | 10 题 × 10 分 = 100；≥80 通过 | `items.length=10`；浏览器 `[data-q]`=10；全对得 100 |
| 9 | 3 条红线门 | L-GATE-01/02/03，全对才通过，不计入 100 分 | `literacyGate.length=3`；浏览器 `[data-g]`=3；全对通过 |
| 10 | `courses.length` 保持 126 | 未新增课号，包不写入 `courses[]` | 单测 `dataset.courses.length=126`；apply 后实测 126 |
| 11 | 不动 `data/` 既有业务数据 | 仅新增学习包 JSON；`entries.json` / `domains` / `v1.4.2` 零改动 | `check_data_contract.py` 通过；提交文件清单 |
| 12 | 屏上必显 4 句硬话 | 页首“屏上必显”区 4 条 | `PK-BK-DIM2-desktop-top.png` |
| 13 | 学习入口可点 | DIM-2 维度卡 + 核心课 DIM-2 详情页横幅，均指向学习包 | `PK-BK-DIM2-entry-dimensions.png`、`PK-BK-DIM2-entry-learn.png` |
| 14 | 桌面 / 移动 | 1440px 与 390px 全页截图，无横向溢出 | 见 §7 |

## 6. 测试与契约结果

| 命令 | 结果 |
| --- | --- |
| `node --test scripts/test_academy_content_pack.mjs` | 8 pass / 0 fail |
| `node --test scripts/test_academy_content_pack.mjs scripts/test_academy_v142_dimension_model.mjs scripts/test_academy_role_courses.mjs scripts/test_academy_role_paths.mjs scripts/test_academy_context_links.mjs scripts/test_academy_ledger.mjs scripts/test_academy_practice_settlement.mjs scripts/test_academy_profile_radar.mjs` | 61 pass / 0 fail（需先 `npm ci --ignore-scripts` 安装 jsdom） |
| `python3 scripts/check_data_contract.py` | ✅ 通过（manifest 6427 / 37 域） |
| `node scripts/check_hardcoded_secrets.js --self-test && node scripts/check_hardcoded_secrets.js` | 通过，无高置信度密钥 |
| 浏览器交互（Playwright + Chrome） | 3 micro / 10 题 / 3 红线门；全对后知识 100、行为 100、素养全对、总评通过；0 个 console/page error |

说明：`scripts/verify_bk_dim2_content.mjs` 依赖 docs 分支的 `...content.json`，`main` 上不存在该文件；其断言已由 `scripts/test_academy_content_pack.mjs` 对运行时 JSON 等价覆盖（packId / courseIds / 3 目标 / 3 micro / 10 题 / 3 门 / 100-60-0 评分 / 题型与 ID 存在性）。

## 7. 截图

| 截图 | 内容 | sha256 |
| --- | --- | --- |
| `deliverables/PK-BK-DIM2-desktop.png` | 桌面 1440px 全页（已提交全对答案） | `b42bdd4a228dce358e3b571150aa3d74ed6cc5acd224396b8b213c8d11be0da8` |
| `deliverables/PK-BK-DIM2-mobile.png` | 移动 390px 全页（已提交全对答案） | `7e3d547830d54ce0b44a5bcf0e875a9b3aa1fb73691a09a29f5f4a2b7c49987b` |
| `deliverables/PK-BK-DIM2-desktop-top.png` | 桌面首屏：抬头 / 4 句硬话 / 3 目标 | `5a6f848c63234b84cc954389c449d1cc2d01bc001f15f4ec389603b9ac7131f1` |
| `deliverables/PK-BK-DIM2-desktop-exam.png` | 桌面题目区 | `259229f21bcf9e5b8a2e194f704f35bbf1eaa63d6f1641c21a738a75b76a7d65` |
| `deliverables/PK-BK-DIM2-entry-dimensions.png` | DIM-2 维度卡入口 | `f57a3bddbea193ce499be432297e5e5066a45078f4894eb9c2e9a8dcab2cef14` |
| `deliverables/PK-BK-DIM2-entry-learn.png` | 核心课 DIM-2 页入口 | `8ddd542ba19eb9cc91676ff033d377e7fc996f86eb991164534c00f825a6e170` |

## 8. 边界与未做

- 未 push、未开 PR、未动 `main`；分支与 patch 在本地。
- 未改 `_worker.js`、`migrations/`、`.github/`、`data/entries.json`、`data/domains/`、`data/academy-v1.4.2.json`。
- P0 范围只到“学 / 练 / 考 / 门 / 评”页面与评分；成绩回写 DIM-2 能力画像、消费者验证实跑不在本次补丁内。
- 时长字段按 M1 建议读顶层 `microLessons[].minutes`（3×8=24），未新增 `duration.minutes`。
