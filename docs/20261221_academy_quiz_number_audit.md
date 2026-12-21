# 学习中心 / 工作台题量数字专项审计（2026-12-21 周检 P0）

> 审计人：小扣子（产品经理·Web 端）
> 范围：`/academy/`、`/academy/exam/`、`/workspace/`、`/care-test/`、`/knowledge/quiz/`、`/knowledge/atlas/` 及其数据源与闸门
> 约束：本报告只出方案，未改任何代码、未动 `data/` 源、未推送
> 结论：**页面并存 10 个题量数字，分属 6 个不同对象。处置：3 个从业务页下线（40,491、78,262、180），2 个改口径（240、14,401），1 个是错误值（30），1 个一名两义（120），其余保留。240/120/215 三者互不相等也不可相加，关系已在下文钉死。**

---

## 一、结论先行

1. **240 不是上限，是交易考核备选池的真实题量**：12 维 × 20（内嵌 120 + `quiz.json` 扩充 120，题干零重叠，实测正好 240）。单次考试另算：单维 10 题、岗位综合卷 20 题、全维度 120 题。
2. **120 是同名不同义的两个数**：交易「单次全维度 120 题」与家装「考核备选池 120 道」撞车。页面裸写 120，用户无法分辨，这是本次最隐蔽的坑。
3. **215 只对 care-test 成立**：180（`quiz.json`）+ 35（`quiz_decor.json`），是自测题库总量；默认单域只抽 180 或 35，跨域全选才是 215。它不是全站可加载总量——知识库页确实能加载 40,491 条记录（34 个分片），考核页确实能加载 240 道备选。
4. **40,491 / 78,262 必须从学习中心下线**：40,491 是 16 个题库文件的**行数合计**（跨岗位重复计入，去重后仅 15,176 条唯一题干）；78,262 是 consumer 标签的**题次**（同一题按 buyer/seller/renter/landlord 重复计数），且经纪人、新房共用同一组标签，所以两行同值——它连“题数”都不是。
5. **闸门没拦住不是漏检，是设计缺口**：`check-truth.mjs` 只扫 5 个页面，`academy/index.html` 不在名单；且它只认 HTML 字面量，运行时拼出来的 40,491 / 14,401 / 78,262 天然扫不到。另外 `truth-loader` 有 14 份内联副本，工具只维护 13 份，`atlas` 被漏管。
6. **额外发现一个现行 P0**：`/knowledge/atlas/` 的“care-test 自测 215 题”被 truth-loader 的 `quizHowNum → summary.quiz_total_questions` 映射写成 40,491，与页面自己的脚本抢同一个 DOM，最终值取决于请求先后。必须一起修。

---

## 二、数字全表：来源 → 真实含义 → 是否可对外

