#!/usr/bin/env bash
# Run the project-pinned Pi on the host, isolated from any global Pi install:
#  - Pi's agent dir (settings, sessions, credentials) is .pi-agent/ in this repo, not ~/.pi
#  - the key comes from .env
#  - the working folder is OUTSIDE the repo (default ~/route-work, override with ROUTE_WORKDIR), so the
#    model cannot read or be confused by this project's files (e.g. its package.json "type": "module")
#  - --routed (first argument) loads the router: -e extension/index.ts --model route/auto
#  - routing traces go to traces/local/ in the repo unless ROUTE_TRACE_DIR is set (npm run traces gathers the rest)
# Usage: npm run pi -- [pi args...]   |   npm run pi:routed -- [pi args...]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && (pwd -W 2>/dev/null || pwd))"

[ -f "$ROOT/.env" ] || { echo "Missing .env (copy .env.example and set OPENROUTER_API_KEY)" >&2; exit 1; }
set -a; . "$ROOT/.env"; set +a

export PI_CODING_AGENT_DIR="$ROOT/.pi-agent"
mkdir -p "$PI_CODING_AGENT_DIR"
cp "$ROOT/config/pi/settings.json" "$PI_CODING_AGENT_DIR/settings.json"

WORK="${ROUTE_WORKDIR:-$HOME/route-work}"
mkdir -p "$WORK"
WORK="$(cd "$WORK" && (pwd -W 2>/dev/null || pwd))"
case "$WORK/" in "$ROOT"/*) echo "ROUTE_WORKDIR must be outside the repo ($ROOT)" >&2; exit 1;; esac

EXTRA=()
if [ "${1:-}" = "--routed" ]; then
  shift
  EXTRA=(-e "$ROOT/extension/index.ts" --model route/auto)
  export ROUTE_TRACE_DIR="${ROUTE_TRACE_DIR:-$ROOT/traces/local}"
fi

cd "$WORK"
exec node "$ROOT/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js" "${EXTRA[@]}" "$@"
