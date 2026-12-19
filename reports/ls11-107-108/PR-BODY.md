PENDING_REVIEW

# LS11-107 岗位区首屏性能 + LS11-108 考试刷新草稿

## 摘要

- base：`cb7ae8ceddfbfe8c9d3ecc80871eaec3d8ba13ac`（main #514）
- 两提交，未 squash：
  - `16175800d0a3f3c10f50cc97cdab44414d5a0a1b` perf(academy): LS11-107 岗位区首屏拆包/延迟/骨架
  - `e18849b1274e2e9283353cc50be65cbbb3e5d99a` feat(academy): LS11-108 考试刷新草稿恢复
- 改动：`academy/exam/index.html` + `scripts/test_learning_loop_closure.mjs`（仅白名单 3 个函数），+278 / −38；不动 `data/`、`migrations/`、`_worker.js`；不动借用过滤逻辑。

## 产物指纹

| 文件 | 字节 | sha256 |
|---|---:|---|
| `LS11-107-108.patch` | 23,182 | `6ea94cbf18b0a3b49868e5ee725afcf95279544b95edb2f8b184ad6384c5122f` |
| `LS11-107-108.bundle` | 9,107 | `44b50633810ef1e5cf98bb275f8294885cf6b331b4c14051bf577e16ee8f1fca` |

bundle 前置 `cb7ae8c`，内含 `1617580` → `e18849b` 两提交。

## 验收：干净 `cb7ae8c`

- `git apply --check` / `git apply`：**exit 0 / exit 0**（278 insertions / 38 deletions）
- `node --test scripts/test_learning_loop_closure.mjs`（Node v20.19.4）：**12/12**
- `node tests/arch-validation.test.js`：**72/72**
- `node --test tests/`：**56/56**
- 内联脚本 `node --check`：**5/5**；测试文件 `node --check`：通过
- 107 性能（4G 节流，3 次中位数）：
  - 岗位区就绪中位 **521.7ms（−19.1%）**，≤2000ms
  - 首次有意义帧中位 **459ms**，单样本可能略超 500ms
- 108 功能验收：**17/17 PASS**（草稿写入、刷新提示、恢复原位、保留答案、提交清除、放弃清除、无 JS 错误）
- 追加岗位综合卷（20 题）验证：恢复 1/20、选项保留、提交清除，均通过。

## 验收：103→107 叠加

- 103 patch `git apply --check` / `git apply`：**0 / 0**
- 103 入索引后 `git apply --3way` 本 patch：**0**，无冲突标记
- `startExam()` 按语义取并集：103 的 `legacyNote.hidden` 与 108 的 `saveExamDraft()` 同时保留
- `node --test scripts/test_learning_loop_closure.mjs`：**12/12**
- `node tests/arch-validation.test.js`：**72/72**
- 103 套件：**17/17**
- `node --test tests/`：**57/57**

## 白名单修复

`extractFunctions` 名单补 3 个函数，未放宽断言：

```diff
-    'renderQuestion', 'submitExam', 'buildExamResultLinks'
+    'renderQuestion', 'submitExam', 'buildExamResultLinks',
+    'saveExamDraft', 'clearExamDraft', 'hideExamDraftPrompt'
```

修复前第 3 例 `saveExamDraft is not defined`（rc 1）；修复后 12/12。补 `clearExamDraft` / `hideExamDraftPrompt` 是因为 `submitExam()` 会继续调用 `clearExamDraft()`，后者内部调用 `hideExamDraftPrompt()`。

## 改动说明

### LS11-107

1. `<head>` 低优先级提前发起 `/data/v3/dimensions_multi.json`，`loadExamPositions` 复用同一 Promise。
2. 岗位区 3 个 chip 骨架 + 卡片区 6 个卡片骨架写入静态 HTML，接口返回后替换；`aria-busy` 同步。
3. 岗位权重 24h localStorage 缓存，先渲染缓存、网络回填。
4. 题库增强（`quiz.json` 167KB + 合并）从首屏关键路径拆出，首帧后双 rAF + `requestIdleCallback` 延后。
5. `domain-config / academy-ledger / person` 移出 `<head>` 到正文末尾（原顺序），避免阻塞首屏解析。
6. DECOR 本地题库仍同步渲染，避免交易卡片闪成家装。

### LS11-108

1. 选择答案/翻页/开卷写 `fs_exam_draft_v1`：答案、当前位置、时间戳、试卷快照。
2. 同域重新进入提示「恢复上次作答？」（时间 + 第 x/y 题），可恢复或放弃。
3. 提交成功、成绩落盘后清除草稿；放弃草稿显式清除；TTL 24h。
4. 深链自动开卷在存在草稿时让位于恢复提示。
5. `// TODO(LS11-304)`：待接服务端草稿同步/跨设备恢复。
6. 测试白名单补 3 个草稿函数，保证单包与叠加树均可跑完整 12 例。

## 证据

- `REPORT.md`：完整方法与 12 组原始性能数据。
- `evidence/perf/`：`measure.mjs`、`metrics-*.json`、`summary.json`。
- `evidence/functional/`：17 项功能结果 JSON。
- `evidence/logs/`：测试、node --check、apply-check、clean-clone。
- `evidence/screenshots/`：107 骨架/就绪/首帧；108 恢复提示/恢复/提交清除/放弃。

## 风险与说明

- 本地测量服务未开 gzip，比线上 Cloudflare 更严格；线上 FCP 预计更好。
- 草稿目前仅本机 localStorage（已留 LS11-304 TODO），换设备/清缓存不可恢复。
- 107 只调整加载时序，不改题目、计分、借用过滤与画像回写口径。
- 非阻断已知项：`#role-paper-btn` 实测 `disabled=false`，未选岗位时目前只靠 `alert` 兜底；补 `disabled` 属性另开后续单，不并入本 PR。
