#!/usr/bin/env bash
# Configurations A and B of the brief: stock Pi (Harbor's own `pi` agent, no plugin) pinned to one model,
# on chosen SWE-rebench tasks. Run inside WSL from the repo root:
#   bash scripts/harbor-pinned.sh A <task> [more tasks...]   A = strongest model in the pool, default effort
#   bash scripts/harbor-pinned.sh B <task> [more tasks...]   B = cheapest model in the pool
# Task names may be given with or without the "swe-rebench/" prefix.
# MAX_TURNS caps model turns per task (one turn = one request), default 40 (25 left the model no turns to edit: runs/heldout/2026-12-12__12-08-01). OUT defaults to runs/tuning.
set -euo pipefail
cd "$(dirname "$0")/.."

[ $# -ge 2 ] || { echo "usage: $0 A|B <task-name>..." >&2; exit 1; }
[ -f .env ] || { echo "Missing .env" >&2; exit 1; }
set -a; . ./.env; set +a

CONFIG="$1"; shift
# The models come from the policy, so A and B always match the pool the router uses.
case "$CONFIG" in
  A) MODEL="$(python3 -c 'import json;p=json.load(open("policy/policy.json"));print(p["models"][p["tierOrder"][-1]])')" ;;
  B) MODEL="$(python3 -c 'import json;p=json.load(open("policy/policy.json"));print(p["models"][p["tierOrder"][0]])')" ;;
  *) echo "config must be A or B" >&2; exit 1 ;;
esac

DATASET="${DATASET:-swe-rebench/swe-rebench-leaderboard}"
MAX_TURNS="${MAX_TURNS:-40}"
OUT="${OUT:-runs/tuning}"

INCLUDE=()
for t in "$@"; do case "$t" in swe-rebench/*) ;; *) t="swe-rebench/$t" ;; esac; INCLUDE+=(-i "$t"); done

echo "Config $CONFIG: pi pinned to $MODEL, max $MAX_TURNS turns, tasks: $*"
PYTHONPATH="$PWD${PYTHONPATH:+:$PYTHONPATH}" ~/.local/bin/harbor run \
  -d "$DATASET" "${INCLUDE[@]}" -n 1 -o "$OUT" \
  -a harbor_agent.routed_pi:StockPi -m "$MODEL" --skip-credential-checks --no-delete --agent-setup-timeout-multiplier 2 \
  --ak version=1.8.0 --ak max_turns="$MAX_TURNS" \
  --ae OPENROUTER_API_KEY="${OPENROUTER_API_KEY:-}" \
  --ae GEMINI_API_KEY="$GEMINI_API_KEY"
