#!/usr/bin/env bash
# ============================================================
#  Worker API 鉴权 + 端点验核脚本
#  用法: bash scripts/verify_api.sh [--base <url>] [--token <token>]
#
#  验 4 组：
#    1. 同源 Origin 放行（条件 1） → 需鉴权的 API 应 200
#    2. curl 裸奔（不带 Origin）    → 需鉴权的 API 应 401
#    3. PUBLIC_API 公开端点         → 裸奔也应 200
#    4. 知识核心数据完整性          → entries 总数 / domains / search
#
#  退出码: 0=全绿 / 非 0=有失败（FAIL 数）
# ============================================================

set -euo pipefail

BASE_URL="${BASE_URL:-https://fengsheng.tech}"
API_BEARER_TOKEN="${API_BEARER_TOKEN:-}"

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
CYAN='\033[0;36m'; NC='\033[0m'

PASS=0; FAIL=0; TOTAL=0

while [[ $# -gt 0 ]]; do
  case $1 in
    --base)  BASE_URL="$2"; shift 2;;
    --token) API_BEARER_TOKEN="$2"; shift 2;;
    *) echo "未知参数: $1"; exit 1;;
  esac
done

# ---------- 辅助函数 ----------
check() {
  local label="$1" expect="$2" actual="$3" detail="${4:-}"
  TOTAL=$((TOTAL+1))
  if [[ "$actual" == "$expect" ]]; then
    PASS=$((PASS+1))
    printf "  ${GREEN}✓${NC} %-35s HTTP %s" "$label" "$actual"
  else
    FAIL=$((FAIL+1))
    printf "  ${RED}✗${NC} %-35s 期望 %s / 实际 %s" "$label" "$expect" "$actual"
  fi
  [[ -n "$detail" ]] && printf "  %s" "$detail"
  printf "\n"
}

# ---------- 0. 准备 ----------
echo ""
echo -e "${CYAN}═══════════════════════════════════════════════════════════${NC}"
echo -e "${CYAN}  Worker API 鉴权 + 端点验核${NC}"
echo -e "${CYAN}  Base: ${NC}${BASE_URL}"
echo -e "${CYAN}  Token: ${NC}$( [ -n "$API_BEARER_TOKEN" ] && echo "已配置 (*)" || echo "未配置 (curl 裸奔模式)")"
echo -e "${CYAN}═══════════════════════════════════════════════════════════${NC}"
echo ""

# ---------- 1. 同源 Origin 放行（条件 1） ----------
echo -e "${YELLOW}① 同源 Origin 放行（浏览器 fetch 应 200）${NC}"
AUTH_NEEDED=(
  "/api/knowledge-stats"
  "/api/entries?limit=10000"
  "/api/entry?id=OWN-DSP-014"
  "/api/search/v2?q=%E6%88%BF%E7%A7%9F"
  "/api/entries?limit=50&domain=%E7%89%B9%E6%AE%8A%E5%B1%85%E4%BD%8F"
  "/api/dictionary"
  "/api/stats"
)
for ep in "${AUTH_NEEDED[@]}"; do
  # limit=10000 全量响应约 15MB，10s 会假超时（HTTP 000）；其余端点维持 10s
  t=10; [[ "$ep" == *"limit=10000"* ]] && t=60
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time "$t" \
    "$BASE_URL$ep" -H "Origin: https://fengsheng.tech")
  check "Origin+${ep}" "200" "$code"
done

# ---------- 2. curl 裸奔（应 401）----------
echo -e "\n${YELLOW}② curl 裸奔（应 401，防脚本直连）${NC}"
for ep in "${AUTH_NEEDED[@]}"; do
  [[ "$ep" == "/api/entry?id=OWN-DSP-014" ]] && continue  # PUBLIC_API 公开
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 10 "$BASE_URL$ep")
  check "裸奔+${ep}" "401" "$code"
done

# ---------- 3. PUBLIC_API 公开端点（裸奔也应 200）----------
echo -e "\n${YELLOW}③ PUBLIC_API 公开端点（裸奔也 200）${NC}"
PUBLIC_APIS=(
  "/api/health"
  "/api/heartbeat"
  "/api/entry?id=OWN-DSP-014"          # 精确匹配 PUBLIC（不是 /api/entries 前缀！）
  "/api/feedback"
  "/api/chat"
  "/api/scene-cards"
  "/api/stats/evidence"
)
for ep in "${PUBLIC_APIS[@]}"; do
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 10 "$BASE_URL$ep")
  check "公开+${ep}" "200" "$code"
