PENDING_REVIEW

# LS11-103 · 家装旧维度课标记 + 旧题停止回写 · 干净基座交付报告

## 0. 结论

- 以当前最新 `main`（`45604da72165a868a2bc4cb37bb13e5546163ef4`）为基座，从产品指定的 `9f8fdc85…`（46,836 B）重新生成纯代码补丁，**字节与源补丁完全一致**：46,836 B / `9f8fdc85ea0ec58baf67926f36f075ab32e36b087db2d65f59e0b602eb67c112`。
- 补丁只含 6 个源码/测试文件，无任何交接文档、无 `REPORT.md` / `PR-BODY.md` / 旧 `.patch` / PNG，无 `data/`、`domains/`、`migrations/`、`_worker.js`。
- 最新 main：`git apply --check` **rc 0**。
- 102 head `ba03bc7`：`git apply --check` **rc 0**；实打后 `tests/ls11-103` **17/17**、`arch-validation` **72/72**。
- 与 107+108（只改 `academy/exam/index.html`）存在 2 处**上下文级**重叠：普通 `git apply` 两向均 rc 1；`git apply --3way` 两向均 rc 0；`git merge`（ort）自动合并、0 冲突标记。建议顺序：**103 先，107+108 rebase/三方合并后**，合并后 103 测试仍 17/17、arch 72/72。
- 产品三条验收复跑全 PASS：小写 `?domain=decor` 7/7 标记；页内切域 7/7；11 项入口无未标记旧卡；旧题三处存储全 `null`（大小写 DECOR 均复测）。

## 1. 交付坐标

| 项 | 值 |
|---|---|
| 交付状态 | PENDING_REVIEW |
| 基座 | `main` = `45604da72165a868a2bc4cb37bb13e5546163ef4`（与 `origin/main` 一致） |
| 源补丁 | 产品指定 `9f8fdc85…`，46,836 B |
| 干净补丁 | `LS11-103_legacy_decor.clean.patch`，46,836 B |
| 补丁 sha256 | `9f8fdc85ea0ec58baf67926f36f075ab32e36b087db2d65f59e0b602eb67c112` |
| 与源补丁关系 | `cmp` 字节一致（重新生成未改变内容） |
| 变更规模 | 6 文件 / +624 −21 |
| 禁区 | 未触碰 `data/`、`domains/`、`migrations/`、`_worker.js` |

### 1.1 文件清单

| 文件 | 变更 |
|---|---|
| `academy/core-courses/index.html` | +19 / −0：DECOR 分支给 7 张硬卡加 `card-legacy` + `.c-legacy-flag`，切域清理，标记 CSS |
| `academy/core-courses/learn/index.html` | +8 / −2：DECOR `id=1..7` 详情 `legacy: true` + 标题旁标记 |
| `academy/exam/index.html` | +90 / −2：`EXAM_DB_DECOR` DIM-1~7 标 `legacy`，拦截成绩/历史/台账，旧题提示与结果页文案纠偏 |
| `js/person.js` | +3 / −0：`Person.submitExam` 按域+维度拦截画像/掌握分/快照/台账 |
| `scripts/test_academy_ledger.mjs` | +29 / −17：台账用例迁到 TRANSACTION，并加 DECOR 旧维度零写入断言 |
| `tests/ls11-103-legacy-decor.test.js` | +475 / −0：新增 17 项测试 |

## 2. 干净基座再生与 apply

```bash
git archive main | tar -x -C /tmp/gen
cd /tmp/gen && git init -q && git add -A && git commit -qm base
git apply /path/LS11-103_legacy_decor.patch      # rc 0
git add -A && git diff --cached --binary > LS11-103_legacy_decor.clean.patch
```

| 检查 | 结果 |
|---|---|
| `git apply --check` on main `45604da` | **rc 0** |
| 再生补丁字节 / sha256 | **46,836 / `9f8fdc85…c112`**（与源补丁一致） |
| 文件数 | 6 |
| 夹带文档/补丁/图片 | 0 |
| 禁区路径 | 0 |

证据：`verify/01-apply-check-main.log`、`verify/11-numstat.txt`、`verify/12-sha256.txt`。

## 3. 102 head 交叉验证

102 head = `ba03bc7c08bfe13f4f1eddf9a152b294090a8ca2`（从 `LS11-102_v3.bundle` 补齐 `c90c324` 前置后取得）。

| 检查 | 结果 |
|---|---|
| `git apply --check` on `ba03bc7` | **rc 0**（hunk 3–15 有偏移，最大 +109 行，无拒绝） |
| 实际 `git apply` | **rc 0** |
| `tests/ls11-103-legacy-decor.test.js` | **17/17** |
| `tests/arch-validation.test.js` | **72/72** |

证据：`verify/02-apply-check-102.log`、`verify/02b-apply-test-102.log`。