| # | 数字 | 页面出现位置 | 权威源 | 真实定义 | 可对外 | 处置 |
|---|------|--------------|--------|----------|--------|------|
| 1 | **240** | `/academy/` hero、考核卡、`/academy/exam/` 动态文案 | `data/truth.json` → `summary.exam_transaction_max_questions`，由 `scripts/build_truth.py:build_exam_metrics()` 计算 | 交易考核**备选池**：12 维 × 20。内嵌精选题 120 + `quiz.json` 每维补 10 题 = 120，题干零重叠，实测 240 | ✅ 可，但必须带“备选池” | **保留**，改文案 |
| 2 | **120（交易单次）** | `/academy/exam/` meta、`index.html:670 exam_qs` | 页面配置 `EXAM_Q_PER_DIM=10` × 12 维 | 交易**单次全维度组卷**题数（不是题库量） | ✅ 仅限“单次/组卷” | **保留**，必须带“单次” |
| 3 | **120（家装备选）** | `/academy/?domain=DECOR` 的 `#academyQuizBig/#academyQuizTotal` | `data/truth.json` → `summary.exam_decor_questions`，由 `EXAM_DB_DECOR` 12 维 × 10 统计 | 家装考核**备选池** 120 道；家装单次全维度只有 60 题（12 维 × 5） | ✅ 仅限“家装/备选” | **保留**，必须带“家装”和“备选” |
| 4 | **215** | `/care-test/` 标题、正文、OG、报告 | `data/quiz_loadable.json` → `caliber.self_test_total` / `summary.self_test_questions` | care-test 自测题库总量：交易 180 + 家装 35 | ✅ | **保留**，唯一“自测”数字 |
| 5 | **40,491** | `/academy/` 题库全景、`/knowledge/quiz/`、`/knowledge/atlas/` | `data/quiz_loadable.json` → `caliber.quiz_files_total`；`data/v3/quiz*.json` 行数和 | 16 个题库文件**题目记录合计**，同一题在多个岗位文件中重复计入 | ⚠️ 仅技术页，且必须与 15,176 并列 | **学习中心下线**；知识库保留双数 |
| 6 | **15,176** | `/knowledge/quiz/`、atlas 口径 chips | `caliber.quiz_unique_total`（与 `audit_quiz_duplicates.py` 同源） | 16 个文件按题干归一后的**唯一题干**数 | ⚠️ 同上 | 保留双数，不单独出现 |
| 7 | **14,401** | `/workspace/` 首屏“当前岗位可练 X 题”、成长条 | `data/quiz_loadable.json` 文件题数：`quiz_generated 11,474 + quiz_highorder_broker 2,927` | 工作台经纪人岗位映射的两个题库文件题数（通用生成题 + 经纪人高阶题）；其他角色各不相同 | ✅ 限“岗位题库（含通用题）” | **保留**，改文案 |
| 8 | **78,262** | `/academy/` 角色题次条、角色入口按钮 | `data/truth.json` → `quiz.roles_distribution`，`buyer+seller+renter+landlord` 相加 | consumer 标签**题次**：同一题命中多个标签重复计数；经纪人/新房标签集完全相同，所以两行同值 | ❌ 不可对外 | **删除**（内部指标） |
| 9 | **180** | `/academy/exam/` OG/Twitter/JSON-LD “180 题统一题库” | `data/v3/quiz.json` 行数 | 只是 care-test 交易域的单文件题数，不是“统一题库总量” | ⚠️ 仅作单文件说明 | **删除对外表述** |
| 10 | **30** | `/academy/?domain=SPECIAL` 的 `exam_qs:30` | 无数据源；`truth.summary.exam_special_questions` 根本不存在 | 错误值。特殊居住考核实际走通用交易池 240 | ❌ | **删除/改为 240（通用池）** |

补充口径（不进页面，供研发核对）：

- consumer 标签题次合计 **80,972**；分角色题次：经纪人 78,262、新房 78,262、家装 41,630、租赁 23,578、商办 12,799、旅居 867、适老 804。
- 岗位映射文件题数：经纪人 14,401、新房 10,569、租赁 4,787、商办 4,256、家装 2,059、适老 1,055、旅居 221。
- `quiz_generated.json` 是“通用生成题全集”，`quiz_newhome / quiz_lease / quiz_commercial / quiz_elder / quiz_travel` 全部是它的子集（重叠 100%）。所以经纪人基础池拿的是全集 11,474，其他岗位是子集——**“岗位题库”本质上仍是“通用池 + 岗位高阶题”**，文案必须承认这一点。

---

## 三、240 / 120 / 215 的关系（必须讲清的三句话）

1. **240 是考核备选池，不是一次考试的题量。** 交易域真实存在 240 道不同的考核题；一次考试按模式抽：单维 10 题、岗位综合卷 20 题、全维度 120 题。
2. **120 有两个身份。** 交易域的 120 是“单次全维度组卷数”；家装域的 120 是“备选池总量”（家装单次全维度是 60）。同一个数字放在同一个学习中心里，必须永远带上前缀，否则必然误读。
3. **215 与 240 不可相加，且有重叠。** 240 的扩充题来自 `quiz.json` 的 120 道；care-test 的 215 包含 `quiz.json` 全部 180 道。也就是说：两套题库共享 120 道题，215 + 240 既不是总题量，也不是去重题量。家装的 120 考核池与 35 自测题则完全不重叠。

一句话给运营/销售的口径：

> 学习中心考核：交易 240 道备选、单次 10–120 题；家装 120 道备选、单次 5–60 题。
> 能力自测（care-test）：215 道题库，交易 180 / 家装 35，跨域全选才是 215。
> 题库文件合计 40,491 条记录、去重 15,176 道唯一题干——这是知识库的技术口径，不是任何一次测试的题量。

---

## 四、为什么现有闸门没拦住

