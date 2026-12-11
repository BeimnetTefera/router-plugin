#!/usr/bin/env bash
# Milestone 1 evidence: one real LLM call per model in the pool, with the
# provider-reported usage. Usage: npm run smoke
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && (pwd -W 2>/dev/null || pwd))"
PI="$ROOT/scripts/pi-local.sh"

# Override with SMOKE_MODELS="a b c" (space-separated) to test another pool.
if [ -n "${SMOKE_MODELS:-}" ]; then read -r -a MODELS <<< "$SMOKE_MODELS"; else MODELS=(
  "openrouter/anthropic/claude-sonnet-5.5"
  "openrouter/openai/gpt-6.1-terra"
  "openrouter/openai/gpt-6-luna"
); fi

OUT="$ROOT/runs/smoke/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$OUT"

bash "$PI" --version | tee "$OUT/pi-version.txt"
node --version | tee "$OUT/node-version.txt"

for m in "${MODELS[@]}"; do
  safe="${m//[\/:]/_}"   # no / or : in Windows file names
  echo "== $m"
  start=$(date +%s%N)
  bash "$PI" --no-session --model "$m" --mode json "Reply with exactly: PONG" > "$OUT/$safe.jsonl" || echo "pi exited $?"
  end=$(date +%s%N)
  node "$ROOT/scripts/summarize-smoke.mjs" "$m" "$(( (end - start) / 1000000 ))" "$OUT/$safe.jsonl" | tee -a "$OUT/summary.jsonl"
done

echo "Saved to $OUT"
