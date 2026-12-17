PENDING_REVIEW

# LS11-105 交互四项 · 交付报告（v2）

## 0. 交付位置

`/trae/shared/agv2_6b2f11dec496d745d2025214df11a242eb5ed882/w1-105/`

| 文件 | 说明 |
|---|---|
| `LS11-105_interaction_fixes_v2.patch` | v2 补丁（base = `208c064` 当前 main） |
| `REPORT.md` | 本报告 |
| `PR-BODY.md` | PR 描述（含 `208c064` / `ba03bc7` 双验证基线） |
| `LS11-105_verify.log` | 全量验证输出（含真实鼠标空白点击用例） |

v1 补丁（`LS11-105_interaction_fixes.patch`，base `ba03bc7`）已删除，避免按错误基线落地；v2 完全取代它。

## 1. 结论

v1 复验只差「空白点击关闭」：`.modal-overlay` 已 `pointer-events:none` 且高度=卡片，页面没有可点的空白层，原实现监听 `#achievementModal` 的 `e.target===this` 永远不成立，该路径实际不可触发。

v2 改为 **document 级 click 判定**：弹窗显示中，且 `e.target` 不在 `.achievement-modal` 内 → 关闭；并用「打开弹窗的这一次点击不误关」的跳过标记保护。保留 ×、Esc、6s 自动关闭。已用 **真实鼠标事件**（CDP `Input.dispatchMouseEvent`，不是对 `#achievementModal` 派发合成事件）在 360px / 1280px 实测空白点击即关闭，同时验证「点卡片内部不关闭」「打开它的点击不误关」。

## 2. 基线与补丁

| 项 | 值 |
|---|---|
| 补丁 base | `208c064d607834e1c7f047eee41116692c829c07`（当前 main，Merge PR #482） |
| 兼容验证 base | `ba03bc7c08bfe13f4f1eddf9a152b294090a8ca2`（LS11-102 v3 head，105 将排在 102 之后合） |
| 工作分支 | `fix/LS11-105-v2`（从 `208c064` 开出，非 detached） |
| 补丁 | `LS11-105_interaction_fixes_v2.patch`，18,636 B，sha256 `10a4a1fc1c962cddb0696c8a32f4f12b7e812917fe4f6e524ca14381305173ce`，316 行 |
| 变更规模 | 5 文件，+123 / −29 |
| `git apply --check` @ `208c064` | **exit 0** |
| `git apply --check` @ `ba03bc7` | **exit 0** |

### 2.1 base 漂移说明

`208c064` 与 `ba03bc7` 之间，本单 5 个文件里只有 `care-test/index.html` 前镜像不同：

- `208c064`（main）= blob `d4409d2`
- `ba03bc7`（102 head）= blob `4bc2aba`（含 LS11-102 借用内容块：`BorrowedContent.isBorrowedDomain` 等 12 行）

105 的两处 care-test hunk 都避开了 102 的改动区（首屏按钮行、`scrollToTest` 函数），所以：

- 在 `208c064` 上落地 → 得 `care-test` sha256 `fd0b9e47…`（main 内容 + 105 修复，**无 102 借用块**）；
- 在 `ba03bc7` 上落地 → 得 `care-test` sha256 `2a252d3b…`（102 内容 + 105 修复，**借用块保留**），与 v1 在 102 分支上的产物逐字节一致；
- 两个结果 sha 不同，属 base 漂移，不是补丁丢内容。

### 2.2 文件清单（两套基线的落地产物）

| 文件 | @208c064 字节 / sha256 | @ba03bc7 落地 sha256 |
|---|---:|---|
| `s1-report/index.html` | 131,424 / `d161938c5dff1f938ce6c18aa9216f6d8fc5ed5c412984f7c2f49883fe43b035` | 同左（前镜像相同） |
| `home-design/index.html` | 142,540 / `f90200c0958c8b6a1188b50597ded20011335c0f5e702d8b38dcf72ec7007399` | 同左 |
| `search/index.html` | 53,157 / `be7fdc0ca585ebb9d677539debc9d8266dc7c1849e2011de5b94cee98076aa25` | 同左 |
| `care-test/index.html` | 150,900 / `fd0b9e47cb77e3957d401f579487f20e274c700af398577c279bfa2ad52b16fb` | `2a252d3b647521f630f7cafa4e6ed3e98a5b38cdd7c4f26294754b4df15746b3` |
| `gate/index.html` | 8,976 / `14ec657e57620a7a19595aa3219305dd627da5f36bc4e43a9ff6e2b806578f18` | 同左 |

## 3. v2 相对 v1 的改动（仅 1 处）

`s1-report/index.html`：删除监听 `#achievementModal` 的 `e.target===this` 分支，改为 document 级判定。

```js
document.addEventListener('click',function(e){
  if(!document.getElementById('achievementModal').classList.contains('show'))return;
  if(window._achSkipDocClick){window._achSkipDocClick=false;return;}
  if(e.target && e.target.closest && e.target.closest('.achievement-modal'))return;
  closeAchievement();
});
```

`unlockAchievement()` 内新增：

```js
window._achSkipDocClick=true;
setTimeout(function(){window._achSkipDocClick=false;},0);
```

- 打开弹窗的那次点击：标记在同一次事件派发内为 true，document 监听器消费后立刻复位 → 不会自关；
- 非点击路径打开（如异步）：`setTimeout 0` 已复位，后续第一次真实点击正常关闭；
- 卡片内点击：`closest('.achievement-modal')` 命中 → 不关闭；
- × 按钮、Esc、6s 自动收起逻辑未动。

## 4. 验收

| 项 | 结果 |
|---|---|
| 空白点击（真实鼠标）360px | 点击 (180,700) 命中 `start-page` → 弹窗 `show=false` |
| 空白点击（真实鼠标）1280px | 点击 (640,700) 命中 `start-page` → 弹窗 `show=false` |
| 打开弹窗的点击不误关 | 360/1280 均 `show=true`、卡宽 344/348 |
| 点卡片内部不关闭 | 360/1280 均 `show=true` |
| 交互主用例（报告页/横滑/搜索/测评/门禁，360 + 1280） | 13/13 通过（含 Esc、横滑提示、搜索点击/Enter/Space、测评 CTA、门禁空提交） |
| 「下一步」按钮不被遮挡 | 360/1280 `btnClickable=true`、`cardCoversBtn=false`、`comboCoversBtn=false` |
| `node --check`（19 段内联 JS） | 19/19 |
| `tests/`（arch / seo / tracker / fabe / quiz-shard） | 72/72 · 29 · 5 · 3 · 3 全绿 |
| `check_data_contract.py` | 通过（6427 / 37 域） |
| 控制台错误（5 页 × 2 视口） | 0 |

浏览器用例全部基于 v2 工作树（main `208c064` + 补丁）跑，`care-test` 的 CTA 用例在 102 版本下同样成立（该函数与借用内容块互不相关）。

## 5. 约束

1. 仅改 5 个静态页；未触碰 `data/`、`migrations/`、`_worker.js`。
2. 未改 C 组 `e431975` 的「单栏 + 横滑」布局，只新增一行提示。
3. 未改任何既有链接语义。
4. 本地沙箱为 Node v22.23.4（CI 固定 20），语法与测试在 v22 全绿；如需 CI 同版本请在 Node 20 环境复跑 `node tests/arch-validation.test.js`。
5. 未部署、未推送。