| # | 缺口 | 证据 |
|---|------|------|
| R1 | 页面清单缺学习中心 | `scripts/check-truth.mjs:43-49` 的 `PAGES` 只有 5 页，不含 `academy/index.html`；240/120 裸数因此不检 |
| R2 | 只扫静态字面量 | 40,491、14,401、78,262 都由 JS 在运行时 `toLocaleString()` 拼出；`check-truth` 读的是 HTML 文本，天然扫不到 |
| R3 | 限定词表缺新数字 | `scripts/check-truth.mjs:52-57` 没有 14,401、78,262；40,491 有限定词要求，但 academy 不在扫描名单 |
| R4 | 同一 DOM 两个写入者 | `academy/index.html:710-748` 的 `applyDomain()` 先写 `exam_qs`，页尾内联 truth-loader（`:1095-1168`）再按 truth 覆盖；atlas 的 `quizHowNum` 同时被页面脚本（`:3513` 写 215）和 loader（`:3878` 写 40,491）争抢 |
| R5 | 内联副本漏管 | 实际 14 页含 `data-truth-loader-inline`，`scripts/inline_truth_loader.js:33-47` 只维护 13 页，`knowledge/atlas/index.html` 不在名单；改 `assets/truth-loader.js` 不会同步到 atlas |
| R6 | 测试把错误口径固化 | `scripts/test_truth_loader_inline.js:521-524` 断言 DECOR=120、SPECIAL=30；`:383` 断言 `quizHowNum` 取 40,491。修数字必须先改测试，否则 CI 会拦正确改动 |
| R7 | 文档语义写错 | `scripts/build_truth.py:11-16` 把 240 描述为“单次组卷上限”，与“单次 120/20/10”直接冲突；`truth.json:467` 的 note 才是正确语义 |

---

## 五、单一口径方案（建议）

### 5.1 总原则

> **一页一个主语，一个数字一个名词；不同对象的数字永不同屏；技术口径永不进业务页。**

### 5.2 各页面应显示什么

| 页面 | 保留的数字 | 文案 | 禁止出现 |
|------|-----------|------|----------|
| `/academy/` | 240（交易）/ 120（家装）/ 240（资产、后市场、特殊居住走通用池） | hero：“考核备选 240 道”；卡片：“考核题库（备选池）240 道 · 从备选池按岗位/维度抽题” | 40,491、15,176、78,262、215、30、180 |
| `/academy/exam/` | 池：240 / 120；单次：10 / 20 / 120（交易），5 / 60（家装） | “共 240 题 · 每维 20 题备选随机抽 10 题”；家装“共 120 题 · 每维 10 题备选随机抽 5 题” | “180 题统一题库”、“7 维 × 5 题”、空白 5 题（代码实际抽 10） |
| `/workspace/` | 14,401（按角色动态） | “当前岗位题库 14,401 道（含通用题；每次小测抽 5 题）” | “可练 14,401 题”这种把池当单次题量的写法；跨岗位总题数 |
| `/care-test/` | 215（180 / 35） | “care-test 自测题库 215 道（交易 180 / 家装 35）” | 40,491、240 |
| `/knowledge/quiz/` | 40,491 + 15,176 | “16 个题库文件 · 40,491 条题目记录（跨岗位重复计入）；去重后 15,176 道唯一题干” | 单独出现 40,491；任何“可测 40,491 题”的暗示 |
| `/knowledge/atlas/` | 40,491（文件合计）+ 215（care-test 自测） | 两个标签各归各的；`quizHowNum` 必须由 `self_test_total` 单一写入 | 把 40,491 写进“care-test 自测” |

### 5.3 学习中心“题库全景 / 角色题次”面板：建议整体删除

理由：

1. 它把 40,491（文件记录）、36 个“业务域”、12 个角色标签和 78,262 题次放在同一个面板，主语不一致；
2. 角色入口按钮写着 78,262 题次，点击后跳到 `/knowledge/quiz/?role=...`，那里的实际可筛题量又不是 78,262，链路自相矛盾；
3. 经纪人/新房同值，视觉上直接暴露“两个角色题量一模一样”；
4. TOP5 业务域的百分比分母是 40,491（含重复），属于未定义占比。

替代方案：面板换成一行文字 + 链接——

> 想问题库是怎么构成的？去[题库结构页](/knowledge/quiz/)看 16 个题库文件与去重口径。

