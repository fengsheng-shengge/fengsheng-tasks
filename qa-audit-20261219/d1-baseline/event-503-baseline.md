# 升级前基线：`/api/event` tracker 因 D1 配额返回 503

> 采集时间窗（UTC）：`2026-12-19T23:56:49.336Z` → `2026-12-19T23:58:04.074Z`（北京时间 2026-12-20 07:55–07:58，处于 UTC 日配额重置前后 5 分钟内，记时间请以 UTC 为准）
> 站点：https://fengsheng.tech ｜ 性质：只读观察（记录页面自带 tracker 发出的请求，未构造任何写请求）
> 结论：**52 个页面共发出 55 次 `/api/event` 请求，其中 55 次返回 503、0 次 200**；另有 3 个页面未发请求。

## 0. 一页速览

| 项 | 值 |
|---|---|
| 覆盖 URL | 55 条（sitemap 38 条 + 报告补充 17 条，清单见 `urls.txt`） |
| 发出 tracker 请求的页面 | 52 页，合计 55 次请求 |
| 其中 503 | 55 次（100%） |
| 其中 200 | 0 次 |
| 未发请求 | 3 页：/reports/、/survey/、/okr.html |
| 每页请求数分布 | 1 次 × 49 页，2 次 × 3 页 |
| 503 响应特征 | 全部带 `Retry-After: 30`，响应体 `{"ok":false,"stored":0,…,"error":"D1_ERROR: …exceeded D1's free tier daily row read limit"}` |
| D1 旁证 | `/api/stats/summary` 采集前后两次均返回 `D1_ERROR: …daily row read limit`（updated=2026-12-19） |

## 1. 页面清单与每页请求次数（逐条）

> 原始 JSON：`raw-20261220.json` ｜ 同结构 CSV：`event-503-baseline.csv`

| 路径 | 主文档状态 | event 请求数 | 503 | 200 | 无响应 | 是否发请求 | 首请求状态 | Retry-After | 首请求相对时刻(ms) |
|---|---|---|---|---|---|---|---|---|---|
| / | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1841 |
| /about/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1163 |
| /academy/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1704 |
| /academy/core-courses/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1372 |
| /academy/core-courses/learn/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1505 |
| /academy/exam/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1446 |
| /academy/ext-courses/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1083 |
| /academy/match/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1440 |
| /academy/practice/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1319 |
| /academy/profile/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1466 |
| /agent-academy/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1190 |
| /ai-advisor/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1139 |
| /care-test/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1340 |
| /curation/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1223 |
| /dashboard-manager/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1410 |
| /decoder/ | 200 | 2 | 2 | 0 | 0 | 已发 | 503 | 30 | 1108 |
| /design-prototype-v2.1/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1395 |
| /design-prototype/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1335 |
| /dictionary/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1154 |
| /entry/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1154 |
| /entry/?id= | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 974 |
| /entry/?id=NOT-EXIST-XYZ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1169 |
| /entry/?id=OWN%2DDSP%2D014 | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1041 |
| /entry/?id=OWN-DSP-014 | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1128 |
| /entry/?id=own-dsp-014 | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1183 |
| /evidence/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 885 |
| /gate/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 942 |
| /home-design/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1747 |
| /ip-design/ | 200 | 2 | 2 | 0 | 0 | 已发 | 503 | 30 | 1097 |
| /knowledge/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1182 |
| /knowledge/?q=%E7%A7%9F%E6%88%BF | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 982 |
| /knowledge/atlas/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1341 |
| /knowledge/quiz/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1123 |
| /mentor/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1481 |
| /okr.html | 404 | 0 | 0 | 0 | 0 | 未发 |  |  |  |
| /partner/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1213 |
| /privacy/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1133 |
| /purchase/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1075 |
| /reports/ | 200 | 0 | 0 | 0 | 0 | 未发 |  |  |  |
| /s1-report/ | 200 | 2 | 2 | 0 | 0 | 已发 | 503 | 30 | 1167 |
| /sales-champion/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 951 |
| /scene/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1000 |
| /search/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1015 |
| /standard/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1299 |
| /survey/ | 410 | 0 | 0 | 0 | 0 | 未发 |  |  |  |
| /terms/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1285 |
| /toolkit/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1125 |
| /toolkit/methodology/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1313 |
| /trust-package/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1191 |
| /workspace/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1125 |
| /wotu/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 950 |
| /wotu/?job=broker | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 991 |
| /wotu/?job=lease | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1147 |
| /wotu/?job=new_home | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 1196 |
| /wotu/PRE-BROKER/ | 200 | 1 | 1 | 0 | 0 | 已发 | 503 | 30 | 900 |

