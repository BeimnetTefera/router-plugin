#!/usr/bin/env bash
# Smoke test: build the pinned Pi image, check the version, then make one real
# LLM call per model in the pool and record the provider-reported usage.
# Run inside WSL from the repo root:   bash scripts/smoke.sh
set -euo pipefail
cd "$(dirname "$0")/.."

IMAGE=route-pi:1.8.0
# The free-tier pool from policy/policy.json (3 of the 50 free requests a day).
MODELS=(
  "openrouter/nvidia/nemotron-3.5-lightning:free"
  "openrouter/nvidia/nemotron-3.5-super-vl:free"
  "openrouter/nvidia/nemotron-3-ultra-550b-a55b:free"
)

[ -f .env ] || { echo "Missing .env (copy .env.example and set OPENROUTER_API_KEY)"; exit 1; }

docker build -t "$IMAGE" -f docker/Dockerfile.pi .

OUT="runs/smoke/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$OUT"

docker run --rm "$IMAGE" --version | tee "$OUT/pi-version.txt"
docker run --rm --entrypoint node "$IMAGE" --version | tee "$OUT/node-version.txt"

for m in "${MODELS[@]}"; do
  safe="${m//\//_}"
  echo "== $m"
  start=$(date +%s%N)
  docker run --rm --env-file .env "$IMAGE" \
    --no-session --model "$m" --mode json \
    "Reply with exactly: PONG" > "$OUT/$safe.jsonl"
  end=$(date +%s%N)
  secs=$(( (end - start) / 1000000 ))ms
  # Last completed assistant message: its text and the usage the provider reported.
  docker run --rm -i --entrypoint jq "$IMAGE" -c --arg m "$m" --arg secs "$secs" '
    select(.type=="message_end" and .message.role=="assistant")
    | {model:$m, wall:$secs, resolved:(.message.provider+"/"+.message.model), upstream:.message.responseModel,
       text:([.message.content[]? | select(.type=="text") | .text] | join("")),
       usage:.message.usage, stop:.message.stopReason, error:.message.errorMessage}
  ' < "$OUT/$safe.jsonl" | tail -1 | tee -a "$OUT/summary.jsonl"
done

echo
echo "Saved to $OUT"
