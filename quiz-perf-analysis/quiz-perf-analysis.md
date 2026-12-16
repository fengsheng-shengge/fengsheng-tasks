# `/knowledge/quiz/` 首屏加载性能分析（只读评估）

- 生成日期：2026-12-16
- 分析对象：`knowledge/quiz/index.html` + `data/v3/quiz*.json`（16 个题库文件）
- 仓库基线：`fengsheng-tasks` @ `9d452ac`（工作区干净，未改动任何仓库文件、未推送）
- 生产口径来源：`data/truth.json` / `data/quiz_loadable.json`（`scripts/build_truth.py` 生成）

---

## 0. 结论先行

1. **瓶颈是传输，不是解析。** 16 个题库解码后共 **43.76 MiB**（45,890,728 B，与页面 `decodedBodySize` 完全一致），线上 Brotli 压缩后 **4.61 MiB**；本机实测 `JSON.parse` 合计 **37.0 ms**、`normalizeQ` 合计 **10.1 ms**，CPU 侧总成本约 **47 ms**，占总等待时间不到 1%。
2. **一次访问就把 16 个库全部拉完才允许抽题。** `Promise.all` 让首屏可交互时间由「最慢/总量」决定，10 个与当前岗位无关的库也在首屏下载。
3. **实测时间线**：生产站 FCP **1.48 s**，但「模块卡可点 + 抽题按钮就绪」**5.19 s**（沙箱链路约 10 Mbps）；本机限速 2 Mbps 复现 **13.35 s**；按同样的线性模型，用户报告的 **18.2 s** 对应约 **2.1 Mbps** 的有效带宽，与 4.61 MiB 传输量吻合。
4. **加载期没有任何状态提示，且按钮在 DCL 时就可点。** 实测在 **1.31 s** 时 `allQuestions=0`、模块卡 0 个、统计条为空、域下拉只有 1 项、按钮文案仍是「🎲 开始测试」且 `disabled=false`；1.93 s 点击后弹出 **「当前筛选条件下没有匹配题目」**。这是把「还没加载完」误判成「没有题」。
5. **每次访问都是全量重下。** `fetch('/data/v3/' + fname + '?_=' + Date.now())` 让 16 个 URL 每次访问都不同，浏览器缓存完全失效；实测同一浏览器第二次访问仍是 16 个 `200`、**4,835,398 B**。去掉 `?_=` 后（服务端支持 ETag，实测可返回 **304 / 0 字节**）复访传输量可降到近似 0。
6. **最小可行**：交互修复 + 去掉 cache-buster（只动 1 个 HTML 文件，约 80 行，不动数据与口径）。**推荐主方案**：构建期「按域分片 + manifest 索引」（首屏 8–10 KB manifest，单域中位 23 KB、最大约 250 KB）。**若要默认「全部域」也秒开**，需要方案 C「索引/题体分离 + 按需取题」。

---

## 1. 现状实测

### 1.1 测量口径与方法

> 体积单位：**MiB**（1 MiB = 1,048,576 B）、**KB**（1,024 B），与 Chrome DevTools / `decodedBodySize` 一致；带宽单位 Mbps 为十进制（1 Mbps = 1,000,000 bit/s）。

| 项目 | 方法 / 来源 |
| --- | --- |
| 文件体积 | `os.path.getsize` / `fs.stat`（本地与线上逐文件比对 md5，`quiz_generated.json` 线上与仓库一致） |
| 压缩体积 | Node `zlib`：gzip level 9、brotli quality 11、brotli quality 5（模拟 CDN 在线压缩） |
| 线上真实传输 | ① `curl --http2 --compressed` 16 文件并行（`size_download`）；② Headless Chrome `Network.loadingFinished.encodedDataLength` + `PerformanceResourceTiming.decodedBodySize` |
| 解析 / 归一化耗时 | 页面内直接调用页面自己的 `normalizeQ`，`performance.now()` 包裹 `JSON.parse` 与 `map(normalizeQ)`，逐文件计时 |
| 首屏时间线 | Headless Chrome 157（`/opt/google/chrome/chrome --headless=new`）+ CDP：`PerformanceObserver` 采集 FCP/LCP/longtask，`MutationObserver` 监听 `#moduleList` 出现第一个 `.module-card` 的时刻记为「可交互」 |
| 内存 | 页面内 `performance.memory.usedJSHeapSize` 逐帧采样 + CDP `Performance.getMetrics` 的 `JSHeapUsedSize` |
| 限速复现 | CDP `Network.emulateNetworkConditions`（2 Mbps/100 ms、8 Mbps/50 ms） |
| 本地服务 | Node 静态服务器，响应头对齐生产：`application/json`、`Cache-Control: public, max-age=0, must-revalidate`、`Content-Encoding: br`（brotli q5） |
| 误报复现 | 2 Mbps 限速下，加载 1.2 s 时用 CDP 触发 `drawBtn.click()`，监听 `Page.javascriptDialogOpening` |
| 复访缓存 | 同一 Chrome profile 连续两次导航，比较 `PerformanceResourceTiming` 的 `transferSize / responseStatus / decodedBodySize` |

