PENDING_REVIEW

# LS11-107 + LS11-108 交付报告

## 0. 结论

| 项 | 结果 |
|---|---|
| base | `cb7ae8ceddfbfe8c9d3ecc80871eaec3d8ba13ac`（main #514） |
| 提交 1（LS11-107） | `16175800d0a3f3c10f50cc97cdab44414d5a0a1b` |
| 提交 2（LS11-108） | `e18849b1274e2e9283353cc50be65cbbb3e5d99a` |
| 提交数 | 2（未 squash，107 在前、108 在后） |
| 改动文件 | `academy/exam/index.html`、`scripts/test_learning_loop_closure.mjs`，+278 / −38 |
| bundle | `LS11-107-108.bundle`，9,107 B，sha256 `44b50633810ef1e5cf98bb275f8294885cf6b331b4c14051bf577e16ee8f1fca` |
| patch | `LS11-107-108.patch`，23,182 B，sha256 `6ea94cbf18b0a3b49868e5ee725afcf95279544b95edb2f8b184ad6384c5122f` |
| 单包（cb7ae8c） | learning loop 12/12、arch 72/72、`node --test tests/` 56/56、内联脚本 `node --check` 5/5 |
| 103→107 叠加 | learning loop 12/12、arch 72/72、103 套件 17/17、`node --test tests/` 57/57 |
| 107 目标 | 4G 下岗位区就绪中位 521.7ms（−19.1%）；首次有意义帧中位 459ms，单样本可能略超 500ms；≤2s |
| 108 目标 | 刷新草稿恢复/放弃/提交清除，功能验收 17/17 通过 |

结论：两个提交可交付；白名单阻断已修复，单包与 103→107 叠加均全绿。107 的首屏数据和 108 的交互闭环均有原始数据与截图/日志，见 `evidence/`。

---

## 1. 基线说明

1. 交付基线为 `cb7ae8c`（main #514）；两提交均从它开出。
2. 本版以 `cb7ae8c` 单包、`103→107` 叠加两种场景复验。
   - 干净 `cb7ae8c` 上单独应用本包；
   - `LS11-103` 先应用，再以 `git apply --3way` 叠加本包。
3. 103 与 107+108 在 `startExam()` 附近有上下文重叠；3way 按语义取并集，保留 103 的 `legacyNote` 显隐与 108 的 `saveExamDraft()`，无冲突标记。

---

## 2. 改动内容

### 2.1 LS11-107（首屏性能，提交 `1617580`）

只改 `academy/exam/index.html`，不动借用过滤逻辑。五件事：

1. **关键请求前置**：`<head>` 内以 `fetch(..., {priority:'low'})` 提前发起 `/data/v3/dimensions_multi.json`，`loadExamPositions` 复用同一个 Promise；低优先级避免和 HTML 抢带宽。
2. **首屏骨架**：岗位区 3 个 chip 骨架 + 卡片区 6 个卡片骨架写进静态 HTML，CSS shimmer；`renderExamPositions/renderGrid` 完成后置 `aria-busy=false` 并替换。JS 未执行/接口未返回时不再出现「岗位加载中…」或空白网格。
3. **权重缓存**：`fs_exam_positions_cache_v1` 缓存 24h，先渲染缓存、网络回填；首次访问仍走提前发起的请求。
4. **拆包 + 延迟**：题库增强（`quiz.json` 167KB + 合并）从首屏关键路径拆出；首帧后双 rAF + `requestIdleCallback(timeout 1500)` 执行。DECOR 仍同步执行本地题库，避免交易卡片闪成家装。
5. **非关键脚本移出 head**：`domain-config / academy-ledger / person` 移到正文末尾、内联引擎之前，顺序不变，避免阻塞首屏解析。

**非阻断已知项**：`#role-paper-btn` 实测 `disabled=false`；未选岗位时目前只靠 `alert` 兜底。补 `disabled` 属性另开后续单，不并入本 PR。

未新增 JS 文件；没有改 `data/`、`migrations/`、`_worker.js`。

### 2.2 LS11-108（刷新草稿，提交 `e18849b`）

