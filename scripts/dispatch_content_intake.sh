#!/usr/bin/env bash
# 自动化（GITHUB_TOKEN）创建 PR 后，显式触发内容闸门。
# workflow_dispatch 总是允许创建 workflow run；--ref 使用 PR 分支，
# 使 check-run 归属于该分支 head。PR 编号用于 meta 二次核对 head SHA。
set -euo pipefail

PR_NUMBER="${1:-}"
BRANCH="${2:-}"
MAX_ATTEMPTS="${DISPATCH_MAX_ATTEMPTS:-3}"
RETRY_DELAY="${DISPATCH_RETRY_DELAY:-5}"

if [[ ! "$PR_NUMBER" =~ ^[1-9][0-9]*$ ]]; then
  echo "::error::PR 编号必须是正整数，实际为: ${PR_NUMBER:-<empty>}" >&2
  exit 2
fi

# 防止把分支名作为 gh option 注入；真实自动化分支均满足该字符集。
if [[ ! "$BRANCH" =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ || "$BRANCH" == *".."* ]]; then
  echo "::error::非法 PR 分支名: ${BRANCH:-<empty>}" >&2
  exit 2
fi

for ((attempt=1; attempt<=MAX_ATTEMPTS; attempt++)); do
  echo "触发 content-intake：PR #${PR_NUMBER}，ref=${BRANCH}（第 ${attempt}/${MAX_ATTEMPTS} 次）"
  if gh workflow run content-intake.yml \
    --ref "$BRANCH" \
    -f pr_number="$PR_NUMBER"; then
    echo "::notice::内容闸门已受理；请等待 PR check-run 完成，而非仅看 dispatch 返回。"
    exit 0
  fi
  if (( attempt < MAX_ATTEMPTS )); then
    echo "::warning::dispatch 失败，${RETRY_DELAY}s 后重试" >&2
    sleep "$RETRY_DELAY"
  fi
done

echo "::error::内容闸门 dispatch 连续 $MAX_ATTEMPTS 次失败；不得把 PR 当作已验核。" >&2
exit 1