> 说明：本地服务器的 brotli q5 比 Cloudflare 实际压缩更强（同一文件 885 KB vs 线上 1,329 KB）。因此**传输量一律采用线上实测值**，本地数据只用于 CPU/内存/时间线基线。

### 1.2 传输实测：16 个题库文件

线上 br = 生产站实测（curl，16 并行）；压缩率 = 线上 br / 原始字节。

| 文件 | 行数 | 原始 MiB | gzip9 KB | br11 KB | br5 KB | 线上 br KB | 线上压缩率 | parse ms | normalize ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| quiz.json | 180 | 0.16 | 35 | 29 | 32 | 35 | 21.6% | 0.3 | 0.1 |
| quiz_decor.json | 35 | 0.03 | 10 | 8 | 9 | 10 | 29.1% | 0.1 | 0.0 |
| quiz_generated.json | 11,474 | 11.99 | 1,097 | 745 | 885 | 1,329 | 10.8% | 10.3 | 3.0 |
| quiz_newhome.json | 8,578 | 8.87 | 792 | 545 | 643 | 963 | 10.6% | 8.0 | 1.9 |
| quiz_lease.json | 3,337 | 3.53 | 337 | 237 | 274 | 399 | 11.0% | 3.5 | 0.7 |
| quiz_elder.json | 726 | 0.79 | 71 | 54 | 61 | 76 | 9.4% | 0.7 | 0.2 |
| quiz_travel.json | 204 | 0.22 | 18 | 14 | 16 | 18 | 8.2% | 0.2 | 0.0 |
| quiz_commercial.json | 2,763 | 2.92 | 283 | 197 | 228 | 330 | 11.0% | 2.9 | 0.5 |
| quiz_highorder.json | 2,963 | 3.47 | 298 | 210 | 237 | 362 | 10.2% | 2.5 | 0.5 |
| quiz_highorder_broker.json | 2,927 | 3.43 | 294 | 207 | 234 | 355 | 10.1% | 2.3 | 1.2 |
| quiz_highorder_lease.json | 1,450 | 1.66 | 135 | 98 | 110 | 159 | 9.4% | 1.1 | 0.3 |
| quiz_highorder_elder.json | 329 | 0.35 | 28 | 21 | 24 | 28 | 7.8% | 0.3 | 0.0 |
| quiz_highorder_travel.json | 17 | 0.02 | 2 | 2 | 2 | 2 | 12.3% | 0.1 | 0.0 |
| quiz_highorder_commercial.json | 1,493 | 1.73 | 143 | 103 | 116 | 171 | 9.7% | 1.1 | 0.3 |
| quiz_highorder_new_home.json | 1,991 | 2.26 | 200 | 144 | 161 | 237 | 10.2% | 1.6 | 0.8 |
| quiz_highorder_designer.json | 2,024 | 2.34 | 204 | 147 | 164 | 240 | 10.0% | 2.0 | 0.6 |
| **合计** | **40,491** | **43.76** | **3,945** | **2,761** | **3,195** | **4,716** | **10.5%** | **37.0** | **10.1** |

- `43.76 MiB` 是**解码后**体积，等于浏览器 `decodedBodySize` 合计 45,890,728 B；线上**实际传输** 4.61 MiB。
- 串行/并行：代码用 `Promise.all` **16 路并行**（HTTP/2 多路复用），但 `renderAll()` 只在**全部 16 个 Promise 完成后**执行一次，因此任何一个大文件都会拖住整个首屏。
- `quiz_generated.json` + `quiz_newhome.json` 两个文件占**线上传输的 49%**（2,293 KB / 4,716 KB）。

### 1.3 首屏时间线

