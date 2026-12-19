PENDING_REVIEW

# LS11-107 + LS11-108 推送说明

## 0. 已知参数

| 项 | 值 |
|---|---|
| 交付基线 | `cb7ae8ceddfbfe8c9d3ecc80871eaec3d8ba13ac`（main #514） |
| 前置提交 | `cb7ae8c`（bundle 增量包依赖） |
| 提交 1（107） | `16175800d0a3f3c10f50cc97cdab44414d5a0a1b` |
| 提交 2（108） | `e18849b1274e2e9283353cc50be65cbbb3e5d99a` |
| bundle | `LS11-107-108.bundle`，9,107 B，sha256 `44b50633810ef1e5cf98bb275f8294885cf6b331b4c14051bf577e16ee8f1fca` |
| patch | `LS11-107-108.patch`，23,182 B，sha256 `6ea94cbf18b0a3b49868e5ee725afcf95279544b95edb2f8b184ad6384c5122f` |
| 目标分支 | `feat/ls11-107-108` |

bundle 为增量包，前置提交是 `cb7ae8c`；当前 main 可以已前进，只要对象库中存在该提交即可 fetch。

## 1. 从 bundle 取两提交

在 `fengsheng-tasks` 仓库根目录：

```bash
BUNDLE=/trae/shared/agv2_6b2f11dec496d745d2025214df11a242eb5ed882/w1-107-108/LS11-107-108.bundle

git fetch origin
git cat-file -e cb7ae8ceddfbfe8c9d3ecc80871eaec3d8ba13ac^{commit} 2>/dev/null \
  || git fetch origin cb7ae8ceddfbfe8c9d3ecc80871eaec3d8ba13ac

git fetch "$BUNDLE" HEAD:refs/heads/feat/ls11-107-108
git switch feat/ls11-107-108
```

确认两个提交、未 squash：

```bash
git log --oneline --reverse cb7ae8c..HEAD
# 1617580 perf(academy): LS11-107 岗位区首屏拆包/延迟/骨架
# e18849b feat(academy): LS11-108 考试刷新草稿恢复

git rev-list --count cb7ae8c..HEAD   # 2
git diff --name-only cb7ae8c..HEAD   # academy/exam/index.html + scripts/test_learning_loop_closure.mjs
```

## 2. 推送到远端并开 PR

```bash
git push -u origin feat/ls11-107-108
gh pr create \
  --base main \
  --head feat/ls11-107-108 \
  --title "perf/feat(academy): LS11-107 首屏性能 + LS11-108 刷新草稿" \
  --body-file /trae/shared/agv2_6b2f11dec496d745d2025214df11a242eb5ed882/w1-107-108/PR-BODY.md
```

PR 描述保留两组验收：干净 `cb7ae8c` 单包、`103→107` 叠加。

## 3. 103→107 叠加复验

若 LS11-103 先合或先应用，按下面顺序复验；关键点是先 `git add -A`，再 `--3way`：

```bash
P103=/trae/shared/agv2_6b2f11dec496d745d2025214df11a242eb5ed882/20261219_ls11-103-clean-base/LS11-103_legacy_decor.clean.patch
P107=/trae/shared/agv2_6b2f11dec496d745d2025214df11a242eb5ed882/w1-107-108/LS11-107-108.patch

git switch -c verify/ls11-107-108-on-103 cb7ae8c
git apply --check "$P103" && git apply "$P103"
git add -A
git apply --3way "$P107"       # 期望 rc 0，无冲突标记
git diff --check               # 期望 rc 0

grep -n '^<<<<<<<\|^>>>>>>>' academy/exam/index.html   # 期望无输出
```

`startExam()` 处为语义并集：103 的 `legacyNote.hidden` 与 108 的 `saveExamDraft()` 同时保留。

叠加树验收（Node v20.19.4）：

| 项 | 期望 |
|---|---|
| `node --test scripts/test_learning_loop_closure.mjs` | 12/12 |
| `node tests/arch-validation.test.js` | 72/72 |
| 103 套件内部计数 | 17/17 |
| `node --test tests/` | 57/57 |

108 的测试白名单只补 `saveExamDraft`、`clearExamDraft`、`hideExamDraftPrompt` 3 个函数，未放宽断言；修复前该用例报 `saveExamDraft is not defined`。

## 4. 合并前闸门

全部使用 Node **v20.19.4**：

```bash
npx -y node@20.19.4 --test scripts/test_learning_loop_closure.mjs  # 期望 12/12
npx -y node@20.19.4 tests/arch-validation.test.js                  # 期望 72/72
npx -y node@20.19.4 --test tests/                                  # 期望 56/56
node scripts/check_data_contract.py                                # 本单不动 data/，按仓库常规跑
node scripts/smoke_test_worker.mjs                                 # 本单不动 Worker，按仓库常规跑
```

103 叠加树额外跑：

```bash
npx -y node@20.19.4 --test tests/                                  # 期望 57/57
```

## 5. 干净 clone 复核（可选）

```bash
git clone --no-local <repo> /tmp/ls11-clean
cd /tmp/ls11-clean
git fetch "$BUNDLE" HEAD:refs/heads/bundle-verify
git switch bundle-verify
git log --oneline --reverse cb7ae8c..HEAD
git rev-list --count cb7ae8c..HEAD   # 期望 2
git status --porcelain               # 期望为空
sha256sum academy/exam/index.html
# 期望 6ba85e7cbcaba2fda6a8161f3928f11ed4a83d7a7c4c76ea3ef5e34e70ce2a84
sha256sum scripts/test_learning_loop_closure.mjs
# 期望 f6ec936a8680a137be80a34eb1cd7c193f7c634aff65712ee04bd6441baf85b9
```
