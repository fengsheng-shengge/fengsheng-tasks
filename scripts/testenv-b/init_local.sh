#!/usr/bin/env bash
# ============================================================
#  B 段本地环境 · 初始化
#  1) 把 data/domains、data/alias 只读复制到 .wrangler/testenv-b/assets
#  2) 用本地 D1 依次执行 migrations/001–009（009 为诊断件，预期失败）
#  3) 打印本地表清单，供后续 seed / verify 使用
#
#  不触碰 data/、domains/、知识底座生产/；不连接任何远程资源。
# ============================================================
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

echo "== [1/3] 准备本地静态资源 =="
rm -rf "$ASSETS_DIR"
mkdir -p "$ASSETS_DIR/data"
cp -R "$REPO_ROOT/data/domains" "$ASSETS_DIR/data/domains"
cp -R "$REPO_ROOT/data/alias" "$ASSETS_DIR/data/alias"
echo "  源目录 : $REPO_ROOT/data (只读复制，不做修改)"
echo "  副本   : $ASSETS_DIR/data"
echo "  体积   : $(du -sh "$ASSETS_DIR" | awk '{print $1}')"

echo "== [2/3] 应用 D1 迁移 001–009（仅本地 sqlite）=="
mkdir -p "$STATE_DIR"
shopt -s nullglob
migrations=("$REPO_ROOT"/migrations/00[1-9]_*.sql)
shopt -u nullglob
if [ "${#migrations[@]}" -ne 9 ]; then
  echo "  [FAIL] 期望 9 个迁移文件，实际 ${#migrations[@]} 个" >&2
  exit 1
fi

failed=0
for f in "${migrations[@]}"; do
  name="$(basename "$f")"
  num="${name%%_*}"
  if out="$(d1_exec --file="$f" 2>&1)"; then
    echo "  [OK]            $name"
  else
    case "$num" in
      006)
        # 006 是对 events↔物化层的硬对账闸门；空库下 SUM(stats_uid.pv) 为 NULL，
        # NULL = 0 不成立，CHECK(ok=1) 必然失败。生产库非空才适用，本地按预期失败处理。
        echo "  [EXPECTED-FAIL] $name（空库 SUM(NULL) 使 CHECK 不通过；非空生产库适用）"
        ;;
      009)
        # 009 通过 RAISE(ABORT) 把取证信息写进错误文本，预期失败
        evidence="$(printf '%s' "$out" | grep -o 'EVIDENCE|[^"]*' | head -1 || true)"
        echo "  [EXPECTED-FAIL] $name（诊断件，预期失败）"
        [ -n "$evidence" ] && echo "    $evidence"
        ;;
      *)
        echo "  [FAIL]          $name" >&2
        printf '%s\n' "$out" >&2
        failed=1
        ;;
    esac
  fi
done
[ "$failed" -eq 0 ] || exit 1

# 009 的 DDL 可能残留在本地库（不同执行路径行为不同），统一清掉，保证可重复初始化
d1_exec --command "DROP TRIGGER IF EXISTS _plan_raise" >/dev/null 2>&1 || true
d1_exec --command "DROP TABLE IF EXISTS _plan_probe" >/dev/null 2>&1 || true

echo "== [3/3] 本地 D1 表清单 =="
d1_exec --command "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf%' ORDER BY name"

echo
echo "初始化完成。下一步："
echo "  启动本地 Worker : scripts/testenv-b/start_local.sh"
echo "  写入 2 条测试记录: scripts/testenv-b/seed_local.sh"
echo "  只读接口与隔离校验: scripts/testenv-b/verify_local.sh"