**读法**：`503` 列是判定列；`首请求相对时刻` = 从 `page.goto` 发起到该请求出现的毫秒数，用来判断"是否在静置窗口内发出"。3 个"未发"页面中，`/reports/` 本身不注入 tracker；`/survey/`(410)、`/okr.html`(404) 是文档本身不可用。

## 2. 采集方法（可复刻）

| 项 | 取值 |
|---|---|
| 浏览器 | Google Chrome **157.0.8103.38**（headless=new，Linux x86_64） |
| UA（页面实际发送） | `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/157.0.0.0 Safari/537.36` |
| 视口 | **1440×900**，deviceScaleFactor=1；**不模拟移动端**（移动端只影响布局，不影响 tracker 注入） |
| 上下文隔离 | **每页新建独立 browser context**（无 Cookie / 无缓存 / 无 localStorage 串扰），用完即关 |
| 等待策略 | `waitUntil: 'domcontentloaded'` + **静置 2400 ms**；**不用 `networkidle`**（站点存在长连接/流式接口，networkidle 永不触发，会假超时） |
| 并发 | 3 个页面并行；同页内串行 |
| 请求头 | 不覆盖 UA / Referer / Origin：完全由页面的 tracker 自己决定，脚本只**记录**实际发出的 referer、origin、user-agent、content-type 与 POST body 长度 |
| 时间窗 | 2026-12-19T23:56:49.336Z → 2026-12-19T23:58:04.074Z（UTC，单次约 75 秒） |
| 单页超时 | 导航 30 s；拿不到文档记 `navError`，不臆测 |

**为什么不用 `networkidle2`**：`/knowledge/`、`/academy/*` 存在流式接口与长轮询，`networkidle` 恒不满足；12-19 首次巡检即因此整轮卡死，后改为 `domcontentloaded + 静置`。复采必须沿用后者，否则两次数值不可比。

## 3. 判定口径

1. **什么算一次 `/api/event` 请求**：页面发出的 `POST https://fengsheng.tech/api/event`，按 CDP `request` 事件计 1 次；同一请求的重定向不另计；`sendBeacon` 同样计入。
2. **503 判定**：`response.status === 503`。响应体是否含 `D1_ERROR`、是否带 `Retry-After` **只作旁证记录，不作判定条件**（避免升级后错误文案变化导致口径漂移）。
3. **200 判定**：`status === 200` **且** 响应体匹配 `"ok":true`；仅 200 但 `ok:false` 归入"其它"，防止把 200 的降级响应算成成功。
4. **「未发请求」**：加载到静置结束未出现任何 `/api/event` 请求 → `notSent=true`，503 列写 0，**不能**把 0 当成"已修复"。
5. **「无响应」**：已发出但 `requestfailed` / 未拿到响应 → 单列 `noResponse`，既不算 503 也不算 200。
6. **不允许"页面级"判定**：本次实测到配额临界抖动（另一轮采集中 `/knowledge/` 返回 200，而同源 `/knowledge/?q=` 返回 503），必须**逐请求**判定后再按页聚合。

## 4. 原始记录与字段

`raw-20261220.json` 顶层：`meta`（采集元信息）、`summary`（全站聚合）、`pages[]`（逐页）。