## 4. 与 107+108 的重叠与冲突点

107+108 只改 `academy/exam/index.html`（+276 / −37，head `202bdad`）。与 103 的 exam 改动有 2 处上下文重叠：

| # | 区域 | LS11-103 hunk | LS11-107+108 hunk | 冲突原因 |
|---|---|---|---|---|
| 1 | `startExam()` / `startFullExam()` | `@@ -1673,18 +1731,28 @@` 在 `hide/show legacyNote` 与 `startFullExam` 分支插入 | `@@ -1675,6 +1906,7 @@` 在 `renderQuestion();` 后插入 `saveExamDraft();` | 两处都锚定 `em-title.textContent … reviewMode=false; renderQuestion();`，同一 6 行窗口 |
| 2 | 文件底部初始渲染 | `@@ -2043,6 +2111,26 @@` 在 `loadExamPositions();` 后插入结果页文案包装 IIFE | `@@ -2042,12 +2279,14 @@` 在同处插入 `maybePromptExamDraft();` 并把 `if (deepLinkedDim)` 改为 `if (deepLinkedDim && !readExamDraft())` | 两处都锚定 `renderGrid(); loadExamPositions();` 与紧随的深链注释 |

### 4.1 实测

| 应用方式 | 顺序 | 结果 |
|---|---|---|
| `git apply` | 103 → 107+108 | **rc 1**，`academy/exam/index.html:1675` 失败（startExam hunk） |
| `git apply` | 107+108 → 103 | **rc 1**，`academy/exam/index.html:1673` 失败（startExam hunk；底部 hunk 未执行） |
| `git apply --3way` | 103 → 107+108 | **rc 0**，自动合并 |
| `git apply --3way` | 107+108 → 103 | **rc 0**，自动合并 |
| `git merge`（ort） | 103 合并 107+108 | **rc 0**，自动合并，冲突标记 0 |
| 合并树回归 | 103 + 107+108 | `tests/ls11-103` **17/17**；`arch-validation` **72/72** |

### 4.2 建议合并顺序

1. **LS11-103 先合**（本补丁，基线 main 已 rc 0）。
2. 107+108 **rebase 到 103 之后**（或 `git apply --3way`，不要用普通 `git apply`）。
3. 解冲突原则：两处都是“各自新增一行/一段”，**保留双方**——`startExam` 同时保留 `legacyNote` 显隐与 `saveExamDraft();`；文件底部同时保留 103 的结果页包装 IIFE、108 的 `maybePromptExamDraft();` 与 `!readExamDraft()` 条件。
4. 合并后重跑：103 三条验收 + 四处零写入；107 首屏指标；108 草稿恢复/清除；102 过滤 25/25。

证据：`verify/03-apply-103-then-107.log`、`verify/04-apply-107-then-103.log`、`verify/05-apply-3way-103-then-107.log`、`verify/05b-apply-3way-107-then-103.log`、`verify/06-merge-ort.log`、`verify/05c-conflict-hunks.txt`、`verify/07b-tests-merged-103-107.log`。

## 5. 产品三条验收复跑

环境：Chrome **157.0.8103.38** headless、360×800、全新 profile、静态服务补 `.mjs` MIME；Node **20.19.5** 跑回归。

### 5.1 小写 `?domain=decor`

| 指标 | 实测 |
|---|---|
| `#course-grid a.card` | 12（7 硬 + 5 软） |
| `card-legacy` | 7 |
| `.c-legacy-flag` | 7 |
| 可见标记（360px 计算样式） | 7/7 |
| 标记文案 / 读屏 | `旧维度课 · 待重写` / `role="note"` |
| 横向溢出 | `scrollWidth = clientWidth = 360` |

### 5.2 页内切域 TRANSACTION → DECOR（不刷新）

| 指标 | 实测 |
|---|---|
| 卡片总数 | 12 |
| `card-legacy` / 标记 | 7 / 7（可见 7/7） |

### 5.3 11 项入口矩阵

| # | 入口 | 实测 | 判定 |
|---|---|---|---|
| 1 | `/academy/core-courses/?domain=DECOR` | 7 张岗位任务课，旧卡 0，标记 0 | PASS |
| 2 | `/academy/core-courses/?domain=decor` | 12 卡，7 旧卡 **7/7 标记** | PASS |
| 3 | 页内切域 TRANSACTION→DECOR | 12 卡，7 旧卡 **7/7 标记** | PASS |
| 4 | `learn/?domain=DECOR&id=1..7` | 7/7「课程不存在」，0 裸旧课 | PASS |
| 5 | `learn/?domain=DECOR&dim=DIM-1..7` | 7/7「课程不存在」，0 裸旧课 | PASS |
| 6 | `learn/?domain=decor&id=1..7` | 7/7 带标记（`role=note`） | PASS |
| 7 | `learn/?id=1..7` | 7/7 交易详情，0 标记 | PASS |
| 8 | `learn/?dim=DIM-1..7` | 7/7 交易详情，0 标记 | PASS |
| 9 | sitemap `/academy/core-courses/` | 12 张交易卡，旧卡 0 | PASS |
| 10 | sitemap `/academy/core-courses/learn/` | 重定向 `?id=1` 交易详情，0 标记 | PASS |
| 11 | `knowledge/atlas` 8 条 CTA（6 个唯一落点） | 全部落交易详情，0 标记 | PASS |