如果生哥坚持保留全景，则必须：标题改“题库文件合计 40,491 条 / 唯一题干 15,176 道”，删掉角色题次条与按钮上的数字，且整块移到 `/knowledge/quiz/`，不留在学习中心。

---

## 六、修正清单（可直接落地；待确认后执行）

> 数据源列写“truth.xxx”的，表示页面只读该字段，不新增硬编码。

### P0 — 必须与本次一起改，否则数字继续打架

| # | 文件:行 | 旧文案 / 旧逻辑 | 新文案 / 新逻辑 | 数据源 |
|---|---------|----------------|----------------|--------|
| 1 | `academy/index.html:449` | `<span id="academyQuizCount">240</span> 道考试题库` | `<span id="academyQuizCount">240</span> 道考核备选` | `summary.exam_transaction_max_questions` |
| 2 | `academy/index.html:778-780` | `240<small>道</small>` + “从 240 道题库中按岗位/维度动态抽取” | `240<small>道备选</small>` + “从备选池按岗位/维度抽题（单次 10–120 题），过线进阶，不过回炉” | 同上 |
| 3 | `academy/index.html:794-821` | 整个 `#quizExplorer` 题库全景面板 | 删除；替换为一行“题库结构口径”链接 | — |
| 4 | `academy/index.html:873-961` | 面板渲染脚本（写 40,491、78,262、TOP5 占比、角色按钮题次） | 删除 | — |
| 5 | `academy/index.html:670 / 677 / 684` | `exam_qs: 120 / 35 / 30` | `exam_qs: 240 / 120 / 240`（仅作 fallback；真实值由 TruthLoader 写） | `summary.exam_transaction_max_questions` / `exam_decor_questions` |
| 6 | `academy/index.html:726-735` | DECOR 取 `exam_decor_questions` 后直接裸写 120 | 写 120 时同时把卡片单位改为“道备选”；或直接把文案固定为“家装考核备选 120 道（单次 5–60 题）” | 同上 |
| 7 | `academy/index.html:1110-1128` | 内联 LEGACY_MAP：`academyQuiz* → exam_*`、`qeTotal → quiz_total_questions` | 保留 `academyQuiz*`；`qeTotal` 随面板删除一并移除 | `data/truth.json` |
| 8 | `assets/truth-loader.js:127` | `'quizHowNum': 'summary.quiz_total_questions'` | `'quizHowNum': 'summary.self_test_total'` | `summary.self_test_total` |
| 9 | `assets/truth-loader.js:139` | `'qeTotal': 'summary.quiz_total_questions'` | 删除（面板已下线） | — |
| 10 | `scripts/inline_truth_loader.js:33-47` | 13 页清单，缺 atlas | 补 `knowledge/atlas/index.html`，重跑脚本同步 14 份内联副本 | — |
| 11 | `academy/exam/index.html:7,9` | “家装服务 7 维 × 5 题” | “家装服务 12 维 × 5 题（7 硬 + 5 软）” | `EXAM_DB_DECOR` |
| 12 | `academy/exam/index.html:146,154,161` | “180 题统一题库动态抽取” | “240 道考核备选题（12 维 × 20）动态抽取” | `summary.exam_transaction_max_questions` |
| 13 | `academy/exam/index.html:319` | “（题库合并后每维约 20 题备选）” | “（交易每维 20 题备选；家装每维 10 题备选）” | `EXAM_DB` / `EXAM_DB_DECOR` |
| 14 | `academy/exam/index.html:1394` | 资产/后市场/特殊居住文案“随机抽 5 题” | 改为“随机抽 10 题”（代码 `EXAM_Q_PER_DIM=10`） | `EXAM_Q_PER_DIM` |
| 15 | `workspace/index.html:1977` | “5 分钟小测（当前岗位可练 X 题）” | “5 分钟小测（当前岗位题库 X 道，含通用题；本次抽 5 题）” | `data/quiz_loadable.json` 文件题数和 |
| 16 | `workspace/index.html:5898` | `'当前岗位可练 ' + X + ' 题'` | `'当前岗位题库 ' + X + ' 道（含通用题）'` | 同上 |
| 17 | `knowledge/atlas/index.html:3513` + `:3878` | 两个写入者对 `#quizHowNum` 分别写 215 与 40,491 | 只保留 truth-loader 一处，映射 `self_test_total`；删页面脚本里的重复写入 | `summary.self_test_total` |

