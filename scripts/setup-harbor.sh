#!/usr/bin/env bash
# Install the pinned Harbor CLI inside WSL Ubuntu, user-level (no sudo).
#   wsl -d Ubuntu -- bash scripts/setup-harbor.sh
set -euo pipefail

HARBOR_VERSION=0.28.0

if ! command -v uv >/dev/null 2>&1 && [ ! -x "$HOME/.local/bin/uv" ]; then
  curl -LsSf https://astral.sh/uv/install.sh | sh
fi
export PATH="$HOME/.local/bin:$PATH"

uv tool install --force "harbor==${HARBOR_VERSION}"
harbor --version