| 场景 | 有效带宽 | 题库传输 | FCP | 模块卡/按钮就绪 | `load` 事件 | TBT |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 本机不限速（压缩缓存已热） | ∞ | 3.12 MiB | 196 ms | **712 ms** | 155 ms | 53 ms |
| 本机不限速（仅 1 个库） | ∞ | 0.86 MiB | 248 ms | **440 ms** | 192 ms | 159 ms |
| 本机 8 Mbps / 50 ms | 8 Mbps | 3.12 MiB | 240 ms | **3,521 ms** | 250 ms | 88 ms |
| 本机 2 Mbps / 100 ms | 2 Mbps | 3.12 MiB | 360 ms | **13,353 ms** | 9,798 ms | 100 ms |
| 生产站（沙箱链路） | ≈10 Mbps | 4.61 MiB | 1,480 ms | **5,186 ms** | 5,001 ms | 43 ms |
| 用户报告 | ≈2.1 Mbps（线性反推） | 4.61 MiB | — | **18,200 ms** | — | — |

关键观察：

- **FCP 很早，可交互很晚**：生产站 FCP 1.48 s 时页面标题、筛选器、页头数字（`data-truth` 硬编码 fallback 40,491 / 15,176）都已可见，用户会认为「页面好了」；但题库就绪在 5.19 s，中间 3.7 s 是「看起来能用、点了就报错」的危险窗口。2 Mbps 下这个窗口约 17.8 s。
- **`load` 事件不能代表可交互**：`fetch()` 不阻塞 `load`，本机 `load` 155–198 ms 而题库就绪 712 ms。若监控只看 `load`/LCP，会漏掉这段空白。
- **限速模型线性**：3.12 MiB @ 8 Mbps = 3.52 s、@ 2 Mbps = 13.35 s，与传输量成正比，说明瓶颈稳定在网络，CPU 不是变量。

### 1.4 解析与内存

| 指标 | 实测值 | 说明 |
| --- | ---: | --- |
| `JSON.parse` 合计 | **37.0 ms** | 最大单文件 `quiz_generated.json` 10.3 ms |
| `normalizeQ` 合计 | **10.1 ms** | 最大单文件 3.0 ms |
| CPU 解析总成本 | **≈47 ms** | 相对 5.19 s 的首屏占比 < 1% |
| JS 堆峰值 | **72.0–75.5 MiB** | 4 次运行区间；出现在「原始对象 + 归一化对象」共存时 |
| 稳态堆 | **30.1–52.7 MiB** | 取决于 GC 时点；`allQuestions` 常驻 40,491 个对象 |
| DOM 节点 | 906 个 | 33 张模块卡，渲染成本可忽略 |
| Long Task | 3–4 个，单个 54–70 ms；冷启动首个 157 ms | TBT 43–180 ms |

结论：**做流式解析、换解析器、worker 解析的收益都小于 1%**，不值得引入依赖；优化应集中在「少传」和「晚传」。

### 1.5 已确认的五个缺陷（均有实测/代码证据）

