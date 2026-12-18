# fix(academy): 首屏「领域岗位组合数」改为运行时读权威表（13 → 15）

基座：`1da11be`

## 改动点

1. `academy/index.html:449` 首屏 hero-trust：`13 个领域岗位组合` 写死改为 `<span id="heroPositionCombos">15</span>`。
2. `academy/index.html:1255-1279` 新增页尾 IIFE：复用页面既有 `window.FSJson`（单飞）读取 `data/v3/dimensions_multi.json`，累加每个 domain 的 `positions.length` 后回写该节点；读失败/结构异常/为空时保留标记里的 15，不另写第二个常量。
3. `tests/fixtures/arch-contract-baseline.json`：删除 `13 个` 白名单条目；`5 个服务领域` 条目 snippet 更新为 `5 个服务领域 · 15 个领` 并注明组合数已运行时化。

权威表现状：5 个 domain，positions 3+2+5+2+3 = **15**。

## 验证摘要

| 项 | 结果 |
| --- | --- |
| `/academy/` 首屏 | 1440 / 360 / 320 三档均显示「5 个服务领域 · 15 个领域岗位组合」 |
| 360px 溢出 | 无（scrollWidth 360 = innerWidth 360） |
| 控制台 | 0 error / 0 warning / 0 失败请求 |
| 兜底 | 阻断 `dimensions_multi.json`（404）时仍显示 15，无 JS 异常 |
| `node tests/arch-validation.test.js` | 72/72 |
| `npm test`（truth-loader 内联回归） | 122/122 |
| `node scripts/test_academy_role_paths.mjs` | 17/17 |
| `node scripts/inline_truth_loader.js --check` | 0 漂移 / 0 缺失 |
| `python3 scripts/check_data_contract.py` | ✅ 通过 |
| `git apply --check`（干净 1da11be） | exit=0，应用后与工作区逐文件一致 |

## 边界

- 未改 `data/`（dimensions_multi.json / truth.json / academy-counts.json 只读）、未动 `_worker.js`、无新增路由。
- 全站同类文案已扫：仅 `academy:449` 为真错误；`index.html:578`「2 个领域规划中」属发布口径、`atlas` 的「9岗位×5维度」属旧能力点词条，均未改。
- 残留（本次不修）：`5 个服务领域` 仍为静态数字，已登记契约基线。
