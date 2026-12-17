PENDING_REVIEW

# LS11-107 岗位区首屏性能 + LS11-108 考试刷新草稿

## 摘要

- base 1（交付基线）：`208c064d607834e1c7f047eee41116692c829c07`（当前 main）
- base 2（102 先合后的兼容基线）：`ba03bc7c08bfe13f4f1eddf9a152b294090a8ca2`（LS11-102 v3）
- 两提交，未 squash：
  - `91e099ae48d0c9fe26c0772114314d58ac668968` perf(academy): LS11-107 岗位区首屏拆包/延迟/骨架
  - `202bdaddb019f3f44cd2c8161d7e65bd9b53558b` feat(academy): LS11-108 考试刷新草稿恢复
- 改动：仅 `academy/exam/index.html`（+276 / −37）；不动 `data/`、`migrations/`、`_worker.js`；不动 102 的借用过滤逻辑。

## 验收基线一：`208c064`

- arch `node tests/arch-validation.test.js`：**72/72**
- `node --test tests/`（Node v20.19.4）：**41 pass / 0 fail**
- 内联脚本 `node --check`：**5/5 OK**
- 107 性能（4G 节流，3 次中位数）：
  - 岗位区就绪中位 **521.7ms（−19.1%）**，≤2000ms
  - 首次有意义帧中位 **459ms**，单样本可能略超 500ms
- 108 功能验收：**17/17 PASS**（草稿写入、刷新提示、恢复原位、保留答案、提交清除、放弃清除、无 JS 错误）
- 追加岗位综合卷（20 题）验证：恢复 1/20、选项保留、提交清除，均通过。

## 验收基线二：`ba03bc7`（102 合并后）

- arch：**72/72**
- `node --test tests/`：**41 pass / 0 fail**
- 内联脚本 `node --check`：**5/5 OK**
- 107 性能（同一方法）：
  - 岗位区就绪中位 **521.7ms（−19.1%）**，≤2000ms
  - 首次有意义帧中位 **459ms**，单样本可能略超 500ms
- 108 功能验收：**17/17 PASS**
- 同一 patch 应用：`git apply --check` exit 0；`git apply` exit 0（276 insertions / 37 deletions）
- 102 借用过滤代码（`isBorrowedExamDomain / filterBorrowedGenericQuestions / BorrowedContent`）原样保留。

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

## 证据

- `REPORT.md`：完整方法与 12 组原始数据。
- `evidence/perf/`：`measure.mjs`、`metrics-*.json`、`summary.json`。
- `evidence/functional/`：两基线 17 项功能结果 JSON。
- `evidence/logs/`：测试、node --check、apply-check、clean-clone。
- `evidence/screenshots/`：107 骨架/就绪/首帧；108 恢复提示/恢复/提交清除/放弃。

## 风险与说明

- 本地测量服务未开 gzip，比线上 Cloudflare 更严格；线上 FCP 预计更好。
- 草稿目前仅本机 localStorage（已留 LS11-304 TODO），换设备/清缓存不可恢复。
- 107 只调整加载时序，不改题目、计分、借用过滤与画像回写口径。
- 非阻断已知项：`#role-paper-btn` 实测 `disabled=false`，未选岗位时目前只靠 `alert` 兜底；补 `disabled` 属性另开后续单，不并入本 PR。