### P1 — 本轮可顺手做，防止再次漂移

| # | 文件:行 | 改动 | 数据源 |
|---|---------|------|--------|
| 18 | `care-test/index.html:728` | `SELF_TEST_TOTAL = 215` 改为“fallback 215 + 启动后从 `summary.self_test_total` 覆盖” | `data/truth.json` |
| 19 | `scripts/check-truth.mjs:43-49` | `PAGES` 增加 `academy/index.html` | — |
| 20 | `scripts/check-truth.mjs:52-57` | 240 的限定词从“考核上限”改为“考核备选/备选池”；新增 14,401 的“岗位题库”限定词 | — |
| 21 | `scripts/check-truth.mjs:60` | `OFFLINE_DERIVED` 增加 `78,262 / 78262 / 80,972 / 80972` | — |
| 22 | `scripts/check-truth.mjs:283-292` | `exam_cap` 注释/日志改为“考核备选池”，并新增单次组卷断言（交易 120 / 家装 60） | — |
| 23 | `scripts/test_truth_loader_inline.js:521-524` | DECOR 期望 120 → 120（保留）但加“备选”语义；SPECIAL 期望 30 → 240 | — |
| 24 | `scripts/test_truth_loader_inline.js:383` | `quizHowNum` 期望从 `quiz_total_questions` 改为 `self_test_total` | — |
| 25 | `scripts/test_truth_loader.js:134,146` | 本地 LEGACY_MAP 同步：`quizHowNum` 改 `self_test_total`，删 `qeTotal` | — |
| 26 | `scripts/build_truth.py:11-16` | 把 240 的注释从“单次组卷上限”改为“考核备选池上限”；新增 `transaction_per_paper_questions=120`、`decor_per_paper_questions=60` | `build_exam_metrics()` |
| 27 | `data/truth.json` / `data/quiz_loadable.json` | 由 `python3 scripts/build_truth.py` 重新生成（生成物，不动 `data/v3/quiz*.json`） | — |

### P2 — 可选，取决于第 5.3 节是否保留全景

| # | 文件 | 改动 |
|---|------|------|
| 28 | `academy/index.html:486,498,764` | 核心课门数保持读 `data/academy-counts.json`，**本批不动**；等 #541 上线后由 `scripts/gen_academy_counts.mjs` 重算 |
| 29 | `data/truth.json` → `quiz.roles_distribution` | 建议在 `build_truth.py` 增加 `roles_distribution_note: "consumer 题次，同一题重复计入，禁止对外渲染"`，数据本身保留给 T13 |

### 明确不改的文件

- `data/v3/quiz*.json`、`data/v3/qbank/*`、`data/entries.json`、`data/domains/*`：本次是口径与文案问题，不是数据问题。
- `data/academy-counts.json`：等 #541。
- `academy/core-courses/*`、`academy/ext-courses/*`：课程数不在本批。

---

## 七、验收口径与脚本断言

### 7.1 页面应显示什么

| URL | 必须显示 | 必须不显示 |
|-----|----------|-----------|
| `/academy/` | 240（交易）/ 120（家装）/ 240（其余三域） | `40,491`、`15,176`、`78,262`、`215`、`30`、`180` |
| `/academy/?domain=DECOR` | 120 + “家装考核备选” | `7 维 × 5`、`35 道考试题库` |
| `/academy/exam/` | 交易“共 240 题 · 每维 20 备选抽 10”；家装“共 120 题 · 每维 10 备选抽 5” | `180 题统一题库`、资产/后市场/特殊居住“抽 5 题” |
| `/workspace/` | 14,401（或当前角色对应值）+ “岗位题库（含通用题）” | `78,262`、`40,491` |
| `/care-test/` | 215 | `40,491`、`240` |
| `/knowledge/quiz/` | 40,491 + 15,176，且都带限定词 | 单独出现的 40,491 |
| `/knowledge/atlas/` | 40,491（题库文件合计）+ 215（care-test 自测） | “care-test 自测 40,491 题” |

### 7.2 静态断言（扩 `scripts/check-truth.mjs`）