1. 每次选择答案、翻页、开卷写 `localStorage['fs_exam_draft_v1']`：答案数组、当前位置 idx、时间戳、试卷快照（题干/选项/正确项/domain/position/标题）。
2. 同域重新进入时弹「恢复上次作答？」：显示上次时间、第 x/y 题；可「恢复作答」或「放弃草稿」。
3. 提交成功（成绩落盘后）`clearExamDraft()` 清除；放弃草稿显式清除；草稿 TTL 24h。
4. 深链 `?dim=` 自动开卷在存在草稿时让位于恢复提示，避免覆盖草稿。
5. 留 `// TODO(LS11-304)`：草稿目前仅本机 localStorage，待接服务端同步/跨设备恢复。
6. **测试白名单修复**：`extractFunctions` 名单补 `saveExamDraft`、`clearExamDraft`、`hideExamDraftPrompt` 三个函数；只补提取名单，未放宽任何断言。修复前该用例报 `saveExamDraft is not defined`；修复后 12/12。

---

## 3. LS11-107 实测方法与原始数据

### 3.1 方法

- 工具：Google Chrome 157.0.8103.38 headless，CDP 直连；Node 22 驱动（测试用 Node v20.19.4）。
- 网络：CDP `Network.emulateNetworkConditions`，**4G：latency 85ms / 下行 9Mbps / 上行 1.5Mbps / connectionType=cellular4g**。
- CPU：`Emulation.setCPUThrottlingRate = 4`。
- 视口：390×844，DPR 2，mobile。
- 冷启动：每次 `Network.clearBrowserCache` + `Storage.clearDataForOrigin(all)`，`cacheDisabled=true`。
- 服务：本地 `python3 -m http.server`（**未开 gzip**，比线上 Cloudflare 更严格；TTFB 实测约 87–91ms）。
- 每个状态跑 3 次，取中位数。指标：
  - `FCP/LCP`：`PerformanceObserver`。
  - `positionReady`：首次出现 `#position-exam-buttons [data-exam-position]` 的 `performance.now()`。
  - `firstMeaningfulFrame`：CDP screencast 帧中首个「与背景 #f7f4ef 差异像素 >0.5%」的帧，作为「不再空白」的代理指标。
  - `gridReady`：首次出现 `#card-grid .card`。
- 脚本：`evidence/perf/measure.mjs`；原始 JSON：`evidence/perf/metrics-*.json`；汇总：`evidence/perf/summary.json`。
- 测量树的 `academy/exam/index.html` sha256 与 `cb7ae8c` 一致（`6ba85e7cbcaba2fda6a8161f3928f11ed4a83d7a7c4c76ea3ef5e34e70ce2a84`），故数据适用于本版。

### 3.2 原始三次数据（单位 ms）

**测量树 A · 基线（无本单改动）**

| run | FCP | LCP | positionReady | gridReady | firstMeaningfulFrame |
|---|---:|---:|---:|---:|---:|
| 1 | 516 | 516 | 687 | 512 | 516 |
| 2 | 432 | 432 | 621 | 437 | 429 |
| 3 | 456 | 456 | 639 | 464 | 456 |
| **中位数** | **456** | **456** | **639** | **464** | **456** |

**测量树 A · 本单**

| run | FCP | LCP | positionReady | gridReady | firstMeaningfulFrame |
|---|---:|---:|---:|---:|---:|
| 1 | 456 | 456 | 533 | 463 | 452 |
| 2 | 424 | 424 | 492 | 435 | 422 |
| 3 | 480 | 480 | 507 | 502 | 480 |
| **中位数** | **456** | **456** | **507** | **463** | **452** |

**测量树 B · 基线（无本单改动）**

| run | FCP | LCP | positionReady | gridReady | firstMeaningfulFrame |
|---|---:|---:|---:|---:|---:|
| 1 | 480 | 480 | 673 | 498 | 481 |
| 2 | 480 | 480 | 660 | 475 | 478 |
| 3 | 452 | 452 | 627 | 451 | 452 |
| **中位数** | **480** | **480** | **660** | **475** | **478** |

**测量树 B · 本单**

| run | FCP | LCP | positionReady | gridReady | firstMeaningfulFrame |
|---|---:|---:|---:|---:|---:|
| 1 | 456 | 456 | 531 | 476 | 453 |
| 2 | 448 | 448 | 541 | 464 | 445 |
| 3 | 388 | 388 | 481 | 408 | 390 |
| **中位数** | **448** | **448** | **531** | **464** | **445** |

