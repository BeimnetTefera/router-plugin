#!/usr/bin/env bash
# A/B evidence the tutors ask for ("Free API keys menu", 2026-12): for each model, one real Pi task
# with tools, checking that (1) Pi's full first request (~33K tokens) goes through, (2) a tool call
# finishes, and (3) the provider reports token usage. Pinned model, no router.
# Usage: bash scripts/model-check.sh <pi-model-id>...   e.g. google/gemini-4-hydrogen
#        PAD_TOKENS=33000 bash scripts/model-check.sh ...   attach ~33K tokens to the first request
# Evidence: runs/model-check/<UTC time>/<model>.jsonl (Pi events) + summary.jsonl (one line per model)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && (pwd -W 2>/dev/null || pwd))"
[ $# -ge 1 ] || { echo "usage: $0 <pi-model-id>..." >&2; exit 1; }

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$ROOT/runs/model-check/$STAMP"
mkdir -p "$OUT"
bash "$ROOT/scripts/pi-local.sh" --version > "$OUT/pi-version.txt"

TASK='Use your tools: write a file named check.txt containing exactly the text routed-harness-ok, then read check.txt back with the read tool, and reply with only its contents.'

for m in "$@"; do
  safe="${m//[\/:]/_}"
  work="$HOME/route-work/model-check-$STAMP-$safe"   # fresh empty folder per model, outside the repo
  mkdir -p "$work"
  ATTACH=()
  if [ -n "${PAD_TOKENS:-}" ]; then
    # Make the first request about PAD_TOKENS bigger (~2 characters per token for this numeric text; measured 2026-12-11), like a mid-task SWE request.
    node -e 'const n=+process.argv[1]*2;let s="Background notes for this task; you do not need to act on them.\n";for(let i=0;s.length<n;i++)s+=`note ${i}: function step${i}(x) { return x * ${i} + ${i%7}; } // checked\n`;require("fs").writeFileSync(process.argv[2],s)' \
      "$PAD_TOKENS" "$work/context.md"
    ATTACH=(@context.md)
  fi
  echo "== $m${PAD_TOKENS:+ (padded ~$PAD_TOKENS tokens)}"
  start=$(date +%s%N)
  ROUTE_WORKDIR="$work" bash "$ROOT/scripts/pi-local.sh" --no-session --model "$m" --mode json "${ATTACH[@]}" "$TASK" \
    > "$OUT/$safe.jsonl" 2> "$OUT/$safe.stderr.txt" || echo "pi exited $?"
  end=$(date +%s%N)
  node "$ROOT/scripts/summarize-model-check.mjs" "$m" "$(( (end - start) / 1000000 ))" "$OUT/$safe.jsonl" "$work/check.txt" \
    | tee -a "$OUT/summary.jsonl"
done
echo "Saved to $OUT"
