---
name: "truth-loader"
description: "单一事实源驱动全站数字。扫描并修复产品页面硬编码数字、注入 truth-loader.js 动态化、验证 truth.json 对齐、设计数据新鲜度徽章。Invoke when user reports page numbers are stale, new product page needs dynamic numbers, or after rebuild_all.py."
---

# Truth Loader — 单一事实源动态化流水线

## 什么时候调用

| 场景 | 典型触发信号 |
|------|-------------|
| 用户反馈页面数字不准 | "hero 区题库数还是旧的 120 道 / 词条数 6,344+ 但实际 6,368" |
| 新增产品页面上线 | 新建 page.html，需要动态化词条数/题库数/域数等核心指标 |
| truth.json 重建后验证 | 跑了 `rebuild_all.py` → `build_truth.py`，需要全站对齐检查 |
| 批量修复漂移 | 多业务模块页面存在不同口径的硬编码数字 |
| 数据新鲜度徽章 | 想让页面底部显示"数据更新于 YYYY-MM-DD" |

**不调用的场景**：原型/内部文档/历史报告（prototype、风声管理、工单、design-prototype 等目录）；meta description（`<meta>` 标签里不能放 `<span>`）。

---

## 核心架构

```
采集 JSON → sync_batch.py --apply → rebuild_all.py → build_truth.py
                                                         ↓
                                                  data/truth.json
                                                         │
  ┌─────────────────────────────────────────────────────┼─────────────────────────────┐
  │                                                     │                             │
  │  所有产品页面                                        │  truth-loader.js            │
  │  ├─ <span data-truth="summary.entries_total">6,368</span>                     │
  │  ├─ <span id="quizStatNum">40,491</span>         ← legacy id 自动兼容        │
  │  └─ <span data-truth-badge></span>               ← 数据新鲜度徽章              │
  │                                                     │                             │
  │  </body> 前引用:                                    │  IIFE 闭包 + 单飞 fetch    │
  │  <script src="/assets/truth-loader.js"></script>   │  + 缓存 + 失败 fallback    │
  └─────────────────────────────────────────────────────┴─────────────────────────────┘
```

## truth.json 关键路径映射表

前端用点号路径取值（truth-loader 内 `getTruthAtPath`）：

| 路径 | 值 | 说明 |
|------|---|------|
| `summary.entries_total` | 6368 | 词条总数 |
| `summary.domains_count` | 37 | 知识域数 |
| `summary.quiz_total_questions` | 40491 | 题库总数 |
| `summary.quiz_files_count` | 16 | 题库文件数 |
| `summary.word_count_estimate` | 3072683 | 字数估计（转 wan 格式用） |
| `summary.domain_counts.客户解码` | 73 | 特定域的词条数 |
| `summary.domain_counts.家装服务` | 348 | — |
| `summary.authority_counts.official` | 1796 | 权威来源分布 |
| `meta.generated_at` | "2026-12-08" | 数据新鲜度徽章用 |
| `quiz.roles_distribution` | {...} | 按 consumer role 聚合的题库题数 |
| `quiz.domains_distribution` | {...} | 按 domain 聚合的题库题数 |

## truth-loader.js API

已存在于 `/assets/truth-loader.js`，IIFE 闭包 + 单飞 fetch，失败自动 fallback 页面硬编码不白屏。

### data-truth 标记（新推荐）

```html
<!-- 默认千分位整数格式 -->
<span data-truth="summary.entries_total">6,368</span> 条词条

<!-- 万字格式（3072683 → "307.3"） -->
<span data-truth="summary.word_count_estimate" data-format="wan">307.3</span> 万字

<!-- 原样输出（域内词条数是小整数） -->
<span data-truth="summary.domain_counts.客户解码" data-format="none">73</span>条

<!-- 数据新鲜度徽章（自动渲染绿点 + generated_at） -->
<span data-truth-badge></span>
```

### legacy id 兼容（已有页面）

truth-loader 内置 LEGACY_MAP，下列 id 自动映射：

