# fix(wotu): 路径归一化 301 丢 query 与移动端顶栏塌陷，补齐岗位状态闭环

## 背景

用户报「`/wotu/?job=lease` 路径不通」。线上实测拆出两个 P1 + 两个明确的 P2：

| 编号 | 现象（fengsheng.tech 实测） |
| :--- | :--- |
| P1-1 | `/wotu?job=lease` → 301 `Location: https://fengsheng.tech/wotu/`，`?job=lease` 整条丢失，落到默认买卖经纪人；`/knowledge?q=x` 搜索词同样被吞；`/scene?dim=4` 走 Pages 308 保留 query，正常 |
| P1-2 | ≤480px 顶栏塌陷：品牌文字宽 0px（不可见）、返回按钮被拉成 362×172.7px 白块、Hero 被推到 y≈271；500px 正常 |
| P2-1 | 无 `popstate` 监听：浏览器后退后地址与页面内容不一致 |
| P2-2 | 报名表单岗位下拉默认恒为 `broker`，提交时用 `currentJobId` 覆盖用户手选 |

## 改动

### P1-1 `_worker.js`

- 新增 `fsNormalizeRedirect(target, search, status)`：301/308 归一化跳转**一律带出入站 `url.search`**；`Location` 为 `https://fengsheng.tech` 同源绝对地址，并强制改写 `protocol/host/port`（防协议相对路径 `//host` 反射外部 Host → 开放重定向）。
- 覆盖分支：trailing-slash 归一化（`/knowledge` `/mentor` `/workspace` `/partner` `/wotu` 等 9 条）、v16 路由收敛、遗留 `.html` 收敛、孤儿页/死链收敛、`/knowledge/api`。
- 有意不动：`/workspace/?domain=DECOR → /home-design/`（query 即路由信号的语义跳转，带上 `?domain=DECOR` 会把 workspace 内部模块开关泄进 home-design）；`/evidence/ID`、`/wotu/JOB`（原本已合并 query）；`/gate/?next=` 302（自建参数，追加 search 会污染回跳）。

### P1-2 `wotu/index.html`

- 删除 `@media (max-width:480px)` 中的 `[class*="topbar"]` 属性子串选择器（它会命中 `.topbar-brand` / `.topbar-back`），宽度规则只留给 `.topbar` 等容器。
- 新增 `.top-nav > *` / `.topbar > *` / `.fs-top-nav > *` / `.mentor-top-bar > * { width:auto!important }`，让子元素恢复自身尺寸。

### P2（两处明确缺陷）

- 补 `popstate` 监听：按 URL 的 `job` 重渲染，非法值按首屏同一规则回落。
- 表单岗位下拉默认值 = 当前 URL 岗位；提交读 `FormData` 实际选中值，不再被 `currentJobId` 覆盖；埋点 `job_name` 同源修正。

### 测试（新增 3 支，零第三方依赖）

| 文件 | 断言 |
| :--- | :--- |
| `tests/worker-redirect-query.test.mjs` | 15 条：6 类归一化路由 query 保留、多参数顺序、单 `?` 收口、同源绝对 Location、不反射外部 Host、`/scene` 不改写、`/api/*` 与静态资源不误伤、友好 URL 不回退 |
| `tests/wotu-topbar-viewport.test.mjs` | 5 条：真 Chrome + CDP，360/390/480/500 四档量品牌宽高、返回按钮宽高、顶栏高度、Hero 位置、横向溢出 + 断点两侧一致性 |
| `tests/wotu-job-state.test.mjs` | 4 条：首屏渲染、切岗位后 `history.back()` 内容回退、表单默认岗位、手选岗位落库不被覆盖 |

## 验证

```
node --check（_worker.js 经 .mjs 副本 / 三支新测试 / wotu 内联脚本）  ✅
tests/worker-redirect-query.test.mjs        15/15  （修复前 6/15）
tests/wotu-topbar-viewport.test.mjs          5/5   （修复前 1/5）
tests/wotu-job-state.test.mjs                4/4   （修复前 1/4）
tests/arch-validation.test.js                1/1
tests/tracker-dedup.test.js                  5/5
tests/quiz-shard-failure.test.js             3/3
tests/fabe-dedup.test.js                     3/3
tests/seo-canonical-sitemap.test.js         28/29  ⚠️「reports 为 noindex 内部页」在 base b7c1641 上同样失败，既有问题
scripts/check_data_contract.py               ✅ 6427 条 / 37 域
scripts/smoke_test_worker.mjs                ✅ 5 项全过
```

四档实测（修复后）：360/390/480 品牌 182.3×37.2、返回按钮 113.3×37.2、顶栏 66.2、Hero y=135.2、无溢出；500px 品牌 196.2、返回 124.6、Hero y=136.8。

## 影响面与风险

- 只改 `_worker.js` 与 `wotu/index.html`；未动 `data/`、`_redirects`、`_headers`、`ci.yml`、导航入口。
- 301 携带的未知参数对目标页无副作用（与 Pages 308 既有行为一致）。
- 新测试未接入 `ci.yml`（不新增 check 名）；如需纳管建议并入现有 Architecture Validation job。

## 未做（等产品拍板）

1. **入口铺设**：sitemap 39 页中 38 页零 `/wotu` 链接，首页 3 条均无 `job` 参数，全站 0 条 `?job=lease`。已在报告中列出 11 个建议页面与位置，本次不动导航——P1-1 修复后入口才能生效。
2. **`job` 大小写与非法值**：现状精确匹配、非法值静默回落首个岗位并 `replaceState` 改写地址（`Lease`/`LEASE`/`decor` 实测均回落 `broker`）；`/wotu/new_home` 因 `packs.json` 无该岗位而成为「301 → 再回落」双重死链。建议做 `toLowerCase()` 归一 + 非法值轻提示，方案四选一，等产品定，未擅自加提示或新岗位。