附加入口（不计数）：`workspace`「学一学」`learn/?dim=DIM-1` 交易详情 0 标记；`academy/ext-courses` 的「核心课」落交易 12 卡 0 旧卡；`/search/?q=户型诊断` 0 条 core-courses 链接。

### 5.4 旧题三处存储

小写 `decor` 与大写 `DECOR` 的 `?dim=DIM-1` 均实测（各 5 题、交卷可看分）：

| 存储键 | 实测 |
|---|---|
| `fs_exam_results` | `null` |
| `fs_exam_history` | `null` |
| `fs_person_v2` | `null` |
| `fs_academy_ledger_v1` | 仅有页面加载空壳，`exams = {}`（非考试写入） |

结果页文案：`📌 旧维度题 · 本次不计分，未写入成绩、台账与能力画像`；分数仍正常显示 `5 / 5`。

证据：`verify/08-acceptance.json`、`verify/09-exam-storage.json`。

## 6. 回归

| 套件（Node 20.19.5） | 结果 |
|---|---|
| `node --check js/person.js` | 通过 |
| `node --check scripts/test_academy_ledger.mjs` | 通过 |
| `tests/ls11-103-legacy-decor.test.js` | 17/17 |
| `tests/arch-validation.test.js` | 72/72 |
| `scripts/test_academy_ledger.mjs` | 12/12 |
| `python3 scripts/check_data_contract.py` | 通过（manifest total=6427 / domains=37 / shards=6427 / entries=6427） |

证据：`verify/07-tests-node20.log`、`verify/10-data-contract.log`。

## 7. 非阻断记录

1. **本地静态服务 MIME**：仓库自带 `scripts/serve_static.js` 的 MIME 表没有 `.mjs`，浏览器会把 `type="module"` 脚本按 `application/octet-stream` 拒绝，导致列表页 JS 不执行、考核深链不启动（表现为 0 标记 / 旧题卷打不开）。本次验收使用补了 `.mjs` 的临时静态服务（仅测试台，未写入仓库、未进补丁）。建议另开小单修 `serve_static.js`，避免后续复验误判。
2. 直点「岗位综合卷」按钮时，答题期间不显示 `#em-legacy-note`，仅结果页提示（既有非阻断项）。
3. `/home-design/`「补充通用维度课」落「课程不存在」（既有）。
4. `knowledge/atlas` CTA 文案与落点不一致（既有口径问题，本次入口判定只按“是否裸旧卡”）。
5. 原 103 `REPORT.md` / 旧 `PR-BODY.md` 写 `tests/ls11-103` **18/18**，补丁内测试文件实际为 **17 项**；本次按实测 17/17 记录，建议推送时把 PR 正文统一为 17。
6. 本补丁未改 `data/`、`domains/`、`migrations/`、`_worker.js`；未新增页面数字。

## 8. 交付路径

共享盘：`/trae/shared/agv2_6b2f11dec496d745d2025214df11a242eb5ed882/20261219_ls11-103-clean-base/`

工作区副本：`/workspace/fengsheng-tasks-8tdbuhym/deliverables/ls11-103-clean-base-20261219/`

## 9. 证据文件

- `LS11-103_legacy_decor.clean.patch` — 干净补丁
- `verify/01-apply-check-main.log` — 最新 main apply check
- `verify/02-apply-check-102.log` / `verify/02b-apply-test-102.log` — 102 head check + 实打 + 测试
- `verify/03-apply-103-then-107.log` / `verify/04-apply-107-then-103.log` — 普通 apply 双向
- `verify/05-apply-3way-103-then-107.log` / `verify/05b-apply-3way-107-then-103.log` — 三方双向
- `verify/06-merge-ort.log` — git merge 自动合并
- `verify/05c-conflict-hunks.txt` — 冲突 hunk 摘要
- `verify/07-tests-node20.log` / `verify/07b-tests-merged-103-107.log` — 回归
- `verify/08-acceptance.json` / `verify/09-exam-storage.json` — 三条验收原始结果
- `verify/10-data-contract.log` — 数据契约
- `verify/11-numstat.txt` / `verify/12-sha256.txt` — 规模与哈希
