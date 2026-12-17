#!/usr/bin/env bash
# 风声 W1「止血」· LS11-109 收口回归入口（只读，不部署、不改被测代码/data）
#
# 用法:
#   ./qa/w1-regression/run.sh                    # 本地仿真 + 线上各跑一次
#   ./qa/w1-regression/run.sh --target local     # 自动起本地 Pages 仿真
#   ./qa/w1-regression/run.sh --target online    # 线上 https://fengsheng.tech
#   ./qa/w1-regression/run.sh --base http://127.0.0.1:7777 --label my-local
#
# 产出: qa/w1-regression/out/<时间戳>-<目标>/{acceptance.csv,acceptance.md,raw.json,...}
# 退出码: 0 全 PASS；1 存在 FAIL；2 无 FAIL 但有 BLOCKED/NOT_RUN；3 运行错误。
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec node "$DIR/runner.mjs" "$@"
