# T11 · B 口径增量补丁（基于 #387 head `ec9ac75`）

- 基线：`ec9ac75`（#387 head）
- 分支：`feat/t11-caliberB`
- 提交：`70f37b4`
- 状态：本地已提交、未推送（推送任务会更新 #387）

## 1. 补丁

- 路径：`/trae/shared/agv2_6b2f11dec496d745d2025214df11a242eb5ed882/stage0-t11-20261215/patch_T11_caliberB_20261215.patch`
- SHA-256：`0f3ff90d6970c438e07582e951e0167e5887d0d033ee2745f90e2e702c2757aa`
- 大小：43,493 bytes
- apply check（`ec9ac75` 临时 worktree）：**PATCH APPLIES CLEANLY to ec9ac75**

diff stat（`ec9ac75..70f37b4`）：

```
 about/index.html           |   2 +-
 academy/exam/index.html    |   2 +-
 academy/index.html         |   2 +-
 agent-academy/index.html   |   2 +-
 assets/truth-loader.js     |   2 +-
 care-test/index.html       |  13 +++--
 data/truth.json            |  36 ++++++++++++
 dictionary/index.html      |   2 +-
 index.html                 |   2 +-
 knowledge/atlas/index.html |  66 +++++++++++----------
 knowledge/index.html       |   2 +-
 knowledge/quiz/index.html  |  10 ++--
 scene/index.html           |   2 +-
 scripts/build_truth.py     |  19 +++++-
 scripts/check-truth.mjs    | 140 ++++++++++++++++++++++++++++++++++-----------
 toolkit/index.html         |   2 +-
 workspace/index.html       |  33 +++++------
 wotu/index.html            |   2 +-
 18 files changed, 241 insertions(+), 98 deletions(-)
```

## 2. 改动清单

| 文件 | 改动 |
|---|---|
| `data/truth.json` / `scripts/build_truth.py` | 新增字段契约：`quiz/summary.knowledge_quiz_total=40,491`、`knowledge_quiz_unique=15,176`、`quiz_top_roles`（前 2：买家 29,171 / 卖家 25,513）、`quiz_top_domains`（前 1：资产持有与运营 5,710）；全部由同一次构建从题库文件派生 |
| `knowledge/quiz` | 头部改为「16 个题库 · 40,491 题（题库文件合计）；去重后 15,176 道唯一题干」；岗位 TOP / 域题量保留并标「岗位 TOP 题量」「该域题量」；删除「从 215 道自测题」，页面不再出现 215 |
| `knowledge/atlas` | 题库速览重写：40,491「题库文件合计」/ 15,176「唯一题干」/ 29,171、25,513「岗位 TOP 题量」/ 5,710「该域题量」/ 215「care-test 自测」/ 240「考核上限」；移除按 40,491 计算的百分比与未定义派生数；学习者卡片改为「care-test 自测 215 题」 |
| `workspace` | 移除全站总量替换逻辑；新增「5 分钟小测（当前岗位可练 X 题）」，X 在题库加载后按当前岗位 base+high 运行时计算（经纪人实测 14,401） |
| `care-test` | 头部改为「7 个维度 · care-test 自测可练 215 题」；footer 同步该口径，不再展示按 domain 的裸题量 |
| `scripts/check-truth.mjs` | 收紧验收：所有题量数字必须带限定词（40,491→题库文件合计；15,176→唯一题干；29,171/25,513→岗位 TOP；5,710→该域题量；215→care-test 自测；240→考核上限）；knowledge/quiz 禁 215；atlas 必须齐六个限定词、题库速览禁 `%`/`pct`、必须使用 truth 岗位/域字段；新增 knowledge_quiz_total/unique 与 TOP 契约一致性校验 |
| `assets/truth-loader.js` + 13 页内联 | 仅把注释示例里的 215 改为「40,491 题（题库文件合计）」并重生成内联（为满足 `test_truth_loader_inline` 的字节一致契约）。`academy/index.html` 只变这 1 行内联注释，无任何 T13 业务/映射改动 |

## 3. 自测输出

```text
$ node scripts/check-truth.mjs
[四口径] 40491 / 15176 / 215 / 240
knowledge_quiz_total : 40491（题库文件合计，T13 题库全景）
knowledge_quiz_unique: 15176（唯一题干）
岗位 TOP 题量        : [{"role":"buyer","questions":29171},{"role":"seller","questions":25513}]
该域题量             : [{"domain":"资产持有与运营","questions":5710}]
=== 结果 ===
✅ 四口径一致，五条不变量通过，五页无内部口径泄漏   (exit 0)

$ node scripts/test_truth_loader_inline.js --quiet
内联修复回归测试: 122/122 ✅
🎉 全部通过 — 内联产物安全、完整、与源文件同步

$ node scripts/test_atlas_progressive_loading.js
13 passed, 0 failed

$ python3 scripts/build_truth.py（连跑两次）
✅ truth.json 无变化（跳过写入）
✅ quiz_loadable.json 无变化（跳过写入）
```

jsdom 实渲染补充核验（真实题库数据）：

```
PASS atlas 四口径（40,491/15,176/215/240）
PASS atlas 岗位 TOP 题量 29,171 / 25,513
PASS atlas 该域题量 5,710
PASS atlas 无占比
PASS quiz 文件合计/唯一题干
PASS quiz 岗位 TOP 题量 / 该域题量
PASS quiz 无 215
PASS workspace 当前岗位可练 14,401 题 / 无全局 40,491
PASS care-test 自测可练 215 题
```

`data/entries.json`、`data/domains/*` 相对 `ec9ac75` 零改动。

## 4. 说明

- `check-truth` 的“全站”范围为 C6 五页；`academy/index.html` 按本单要求归 T13，不纳入禁数扫描（其 `#qeTotal` 映射与 `#qeUnique` 由 T13 接 `knowledge_quiz_total` / `knowledge_quiz_unique`）。
- 扫描时剔除 HTML 注释、JS/CSS 块注释与 SVG（`viewBox` 的 240 不是题量）；范围内不出现裸题量。
- 未推送；推送后请更新 #387。