| 字段 | 含义 |
|---|---|
| `meta.startedAt` / `finishedAt` | UTC 时间窗 |
| `meta.chrome` / `meta.userAgent` | 实际浏览器版本与页面发送的 UA |
| `meta.viewport` / `meta.settleMs` / `meta.concurrency` | 复采必须一致的三项 |
| `meta.freshContextPerPage` | 恒为 true（每页独立上下文） |
| `meta.d1ProbeStart` / `d1ProbeEnd` | 采集前后 `/api/stats/summary` 的 `error` 字段（D1 旁证） |
| `meta.judge` | 四类判定口径的机器可读副本 |
| `pages[].url` / `navStatus` / `navError` | 被采 URL 与主文档状态 |
| `pages[].counts` | `total` / `s503` / `s200` / `other` / `noResponse` / `notSent` |
| `pages[].events[]` | 每次请求一条：`method`、`tRel`（相对导航起点毫秒）、`status`、`retryAfter`、`contentType`、`bodySnippet`（前 200 字符）、`d1Error`（bool）、`ok200`（bool）、`failed`、`reqHeaders`（referer/origin/user-agent/content-type）、`postDataLen` |

`event-503-baseline.csv` 列：`URL, nav_status, event_请求数, 503次数, 200次数, 其它状态, 无响应, 是否发请求, 首个状态码, Retry-After, 响应体含D1_ERROR, 响应体片段`。

## 5. 复采命令（可直接复制）

```bash
# 0) 一次性安装（任意空目录）
mkdir -p /tmp/tools && cd /tmp/tools && npm i puppeteer-core@23 --no-audit --no-fund

# 1) 进到本目录（含 collect_event_503.mjs 与 urls.txt）
cd /path/to/d1-baseline

# 2) 采基线（升级后把 out/csv 换成新文件名即可对比）
PUPPETEER_PATH=/tmp/tools/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js \
CHROME_PATH=/opt/google/chrome/chrome \
node collect_event_503.mjs --urls urls.txt --out raw-after.json --csv event-503-after.csv --conc 3 --settle 2400

# 3) 只看汇总
node -e "const d=require('./raw-after.json');console.log(d.summary)"
```

采集端只需 `urls.txt` + `collect_event_503.mjs`；`--urls` 不传则自动取 sitemap.xml。

## 6. 升级后对比判据

| 判据 | 通过条件 |
|---|---|
| 主判据 | 同一 `urls.txt`、同一 `--settle 2400` 重跑，`summary.s503 === 0` 且 `summary.s200 === summary.total` |
| 请求量不退化 | `summary.total` 与本次 55 相差 ≤10%（tracker 不能因修复被误删） |
| 页面覆盖 | `notSent` 页面集合不变（本次 3 页），新增"未发"即视为埋点丢失 |
| 旁证 | `/api/stats/summary`、`/api/stats/pages` 的 `error` 为空；`Retry-After` 不再出现 |
| 时间窗 | 两次采集都记 UTC，避开 UTC 00:00 前后 10 分钟（D1 配额按 UTC 日重置，跨日对比无效） |

## 7. 已知差异与局限（先看这段再质疑数字）

- **与 12-19 报告的"24 页 / 37 次"不一致是方法差异，不是站点变化**：12-19 用的是全站巡检里的 `failed` 数组（每页最多保留 10 条失败、静置 2.2 s、桌面+移动各加载一次），属**偏低计数**；本次专项改为逐请求全量监听 + 2.4 s 静置 + 每页独立上下文。以本次 52 页 / 55 次为可复采基线。12-19 那轮的逐页明细随沙箱重建丢失，无法逐条还原，故不提供该版本的页面级数字。
- **配额临界抖动**：第一轮专项采集出现过 1 次 200（`/knowledge/`），第二轮 55/55 全 503。**单次结果不足以宣称修复**，升级后需连续两轮均为 0 次 503。
- **禁用 `networkidle`**：不改等待策略，两次数值不可比（见第 2 节）。
- **Headless UA 差异**：页面发送的是 `HeadlessChrome/157…`，真实浏览器 UA 不含该标记；若 tracker 有 UA 分支，需补一次真实桌面浏览器采样。
- **不影响结论的项**：`/reports/` 不注入 tracker（既有设计）；`/survey/` 410、`/okr.html` 404 本身无文档可埋点。
