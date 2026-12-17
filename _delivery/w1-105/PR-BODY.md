PENDING_REVIEW

# fix(ux): LS11-105 交互四项 v2 — 空白点击关闭、报告页弹层、横滑提示、搜索整卡、测评 CTA、门禁空提交

## Summary

纯前端交互修复，5 个静态页，+123 / −29；不动 `data/`、`migrations/`、`_worker.js`，不改 C 组已交付的移动端单栏布局，不改既有链接语义。

v2 相对 v1 只有一处行为修正：**成就卡空白点击关闭**改为 document 级判定（原实现依赖 `#achievementModal` 自身空白区，但该层 `pointer-events:none` 且高度=卡片，空白分支永不触发）。

1. `s1-report`：成就/连击弹层非阻断化 + document 级空白点击关闭 + ×/Esc/6s，弹层不再遮挡「下一步」；
2. `home-design`：C 组横滑阶段表补「左右滑动查看完整阶段」，可横滑才显示、读屏可感知；
3. `search`：结果整卡与卡内主链接同一跳转目标，支持 Enter/Space；
4. `care-test`：首屏「开始测评」直接进第 1 题；
5. `gate`：空提交给可见 + `role=alert` 提示并聚焦回输入框。

## Base

- 补丁基于 **`208c064d607834e1c7f047eee41116692c829c07`（当前 main）**
- 同时验证 **`ba03bc7c08bfe13f4f1eddf9a152b294090a8ca2`（LS11-102 v3 head）**：105 排在 102 之后合
- 分支建议：`fix/ls11-105-interaction`
- 补丁：`LS11-105_interaction_fixes_v2.patch`，18,636 B，sha256 `10a4a1fc1c962cddb0696c8a32f4f12b7e812917fe4f6e524ca14381305173ce`

### 双基线验证

| 基线 | `git apply --check -p1` | 说明 |
|---|---|---|
| `208c064`（main） | **exit 0** | 补丁生成基线 |
| `ba03bc7`（102 head） | **exit 0** | 105 在 102 之后落地时的兼容基线 |

**base 漂移说明**：`care-test/index.html` 前镜像在两个基线不同 —— main `d4409d2`（无 102 借用内容块） vs 102 head `4bc2aba`（含 `BorrowedContent.isBorrowedDomain` 12 行）。105 的两处 hunk 均避开该区域：

- 落 `208c064` → `care-test` sha256 `fd0b9e47…`（main 内容 + 105 修复）
- 落 `ba03bc7` → `care-test` sha256 `2a252d3b…`（102 内容 + 105 修复，借用块完整保留）

两个 sha 不同属 base 漂移，非补丁丢内容；`s1-report` / `home-design` / `search` / `gate` 两基线落地结果逐字节相同。

## Changes

### 1. 报告页弹层（`s1-report/index.html`）

- `.modal-overlay`：全屏遮罩 → `top:64px; left/right:12px; background:transparent; pointer-events:none; z-index:150`。
- `.achievement-modal`：`pointer-events:auto`、`max-width:340px; width:100%; max-height:calc(100dvh-96px)`。
- `.combo-toast`：`top:60px/z-index:300/nowrap` → `bottom:calc(96px+safe-area)/z-index:140/max-width:calc(100vw-32px)`。
- **空白点击关闭（v2 修正）**：document 级 `click`，弹窗显示中且 `!e.target.closest('.achievement-modal')` → `closeAchievement()`；`unlockAchievement()` 置 `window._achSkipDocClick=true` 并在 `setTimeout(…,0)` 后复位，保证打开它的那一次点击不自关。
- 关闭能力保留：`×` 按钮（`aria-label="关闭成就提示"`）、Esc、6s 自动收起（清理定时器）。
- toast/成就区补 `role="status"` / `aria-live="polite"`、`role="dialog" aria-modal="false"` + `aria-labelledby/describedby`。

### 2. 横滑提示（`home-design/index.html`）

- 新增 `#jt-swipe-hint`：`↔ 左右滑动查看完整阶段`，默认 `display:none`。
- `#jt-stages` 加 `role="group"` `aria-label` `aria-describedby="jt-swipe-hint"`，可横滑时 `tabindex=0`（键盘可聚焦滚动）。
- 判定：`overflow-x` 为 auto/scroll 且 `scrollWidth-clientWidth>2` 才显示；`resize`/`orientationchange`/`load` 重算。

### 3. 搜索结果整卡（`search/index.html`）

- 卡片补 `data-href` / `role="link"` / `tabindex="0"` / `aria-label`，`data-href` 与卡内主链接同源。
- `#resultsList` 事件委托 click + keydown（Enter/Space）；卡内 `a/button/input/...` 交还原生语义。
- 补 `.result-card:focus-visible` 描边。

### 4. 测评首屏 CTA（`care-test/index.html`）

- `#start-test-top`：`scrollToTest()` → `startTestFromTop()`；题库就绪直接 `startQuiz()`，加载中给 toast，不支持域直接返回。

### 5. 门禁空提交（`gate/index.html`）

- `<form novalidate>`，`#msg` 加 `role="alert" aria-live="assertive"`，输入框 `aria-required` + `aria-describedby`。
- submit 内 `trim()` 判空 → 可见文案 + `aria-invalid` + 聚焦；输入时清错。

## Verification

| 项 | 结果 |
|---|---|
| `git apply --check` @ 208c064 / ba03bc7 | exit 0 / exit 0 |
| 空白点击关闭（真实鼠标 CDP）360 / 1280 | 均关闭（命中 `start-page`，非合成事件） |
| 打开弹窗的点击不误关 360 / 1280 | 均保持显示 |
| 点卡片内部不关闭 360 / 1280 | 均保持显示 |
| 交互主用例 | 13/13 |
| 「下一步」按钮不被遮挡 | `btnClickable=true`，`cardCoversBtn=false`，`comboCoversBtn=false` |
| `node --check`（19 段内联 JS） | 19/19 |
| `tests/` arch / seo / tracker / fabe / quiz-shard | 72/72 · 29 · 5 · 3 · 3 |
| `check_data_contract.py` | 通过（6427 / 37 域） |
| 控制台错误（5 页 × 2 视口） | 0 |

关键实测值：

- 360px：成就卡 344×233 @ top98；空白点 (180,700) → `start-page`，点击后 `show=false`；「下一步：录入房源」`elementFromPoint` 命中 `btnToStep2`。
- 1280px：成就卡 348×233；空白点 (640,700) → `start-page`，`show=false`。
- 360px：`#jt-stages` `808/310` 显示提示、`tabindex=0`；1280px `178/178`、`overflow-x:visible` 隐藏。
- 搜索：点击 / Enter / Space → `/knowledge/?q=测试`、`/knowledge/?q=键盘`。
- 测评：点击后 `page-quiz.active=true`、`#q-title=第 1 题`、4 个选项。
- 门禁：空提交后 `msg` 非空、`role=alert`、`aria-live=assertive`、焦点回输入框。

## Notes / Non-goals

- 未改 C 组 `e431975` 单栏 + 横滑布局；未改链接语义；未部署、未推送。
- 沙箱 Node v22.23.4（CI 固定 20）；如需同版本复跑：`node tests/arch-validation.test.js`。
