#!/usr/bin/env bash
# Config "Best": Pi + our routing plugin, through Harbor, on chosen SWE-rebench tasks.
# Run inside WSL from the repo root:
#   bash scripts/harbor-best.sh <task-name> [more task names...]
# Free tier: MAX_TURNS caps model turns per task (one turn = one request), default 40 (25 left the model no turns to edit: runs/heldout/2026-12-12__12-08-01).
set -euo pipefail
cd "$(dirname "$0")/.."

[ $# -ge 1 ] || { echo "usage: $0 <task-name>..." >&2; exit 1; }
[ -f .env ] || { echo "Missing .env" >&2; exit 1; }
set -a; . ./.env; set +a

DATASET="${DATASET:-swe-rebench/swe-rebench-leaderboard}"
MAX_TURNS="${MAX_TURNS:-40}"
OUT="${OUT:-runs/harbor-dev}"

INCLUDE=()
for t in "$@"; do case "$t" in swe-rebench/*) ;; *) t="swe-rebench/$t" ;; esac; INCLUDE+=(-i "$t"); done

PYTHONPATH="$PWD${PYTHONPATH:+:$PYTHONPATH}" ~/.local/bin/harbor run \
  -d "$DATASET" "${INCLUDE[@]}" -n 1 -o "$OUT" \
  -a harbor_agent.routed_pi:RoutedPi -m route/auto --skip-credential-checks --no-delete --agent-setup-timeout-multiplier 2 \
  --ak version=1.8.0 --ak max_turns="$MAX_TURNS" \
  --ae OPENROUTER_API_KEY="${OPENROUTER_API_KEY:-}" \
  --ae GEMINI_API_KEY="$GEMINI_API_KEY" \
  --ae ROUTE_TRACE_DIR=/logs/agent/route-traces \
  --ae ROUTE_ENGINE="${ROUTE_ENGINE:-rules}"
