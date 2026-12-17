PENDING_REVIEW

# LS11-107 + LS11-108 推送说明

## 0. 已知参数

| 项 | 值 |
|---|---|
| 交付基线 | `208c064d607834e1c7f047eee41116692c829c07`（当前 main） |
| 102 兼容基线 | `ba03bc7c08bfe13f4f1eddf9a152b294090a8ca2`（LS11-102 v3） |
| 提交 1（107） | `91e099ae48d0c9fe26c0772114314d58ac668968` |
| 提交 2（108） | `202bdaddb019f3f44cd2c8161d7e65bd9b53558b` |
| bundle | `LS11-107-108.bundle`，6,532 B，sha256 `f58e12e99ddfaf605fd217d1902b035c1e95e1da718fbf44fc0eeedb5c0bdc3c` |
| patch | `LS11-107-108.patch`，22,338 B，sha256 `fc70c10fae5cb84467916ee1dd77010ad688b6be42014b7bd2240d75b6355aef` |
| 目标分支 | `feat/ls11-107-108` |

bundle 为增量包，前置提交是 `208c064`（main），需在已有该提交的仓库中 fetch。

## 1. 从 bundle 取两提交

在 `fengsheng-tasks` 仓库根目录：

```bash
BUNDLE=/trae/shared/agv2_6b2f11dec496d745d2025214df11a242eb5ed882/w1-107-108/LS11-107-108.bundle

git fetch origin main
git rev-parse origin/main   # 期望 208c064d607834e1c7f047eee41116692c829c07
git fetch "$BUNDLE" HEAD:refs/heads/feat/ls11-107-108
git switch feat/ls11-107-108
```

确认两个提交、未 squash：

```bash
git log --oneline --reverse 208c064..HEAD
# 91e099a perf(academy): LS11-107 岗位区首屏拆包/延迟/骨架
# 202bdad feat(academy): LS11-108 考试刷新草稿恢复

git rev-list --count 208c064..HEAD   # 2
git diff --name-only 208c064..HEAD   # 仅 academy/exam/index.html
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

PR 描述必须保留两条验证基线：`208c064` 与 `ba03bc7`。

## 3. 102 先合后的复验（patch 应用）

若 LS11-102 先合入 main，用同一 patch 在 `ba03bc7` 上复验：

```bash
# 取 102 v3 bundle
find /trae/shared -path '*w1-102/LS11-102_v3.bundle'
git fetch "$B102" HEAD:refs/heads/base102
git switch -c verify/ls11-107-108-on-102 base102

git apply --check /trae/shared/agv2_6b2f11dec496d745d2025214df11a242eb5ed882/w1-107-108/LS11-107-108.patch
# 期望 exit 0
git apply /trae/shared/agv2_6b2f11dec496d745d2025214df11a242eb5ed882/w1-107-108/LS11-107-108.patch
# 期望 276 insertions / 37 deletions
```

注意：`git fetch <bundle> HEAD:base102` 前若要满足 bundle 前置 `c90c324`，在浅克隆中先 `git fetch origin c90c324...`。

## 4. 合并前闸门

```bash
npx -y node@20 tests/arch-validation.test.js   # 期望 72/72
npx -y node@20 --test tests/                   # 期望 41 pass / 0 fail
node scripts/check_data_contract.py            # 本单不动 data/，按仓库常规跑
node scripts/smoke_test_worker.mjs             # 本单不动 Worker，按仓库常规跑
```

## 5. 干净 clone 复核（可选）

```bash
git clone --no-local <repo> /tmp/ls11-clean
cd /tmp/ls11-clean
git fetch "$BUNDLE" HEAD:refs/heads/bundle-verify
git switch bundle-verify
git log --oneline --reverse 208c064..HEAD
git status --porcelain
sha256sum academy/exam/index.html
# 期望 6ba85e7cbcaba2fda6a8161f3928f11ed4a83d7a7c4c76ea3ef5e34e70ce2a84
```
