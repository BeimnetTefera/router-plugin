#!/usr/bin/env bash
# Runs every held-out (config, task) pair that has no finished 40-turn trial yet, one after another
# (in parallel, our connection could not download Node and Pi in time), then prints one summary table.
# Safe to stop (Ctrl+C) and start again: finished pairs are skipped.
# Run inside WSL from the repo root:
#   bash scripts/heldout-rest.sh
#   BUDGET_STOP=4.0 bash scripts/heldout-rest.sh   stop before a run once held-out spend reaches this (USD)
# A run that fails in setup (no model call, $0) is retried once.
set -uo pipefail
cd "$(dirname "$0")/.."

BUDGET_STOP="${BUDGET_STOP:-4.0}"
export OUT=runs/heldout

TASKS=(
  nesquena__hermes-webui-330_interface
  pyinfra-dev__pyinfra-1679_interface
  copier-org__copier-2646
  olofk__fusesoc-776_interface
  sigma67__ytmusicapi-909_interface
)
CONFIGS=(B Best A)   # cheapest first, so a budget stop cuts the dearest runs

run_one() {
  if [ "$1" = Best ]; then bash scripts/harbor-best.sh "$2"; else bash scripts/harbor-pinned.sh "$1" "$2"; fi
}

for task in "${TASKS[@]}"; do
  for cfg in "${CONFIGS[@]}"; do
    if python3 scripts/heldout-summary.py --has "$cfg" "$task"; then
      echo "== skip $cfg $task (already done)"
      continue
    fi
    spent="$(python3 scripts/heldout-summary.py --spent)"
    if python3 -c "import sys; sys.exit(0 if float('$spent') >= float('$BUDGET_STOP') else 1)"; then
      echo "== STOP: held-out spend \$$spent reached BUDGET_STOP \$$BUDGET_STOP; not starting $cfg $task"
      break 2
    fi
    for attempt in 1 2; do
      echo "== run $cfg $task (attempt $attempt, held-out spend so far \$$spent)"
      run_one "$cfg" "$task"
      if [ "$attempt" = 1 ] && python3 scripts/heldout-summary.py --last-setup-failed; then
        echo "== setup failed before any model call: retrying once"
        continue
      fi
      break
    done
  done
done

echo
python3 scripts/heldout-summary.py
