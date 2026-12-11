#!/usr/bin/env bash
# Offline end-to-end check: real Pi 1.8.0 agent loop + our extension + a scripted faux provider.
# No network, no key. Proves the wiring (route() per call, signals, policy, records, receipt),
# not real prices or real caching. Usage: npm run e2e
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && (pwd -W 2>/dev/null || pwd))"
OUT="$ROOT/scratch/e2e"
rm -rf "$OUT" && mkdir -p "$OUT"

# Test copy of the policy: same rules, models moved to the faux provider.
node -e '
const p = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const faux = s => s.replace(/^(?:openrouter|google)\//, "faux/");
for (const t of p.tierOrder) p.models[t] = faux(p.models[t]);
if (p.shadowPricing) p.shadowPricing.models = Object.fromEntries(Object.entries(p.shadowPricing.models).map(([k, v]) => [faux(k), { priceAs: faux(v.priceAs) }]));
require("fs").writeFileSync(process.argv[2], JSON.stringify(p, null, 2));
' "$ROOT/policy/policy.json" "$OUT/policy.faux.json"

export PI_CODING_AGENT_DIR="$OUT/agent" ROUTE_POLICY="$OUT/policy.faux.json" ROUTE_TRACE_DIR="$OUT/traces" ROUTE_TASK_ID=e2e-faux
mkdir -p "$PI_CODING_AGENT_DIR" "$OUT/work"
cd "$OUT/work"
node "$ROOT/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js" \
  -e "$ROOT/tests/e2e/faux-provider.ts" -e "$ROOT/extension/index.ts" \
  --model route/auto --no-session --mode json -p "Fix the failing fee test" < /dev/null > "$OUT/events.jsonl" 2> "$OUT/stderr.txt"

cat "$OUT/stderr.txt"
node "$ROOT/scripts/show-trace.mjs" $(find "$OUT/traces" -name "*.jsonl" ! -name "*.live.jsonl")
