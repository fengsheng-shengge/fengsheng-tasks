#!/usr/bin/env bash
# ============================================================
#  B 段本地环境 · 写入 2 条测试记录
#   记录 1（D1）: 走 Worker 的 POST /api/partner-intent → 本地 partner_intents 表
#   记录 2（KV）: 直接写本地 PARTNER_LEADS 命名空间
#  均只落在 .wrangler/state 本地 sqlite / KV 中。
#  前置：已执行 init_local.sh 并启动 start_local.sh
# ============================================================
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

D1_NAME="testenv-b-d1"
KV_KEY="pi:testenv-b:20261215"
KV_VALUE='{"t":"partner_intent","type":"edu","name":"testenv-b-kv","org":"local-stub","contact":"13900000000","note":"B段本地KV测试记录","ts":1765800000000}'

echo "== [1/3] 等待本地 Worker 就绪 =="
ready=0
for _ in $(seq 1 30); do
  if api_curl -o /dev/null "$BASE_URL/api/health" 2>/dev/null; then
    ready=1; break
  fi
  sleep 1
done
if [ "$ready" -ne 1 ]; then
  echo "[FAIL] 本地 Worker 未就绪，请先运行 scripts/testenv-b/start_local.sh" >&2
  exit 1
fi
echo "  已就绪: $BASE_URL"

echo "== [2/3] 记录 1（D1）：POST /api/partner-intent =="
resp="$(api_curl -X POST "$BASE_URL/api/partner-intent" \
  -d "{\"name\":\"${D1_NAME}\",\"phone\":\"13800000000\",\"company\":\"local-stub\",\"intent\":\"edu\",\"message\":\"B段本地D1测试记录\"}")"
printf '  响应: %s\n' "$resp"
printf '%s' "$resp" | grep -q '"ok":true' || { echo "[FAIL] D1 记录写入失败" >&2; exit 1; }

echo "== [3/3] 记录 2（KV）：PUT PARTNER_LEADS ${KV_KEY} =="
kv_cmd key put "$KV_KEY" "$KV_VALUE" --binding PARTNER_LEADS
echo "  已写入本地 PARTNER_LEADS"

echo
echo "写入结果核对："
d1_exec --command "SELECT id, intent_type, name, org, contact, created_at FROM partner_intents WHERE name = '${D1_NAME}' ORDER BY id DESC LIMIT 1"
kv_cmd key get "$KV_KEY" --binding PARTNER_LEADS | sed 's/^/  KV value: /'
