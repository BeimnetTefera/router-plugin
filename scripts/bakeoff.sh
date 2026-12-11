#!/usr/bin/env bash
# Coding bake-off for the A/B choice: every model gets the same small coding task (scripts/bakeoff/pricing.py:
# implement three documented functions), pinned, no router. Graded like SWE-rebench: hidden tests the model never
# sees (scripts/bakeoff/test_pricing_hidden.py) are copied in only after Pi has finished.
# Usage: bash scripts/bakeoff.sh <pi-model-id>...      e.g. google/gemini-3.8-flash
#        bash scripts/bakeoff.sh --oracle               check the hidden tests against the reference solution
# Evidence: runs/bakeoff/<UTC time>/<model>/ (pricing.py as written, Pi events, pytest output) + summary.jsonl
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && (pwd -W 2>/dev/null || pwd))"
B="$ROOT/scripts/bakeoff"
[ $# -ge 1 ] || { echo "usage: $0 <pi-model-id>... | --oracle" >&2; exit 1; }
LIMIT_S="${LIMIT_S:-900}"   # wall-clock cap per model: a pinned Pi run has no turn limit of its own

grade() {  # <work dir> <out dir>: run the hidden tests, print "passed failed"
  cp "$B/test_pricing_hidden.py" "$1/"
  (cd "$1" && python -m pytest -q --tb=line -p no:cacheprovider test_pricing_hidden.py > "$2/pytest.txt" 2>&1) || true
  # pytest's last line, e.g. "3 failed, 8 passed in 0.1s" or "1 error in 0.2s" (code that does not import)
  awk '/ (passed|failed|error|errors) in /{for(i=1;i<NF;i++){if($(i+1)~/^passed/)p+=$i; if($(i+1)~/^(failed|error)/)f+=$i}} END{print p+0, f+0}' "$2/pytest.txt"
}

if [ "$1" = "--oracle" ]; then
  w="$(mktemp -d)"; cp "$B/solution.py" "$w/pricing.py"
  read -r p f < <(grade "$w" "$w"); cat "$w/pytest.txt" | tail -3
  echo "oracle: $p passed, $f failed"; [ "$f" = 0 ] && [ "$p" -gt 0 ]; exit
fi

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$ROOT/runs/bakeoff/$STAMP"
mkdir -p "$OUT"
TASK='Implement the three functions in pricing.py exactly as their docstrings say. Do not rename them or change their parameters; use only the Python standard library. Check your work by running Python yourself. When you are done, reply DONE.'

for m in "$@"; do
  safe="${m//[\/:]/_}"
  work="$HOME/route-work/bakeoff-$STAMP-$safe"   # fresh folder per model, outside the repo
  o="$OUT/$safe"; mkdir -p "$work" "$o"
  cp "$B/pricing.py" "$work/"
  echo "== $m"
  start=$(date +%s%N)
  ROUTE_WORKDIR="$work" timeout "$LIMIT_S" bash "$ROOT/scripts/pi-local.sh" --no-session --model "$m" --mode json "$TASK" \
    > "$o/events.jsonl" 2> "$o/stderr.txt" || echo "pi exited $? (124 = hit the ${LIMIT_S}s cap)"
  end=$(date +%s%N)
  cp "$work/pricing.py" "$o/pricing.py"
  read -r p f < <(grade "$work" "$o")
  node "$ROOT/scripts/summarize-model-check.mjs" "$m" "$(( (end - start) / 1000000 ))" "$o/events.jsonl" \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);j.hidden_tests={passed:+process.argv[1],failed:+process.argv[2]};j.resolved=+process.argv[2]===0&&+process.argv[1]>0;console.log(JSON.stringify(j))})' "$p" "$f" \
    | tee -a "$OUT/summary.jsonl"
done
echo "Saved to $OUT"