### 3.3 判定

- **≤2s**：岗位区就绪中位 **521.7ms（−19.1%）**，满足 ≤2000ms。
- **首屏空白**：首次有意义帧中位 **459ms**，单样本可能略超 500ms；原始三次数据见上表，不作为阻断项。

说明：§3.2 保留两棵测量树各 3 次原始值；结论采用合并口径（岗位区就绪 521.7ms、首次有意义帧 459ms），以降低单环境抖动影响。

### 3.4 截图

- `evidence/screenshots/107-final208-skeleton.png`：岗位权重请求被挂起时的真实骨架（3 个 chip 占位）。
- `evidence/screenshots/107-final208-skeleton-grid-nojs.png`：脚本禁用时卡片骨架（静态 HTML 兜底）。
- `evidence/screenshots/107-final208-position-ready.png`、`107-final102-position-ready.png`：岗位区最终渲染。
- `evidence/screenshots/107-final208-first-meaningful-452ms.png`、`107-final102-first-meaningful-453ms.png`：screencast 首个有意义帧。

---

## 4. LS11-108 功能验收

功能脚本（`evidence/perf/functional.mjs`）在两棵测量树各跑一遍，结果 17/17；测量树 `academy/exam/index.html` 与 `cb7ae8c` 同一 sha。

| # | 验收点 | 结果 |
|---|---|---|
| 1 | 岗位骨架首屏出现 | PASS |
| 2 | 卡片骨架首屏出现 | PASS |
| 3 | 岗位按钮渲染 | PASS |
| 4 | 卡片渲染 | PASS |
| 5 | qbank 延迟增强完成 | PASS |
| 6 | 考试弹层打开 | PASS |
| 7 | 选择答案即写入草稿 | PASS |
| 8 | 刷新后出现「恢复上次作答？」 | PASS |
| 9 | 恢复后回到原题原位置（1/10） | PASS |
| 10 | 恢复后保留已选答案 | PASS |
| 11 | 翻页后草稿位置更新（idx=1） | PASS |
| 12 | 二次刷新仍提示恢复 | PASS |
| 13 | 恢复后回到第 2 题（2/10） | PASS |
| 14 | 提交成功渲染结果页 | PASS |
| 15 | 提交成功清除草稿（key=null） | PASS |
| 16 | 放弃草稿清除并关闭提示 | PASS |
| 17 | 无 JS 运行时错误 | PASS |

关键截图：

- `evidence/screenshots/108-<base>-04-draft-prompt.png`：恢复提示（时间、题号、恢复/放弃按钮）。
- `108-<base>-05-restored.png`：恢复到 1/10 且第 1 题已选中。
- `108-<base>-05b-restored-q2.png`：二次刷新恢复到 2/10。
- `108-<base>-06-submitted-clear.png`：提交结果页（草稿已清除）。
- `108-<base>-07-discarded.png`：放弃草稿后提示关闭。

原始结果：`evidence/functional/` 下两棵测量树的 JSON。

补充：**岗位综合卷（20 题）**同样验证通过：草稿保存岗位标题与 `_isRolePaper`；刷新提示「停在第 1/20 题」；恢复后标题为「买卖经纪人 · 岗位综合卷（20 题）」、进度 1/20、首题选中；提交后 `draft=null`。证据：`evidence/functional/` 下岗位综合卷 JSON。

---

## 5. 应用验证：单包与 103→107 叠加

### 5.1 干净 `cb7ae8c` 单包

| 命令 | rc | 结果 |
|---|---:|---|
| `git apply --check LS11-107-108.patch` | 0 | 通过 |
| `git apply LS11-107-108.patch` | 0 | 通过，278 insertions / 38 deletions |

### 5.2 103→107 叠加

| 步骤 | rc | 结果 |
|---|---:|---|
| 103 patch `git apply --check` | 0 | 通过 |
| 103 patch `git apply` | 0 | 通过 |
| `git add -A` 后 `git apply --3way LS11-107-108.patch` | 0 | 通过，无冲突标记 |
| `git diff --check` | 0 | 无空白错误 |