```js
// 1) 学习中心纳入扫描
const PAGES = [
  'knowledge/quiz/index.html',
  'knowledge/atlas/index.html',
  'workspace/index.html',
  'academy/exam/index.html',
  'academy/index.html',        // 新增
  'care-test/index.html',
];

// 2) 240 的限定词改为“备选”
'240': ['考核备选', '备选池'],

// 3) 新增可计算限定词（不写死数字，从 quiz_loadable 求和）
const brokerFiles = ['quiz_generated.json', 'quiz_highorder_broker.json'];
const brokerPool = brokerFiles.reduce((n, f) => n + loadable.files[f].questions, 0); // 14,401
// workspace 页面若出现该数字，必须同段出现“岗位题库”

// 4) 永久下线
const OFFLINE_DERIVED = [
  '29,171','29171','25,513','25513','5,710','5710',
  '78,262','78262','80,972','80972',   // consumer 题次
];

// 5) 禁用文案
const BANNED_PHRASES = [
  '题库全景', '角色题次', '180 题统一题库', '7 维 × 5 题',
];
```

### 7.3 运行时断言（新增 `scripts/test_quiz_numbers.mjs`，jsdom）

> 所有期望值从 `data/truth.json` / `data/quiz_loadable.json` **现读**，禁止写死 240/120/215/14,401；否则 #541 或题库更新后测试会假失败。

```js
// academy?domain=TRANSACTION
assert($('#academyQuizBig').textContent.startsWith('240'));
assert($('#academyQuizTotal').textContent === '240');
assert($('#academyQuizCount').textContent === '240');
assert(!document.body.textContent.match(/40,491|15,176|78,262|215|30/));

// academy?domain=DECOR
assert($('#academyQuizBig').textContent.startsWith('120'));

// academy?domain=SPECIAL
assert($('#academyQuizBig').textContent.startsWith('240'));  // 不再是 30

// workspace
const broker = loadable.files['quiz_generated.json'].questions
             + loadable.files['quiz_highorder_broker.json'].questions; // 14,401
assert($('#ws-quiz-count').textContent === broker.toLocaleString('en-US'));

// care-test
assert($('#intro-total-count').textContent === truth.summary.self_test_total.toLocaleString());

// atlas
assert($('#quizHowNum').textContent === truth.summary.self_test_total.toLocaleString()); // 215，不是 40,491
assert($('#quizStatNum').textContent === truth.summary.quiz_files_total.toLocaleString());

// knowledge/quiz
const head = document.querySelector('.wrap .head').textContent;
assert(head.includes('40,491') && head.includes('15,176'));
assert(/题库文件合计/.test(head) && /唯一题干/.test(head));
```

### 7.4 验收命令

```bash
python3 scripts/build_truth.py --print-caliber   # 四口径不变：40491/15176/215/240
node scripts/check-truth.mjs                      # 扩展后必须通过
node scripts/test_truth_loader.js                 # LEGACY_MAP 同步
node scripts/test_truth_loader_inline.js          # 14 份内联副本同步
node scripts/test_quiz_numbers.mjs                # 新增：运行时数字断言
node scripts/inline_truth_loader.js --check       # 14 页无漂移
node scripts/gen_academy_counts.mjs --check       # 课程数不动，仍通过
```

CI 接入点：`deploy.yml` 里 `node scripts/test_truth_loader_inline.js` 同一段追加 `node scripts/test_quiz_numbers.mjs`；`ci.yml` 的 `data-contract` job 已经跑 `check-truth.mjs`，无需新增 job。

---

## 八、与 #541（端侧接入 126 门岗位课）的时序

先说结论：**126 门课是“课程数”，240/215/40,491 是“题库数”，两者是不同对象，不能同批改、不能同屏比。** 本仓当前 `data/academy-counts.json` 仍是 `core_courses: 12`、`core_chapters: 58`，126 门课尚未落库。

