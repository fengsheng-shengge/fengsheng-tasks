# 题量口径修正交付单（2026-12-21）

> 基线：`main@57c64fe`（当前工作分支 `trae/agent-61312d2189faf361`，未提交、未推送）
> 补丁：[20261221_quiz_caliber_fix.patch](computer:///workspace/fengsheng-tasks-qwn25my8/docs/20261221_quiz_caliber_fix.patch)
> 隔离：#559 的 `academy/pack/`、`academy/dimensions/`、`data/academy-pk-bk-dim2.json` **零改动**（补丁中不含这些路径）

---

## 一、改动清单

| 文件 | 改动 |
|------|------|
| `academy/index.html` | 删除「题库全景 / 角色题次」面板与渲染脚本；240/120 改为「考核备选池」；新增单次组卷文案；SPECIAL 回退 240 |
| `academy/exam/index.html` | 家装 7 维→12 维；180 题统一题库→240 道考核备选；资产/后市场/特殊居住「抽 5 题」→「抽 10 题」 |
| `workspace/index.html` | 「当前岗位可练」→「当前岗位题库（含通用题；本次抽 5 题）」 |
| `care-test/index.html` | `SELF_TEST_TOTAL` 以 `truth.summary.self_test_total` 为准，215 仅作 fallback |
| `knowledge/quiz/index.html` | 40,491 改称「条题目记录（跨岗位重复计入）」，与 15,176 并列并标「题库文件技术口径」 |
| `knowledge/atlas/index.html` | 删除页面脚本对 `#quizHowNum` 的写入，改由 truth-loader 单一写入 215；chips「考核上限」→「考核备选」 |
| `assets/truth-loader.js` | `quizHowNum → summary.self_test_total`；删除 `qeTotal`；SPECIAL 归一到 `exam_transaction_max_questions` |
| 14 个内联页 | 由 `scripts/inline_truth_loader.js` 重生成，loader 块逐字同步；atlas 纳入工具清单（13→14） |
| `scripts/build_truth.py` | 新增 `transaction_per_paper_questions=120`、`decor_per_paper_questions=60`；修正 240 的语义注释 |
| `data/truth.json` | 重新生成（仅新增字段、note、generated_at；题库源未动） |
| `scripts/check-truth.mjs` | 扫描页加 `academy/index.html`；240 限定词改「考核备选/道备选」；禁 `78,262/80,972`；禁「题库全景/角色题次/180 题统一题库/7 维 × 5 题」；新增 I-3b 单次组卷断言；扫描时剔除可执行 script（保留 JSON-LD），避免 JS 配置误报 |
| `scripts/test_truth_loader.js` | LEGACY_MAP 同步：`quizHowNum→self_test_total`，删 `qeTotal` |
| `scripts/test_truth_loader_inline.js` | 页面清单 13→14（含 atlas）；`quizHowNum` 期望改 215；DECOR/SPECIAL 期望改为现读 truth（SPECIAL=240）；新增 academy 无 40,491/78,262、面板已下线、atlas 215 断言 |
| `scripts/test_quiz_numbers.mjs` | **新增**：8 条静态口径回归，全部现读 `truth.json` / `quiz_loadable.json`，不写死数字 |
| `.github/workflows/deploy.yml` | 在同一测试步骤追加 `node --test scripts/test_quiz_numbers.mjs` |

---

## 二、最终页面行为

| URL | 显示 |
|-----|------|
| `/academy/` | 交易「考核备选 240 道 · 单次 10–120 题」；家装「考核备选 120 道 · 单次 60 题」；资产/后市场/特殊居住「240 道 · 单次 10–120 题」 |
| `/academy/exam/` | 交易「共 240 题 · 每维 20 题备选抽 10 题」；家装「共 120 题 · 每维 10 题备选抽 5 题」；meta 240 道考核备选、家装 12 维 |
| `/workspace/` | 「当前岗位题库 14,401 道（含通用题；本次抽 5 题）」 |
| `/care-test/` | 「care-test 自测题库 215 道（交易 180 / 家装 35）」 |
| `/knowledge/quiz/` | 「16 个题库文件 · 40,491 条题目记录（跨岗位重复计入）；去重后 15,176 道唯一题干；技术口径」 |
| `/knowledge/atlas/` | 题库文件合计 40,491；care-test 自测 215（单一写入者） |

已从六页彻底移除：`78,262`、`80,972`、`题库全景`、`角色题次`、`180 题统一题库`、`7 维 × 5 题`。

---

## 三、测试结果（本地全绿）

| 命令 | 结果 |
|------|------|
| `python3 scripts/build_truth.py` | ✅ 四口径 40,491 / 15,176 / 215 / 240；新增单次 120 / 60 |
| `node scripts/check-truth.mjs` | ✅ 四口径一致，五条不变量通过，六页无内部口径泄漏 |
| `node scripts/test_truth_loader.js` | ✅ 41/41 |
| `node scripts/test_truth_loader_inline.js` | ✅ 130/130（14 页内联块逐字一致） |
| `node --test scripts/test_quiz_numbers.mjs` | ✅ 8/8 |
| `node scripts/inline_truth_loader.js --check` | ✅ 14 最新，0 漂移，0 缺失 |
| `node scripts/gen_academy_counts.mjs --check` | ✅ 课程数未动：12 门 / 58 章 |
| `python3 scripts/check_data_contract.py` | ✅ 数据契约通过 |
| `python3 scripts/build_quiz_shards.py --check` | ✅ 分片与源题库一致（35 个文件） |
| jsdom 运行时抽查 | ✅ TRANSACTION 240/240/240 + 单次 10–120；DECOR 120/120/120 + 单次 60；SPECIAL 240 + 单次 10–120 |

---

## 四、最终页面哈希（sha256）

```
d6e77c8ad8f3d5eb275f9906cedb5b96738d1c4d7aac699c31a0a31157667ee8  academy/index.html
9eba8fad9d1819810ffc7db630c1260ca40d560d82a592cb5ea7293218b56be8  academy/exam/index.html
8389c68d7e6edfd71b151f3a068a4ec1529a59cccef4f8520eeb5a914861dffb  workspace/index.html
324d64d9dae7c1857c1d0fc429e69a8620576eb057a3781c374be881d49fe3c0  care-test/index.html
036918aca2f215f8b31e0938b43b3405ffcf1b2c1b5bf3ea0852d6201de4ae55  knowledge/quiz/index.html
20d98eda009627679b37317f0f25214dc49bdc3e8ed7bfbff5791c890fafe292  knowledge/atlas/index.html
be48d2bceb5edc53223e2c7eff124dbeb41b017e3433c3bb90f0744889aa4d98  assets/truth-loader.js
63d2de29e8e8e980c74a943807e807b2778b8ec69bf900962086efe556cda3c7  data/truth.json
```

---

## 五、生产验收命令

部署完成后执行（`BASE` 换成正式域名）：

```bash
BASE=https://fengsheng.tech

# 1) 学习中心：240 备选 + 单次；不得出现 40,491 / 78,262
curl -fsS "$BASE/academy/" | grep -o "考核备选 240 道 · 单次 10–120 题" | head -1
curl -fsS "$BASE/academy/" | grep -c "40,491\|78,262\|题库全景\|角色题次"   # 期望 0

# 2) 考核页：240 备选 / 家装 12 维；旧口径为 0
curl -fsS "$BASE/academy/exam/" | grep -o "240 道考核备选题" | head -1
curl -fsS "$BASE/academy/exam/" | grep -o "家装 12 维 × 5 题" | head -1
curl -fsS "$BASE/academy/exam/" | grep -c "180 题统一题库\|7 维 × 5 题"     # 期望 0

# 3) 工作台：岗位题库（含通用题）
curl -fsS "$BASE/workspace/" | grep -o "当前岗位题库" | head -1
curl -fsS "$BASE/workspace/" | grep -c "当前岗位可练"                       # 期望 0

# 4) care-test：215 绑定 truth
curl -fsS "$BASE/care-test/" | grep -o 'data-truth="summary.self_test_total"[^>]*>215' | head -1

# 5) 知识库：40,491 与 15,176 并列 + 技术口径
curl -fsS "$BASE/knowledge/quiz/" | grep -o "题库文件技术口径" | head -1
curl -fsS "$BASE/knowledge/quiz/" | grep -o "跨岗位重复计入" | head -1

# 6) atlas：#quizHowNum 必须是 215（用无头浏览器跑运行时）
CHROME=${CHROME:-google-chrome}
"$CHROME" --headless=new --disable-gpu --virtual-time-budget=6000 \
  --dump-dom "$BASE/knowledge/atlas/" | grep -o 'id="quizHowNum">215<' | head -1

# 7) 家装切换：120 备选 + 单次 60
"$CHROME" --headless=new --disable-gpu --virtual-time-budget=6000 \
  --dump-dom "$BASE/academy/?domain=DECOR" | grep -o "120<small>道备选</small>" | head -1
"$CHROME" --headless=new --disable-gpu --virtual-time-budget=6000 \
  --dump-dom "$BASE/academy/?domain=DECOR" | grep -o "单次 60 题" | head -1

# 8) 服务端闸门（在仓库根目录）
node scripts/check-truth.mjs
node --test scripts/test_quiz_numbers.mjs
node scripts/test_truth_loader_inline.js
node scripts/inline_truth_loader.js --check
```

判定标准：1–7 全部有且仅有所期望输出；`grep -c` 的禁数项均为 `0`；第 8 组全部退出码 0。

---

## 六、未做 / 待确认

- 未提交、未推送、未部署；工作区保留全部改动与补丁文件。
- `data/v3/quiz*.json`、`data/v3/qbank/*`、`data/entries.json`、`data/academy-counts.json` 未改。
- #559 的三个路径未改。
- 126 门岗位课（#541）上线后，课程门数走 `gen_academy_counts.mjs` 重算；题库数字由 `build_truth.py` 自动跟随，本批测试已全部现读数据，不会因数字变化假失败。