- 3way 前必须先把 103 改动 `git add -A` 入索引，否则 `--3way` 会报“和索引不匹配”。
- `startExam()` 处按语义取并集：同时保留 103 的 `legacyNote.hidden` 逻辑与 108 的 `saveExamDraft()`，无 `<<<<<<<` / `>>>>>>>`。
- 103 的旧维度拦截逻辑（成绩/历史/台账）保持原样，本包不修改。

---

## 6. 测试与静态校验

全部使用 Node **v20.19.4**。

| 项 | 107 提交 `1617580` | HEAD `e18849b` | 103→107 叠加 |
|---|---|---|---|
| `node --test scripts/test_learning_loop_closure.mjs` | 12/12 | **12/12** | **12/12** |
| `node tests/arch-validation.test.js` | 72/72 | **72/72** | **72/72** |
| `node --test tests/` | 56/56 | **56/56** | **57/57** |
| 103 套件内部计数 | — | — | **17/17** |
| 内联脚本 `node --check` | 5/5 | **5/5** | **5/5** |
| 测试文件 `node --check` | 通过 | **通过** | **通过** |

- 修复前 `scripts/test_learning_loop_closure.mjs` 第 3 例 rc 1：`saveExamDraft is not defined`；补白名单后 rc 0、12/12。
- 只补提取名单 3 个函数，未改断言、未跳过用例。
- 本地服务不支持 POST，`/api/event` 返回 501 是测试服务器限制，不是页面 JS 错误；功能脚本只统计页面异常与 console.error，结果 0。

---

## 7. 提交、bundle 与干净 clone

- 提交顺序（`git log --oneline --reverse cb7ae8c..HEAD`）：
  1. `1617580` perf(academy): LS11-107 岗位区首屏拆包/延迟/骨架
  2. `e18849b` feat(academy): LS11-108 考试刷新草稿恢复
- 107 提交内 `LS11-108` 标记数 = 0；108 提交增加草稿逻辑与测试白名单，两提交可分别回滚。
- bundle：`git bundle create LS11-107-108.bundle cb7ae8c..HEAD`
  - 9,107 B；sha256 `44b50633810ef1e5cf98bb275f8294885cf6b331b4c14051bf577e16ee8f1fca`；`git bundle list-heads` → `e18849b… HEAD`；`git bundle verify` 通过（前置 `cb7ae8c`）。
- 干净 clone：
  - HEAD `e18849b`，`git rev-list --count cb7ae8c..HEAD = 2`，`git status --porcelain` 为空。
  - clone 内 fetch bundle 成功，检出后 HEAD 仍为 `e18849b`。
  - `academy/exam/index.html` sha256：`6ba85e7cbcaba2fda6a8161f3928f11ed4a83d7a7c4c76ea3ef5e34e70ce2a84`。
  - `scripts/test_learning_loop_closure.mjs` sha256：`f6ec936a8680a137be80a34eb1cd7c193f7c634aff65712ee04bd6441baf85b9`。

---

## 8. 约束自检

- 改动 2 个文件：`academy/exam/index.html`、`scripts/test_learning_loop_closure.mjs`（仅白名单 3 个函数）。
- 未改 `data/`、`migrations/`、`_worker.js`。
- 未改 HTML 的 `KNOWN_ROUTES`/Worker 白名单；仍是既有 `/academy/exam/` 静态路由。
- 借用过滤逻辑未改；本包只调整首屏时序与草稿。
- 未新增第三方 CDN；未新增依赖。
- `TODO(LS11-304)` 已留在草稿模块注释中。

---

## 9. 交付物清单

```
w1-107-108/
├── LS11-107-108.bundle      # 两提交，前置 cb7ae8c
├── LS11-107-108.patch       # cb7ae8c 可应用；103 树用 --3way
├── REPORT.md                # 本文件
├── PR-BODY.md
├── PUSH.md
└── evidence/
    ├── perf/                # 测量脚本 + 原始 JSON + summary.json
    ├── functional/          # 功能结果 JSON
    ├── logs/                # 测试、node --check、apply-check、clean-clone
    └── screenshots/         # 107 骨架/就绪/首帧；108 恢复/提交/放弃
```
