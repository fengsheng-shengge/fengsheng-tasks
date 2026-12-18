# PENDING_REVIEW · 修 /academy/ 首屏「领域岗位组合数」写死

- 仓库：`fengsheng-tasks`
- 基线：`1da11be`（fix: 上线走查：话术风险边界、搜索错配与移动导航修复 #487）
- 状态：**PENDING_REVIEW**（未提交、未推送、未部署；工作区已应用改动）
- 交付：补丁 `0001-fix-academy-hero-position-combos.patch`（2 文件，+29/-14）

## 一、事实核对（只读 data/）

| 项 | 实测 |
| --- | --- |
| `data/v3/dimensions_multi.json` domain 数 | 5（TRANSACTION / ASSET / DECOR / AFTER / SPECIAL） |
| 各 domain `positions` 条数 | 3 / 2 / 5 / 2 / 3 |
| 合计 | **15**（原页面写死 13，错 2） |
| `updated_at` | 2026-12-16 |

## 二、改动清单

### 1. `academy/index.html:449`（首屏 hero-trust）

```html
- 5 个服务领域 · 13 个领域岗位组合 · 硬 <span data-fs-count="hard_dims">—</span> 维 …
+ 5 个服务领域 · <span id="heroPositionCombos">15</span> 个领域岗位组合 · 硬 <span data-fs-count="hard_dims">—</span> 维 …
```

### 2. `academy/index.html:1255-1279`（新增独立 IIFE，置于页尾 data-fs-count 脚本之后）

- 复用页面既有 `window.FSJson`（json-single-flight，注释本就登记了 `dimensions_multi.json`），无 FSJson 时退回 `fetch`；
- 统计 `Object.keys(domains)` 下每个 `positions` 数组长度求和，`total > 0` 时写回 `#heroPositionCombos`；
- 兜底值 **15 只出现在标记里**（HTML 文本节点），读取失败/结构异常/为空时脚本不覆盖 → 页面仍显示 15，不另写第二个常量；
- 未新增全局函数、未改 `truth-loader`、未新增接口。

### 3. `tests/fixtures/arch-contract-baseline.json`（契约基线同步）

- 删除 `academy/index.html` 的 `13 个` 白名单条目（数字已消除，改为运行时绑定）；
- `5 个服务领域` 条目 snippet 更新为 `5 个服务领域 · 15 个领`、line 449，reason 注明「组合数已改运行时读取」。
- 说明：`15` 落在 `id="heroPositionCombos"` 且本页脚本写该 id 的 `textContent`，架构扫描器判定为运行时绑定，无需白名单。

## 三、全站同类写死扫描（要求 2）

扫描口径：`grep -rnE "[0-9]+ 个(领域)?岗位组合|[0-9]+ 个岗位|[0-9]+ 个服务领域|[0-9]+ 个领域"`，覆盖全站产品 HTML/JS，排除 `node_modules`、`风声管理/`（内部文档）、`prototype*`、`docs/`、`reports/`、`fs-mini-program`。

| 命中 | 判定 | 处理 |
| --- | --- | --- |
| `academy/index.html:449` `5 个服务领域 · 13 个领域岗位组合` | **确有错误**（权威表 15） | 已修（组合数动态化） |
| `index.html:578` `另有 2 个领域规划中（资产运营 · 后市场服务）` | 非岗位组合数；domain 规划口径，与权威表 phase（ASSET/AFTER = P2 规划）不冲突，且已在契约基线登记 | **不改**（属产品发布口径，改动需产品确认） |
| `scripts/test_academy_role_paths.mjs:58` 测试名「5 个领域共 15 个领域岗位组合」 | 测试断言本身就是按权威表校验 15，非页面文案 | **不改** |
| `knowledge/atlas/index.html:1741` `9岗位×5维度=45能力点` | 旧能力点口径的 DDJ-003 词条释义（岗位×维度），非「服务领域×岗位组合」；改它要动词条释义语义 | **不改**，转产品另行裁决 |
| `academy/index.html` 其余 `data-fs-count` 数字（hard_dims/soft_dims/core_courses/core_chapters/ext_courses） | 已有运行时机制 | 沿用，未动 |

结论：产品页面中「13 个领域岗位组合」仅 1 处，已修；`5 个服务领域`（= 权威表 5 个 domain）正确，保留静态并留在基线。

## 四、验收记录

### A. 首屏显示

本地起静态服务（`/tmp/serve.mjs`，静态文件 + `POST /api/event` 返回 204）+ 真实 Chrome headless（`/opt/google/chrome/chrome`，CDP 驱动，`Node v22`）。

