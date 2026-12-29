# PK-BK-DIM2 五环补齐自检表（#559）

- 工单：`#559` · 内容源 `#554 / docs/academy-demand-insight-v1`
- 基线：`origin/feat/academy-pk-bk-dim2-20261221-v2` @ `9e4c532`
- 分支：`feat/academy-pk-bk-dim2-20261221-v2`（本地，未 push）
- 提交：`9783953`（在 `9e4c532` 上追加，未 rebase / 未改写已有提交）
- 补丁：`deliverables/0002-academy-PK-BK-DIM2-five-rings.patch`（对 `9e4c532`）
- 核验：2026-12-21

## 0. 输入依据

| 来源 | 内容 |
| --- | --- |
| PR #559 评论 `7900185177`–`7900224830`（生哥 03:03–03:06） | 测 / 练 / 考→评 / 评 / 越界 5 条缺口 |
| docs `4f3d4ec` | `20261220-BK-DIM2-demand-insight-v1.1.diagnostic.json`（5 题诊断） |
| docs `ed4e736` | `20261220-BK-DIM2-demand-insight-v1.1.practice-extension.json`（4 轮 + 2 变式） |
| docs `c498e61` | `20261220-BK-DIM2-P0-writeback-contract-v0.1.md`（AcademyLedger 写回） |

## 1. 五条逐条映射

| # | 生哥要求 | 实现 file / line | 测试 / 证据 |
| --- | --- | --- | --- |
| 1 | **测**：接 `4f3d4ec` 诊断 JSON，学习包前 5 题入口；只写 DIM-2、不计合格线、未测不补 0 | `academy/pack/index.html#L187`（diagnosticHtml）、`#L405`（bindDiagnostic）；`academy/content-pack.mjs#L176`（validateSupplements）、`#L222`（scoreDiagnostic）、`#L246`（buildDiagnosticCareUpdate）；`data/academy-pk-bk-dim2-diagnostic.json` | 测试「测：5 题诊断只写 DIM-2…」；浏览器 `[data-dq]=5`，提交后 `fs_care_profile.dim_scores={"DIM-2":100}`，无其他维度；结果文案「不计合格线 · 只写 DIM-2」 |
| 2 | **练**：接 `ed4e736` 练习扩展，补主场景 4 轮选项 / 正确项 / 逐项反馈 / 答案句 + 2 变式 | `academy/pack/index.html#L237`（practiceHtml）、`#L439`（bindPractice）、`#L478`（写 practice journal）；`academy/content-pack.mjs#L262`（buildPracticeJournalUpdate）；`data/academy-pk-bk-dim2-practice-extension.json` | 测试「练：主场景 4 轮…2 个变式」；浏览器 `[data-round]=4`（R1–R3 选项 + R4 复述），提交后「3/3 轮正确；复述确认 已完成 · 已记入 DIM-2」 |
| 3 | **考→评**：按 `c498e61` 接 `AcademyLedger.record`；三层全过才写 `TRANSACTION/DIM-2`，`pct=知识层 score`；刷新不丢；画像读 `snapshot().exams['DIM-2']`；未测不补 0 | `academy/pack/index.html#L544`（bindBehavior）、`#L577`（buildExamWriteback 调用）；`academy/content-pack.mjs#L362`（buildExamWriteback）、`#L380`（formatDim2Record）；`js/academy-ledger.js` 现有 `record` / `snapshot` | 测试「AcademyLedger.record 写入后 snapshot…」；浏览器三层全过后写 `mode=PK-BK-DIM2 / pct=100`，`ledgerDims=["DIM-2"]`，刷新后 `#dim2-ledger` 仍为「最好 100 · 最近 100」；未过时不写 |
| 4 | **评**：行为评分展示 0/1/2 行为锚点，补「下一步」与画像回写 | `academy/pack/index.html#L339`（评区）、`#L344`（ledgerStatusHtml）、`#L597`（buildNextStep）；`academy/content-pack.mjs#L35`（BEHAVIOR_ANCHORS）、`#L396`（buildNextStep） | 测试「评：行为锚点 5 维齐全，下一步按最短板给」；浏览器 `.anchors tbody tr=5`；总评后显示「已写入 DIM-2」与下一步；未测显示「未测（不补 0）」 |
| 5 | **越界**：BK 专属包只对 `position=BROKER` 显示，不命中 NH-01 / LS-03 等 DIM-2 共享课程页 | `academy/core-courses/learn/index.html#L491-L493`（`ctxPosition === 'BROKER'` 或 v1.4.2 `BK` 才渲染） | 浏览器门控：`BROKER=1`、`BK=1`、`NEW_HOME=0`、`LEASE=0`、无 position=0 |

## 2. 运行时数据