| 数字 | #541 上线后是否变化 | 现在（本批）动作 | 上线后动作 |
|------|--------------------|------------------|-----------|
| 12 门核心课 / 58 章 | **会变**（预期变为 126 门及对应章节） | **不动**，继续读 `academy-counts.json` | 跑 `gen_academy_counts.mjs` 重算；页面自动跟随 |
| 126 门岗位课 | 上线才有 | **不要预写 126**，不要放进“考核题库”卡片 | 用独立卡片“岗位课程 126 门”，与题库数字分栏 |
| 240（交易考核池） | 仅当 #541 新增岗位专属考核题才会变 | 现在改文案为“通用考核备选池 240”；保留 `build_exam_metrics()` 自动计算 | 若新增岗位专属池，新增字段 `exam_pool_<position>`，**不要覆盖 240** |
| 120（家装池 / 交易单次） | 不直接变 | 现在拆分语义 | 不变 |
| 215（care-test） | 仅当 `quiz.json` / `quiz_decor.json` 被改才变 | 现在绑定 truth | 若课程配套题并入这两文件，重建 truth 后自动跟随 |
| 40,491 / 15,176 | 仅当 16 个题库文件增删才变 | 只保留在知识库页，双数并列 | 重建 `build_truth.py` + `build_quiz_shards.py` 后自动跟随 |
| 14,401（工作台） | 若 126 门课带新题并入 BROKER 两个文件则会变 | 现在改成“岗位题库”并动态读 `quiz_loadable.json` | 自动跟随，测试不得写死 |
| 78,262 | 永远不变（也不该存在） | 删除 | 不再出现 |

**等课程上线才能改的，只有“课程门数/章节数”这一类；题库数字现在就能定口径。** 反过来，如果 #541 的 126 门课会同时扩充题库，那么 40,491 / 15,176 / 14,401 必须等数据重建后再验收，不能在本批写死任何期望值——这也是验收脚本必须“现读数据”的原因。

---

## 九、需要生哥拍板的三件事

1. **学习中心“题库全景 / 角色题次”面板：删除还是迁移？**
   推荐删除，只在 `/knowledge/quiz/` 保留技术口径。若保留，必须删角色题次、改双数并列，并移到知识库页。
2. **240 的对外文案选哪种？**
   A（推荐）：“考核备选 240 道 · 单次 10–120 题”；
   B：只显示“单次 120 题”，把 240 降为内部指标。
   推荐 A，因为 240 是真实可抽的池，B 会让“题库只有 120 道”成为新的误读。
3. **40,491 是否继续对外？**
   推荐：仅 `/knowledge/quiz/` 与 `/knowledge/atlas/` 保留，且必须与 15,176 并列、标“题库文件合计（技术口径）”；学习中心与工作台一律不出现。

---

## 十、附：证据与复现

```bash
# 1) 四口径现状
python3 scripts/build_truth.py --print-caliber
# → quiz_files_total=40491 quiz_unique_total=15176 self_test_total=215 exam_cap=240

# 2) 考核池实测（内嵌 120 + quiz.json 每维取 10，题干零重叠 = 240）
python3 - <<'PY'
import re, json, collections
s = open('academy/exam/index.html', encoding='utf-8').read()
start = s.index('var EXAM_DB = {')
end = s.index('//  家装领域题库', start)
parts = re.split(r"'(DIM-\d|SOFT-\d)':\s*\{", s[start:end])
hard = {parts[i]: len(re.findall(r"\{ q:", parts[i + 1])) for i in range(1, len(parts), 2)}
q = json.load(open('data/v3/quiz.json'))['questions']
per = collections.Counter(x['dim_code'] for x in q)
print('hard', hard, 'sum', sum(hard.values()))
print('qbank/dim', dict(per))
PY

# 3) 78,262 的来源
python3 -c "
import json
r=json.load(open('data/truth.json'))['quiz']['roles_distribution']
print('BROKER =', sum(r[k] for k in ['buyer','seller','renter','landlord']))
print('NEW_HOME =', sum(r[k] for k in ['buyer','landlord','renter','seller']))
print('ALL tag hits =', sum(r.values()))"

# 4) 14,401 的来源
python3 -c "
import json
f=json.load(open('data/quiz_loadable.json'))['files']
print(f['quiz_generated.json']['questions'] + f['quiz_highorder_broker.json']['questions'])"

# 5) 闸门现状（会通过，证明未覆盖 academy）
node scripts/check-truth.mjs
```

**附注（非本批范围，但同页可见）**：`/academy/exam/` 的资产运营、后市场、特殊居住三个域，文案写“每维随机抽 5 题”，代码实际 `EXAM_Q_PER_DIM=10`；家装的 meta 写“7 维”，实际渲染 12 维。这两处属于同一类“文案与代码不同步”，建议随第 11、14 项一起修。