done

# ---------- 4. 知识核心数据完整性 ----------
# 口径单一事实源：总条目 / 域数一律取 /api/knowledge-stats 的实测值，脚本内不写死数字
# （历史硬编码 6368/37 已在 6413 条口径上线后失效）。接口地址可用环境变量覆盖，
# 便于灰度域名或路径前缀联调，域名仍由 --base / BASE_URL 参数化。
STATS_ENDPOINT="${STATS_ENDPOINT:-/api/knowledge-stats}"
ENTRIES_ENDPOINT="${ENTRIES_ENDPOINT:-/api/entries?limit=10000}"
SEARCH_ENDPOINT="${SEARCH_ENDPOINT:-/api/search/v2?q=%E6%88%BF%E7%A7%9F}"

# 接口实测值必须是正整数；拿不到合法值（'?' 或 0）即视为契约漂移
is_positive_int() { [[ "$1" =~ ^[1-9][0-9]*$ ]] && echo "OK" || echo "INVALID"; }
# 本组请求失败只记 FAIL、不让 set -e 直接中止：数据完整性检查的结论必须打印出来
fetch_body() { curl -s --max-time "${2:-10}" "$BASE_URL$1" -H "Origin: https://fengsheng.tech" || true; }

echo -e "\n${YELLOW}④ 知识核心数据完整性${NC}"
STATS_BODY=$(fetch_body "$STATS_ENDPOINT")
TOTAL_ENTRIES=$(echo "$STATS_BODY" | python3 -c "import sys,json;d=json.load(sys.stdin);print(d.get('total_entries','?'))" 2>/dev/null || echo "?")
TOTAL_DOMAINS=$(echo "$STATS_BODY" | python3 -c "import sys,json;d=json.load(sys.stdin);print(d.get('total_domains','?'))" 2>/dev/null || echo "?")
DOMAINS_LEN=$(echo "$STATS_BODY" | python3 -c "import sys,json;d=json.load(sys.stdin);print(len(d.get('domains',[])))" 2>/dev/null || echo "?")
check "knowledge-stats 总条目" "OK" "$(is_positive_int "$TOTAL_ENTRIES")" "total_entries=$TOTAL_ENTRIES"
check "knowledge-stats 域数" "OK" "$(is_positive_int "$TOTAL_DOMAINS")" "total_domains=$TOTAL_DOMAINS"
check "knowledge-stats 域数=domains 数组" "$TOTAL_DOMAINS" "$DOMAINS_LEN"

# 全量 entries 约 15MB，10s 容易假超时，单独放宽到 60s
ENTRIES_BODY=$(fetch_body "$ENTRIES_ENDPOINT" 60)
ENTRIES_COUNT=$(echo "$ENTRIES_BODY" | python3 -c "import sys,json;d=json.load(sys.stdin);e=d.get('entries',d.get('results',[]));print(len(e))" 2>/dev/null || echo "?")
# 跨端点对齐：全量拉取条数必须等于 knowledge-stats 的总条目（同一事实源的两个出口）
check "entries 全量返回数=总条目" "$TOTAL_ENTRIES" "$ENTRIES_COUNT"

SEARCH_BODY=$(fetch_body "$SEARCH_ENDPOINT")
SEARCH_TOTAL=$(echo "$SEARCH_BODY" | python3 -c "import sys,json;d=json.load(sys.stdin);print(d.get('total','?'))" 2>/dev/null || echo "?")
if [[ "$SEARCH_TOTAL" =~ ^[0-9]+$ ]] && [[ "$SEARCH_TOTAL" -gt 0 ]]; then
  check "search/v2 租房命中" "OK" "OK" "total=$SEARCH_TOTAL"
else
  check "search/v2 租房命中" ">0" "$SEARCH_TOTAL"
fi

# ---------- 汇总 ----------
echo ""
echo -e "${CYAN}═══════════════════════════════════════════════════════════${NC}"
echo -e "  总计: ${TOTAL} | ${GREEN}PASS: ${PASS}${NC} | ${RED}FAIL: ${FAIL}${NC}"
echo -e "${CYAN}═══════════════════════════════════════════════════════════${NC}"

[[ "$FAIL" -gt 0 ]] && exit "$FAIL"
exit 0