| id | truth 路径 | 页面 |
|----|-----------|------|
| `dictStatNum` | `summary.entries_total` | knowledge |
| `dictDomainStatNum` | `summary.domains_count` | knowledge |
| `quizStatNum` | `summary.quiz_total_questions` | knowledge |
| `quizStatModules` | `quiz.files_count` | knowledge |
| `academyQuizCount` | `summary.quiz_total_questions` | academy |
| `academyQuizBig` | `summary.quiz_total_questions` | academy |
| `qeTotal` | `summary.quiz_total_questions` | academy |
| `kbEntryCountLabel` | `summary.entries_total` | workspace |

## 3 步标准改造流程

### Step 1 — 扫描识别

```bash
cd /workspace/fengsheng-tasks && python3 << 'PYEOF'
import json, re, os

with open("data/truth.json") as f:
    t = json.load(f)

BASE, DOM, QUIZ, FILES = (
    t["summary"]["entries_total"],       # 6368
    t["summary"]["domains_count"],       # 37
    t["summary"]["quiz_total_questions"], # 40491
    t["summary"]["quiz_files_count"],     # 16
)

# 排除原型/内部/历史
SKIP = {"prototype", "风声管理", "docs", "工单", "design-prototype*",
        "fengsheng-ops-report*", "fengsheng-conversion*", "lib"}

# 排除非核心指标上下文
NOISE = ["朋友圈", "民法典", "第\\d+条", "保留", "历史", "合同", "场景描述",
         "道精简", "测评题", "条客户解码词条", "关键词", "防刷"]

PAGES = []
for root, dirs, files in os.walk("."):
    dirs[:] = [d for d in dirs if d not in SKIP and not d.startswith(".")]
    for f in files:
        if f.endswith(".html") and "baidu_verify" not in f:
            PAGES.append(os.path.join(root, f))

for page in sorted(PAGES):
    html = open(page, encoding="utf-8").read()
    issues = []
    for m in re.finditer(r'(\d[\d,]*)\s*(条(?:专业|循证)?词条|道(?:题库)?|个?知识域)', html):
        raw = m.group(1).replace(",", "")
        try: num = int(raw)
        except: continue
        ctx = html[max(0,m.start()-30):min(len(html),m.end()+30)]
        if any(re.search(n, ctx) for n in NOISE): continue
        # 已有 data-truth 或 legacy id 标记的跳过
        if m.group(0).startswith('<span id=') or f'data-truth="{num}"' in html: continue
        expected = {m.group(2): BASE, m.group(2).replace("条","条"): QUIZ,
                    m.group(2): DOM}.get(m.group(2), None)
        if expected and abs(num - expected) > 5:
            issues.append((m.group(2), num, expected))
    if issues:
        print(f"📄 {page}")
        for kind, num, exp in issues:
            print(f"   ❌ {kind}: {num} → truth={exp}")
PYEOF
```

### Step 2 — 改造 + 注入

```python
# 2a. 把硬编码替换为带 data-truth 标记的 span
old = "6,368 条专业词条"
new = '<span data-truth="summary.entries_total" data-format="int">6,368</span> 条专业词条'

# 2b. 注入 truth-loader.js（</body> 前）
loader = '  <script src="/assets/truth-loader.js"></script>\n'
body_pos = html.rfind("</body>")
new_html = html[:body_pos] + loader + html[body_pos:]

# 2c. meta description 里不能放 <span> — 保持硬编码（搜索引擎需要静态文本）
```

### Step 3 — 验证

```bash
# 重建 truth.json（每次跑 build_truth.py 自动刷新 meta.generated_at）
python3 scripts/build_truth.py

# 跑完整 Python 验证脚本（见上文"最终全量验证"模板）
# 检查：(1) 所有硬编码数字与 truth.json 对齐
#       (2) 所有产品页面有 truth-loader.js 或自有 fetch
#       (3) meta.generated_at 是今天
```

---

## 反模式与根因修复案例

### 反模式 #1 — JS 覆盖 hero-trust（academy 2026-12-08）

**问题**：hero-trust 有 `<span id="academyQuizCount">40,491</span>`，但 `applyDomain()` 里 `trust.textContent = '... ' + info.exam_qs + ' 道考核题'` 用 exam_qs: 120 覆盖了整个 span。