| 文件 | 来源 | 字节 | sha256 | 一致性 |
| --- | --- | ---: | --- | --- |
| `data/academy-pk-bk-dim2-diagnostic.json` | docs `4f3d4ec` | 3,643 | `f2c06009a4e04136d8f76ac0c56498094a891d8a858e10828f0d22b5454d54d2` | `cmp` rc=0 |
| `data/academy-pk-bk-dim2-practice-extension.json` | docs `ed4e736` | 4,626 | `a083676b63c3986ef9fa64fed904410a77053400741bd1b0eec3577689ab2004` | `cmp` rc=0 |

主包 `data/academy-pk-bk-dim2.json` 未改（sha256 仍为 `e298f884…eb67524c`）。

## 3. 代码与补丁 hash

| 文件 | 字节 | sha256 |
| --- | ---: | --- |
| `academy/content-pack.mjs` | 19,358 | `8185209800f6b56c0fe11f47db953a17327ea59dad2e3b98c2c624631b35e272` |
| `academy/pack/index.html` | 38,925 | `7fbb842a80603380819822b66bf157d15ffa62f0ac49700d30b605e3b16e61a2` |
| `academy/core-courses/learn/index.html` | — | `3a3ced12c11f0946d9a0eadf695fe2f9bce5ccd749b3789c91c312218cfe0d89` |
| `scripts/test_academy_content_pack.mjs` | 12,229 | `cea2e4f1c4f2038add1645ef2f2dc86dd49b8d538760486a081d9e755909b898` |
| `deliverables/0002-academy-PK-BK-DIM2-five-rings.patch` | 53,265 | `29f02d18429cc570b0f2ba673d2b7f70cef778bdfd8d5fc503cc7555cec5468c` |

提交只含 6 个文件（4 改 + 2 新增数据），未改 `_worker.js`（`/academy/pack` 路由已在 `9e4c532` 登记）、`migrations/`、`data/entries.json`、`data/domains/`。

## 4. apply 结果

在 `9e4c532` 的干净 worktree：

```bash
git apply --check deliverables/0002-academy-PK-BK-DIM2-five-rings.patch  # rc=0
git apply        deliverables/0002-academy-PK-BK-DIM2-five-rings.patch  # rc=0
node --test scripts/test_academy_content_pack.mjs                       # 14 pass / 0 fail
```

## 5. 测试与契约

| 命令 | 结果 |
| --- | --- |
| `node --test scripts/test_academy_*.mjs scripts/test_learning_loop_closure.mjs scripts/test_profile_learning_records.mjs scripts/test_exam_results.mjs` | **89 pass / 0 fail** |
| `node --test tests/arch-validation.test.js` | 1 pass / 0 fail |
| `python3 scripts/check_data_contract.py` | ✅ 通过（6427 条 / 37 域） |
| 浏览器全链路（Playwright + Chrome，桌面 1440 / 移动 390） | 测 5 / 学 3 / 练 4 / 考 10 / 门 3 / 锚点 5；三层全过、写回 DIM-2、刷新仍在；0 console / page error |

## 6. 截图

| 截图 | 内容 | sha256 |
| --- | --- | --- |
| `deliverables/PK-BK-DIM2-five-desktop.png` | 桌面全页（11893px，已提交） | `cfedf435eca57bce54fdb028f0115fae6ffca4a09f0131736984a3d19e9eecb5` |
| `deliverables/PK-BK-DIM2-five-mobile.png` | 移动全页（11782px） | `aae15daa93c46bcb91dae4b886d9aab8ac6e314bdf368702cf5655ffd197fdb2` |
| `deliverables/PK-BK-DIM2-five-desktop-top.png` | 首屏：测/学/练/考/评与硬话 | `575cb896de030fdd9c64bb9df4fa38e8a671da605c6d5304664071b2bcf9d802` |
| `deliverables/PK-BK-DIM2-five-desktop-diag.png` | 测：5 题诊断 | `02df45d135fab79b7c8e930c8717bc4e9dfc92cb7ed473e43edc1f8713091b57` |
| `deliverables/PK-BK-DIM2-five-desktop-practice.png` | 练：4 轮场景 | `170719cc224f3644f4614a51f2ae2c982abedca4e6b0e38769581f6283ec64a0` |
| `deliverables/PK-BK-DIM2-five-desktop-eval.png` | 评：行为锚点 + 画像状态 | `b3b247c558f956e1f795be3eb0ddc32728e88e05d82c3ff8adbb298bfca849f7` |

## 7. 边界与口径

- 未 push、未开新 PR、未动 `main`；在 `9e4c532` 上追加 1 个提交。
- 诊断写 `fs_care_profile.dim_scores['DIM-2']`，保留其他键；不写 0，不改 `domain`。
- 练写现有 `fs_practice_journal_v1.domains.TRANSACTION['PK-BK-DIM2-PRACTICE']`，不碰其他域。
- 考只在 `evaluatePack(...).passed === true` 时 `AcademyLedger.record`；`pct/score = 知识层 score`；`mode=PK-BK-DIM2`。
- 未测 DIM-2 显示「未测（不补 0）」；不写其他维度。
- 评测区行为锚点为人工自评，不替代正式测评。
