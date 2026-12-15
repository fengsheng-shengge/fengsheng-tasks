#!/usr/bin/env bash
# ============================================================
#  B 段本地环境 · 验证
#  验证项：
#    A. Worker 只读接口：/api/entries、/api/entry
#    B. API Auth 网关仍在（无 Token 返回 401，证明不是裸奔的伪造服务）
#    C. 本地 D1 测试记录可读、本地 KV 测试记录可读、PAYMENT_ORDERS 绑定可用
#    D. 隔离与卫生：state 只在 .wrangler、.gitignore 覆盖、data/ 无改动
#  前置：init_local.sh → start_local.sh → seed_local.sh
# ============================================================
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

mkdir -p "$TESTENV_DIR"
PASS=0
FAIL=0
ok()   { PASS=$((PASS + 1)); echo "  [PASS] $*"; }
bad()  { FAIL=$((FAIL + 1)); echo "  [FAIL] $*"; }

echo "== A. Worker 只读接口 =="
code="$(api_curl -o "$TESTENV_DIR/tmp_entries.json" -w '%{http_code}' "$BASE_URL/api/entries?limit=2")"
if [ "$code" = "200" ] && node -e '
  const d = require(process.argv[1]);
  process.exit(d && d.total > 0 && Array.isArray(d.entries) && d.entries.length === 2 ? 0 : 1);
' "$TESTENV_DIR/tmp_entries.json"; then
  total="$(node -e 'console.log(require(process.argv[1]).total)' "$TESTENV_DIR/tmp_entries.json")"
  first_id="$(node -e 'console.log(require(process.argv[1]).entries[0].id)' "$TESTENV_DIR/tmp_entries.json")"
  ok "GET /api/entries?limit=2 → 200，total=${total}，returned=2，id=${first_id}"
else
  bad "GET /api/entries?limit=2 失败（HTTP ${code}）"
  first_id="OWN-DSP-014"
fi

code="$(api_curl -o "$TESTENV_DIR/tmp_entry.json" -w '%{http_code}' "$BASE_URL/api/entry?id=${first_id}")"
if [ "$code" = "200" ] && node -e '
  const d = require(process.argv[1]);
  const id = process.argv[2];
  process.exit(d && d.id === id && Array.isArray(d.relatedEntries) ? 0 : 1);
' "$TESTENV_DIR/tmp_entry.json" "$first_id"; then
  related="$(node -e 'console.log(require(process.argv[1]).relatedEntries.length)' "$TESTENV_DIR/tmp_entry.json")"
  name="$(node -e 'console.log(require(process.argv[1]).name)' "$TESTENV_DIR/tmp_entry.json")"
  ok "GET /api/entry?id=${first_id} → 200，name=${name}，relatedEntries=${related}"
else
  bad "GET /api/entry?id=${first_id} 失败（HTTP ${code}）"
fi

code="$(curl -sS --noproxy '*' -o /dev/null -w '%{http_code}' "$BASE_URL/api/entries?limit=1")"
if [ "$code" = "401" ]; then
  ok "无 Token 访问 /api/entries → 401（API Auth 网关生效）"
else
  bad "无 Token 访问 /api/entries 期望 401，实际 ${code}"
fi

echo "== B. 本地读回（读写均落本地 state）=="
d1_out="$(d1_exec --command "SELECT id, name, intent_type, org FROM partner_intents WHERE name = 'testenv-b-d1' ORDER BY id DESC LIMIT 1" 2>&1)"
if printf '%s' "$d1_out" | grep -q 'testenv-b-d1'; then
  ok "本地 D1 partner_intents 查到测试记录 testenv-b-d1"
else
  bad "本地 D1 未查到测试记录 testenv-b-d1"
fi

kv_out="$(kv_cmd key get 'pi:testenv-b:20261215' --binding PARTNER_LEADS 2>/dev/null)"
if printf '%s' "$kv_out" | grep -q '"name":"testenv-b-kv"'; then
  ok "本地 KV PARTNER_LEADS 读到测试记录 pi:testenv-b:20261215"
else
  bad "本地 KV PARTNER_LEADS 未读到测试记录"
fi

kv_list="$(kv_cmd key list --binding PAYMENT_ORDERS 2>/dev/null)"
if printf '%s' "$kv_list" | grep -q '^\['; then
  ok "本地 KV PAYMENT_ORDERS 绑定可用（namespace 列表：${kv_list}）"
else
  bad "本地 KV PAYMENT_ORDERS 绑定不可用"
fi

echo "== C. 隔离与仓库卫生 =="
if git -C "$REPO_ROOT" check-ignore -q .wrangler/state; then
  ok ".wrangler/state 已被 .gitignore 覆盖"
else
  bad ".wrangler/state 未被 .gitignore 覆盖"
fi
if [ -z "$(git -C "$REPO_ROOT" status --porcelain -- data 知识底座生产 2>/dev/null)" ]; then
  ok "data/、知识底座生产/ 无任何改动"
else
  bad "检测到 data/ 或 知识底座生产/ 有改动"
fi
if ! git -C "$REPO_ROOT" status --porcelain | grep -q '\.wrangler'; then
  ok "git status 中没有 .wrangler 相关文件"
else
  bad "git status 中出现 .wrangler 相关文件"
fi
if [ -f "$STATE_DIR/v3/d1/miniflare-D1DatabaseObject" ] || find "$STATE_DIR" -name '*.sqlite' -print -quit 2>/dev/null | grep -q .; then
  ok "D1 本地 sqlite 落在 $(printf '%s' "$STATE_DIR")"
else
  bad "未在 ${STATE_DIR} 找到本地 D1 sqlite"
fi
if [ "$(grep -c '^database_id' "$CONFIG_FILE")" -eq 1 ] \
   && grep -q 'database_id = "00000000-0000-0000-0000-0000000000b1"' "$CONFIG_FILE" \
   && grep -q 'id = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1"' "$CONFIG_FILE" \
   && grep -q 'id = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2"' "$CONFIG_FILE"; then
  ok "wrangler 配置使用本地占位 D1/KV ID（无生产 Resource ID）"
else
  bad "wrangler 配置中疑似出现非占位 ID"
fi
if [ -z "${CLOUDFLARE_API_TOKEN:-}" ] && [ -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]; then
  ok "运行时无 Cloudflare 凭据（脚本已主动 unset）"
else
  bad "运行时仍存在 Cloudflare 凭据环境变量"
fi

echo
echo "== 汇总：PASS=${PASS} FAIL=${FAIL} =="
[ "$FAIL" -eq 0 ]