| 视口 | hero-trust 实测文本 | 组合数节点 | 横向溢出 |
| --- | --- | --- | --- |
| 1440×900 | `5 个服务领域 · 15 个领域岗位组合 · 硬 7 维 + 软 5 维 · 240 道考试题库` | `15` | 无（docScrollWidth 1425 ≤ 1440） |
| 360×740 | 同上 | `15` | 无（scrollWidth 360 = innerWidth 360） |
| 320×700 | 同上 | `15` | 无（页面整体不溢出；仅导航 `#ds-special` 页签右边界 355 超出 320，为改动前既有现象，不在本次范围） |

原始数据：`browser-verify-normal.json`。

### B. 控制台

- 1440 / 360 / 320 三档：`consoleErrors = []`、`consoleWarnings = []`、`failedRequests = []` → **0 报错、0 警告**。
- 说明：若用 `python3 -m http.server` 起服务，会看到 3 条 `POST /api/event 501`，来自 `tracker.js` 埋点被静态服务拒绝，属验证环境噪声，与页面脚本无关；换 204 测试服务后为 0。

### C. 兜底路径（读不到 JSON）

用同一测试服务对 `/data/v3/dimensions_multi.json` 返回 404 复测：首屏仍显示 `15`，360px 仍无溢出；仅浏览器网络日志出现 2 条 404 资源记录（资源确实缺失时的原生表现），无 JS 异常。原始数据：`browser-verify-fallback.json`。

### D. 自动化校验（`tests.log` 全文）

| 命令 | 结果 |
| --- | --- |
| `node tests/arch-validation.test.js` | 72/72 通过（含「硬编码计数：未绑定且未登记必须为零」） |
| `npm test`（truth-loader + 内联回归） | 122/122 通过 |
| `node scripts/inline_truth_loader.js --check` | 13 最新 / 0 漂移 / 0 缺失 |
| `node scripts/test_academy_role_paths.mjs` | 17/17 通过（含「5 个领域共 15 个领域岗位组合」） |
| `python3 scripts/check_data_contract.py` | ✅ 通过（entries 6427 / domains 37 / shards 6427） |

### E. apply check

在 `1da11be` 的干净导出树上验证（`apply-check.log`）：

```
正在检查补丁 academy/index.html...
正在检查补丁 tests/fixtures/arch-contract-baseline.json...
git apply --check exit=0
应用后与工作区逐文件比对：academy/index.html 一致 / tests/fixtures/arch-contract-baseline.json 一致
```

补丁应用后的独立树上重跑 `node tests/arch-validation.test.js`（72/72）与 `check_data_contract.py`（通过）亦为绿。

## 五、边界与未做

- **未改 `data/`**（`dimensions_multi.json`、`truth.json`、`academy-counts.json` 均只读）；**未动 `_worker.js`**；未新增路由（无 `KNOWN_ROUTES` 变更）。
- 未提交、未推送、未部署；按双闸门流程等待 review。
- 已知残留（本次不修，属产品口径）：`5 个服务领域` 仍为静态数字（已登记契约基线）；`index.html` 的「三个领域已经跑通 + 2 个规划中」为发布口径叙述。

## 六、文件与校验值

| 文件 | sha256 |
| --- | --- |
| `0001-fix-academy-hero-position-combos.patch` | `699979a7767b93a0e4c40310f199202527edbcca22b77630ee70f43c61b5dcbe` |
| 应用后 `academy/index.html` | `208c57b432bca9ddca624c7aa5c7136c79f90d3dc1ba777d72b261b27c5e2f22` |
| 应用后 `tests/fixtures/arch-contract-baseline.json` | `b909ba6a9b570b155ec2aa9f4ed8320e9f725a251e929096383b2f0148f0a065` |
| `apply-check.log` | `969652e8cbc0b3ddfb94d80e472d0f3e01f9c3749e908d73c5d0520ca45e6757` |
| `tests.log` | `3fdca864426ec083562f93a2b700f34fca9ddf87add48805c1b7a914696bffff` |
| `browser-verify-normal.json` | `d3b3602a21c26ec5967b1493980ff58d1e3cc547d6d53eba41f1928a0d60a628` |
| `browser-verify-fallback.json` | `49fd0accb7dc8d26031f511d9b417855321739d4db11bc40d4c06307178c5a0d` |

## 七、复现步骤

```bash
# 1) 打补丁（在 1da11be 干净树）
git apply --check 0001-fix-academy-hero-position-combos.patch && git apply 0001-fix-academy-hero-position-combos.patch

# 2) 自动化
node tests/arch-validation.test.js
npm test
node scripts/test_academy_role_paths.mjs
python3 scripts/check_data_contract.py

# 3) 首屏目视
python3 -m http.server 8899    # 或带 204 埋点的测试服务
# 打开 http://127.0.0.1:8899/academy/ ，首屏应显示「5 个服务领域 · 15 个领域岗位组合」
```