| # | 缺陷 | 证据 |
| --- | --- | --- |
| 1 | 首屏无条件加载全部 16 个库（含 10 个与当前岗位无关的库） | [index.html](file:///workspace/fengsheng-tasks-crq51qwu/knowledge/quiz/index.html#L401-L425) `Promise.all(ALL_QUIZ_FILES.map(...))` |
| 2 | 每次访问 URL 都带 `?_=Date.now()`，浏览器缓存完全失效 | 同文件 L403；Chrome 连续两次导航均 16×`200`、4,835,398 B，`decodedBodySize` 45,890,728 |
| 3 | 加载期无任何状态：统计条为空、模块区为空、域下拉只有「全部域」、按钮文案仍是「开始测试」且可点 | 1.31 s 实测：`stats=""`、`moduleCards=0`、`domainOptions=1`、`btnDisabled=false` |
| 4 | 「还没加载完」被当成「没有匹配题」 | L539 `if (pool.length === 0){ alert('当前筛选条件下没有匹配题目'); return; }`；实测 1.93 s 弹出该 alert |
| 5 | 失败/部分失败不可见 | L733-737 仅在整链 `.catch` 时显示「题库加载失败」，单个文件失败被静默吞掉（L412 `catch(() => null)`） |

补充观察（非本次缺陷，但影响方案选型）：

- **重复行占 62.5%**：40,491 行只有 15,176 条唯一题干（按 `norm_question_text` 去空白后比较），页面没有去重，40,491 个对象全部常驻内存。
- **30 行没有 `entry_domain`**：不进入任何模块卡；33 张卡合计 40,461 题 + 30 题未标注 = 40,491。
- **`quizStats` 容器是空的**：`#quizStats` 成功路径从未写入，只有失败时写「0 总题数 · 加载失败」。
- **`entry_id` 不能当唯一键**：40,491 行只有 5,361 个不同 `entry_id`（同一词条生成多题），方案 C 必须新增 qid。
- **`ROLE_QUIZ_MAP.DESIGNER.base` 指向 `quiz_decor.json`（仅 35 题）**，与「家装」域 2,360 题不一致；做岗位级懒加载前需产品确认这是否为预期映射。

---

## 2. 候选方案

### 2.1 先排除两个方向

| 方向 | 结论 | 理由（实测） |
| --- | --- | --- |
| 按题型分片（判断/选择） | 不推荐 | 只有 judge/choice 两类，且页面要求题型混合抽题；拆开后「抽 20 题」仍要同时拉两类，首屏不降，反而增加 2 次 RTT 与判分归一化分支 |
| 流式/分片解析 JSON | 不推荐 | 解析总成本 47 ms，占 5.19 s 的 0.9%；`JSON.parse` 本身不支持流式，引入 streaming parser 只会增加体积与风险，收益 < 1% |

### 方案 A：交互止血 + 岗位级懒加载（最小可行）

**做法**

1. 加载期进入明确的 loading 状态：按钮禁用 + 进度文案（`⏳ 题库加载中 7/16`），模块区显示骨架卡，统计条显示「加载中」。
2. 按 `ROLE_QUIZ_MAP` 只加载当前岗位的 `base + high` 两个文件；用户切换岗位时再按需追加，已加载的进 `quizCache` 复用。
3. 不带 `role` 参数（默认「全部岗位/全部域」）时回退到现有全量逻辑。
4. 去掉 `?_=Date.now()`，改由 ETag/`must-revalidate` 做新鲜度校验（或统一 `?v=BUILD_ID`）。

**预估**

| 指标 | 现状 | 方案 A（岗位） |
| --- | ---: | ---: |
| 首屏传输 | 4.61 MiB | **1.65 MiB**（BROKER base+high，线上实测 1,725,270 B，降 64%） |
| 2.1 Mbps 传输耗时 | 18.4 s | **6.6 s** |
| 8 Mbps 传输耗时 | 4.8 s | **1.7 s** |
| 复访传输 | 4.61 MiB | **≈0**（304，前提是去掉 cache-buster） |
| 首屏内存 | 72 MiB 峰值 / 30–53 MiB 稳态 | 单岗位约 1.4 万行，按单库实测 19.6 MiB 推算峰值约 25 MiB（估算） |

**边界与风险**

- 只覆盖「选了岗位」或带 `?role=` 深链进入的用户；**默认「全部域」仍要全量**，因此 A 是止血不是根治。
- `DESIGNER` 的 base 映射需要产品确认。
- 不改数据、不改判分、不改口径；回滚只需还原前端。

### 方案 B：按域分片 + manifest 索引（推荐主方案）

**做法**

1. 构建期从现有 16 个文件按 `entry_domain` 生成 **34 个域分片**（行数逐条原样拷贝，不去重、不改字段），另生成 `manifest.json`：每域题量、难度均值所需的分母/分子、岗位→分片映射、构建版本。
2. 首屏只拉 manifest（约 8–10 KB），模块卡、筛选器、页头统计全部由 manifest 渲染，**不需要任何题体**。
3. 用户点模块卡或按域筛选时，只拉该域分片；`quizCache` 按域缓存。
4. 「全部域」抽题：先并行拉全部分片（总传输反而更低，见下），或由产品改为「必须先选域」。

**分片体积实测（本机 brotli q5；线上按 1.45–1.5× 折算）**

| 分片 | 行数 | 原始 MiB | br5 KB | 线上折算 KB |
| --- | ---: | ---: | ---: | ---: |
| 资产持有与运营 | 5,710 | 5.59 | 171.5 | ≈250 |
| 职业成长 | 5,120 | 4.90 | 145.4 | ≈210 |
| 签约前 | 4,414 | 3.82 | 145.8 | ≈210 |
| 签约后 | 3,592 | 3.15 | 113.9 | ≈165 |
| 签约中 | 3,110 | 2.71 | 100.8 | ≈145 |
| 居住中 | 2,988 | 2.78 | 63.0 | ≈90 |
| 家装服务 | 2,360 | 2.15 | 68.9 | ≈100 |
| 其余 27 域 | — | — | 中位 **16.1** | 中位 ≈23 |
| **全部 34 片合计** | **40,491** | **43.76** | **1,210** | **≈1,750** |

> 值得注意：按域分组后**总压缩体积从 3,195 KB 降到 1,210 KB**（本机 q5，2.6×）。原因是重复题干（62.5% 的行是重复）在域内聚到一起，落在 Brotli 窗口内可被匹配；现有 16 个库跨文件重复，单个 12 MiB 文件超出默认窗口后匹配不到。该结论需在真实构建产物上用线上压缩再确认一次。

**预估**

| 指标 | 数值 |
| --- | ---: |
| 首屏（模块卡/筛选器可交互）传输 | **8–10 KB**（manifest） |
| 点「开始测试」到首题 | 单域中位 **≈23 KB**、最大 **≈250 KB** |
| 2.1 Mbps 下首屏传输 | **0.03 s**（实际感知由 TTFB 主导） |
| 2.1 Mbps 下首题 | **0.09–0.95 s** |
| 「全部域」回退路径 | ≈1.75 MiB，2.1 Mbps 下 7.0 s（传输量仍比现状降 62%） |

**边界与风险**

- 新增构建脚本与静态产物，必须纳入部署清单并随 `entries.json` 一起重建，否则分片与主库漂移。
- 分片命名、四口径守卫见第 3 节。
- 前端改动集中在加载器与 `renderAll`，判分与 `normalizeQ` 不动。

### 方案 C：索引/题体分离 + 按需取题（终局）

**做法**

1. 构建期生成轻量索引 `index.json`：`[qid, entry_domain, type, difficulty, roles]`，**不含题干/选项/解析**。本机实测 2.32 MiB 原始、**52.8 KB（br5，线上约 75 KB）**。
2. 首屏只拉索引；模块卡、筛选器、岗位/难度计数、随机抽题全部在索引上完成（题干不需要）。
3. 抽中 20 题后按 `qid` 取题体：新增 Worker 批量接口（`/api/quiz/batch?ids=...`）或按 `qid` 区间/哈希分片 + HTTP Range 读取。
4. 题体取回后仍走现有 `normalizeQ`，判分逻辑零改动（要求题体字段与现在逐字一致）。

**预估**

| 指标 | 数值 |
| --- | ---: |
| 首屏传输 | **53–75 KB**（索引） |
| 首题传输 | 20 题题体 ≈ **15–25 KB** |
| 2.1 Mbps 下首屏 | **0.2–0.3 s** |
| 2.1 Mbps 下首题 | **0.1 s** |
| 覆盖范围 | 默认「全部域」也成立（B 做不到） |

**边界与风险**

- 必须新增稳定 `qid`：现有 `entry_id` 40,491 行只有 5,361 个唯一值，**不能复用**。
- 新增接口涉及 Worker、缓存、限流、鉴权面，属于跨层改动；题体传输路径变化，回归需覆盖答案键（`correct` index / `answer` letter / judge bool）三种形态。
- 工作量最大，建议作为 B 的二期，而不是首发。

### 2.2 方案对比总表

| 维度 | A 交互止血 + 岗位懒加载 | B 域分片 + manifest | C 索引/题体分离 |
| --- | --- | --- | --- |
| 首屏传输 | 1.65 MiB（岗位）/ 4.61 MiB（默认） | **8–10 KB** | 53–75 KB |
| 首题传输 | 同上 | 23 KB 中位 / 250 KB 最大 | 15–25 KB |
| 2.1 Mbps 首屏 | 6.6 s / 18.4 s | **≈0.03 s + TTFB** | 0.2–0.3 s |
| 复访 | 去掉 cache-buster 后 ≈0 | ≈0 | ≈0 |
| 改动面 | 1 个 HTML，约 80 行 | 新构建脚本 + 前端加载器 + manifest + CI 校验 | B + qid + Worker 接口 + 缓存策略 |
| 对 40491/15176/215/240 | 无影响 | 需严格守卫（见第 3 节） | 同 B，另需题体逐字不变 |
| 对判分逻辑 | 无影响 | 无影响（纯物理切分） | 有数据通路变更风险 |
| 默认「全部域」 | 无收益 | 回退全量（仍降 63%） | 完全覆盖 |
| 风险等级 | 低 | 中 | 高 |
| 回滚 | 还原前端 | 前端切回 `ALL_QUIZ_FILES` | 下线接口 |

---

## 3. 最小可行、推荐方案与口径边界

### 3.1 结论

- **最小可行：方案 A。** 只改 `knowledge/quiz/index.html`，先消灭「误报没有匹配题目」并让复访不再重下 4.61 MiB；不碰数据、不碰判分、不碰口径，可独立回滚。
- **推荐主方案：方案 B。** 首屏从 4.61 MiB 降到 8–10 KB manifest，单域中位 23 KB，覆盖模块卡这一主要交互路径；工作量与风险均低于 C。
- **升级路径：方案 C 作为 B 的二期**，用来解决默认「全部域」一键抽题仍要全量的问题。若产品接受「必须先选域/岗位」，C 可以永远不做。

### 3.2 四口径守卫清单（不改口径的硬约束）

四口径定义见 [build_truth.py](file:///workspace/fengsheng-tasks-crq51qwu/scripts/build_truth.py#L1-L45)：

| 口径 | 当前值 | 派生方式 | 本方案必须保持 |
| --- | ---: | --- | --- |
| `quiz_files_total` | 40,491 | `data/v3/quiz*.json` 已跟踪文件的行数合计（glob 见 L83，仅统计 git tracked，L71-96） | 分片行数合计必须逐字等于 40,491 |
| `quiz_unique_total` | 15,176 | 对 `question` 按 `re.sub(r'\s+',' ',...)` 归一后去重（L112-119） | 分片不得改写题干文本、不得去重 |
| `self_test_total` | 215 | `care-test/index.html` 实际消费的 `quiz.json` + `quiz_decor.json` 行数 | 这两个文件不得改名/移动/删减 |
| `exam_cap` | 240 | `truth['exam']['transaction_max_questions']` | 不涉及 `academy/exam`，不得改 |

必须遵守的 7 条：

1. **不新增匹配 `data/v3/quiz*.json` 的文件。** `list_published_quiz_files()` 用 `glob(data/v3/quiz*.json)` 统计，若把分片命名为 `quiz_shard_*.json` 放同一目录，分片行数会被重复计入，`quiz_files_total` 直接翻倍。分片请放 `data/v3/shards/<domain>.json` 这类**不匹配该 glob、且不以 `quiz` 开头**的命名空间。
2. **不原地重写 16 个源文件**（含压缩/格式化/去重）。`data/` 改动必须走 PR + review-approved；且 `_probe_once` 做 SHA-256 逐字节校验（L130-150），任何重写都要与读取方同批提交。
3. **按域分片只做物理切分**：题对象逐条原样拷贝，字段名、字段顺序无关但字段值必须一致；不得把 `correct`（index）转成 `answer`（letter）或反之。
4. **不去重、不合并文件**：`40491` 是行数合计，`15176` 是唯一题干，两者是不同口径；页面现在也不去重，模块卡合计 40,461 + 未标注域 30 = 40,491。
5. **manifest 与分片必须同批生成**：建议并入 `rebuild_all.py` / `build_truth.py` 流程，构建时断言 `sum(shard.rows) == 40491`、`unique_stems == 15176`、`sum(domain_counts) == 40461`、`undomained == 30`，任一不满足直接失败（沿用现有 `QuizProbeError` 的思路）。
6. **页面数字仍只来自 `truth.json`**：`data-truth` 标记与 truth-loader 不变，manifest 只供加载路由与卡片计数，不允许在 HTML 里新增第二处硬编码数字。
7. **不碰 `care-test` 与 `academy/exam`**：`self_test_total` 与 `exam_cap` 的消费方保持不变；本次只改 `knowledge/quiz`。

### 3.3 判分逻辑不变式

分片/索引方案必须保证送进 `normalizeQ` 的对象与现在完全同构：

- 判断题：`correct` 为 number（新格式）或 `answer` 为 boolean/`'true'`/`'对'`（旧格式），二者不可混用或转换。
- 选择题：`correct` index（新）或 `answer` 字母（旧）；`options` 顺序不得重排，否则 `A/B/C/D` 字母与选项错位。
- `roles` 数组必须保留（岗位筛选依赖它），`entry_domain` 必须保留原值（空字符串也要保留，否则 30 条无域题会被错并入卡片）。
- `difficulty` 原样保留（页面 `parseInt` 后仅用于难度星标）。
- `entry_id` 不可作为唯一键；如方案 C 新增 `qid`，只能是**新增字段**，不得覆盖或改名现有字段。

---

## 4. 加载态与误报「没有匹配题目」：最小改动点

### 4.1 现状链路（逐行）

| 位置 | 现状 | 问题 |
| --- | --- | --- |
| [index.html L287](file:///workspace/fengsheng-tasks-crq51qwu/knowledge/quiz/index.html#L287) | `<button id="drawBtn" onclick="startDynamicQuiz()">🎲 开始测试</button>` | 初始 `disabled=false`，加载期可点 |
| [L291-295](file:///workspace/fengsheng-tasks-crq51qwu/knowledge/quiz/index.html#L291-L295) | `#moduleList`、`#moduleNote` 空容器 | 加载期模块区全空，无骨架 |
| [L253](file:///workspace/fengsheng-tasks-crq51qwu/knowledge/quiz/index.html#L253) | `#quizStats` 空容器 | 成功路径从不写入，加载期空白 |
| [L400-425](file:///workspace/fengsheng-tasks-crq51qwu/knowledge/quiz/index.html#L400-L425) | `Promise.all` 一次性加载，`renderAll()` 在最后 | 无进度、无单文件失败提示、无超时 |
| [L496-520](file:///workspace/fengsheng-tasks-crq51qwu/knowledge/quiz/index.html#L496-L520) | `updateFilterPreview()` 只在 `renderAll()` 末尾调用 | 加载期按钮文案/禁用状态从未更新 |
| [L539](file:///workspace/fengsheng-tasks-crq51qwu/knowledge/quiz/index.html#L539) | `if (pool.length === 0){ alert('当前筛选条件下没有匹配题目'); return; }` | **把「未加载」误判为「无题」** |
| [L555](file:///workspace/fengsheng-tasks-crq51qwu/knowledge/quiz/index.html#L555) | `alert('该域暂无题目')` | 同类误报（模块卡本不该在加载期存在，但深链/键盘可达时仍可能触发） |
| [L714-737](file:///workspace/fengsheng-tasks-crq51qwu/knowledge/quiz/index.html#L714-L737) | 启动入口 | 无 loading 标记，失败只覆盖「整链失败」 |

### 4.2 最小改法（只动这一个文件，约 80 行）

1. **加状态（脚本顶部，L349 附近）**

```js
var quizReady = false;
var quizLoad = { done: 0, total: ALL_QUIZ_FILES.length, failed: [] };
```

2. **HTML 初始态（L287、L294、L253）**

```html
<button class="quick-draw" id="drawBtn" onclick="startDynamicQuiz()" disabled aria-busy="true">⏳ 题库加载中 0/16</button>
<p class="module-note" id="moduleNote" aria-live="polite">正在加载题库，请稍候…</p>
<!-- #quizStats 由 loading 渲染：⏳ 题库加载中 7/16 -->
```

3. **逐文件进度（`loadAllQuizzes`，L401-425）**

```js
function tickLoad(err){
  quizLoad.done++;
  if (err) quizLoad.failed.push(err);
  var btn = document.getElementById('drawBtn');
  if (!quizReady && btn){
    btn.textContent = '⏳ 题库加载中 ' + quizLoad.done + '/' + quizLoad.total;
    btn.disabled = true;
  }
  document.getElementById('moduleNote').textContent =
    '正在加载题库 ' + quizLoad.done + '/' + quizLoad.total + '…';
}
// 每个 fetch 的 .catch / .then 末尾都调用 tickLoad(...)
```

4. **就绪/失败分支（L413-424 与 L733-737）**

```js
}).then(function(results){
  // ...现有合并逻辑...
  renderAll();
  quizReady = true;
  var btn = document.getElementById('drawBtn');
  btn.disabled = false;
  btn.removeAttribute('aria-busy');
  updateFilterPreview();            // 由真实题池决定文案
  if (quizLoad.failed.length){
    document.getElementById('moduleNote').textContent =
      '已加载 ' + (quizLoad.total - quizLoad.failed.length) + '/' + quizLoad.total +
      ' 个题库；' + quizLoad.failed.length + ' 个不可用，抽题范围可能不完整。';
  }
});
// 全部失败时：quizStats 与 moduleList 显示「题库加载失败，请刷新重试」，按钮保持禁用
```

5. **两个入口加守卫（L526、L553）**

```js
function startDynamicQuiz(){
  if (!quizReady){
    showNotice('题库还在加载中（' + quizLoad.done + '/' + quizLoad.total + '），请稍候再抽题');
    return;
  }
  // ...原有逻辑
}
```

6. **`updateFilterPreview()` 增加未就绪分支（L508 前）**

```js
if (!quizReady){
  btn.disabled = true;
  btn.textContent = '⏳ 加载中 ' + quizLoad.done + '/' + quizLoad.total;
  return;
}
```

7. **把 `alert()` 换成非阻塞提示**：新增 `#quizNotice`（`aria-live="polite"`）或复用 `#moduleNote`，3 秒自动消失；`alert` 只保留给「确实 0 题」的最终态。

8. **骨架屏（可选，CSS）**：`#moduleList` 在未就绪时渲染 3–6 个 `.module-card.skeleton`（灰块 + 微光），就绪后整体替换，避免布局跳动（CLS）。

9. **去掉 cache-buster（L403）**：`fetch('/data/v3/' + fname)`；如需版本隔离，用构建期常量 `?v=BUILD_ID`，不要用 `Date.now()`。

### 4.3 验收用例

| 用例 | 期望 |
| --- | --- |
| 2 Mbps 限速，1 s 内点「开始测试」 | 按钮禁用、显示 `加载中 x/16`，**不弹「没有匹配题目」** |
| 2 Mbps 限速，加载完成后点按钮 | 正常抽 20 题，文案「抽 20 题」 |
| 屏蔽 1 个题库文件（模拟 404/HTML 回退） | 其余 15 个可用，提示「1 个题库不可用」，不误报无题 |
| 屏蔽全部文件 | 明确「题库加载失败，请刷新重试」，按钮保持禁用，不出现「没有匹配题目」 |
| 同一浏览器二次访问 | 16 个 `304`，题库传输 < 50 KB（去掉 cache-buster 后） |
| `?role=BROKER&count=20` 深链 | 加载期不自动抽题；就绪后自动进入答题 |

---

## 5. 数据来源与复现方法

| 数据 | 来源 |
| --- | --- |
| 40,491 / 15,176 / 215 / 240 | `data/quiz_loadable.json`、`data/truth.json`（`scripts/build_truth.py` 生成）；本次用同口径脚本从 16 个文件重算，结果一致 |
| 线上压缩后体积 | `curl -sS --http2 --compressed -o /dev/null -w '%{size_download}' https://fengsheng.tech/data/v3/<file>`，16 路 `xargs -P 16` 并行 |
| 解码后体积 | Chrome `PerformanceResourceTiming.decodedBodySize` 合计 = 45,890,728 B |
| 时间线 / FCP / longtask | Headless Chrome + CDP：`PerformanceObserver({type:'paint'|'largest-contentful-paint'|'longtask'})`；`#moduleList` 的 `MutationObserver` 记录首个 `.module-card` |
| 解析/归一化 | 页面上下文内 `performance.now()` 包裹 `JSON.parse` 与 `map(normalizeQ)`，16 文件逐个计时 |
| 内存 | `performance.memory.usedJSHeapSize` 逐帧采样 + `Performance.getMetrics().JSHeapUsedSize` |
| 限速 | CDP `Network.emulateNetworkConditions({downloadThroughput, latency})` |
| 误报复现 | 2 Mbps 下 1.2 s 触发 `drawBtn.click()`，捕获 `Page.javascriptDialogOpening` |
| 缓存行为 | 同 profile 连续两次导航，比较 `transferSize / responseStatus`；`curl -H "If-None-Match: <etag>"` 验证 304 |

**测量环境**：Chromium 157 headless，Node 22.23，Linux 云沙箱（到 Cloudflare 边缘的链路约 10 Mbps、RTT 较高）。本报告的**传输量以线上实测为准**，时间线同时给出沙箱实测与 2/8 Mbps 限速实测；用户 18.2 s 与 4.61 MiB @ 2.1 Mbps 的线性模型一致。

**未覆盖 / 待确认**

- 未在真机（iOS Safari / 微信 WebView）测内存；72–75 MiB 峰值对低端机存在被系统回收的风险，需真机验证。
- 分片后的线上压缩率按 1.45–1.5× 折算，需在真实分片产物上用 Cloudflare 再测一次。
- `ROLE_QUIZ_MAP.DESIGNER.base = quiz_decor.json`（35 题）是否为预期映射，需产品确认。

---

## 附录：关键原始测量记录

| 运行 | 条件 | FCP | 可交互 | 传输 | 堆峰值 |
| --- | --- | ---: | ---: | ---: | ---: |
| `live-prod` | 生产站，沙箱链路 | 1,480 ms | 5,186 ms | 4.62 MiB | 72.4 MiB |
| `unthrottled` | 本机，压缩缓存热 | 196 ms | 712 ms | 3.12 MiB | 72.0 MiB |
| `thr8m` | 本机 8 Mbps / 50 ms | 240 ms | 3,521 ms | 3.12 MiB | 72.3 MiB |
| `thr2m` | 本机 2 Mbps / 100 ms | 360 ms | 13,353 ms | 3.12 MiB | —（采样受节流影响） |
| `single` | 本机仅加载 `quiz_generated.json` | 248 ms | 440 ms | 0.86 MiB | 19.6 MiB |
| `repro` | 2 Mbps，1.2 s 点击按钮 | — | — | — | — |

`repro` 捕获到的对话框：

```json
{"type":"alert","message":"当前筛选条件下没有匹配题目","atMs":1929}
```

点击前 1.31 s 的页面状态：

```json
{"btnText":"🎲 开始测试","btnDisabled":false,"stats":"","moduleCards":0,"pool":0,"domainOptions":1,"note":""}
```

复访缓存实测（同一 profile，连续两次导航）：

```json
{"first":{"files":16,"bytes":4835347,"statuses":[200,...×16],"decoded":45890728},
 "second":{"files":16,"bytes":4835398,"statuses":[200,...×16],"decoded":45890728}}
```
