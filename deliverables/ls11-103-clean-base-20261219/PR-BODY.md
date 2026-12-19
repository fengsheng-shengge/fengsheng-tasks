PENDING_REVIEW

# fix(academy): LS11-103 家装旧维度课标记 + 旧题停止回写（干净基座版）

## 交付坐标

| 项 | 值 |
|---|---|
| 基座 | `main` `45604da72165a868a2bc4cb37bb13e5546163ef4` |
| 补丁 | `LS11-103_legacy_decor.clean.patch` · 46,836 B |
| sha256 | `9f8fdc85ea0ec58baf67926f36f075ab32e36b087db2d65f59e0b602eb67c112` |
| 规模 | 6 文件 / +624 −21 |
| 禁区 | 未改 `data/`、`domains/`、`migrations/`、`_worker.js` |

补丁由产品指定 `9f8fdc85…` 在最新 main 上重新生成，`cmp` 字节一致；只含源码与测试，无交接文档/旧补丁/截图。

## 变更文件

| 文件 | 变更 |
|---|---|
| `academy/core-courses/index.html` | DECOR 分支 7 张硬卡加 `card-legacy` + `.c-legacy-flag`；切域清理 |
| `academy/core-courses/learn/index.html` | DECOR `id=1..7` 详情 `legacy: true` + 标题旁标记 |
| `academy/exam/index.html` | DIM-1~7 标 `legacy`；拦截成绩/历史/台账；旧题提示与结果页文案纠偏 |
| `js/person.js` | `Person.submitExam` 按域+维度拦截画像/掌握分/快照/台账 |
| `scripts/test_academy_ledger.mjs` | 台账用例迁 TRANSACTION，加 DECOR 零写入断言 |
| `tests/ls11-103-legacy-decor.test.js` | 新增 17 项测试 |

## 验证结果

- **最新 main**：`git apply --check` **rc 0**；补丁 6 文件、46,836 B、sha256 与源补丁一致。
- **102 head `ba03bc7`**：`git apply --check` **rc 0**，实打 rc 0；`ls11-103` **17/17**、`arch-validation` **72/72**。
- **产品三条验收（Chrome 157 headless / 360×800）**：
  - 小写 `?domain=decor`：12 卡、7 旧卡、**7/7 标记**（可见 7/7、`role="note"`、360px 无横向溢出）。
  - 页内切域 TRANSACTION→DECOR：12 卡、7 旧卡、**7/7 标记**。
  - 11 项入口：规范 DECOR 7 张任务课旧卡 0；大写 DECOR 详情 7/7「课程不存在」；小写详情 7/7 带标记；无 domain 详情 7/7 交易课 0 标记；sitemap×2、atlas 8 条 CTA（6 唯一落点）、workspace、ext-courses、search 全部无裸旧卡。
  - 旧题 `DIM-1`（大小写 DECOR 均测）：可看分 `5/5`；`fs_exam_results` / `fs_exam_history` / `fs_person_v2` 全 `null`；台账 `exams={}`（仅空壳）。
- **回归（Node 20.19.5）**：`ls11-103` 17/17、`arch-validation` 72/72、`test_academy_ledger` 12/12、`node --check` 通过、数据契约通过。

## 与 107+108 的合并顺序

107+108 只改 `academy/exam/index.html`，与 103 有 2 处上下文重叠：

1. `startExam()`：103 `@@ -1673,18`（legacyNote 显隐）vs 107 `@@ -1675,6`（`saveExamDraft();`）。
2. 文件底部初始渲染：103 `@@ -2043,6`（结果页文案包装）vs 107 `@@ -2042,12`（`maybePromptExamDraft();` + `!readExamDraft()`）。

普通 `git apply` **两向均 rc 1**；`git apply --3way` 两向 rc 0，`git merge` 自动合并 0 冲突标记。

**建议：103 先合 → 107+108 rebase 到 103 之后（或 `git apply --3way`）→ 保留双方新增 → 重跑 103 三条验收 + 107 首屏 + 108 草稿。**

## 非阻断

- 仓库 `scripts/serve_static.js` 缺 `.mjs` MIME，本地无头复验会出现「列表 JS 不执行 / 考核深链不启动」；本次用临时补 MIME 的静态服务完成验收，未改仓库，建议另开小单。
- 岗位综合卷按钮答题期间无旧题提示（仅结果页）；`home-design`「补充通用维度课」落课程不存在；atlas CTA 文案与落点不一致。均为既有项。
- 原交付文档写 `tests/ls11-103` 18/18，补丁内测试文件实际 17 项；本 PR 按实测 **17/17** 记录。

## 检查清单

- [x] 最新 main 干净基座再生，无交接文档夹带
- [x] `git apply --check` 最新 main / `ba03bc7` 均 rc 0
- [x] 小写 decor 7/7、页内切域 7/7、11 项入口无裸卡
- [x] 旧题三处存储全 null，大小写 DECOR 均复测
- [x] Node 20 回归全绿；数据契约通过
- [x] 107+108 冲突点与合并顺序已给出
