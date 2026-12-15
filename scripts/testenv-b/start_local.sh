#!/usr/bin/env bash
# ============================================================
#  B 段本地环境 · 启动 Worker
#  使用 wrangler dev --local（Miniflare 内核）在 127.0.0.1 启动 _worker.js，
#  D1 / KV / 静态资源全部走本地：
#    · D1   : --persist-to .wrangler/state（--local）
#    · KV   : PARTNER_LEADS / PAYMENT_ORDERS 本地命名空间
#    · ASSETS: .wrangler/testenv-b/assets（init_local.sh 生成）
#  注入本地假 API_BEARER_TOKEN，仅供本地接口校验使用。
# ============================================================
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

if [ ! -f "$ASSETS_DIR/data/domains/_manifest.json" ]; then
  echo "[FAIL] 未找到本地静态资源，请先执行 scripts/testenv-b/init_local.sh" >&2
  exit 1
fi

mkdir -p "$TESTENV_DIR"
echo "本地 Worker 启动中：$BASE_URL"
echo "  D1/KV state : $STATE_DIR"
echo "  ASSETS      : $ASSETS_DIR"
echo "  API Token   : 本地假 token（TESTENV_B_API_TOKEN，可覆盖）"
echo "  停止方式    : Ctrl+C"
echo

wrangler_cmd dev --local \
  --config "$CONFIG_FILE" \
  --ip 127.0.0.1 \
  --port "$TESTENV_B_PORT" \
  --persist-to "$STATE_DIR" \
  --var "API_BEARER_TOKEN:${LOCAL_API_TOKEN}" \
  --log-level info \
  --show-interactive-dev-session=false
