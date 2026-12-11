# route-extension: a routed harness for Pi

TRP2 Week 1. A Pi plugin that routes each LLM call and sub-task to a model and
effort level under a readable policy. (The plugin is still to come; this is the environment.)
What gets graded, and where it lives: [docs/DELIVERABLES.md](docs/DELIVERABLES.md).

## Pinned platform

| Component | Version | Notes |
|---|---|---|
| Pi | `@earendil-works/pi-coding-agent@1.8.0` | needs Node ≥ 22.19.0; no install scripts (reviewed) |
| Node.js (local image) | 24.18 (`node:24.18-bookworm-slim`) | matches host |
| Node.js (Harbor task container) | latest 22.x via nvm v0.40.2 | Harbor's `DEFAULT_NODE_MAJOR = 22` |
| Harbor | `harbor==0.28.0` (PyPI) | installed in WSL with `uv tool` |
| Harbor agent adapter | `pi` (`harbor/agents/installed/pi.py`), extended by our subclass | stock adapter can't load a user extension, see below |
| Dataset | SWE-rebench via Harbor registry | exact `name@version` TBD with `harbor datasets list` |

### How Harbor runs Pi (read from the 0.28.0 source, not yet run)

- Installs Pi **inside each task container** with nvm + `npm install -g --ignore-scripts <pkg>@<version>`.
- Runs `pi --print --mode json --session-dir … --model … [--extension …] [--thinking …]`.
- Only adds `--extension` for its own MCP and max-turns helpers. Loading our plugin
  therefore needs a small adapter subclass passed as `--agent module:Class` (Milestone 3).
- Provider keys are passed with `--ae KEY=VALUE`.

## Models

See [config/models.md](config/models.md). All go through OpenRouter; upstream
providers are Anthropic (A) and OpenAI (B and the middle tier).

## Development setup (now): Pi pinned in the project, on the host

1. `npm install --ignore-scripts` (installs Pi 1.8.0 into `node_modules/`, no global install).
2. `cp .env.example .env` and set `OPENROUTER_API_KEY` (use a key with a low spend limit).
3. `npm run smoke`: one real call per model; evidence in `runs/smoke/<timestamp>/`.
4. `npm run pi -- <args>`: Pi with its config/sessions in `.pi-agent/` (not `~/.pi`), working in `scratch/`.

Known deviation from the brief: during development Pi runs on the host, not in a container.
Pi has no permission prompts, so it only ever works in `scratch/`. All graded runs go through Harbor in Docker (below).

## Evaluation setup (later, Milestone 3): Docker + Harbor in WSL Ubuntu

1. **Docker Engine in WSL** (once, needs sudo):
   `wsl -d Ubuntu -- bash /mnt/c/Users/beimn/OneDrive/Desktop/route-extension/scripts/setup-wsl-docker.sh`
   then `wsl --shutdown` from PowerShell. (`C:\Users\beimn\.wslconfig` gives WSL 6 GB RAM + 8 GB swap; tasks need ≥ 4 GB.)
2. **Harbor** (once, no sudo; installs `uv` then `harbor==0.28.0`):
   `wsl -d Ubuntu --cd /mnt/c/Users/beimn/OneDrive/Desktop/route-extension -- bash scripts/setup-harbor.sh`
3. **Key**: `cp .env.example .env` and set `OPENROUTER_API_KEY`.
4. **Smoke test** (builds the pinned Pi image, one call per model):
   `wsl -d Ubuntu --cd /mnt/c/Users/beimn/OneDrive/Desktop/route-extension -- bash scripts/smoke.sh`
   Evidence lands in `runs/smoke/<timestamp>/`.

## The plugin

```
extension/index.ts          Pi wiring: virtual model route/auto, events, /route, delegate_subtask
extension/subtask.ts        Level 2: child Pi process on a written spec
extension/core/signals.ts   session signals from the conversation (no LLM)
extension/core/engines/     rules.ts (no LLM) and jev.ts (hosted decision model), one interface
extension/core/policy.ts    the policy pipeline; floors applied last
extension/core/economics.ts stay-vs-switch cost of the next call and over a horizon
extension/core/records.ts   JSONL decision records, /route text, receipt
policy/policy.json          the policy (explained in POLICY.md)
config/cache.json           per-provider cache facts (write premium, lifetime)
```

| Command | What it does |
|---|---|
| `npm test` | unit tests (Node's built-in runner, no extra dependencies) |
| `npm run e2e` | offline end-to-end: real Pi loop + router + scripted faux provider |
| `npm run pi:routed -- -p "task"` | Pi with routing (`--model route/auto`), traces in `runs/local-traces/`; works in `~/route-work` (outside the repo) |
| `npm run pi:routed -- --route-engine jev -p "task"` | same, with the Jev engine |

In a session: `/route` explains the last decisions, `/route off` pins to configuration A's model, `/route on` resumes, `/route receipt` shows the receipt so far.

## Credits

- `extension/subtask.ts`: process spawning and JSON-event parsing adapted from Pi's
  `examples/extensions/subagent` (MIT, Pi 1.8.0). The spec format, limits and routing of sub-tasks are ours.
- The virtual-model approach follows Pi's `examples/extensions/jev-router.ts` and `docs/virtual-models.md`;
  no code copied. Everything else in `extension/` is ours.
