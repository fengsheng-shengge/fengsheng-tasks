#!/usr/bin/env bash
# ============================================================
#  B 段本地环境 · 清理
#  删除本地 Miniflare state 与临时资源副本，不影响 data/ 源数据。
#  用法：
#    scripts/testenv-b/cleanup_local.sh          # 先确认 dev server 已停止
#    scripts/testenv-b/cleanup_local.sh --force  # 跳过运行检查，直接删
# ============================================================
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

FORCE=0
[ "${1:-}" = "--force" ] && FORCE=1

if [ "$FORCE" -ne 1 ] && curl -sS --noproxy '*' -o /dev/null "$BASE_URL/api/health" 2>/dev/null; then
  echo "[STOP] 本地 Worker 仍在 ${BASE_URL} 运行，请先 Ctrl+C 停止；确认要强删可加 --force" >&2
  exit 1
fi

echo "清理本地 state："
for p in "$TESTENV_DIR" "$STATE_DIR" "$WRANGLER_ROOT/cache" "$SCRIPT_DIR/.wrangler"; do
  if [ -e "$p" ]; then
    rm -rf "$p"
    echo "  [REMOVED] $p"
  else
    echo "  [SKIP]    $p（不存在）"
  fi
done
rmdir "$WRANGLER_ROOT" 2>/dev/null && echo "  [REMOVED] $WRANGLER_ROOT" || true

echo
echo "清理后核对："
if git -C "$REPO_ROOT" status --porcelain | grep -q '\.wrangler'; then
  echo "  [WARN] git status 仍有 .wrangler 相关文件，请检查 .gitignore"
else
  echo "  [OK] git status 无 .wrangler 残留"
fi
echo "  data/、知识底座生产/ 未改动（清理脚本只删本地 state）"
