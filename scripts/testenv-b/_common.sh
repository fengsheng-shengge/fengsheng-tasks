#!/usr/bin/env bash
# ============================================================
#  A+B 测试环境 · B 段（本地 stub）公共定义
#  被 init_local.sh / start_local.sh / seed_local.sh / verify_local.sh / cleanup_local.sh source
#
#  原则：
#    · 一切本地 state 落在仓库根 .wrangler/（.gitignore 已覆盖 .wrangler/）
#    · 强制 --local 与 --persist-to，且主动清空 Cloudflare 凭据，杜绝误连生产
#    · 不改动 data/、domains/、知识底座生产/，静态数据只做只读复制
# ============================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

WRANGLER_ROOT="$REPO_ROOT/.wrangler"
TESTENV_DIR="$WRANGLER_ROOT/testenv-b"       # 本地临时产物（assets/dev.log）
STATE_DIR="$WRANGLER_ROOT/state"             # Miniflare D1/KV 持久化目录
ASSETS_DIR="$TESTENV_DIR/assets"             # 静态资源副本（data/domains + data/alias）
CONFIG_FILE="$SCRIPT_DIR/wrangler.testenv.toml"
DEV_LOG="$TESTENV_DIR/dev.log"

TESTENV_B_PORT="${TESTENV_B_PORT:-8788}"
BASE_URL="http://127.0.0.1:${TESTENV_B_PORT}"
# 本地假 Token：只用于通过 Worker 的 API Auth 网关，不对应任何线上密钥
LOCAL_API_TOKEN="${TESTENV_B_API_TOKEN:-testenv-b-local-token}"

# 主动剥离 Cloudflare 凭据：即使外部环境注入了生产 token，也不会被这些命令使用
unset CLOUDFLARE_API_TOKEN CLOUDFLARE_API_KEY CLOUDFLARE_EMAIL CLOUDFLARE_ACCOUNT_ID 2>/dev/null || true
export CI=1
export WRANGLER_SEND_METRICS=false
export NO_COLOR=1

# 解析 wrangler：优先 WRANGLER_BIN，其次 PATH，最后退回固定版本 npx
if [ -n "${WRANGLER_BIN:-}" ]; then
  WRANGLER_ARR=("$WRANGLER_BIN")
elif command -v wrangler >/dev/null 2>&1; then
  WRANGLER_ARR=("wrangler")
else
  WRANGLER_ARR=(npx --yes wrangler@4.173.1)
fi

wrangler_cmd() {
  "${WRANGLER_ARR[@]}" "$@"
}

# 本地 D1 执行封装（强制 --local + 固定持久化目录）
d1_exec() {
  wrangler_cmd d1 execute DB --local --config "$CONFIG_FILE" --persist-to "$STATE_DIR" "$@"
}

# 本地 KV 执行封装
kv_cmd() {
  wrangler_cmd kv "$@" --local --config "$CONFIG_FILE" --persist-to "$STATE_DIR"
}

# 本地 API 请求封装（带本地假 Bearer Token，绕过 API Auth）
api_curl() {
  curl -sS --noproxy '*' -H "Authorization: Bearer ${LOCAL_API_TOKEN}" -H 'Content-Type: application/json' "$@"
}