**根因**：`textContent` 抹掉了 innerHTML 结构，导致 truth-loader 永远找不到 id。

**修复**：
```js
// 错误：textContent 抹掉 span
trust.textContent = '... ' + info.exam_qs + ' 道考核题 ...';

// 正确：innerHTML 重建，保留 id span
trust.innerHTML = '... <span id="academyQuizCount">40,491</span> 道题库 · ...';
```

### 反模式 #2 — JS 对象内 exam_qs 当总数用

**问题**：`DOMAIN_LABELS.TRANSACTION.exam_qs = 120` 是 per-domain 测评题数，但 hero 文案用它当"考核题总数"。

**修复**：区分文案角色——`exam_qs` 保留为测评题数（35/120 这种小口径），题库总数统一读 truth.json `summary.quiz_total_questions`。

### 反模式 #3 — meta description 里放 span

**问题**：`<meta name="description" content="...<span data-truth=...>">` 无效。

**修复**：meta 标签保持硬编码 fallback，正文页面用 data-truth 动态化。

---

## 更新机制完整链路

```
1. 数据采集
   │  采集 JSON → sync_batch.py --apply
   ↓
2. 权威源更新
   │  rebuild_all.py（四链重建）
   ↓  尾部自动调用
3. truth.json 重建
   │  build_truth.py → data/truth.json
   │  meta.generated_at = date.today()  ← 每天自动刷新
   ↓
4. 部署
   │  deploy-trigger.txt 更新 → Worker 自动拉新
   ↓
5. 前端自动刷新
   │  所有引用 truth-loader.js 的页面
   │  → fetch('/data/truth.json?_=' + Date.now())
   │  → 更新 data-truth 元素 / legacy id / data-truth-badge
   ↓
6. 用户可见
   │  底部"🟢 数据更新于 2026-12-08"徽章
   │  所有核心指标数字自动对齐
```

---

## 目录边界

| 目录 | 是否产品页面 | 处理策略 |
|------|-------------|----------|
| `/workspace/fengsheng-tasks/*.html` | ✅ | 全部动态化 |
| `/workspace/fengsheng-tasks/knowledge/` | ✅ | 动态化 + 已有自有 fetch |
| `/workspace/fengsheng-tasks/academy/` | ✅ | 动态化 + 根因修复 JS 覆盖 |
| `/workspace/fengsheng-tasks/about/` | ✅ | 动态化 |
| `/workspace/fengsheng-tasks/toolkit/` | ✅ | 动态化 |
| `/workspace/fengsheng-tasks/care-test/` | ✅ | 动态化 |
| `/workspace/fengsheng-tasks/dictionary/` | ✅ | 动态化 |
| `/workspace/fengsheng-tasks/scene/` | ✅ | 动态化 |
| `/workspace/fengsheng-tasks/wotu/` | ✅ | 动态化 |
| `/workspace/fengsheng-tasks/agent-academy/` | ✅ | 动态化 |
| `/workspace/fengsheng-tasks/workspace/` | ✅ | 动态化 |
| `/workspace/fengsheng-tasks/prototype*/` | ❌ | 设计原型，不改 |
| `/workspace/fengsheng-tasks/风声管理/` | ❌ | 内部 PRD，不改 |
| `/workspace/fengsheng-tasks/docs/` | ❌ | 内部文档，不改 |
| `/workspace/fengsheng-tasks/工单/` | ❌ | 内部审核单，不改 |
| `home-design/index.html` | 特殊 | 1426/324/543 是家装细分口径（合同/工艺/物业），truth.json 无此维度，暂保留 |

## 资源清单

| 文件 | 位置 | 用途 |
|------|------|------|
| truth-loader.js | `/assets/truth-loader.js` | 共享动态化模块 |
| build_truth.py | `/scripts/build_truth.py` | 生成单一事实源 |
| rebuild_all.py | `/scripts/rebuild_all.py` | 四链重建 + 自动调 build_truth |
| truth.json | `/data/truth.json` | 单一事实源 |
| entries.json | `/data/entries.json` | 权威词条源（6,368 条） |
