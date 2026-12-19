# BROKER P1-1 单包复验记录

- 日期：2026-12-19
- 交付物：`0001-fix-academy-journal-legacy.patch`（17,520 B）
- sha256：`3b0b032370700b7277697cf35ccee07a2c6507bea005d118b1a49c6eaac980ea`
- 包内 head：`c876879`，父提交：`cb7ae8c`
- 内容：5 files，+197 / −46
- 结论：**rc=0，测试与闸门全绿，与 round5 / 103 / 107 不撞；不重定基、不重出包**

## 1. 基线实测

```
git ls-remote origin main
a96d4fbd0bfd250fb85d568b45900a9cdb4f8a47  refs/heads/main
```

按最新规则以 `cb7ae8c`（包声明的父提交）为验证基线，`a96d4fb` 仅作旁证；两处 `git apply --check` 均 rc=0，5 个文件的 pre-image blob 与包内 `index` 行完全一致
（`eda441b` / `d8e9ae3` / `3e08b7e` / `45dfdaf` / `16a3485`）。

## 2. 逐步 apply rc

| 步骤 | 命令 | rc | 说明 |
| --- | --- | --- | --- |
| 0 | `git apply --check p1-1.patch`（base `cb7ae8c`） | 0 | 干净 |
| 1 | `git apply p1-1.patch` | 0 | 5 files，+197/−46 |
| 1' | 同上，base `a96d4fb` | 0 | 旁证：当前 main 亦可直落 |
| 2 | 交叉：`round5.patch` | 0 | 仅 `data/`、`entry/`、`scene/`、`scripts/*.py`、`tests/p1-round5.test.js` |
| 3 | 交叉：`ls11-103.patch` | 0 | 仅 `academy/core-courses*`、`academy/exam`、`js/person.js`、`scripts/test_academy_ledger.mjs`、`tests/ls11-103-legacy-decor.test.js` |
| 4 | 交叉：`ls11-107-108.patch` | **1** | `academy/exam/index.html:1675` 与 103 撞 |
| 4' | `git apply --3way ls11-107-108.patch` | 0 | 三方合并自动解，无冲突标记残留 |
| 5 | 交叉：`p1-1.patch` | 0 | 与上述三步均不重叠 |

冲突文件清单（仅 107 一步）：

```
academy/exam/index.html:1675
```

该冲突出现在 103 与 107 之间，与本包（P1-1）无关；本包四个文件的改动区间与两者均无交集。

### 107 的独立问题（提请 107 负责人处理，不计入本包）

在 `cb7ae8c` 上**单独**打 `ls11-107-108.patch`，`scripts/test_learning_loop_closure.mjs` 第 3 个用例即失败：

```
not ok 3 - 交卷关闭后立即刷新卡片，重考清理上一轮答案
error: 'saveExamDraft is not defined'  (ReferenceError)
```

原因：107 在 `startExam` 内新增 `saveExamDraft()` 调用，但该测试用 `extractFunctions(code, [...])` 白名单只 eval 指定函数，`saveExamDraft` 未进白名单。
仅 103、仅 P1-1 均 12/12 通过，叠加 103→107 后同样失败，可判定由 107 引入。修复方式：把 `saveExamDraft` 加入 `scripts/test_learning_loop_closure.mjs:74` 的名单。

## 3. 测试与闸门（base `cb7ae8c` + 仅本包）

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 基线（干净 `cb7ae8c`） | deploy.yml 同批 24 文件 | 203/203 pass |
| 打上本包 | 同上 24 文件 | **205/205 pass**（+2 为新用例） |
| P1-1 相关 7 个 | `test_practice_loop` / `test_profile_learning_records` / `test_learning_records` / `test_academy_profile_radar` / `test_academy_practice_settlement` / `test_learning_loop_closure` / `test_person_care_domain` | **60/60 pass** |
| 架构 | `node --test tests/arch-validation.test.js` | **通过 72 / 失败 0** |
| 埋点去重 | `node --test tests/tracker-dedup.test.js` | 5/5 pass |
| 数字一致 | `node scripts/gen_academy_counts.mjs --check` | ✅ 通用课 12 门 / 58 章，外部推荐课 0 门，硬 7 + 软 5 |
| truth 内联 | `node scripts/inline_truth_loader.js --check` | ✅ 13 最新 / 0 漂移 / 0 缺失 |
| 语法 | `node --check` 三个改动 js 文件 | rc=0 |

叠加全量（round5 + 103 + 107(--3way) + 本包）24 文件为 204/205，唯一失败即上面第 2 节的 107 用例，与本包无关。

## 4. 浏览器实练（真实 Chrome，非 jsdom）

种子：`fs_practice_journal_v1 = { domains: { TRANSACTION: { 'price-haggle': { attempts: 1 } } } }`，同时清空 `fs_practice_done` / `fs_practice_records`，即 journal-only 场景。

| 页面 | 干净 `cb7ae8c` | 打上本包 |
| --- | --- | --- |
| `/academy/profile/?domain=TRANSACTION` | 练习完成 **0** 次 / 覆盖 1 个不同场景 | 练习完成 **1** 次 / 覆盖 1 个不同场景 |
| `/academy/?domain=TRANSACTION`（我的学习记录栏） | 「本域已练」整行不渲染 | 本域已练 **1** 个场景 |

画像页与首屏改动互不重复计数：`practiceCount`（覆盖场景数）仍走完成口径为 1，`practiceAttemptCount`（练习次数）为 1，未出现「1 次被算成 2 次」。

## 5. 复现步骤

```bash
git worktree add -b scratch/p1-1 cb7ae8c
git apply 0001-fix-academy-journal-legacy.patch        # rc=0
npm ci --ignore-scripts
node --test $(sed -n '87p' .github/workflows/deploy.yml | sed 's/^ *node --test //')
node --test tests/arch-validation.test.js tests/tracker-dedup.test.js
node scripts/gen_academy_counts.mjs --check
node scripts/inline_truth_loader.js --check
```

## 6. 交付边界

- 只出一套：产品定版的单包，原样交付，未重定基、未改代码、未重打包。
- 未提交、未推送、未创建分支到远端。
- P1-2（13→15）与 P1-3（D1 额度）不在本包内。
