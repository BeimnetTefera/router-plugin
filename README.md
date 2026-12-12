# route-extension: a routed harness for Pi

TRP2 Week 1. A Pi plugin that routes each LLM call and sub-task to a model and
effort level under a readable policy ([POLICY.md](POLICY.md), version 1.7.0).
What gets graded, and where it lives: [docs/DELIVERABLES.md](docs/DELIVERABLES.md).

**Results on the held-out tasks:** [RESULTS.md](RESULTS.md) · failures: [FAILURES.md](FAILURES.md) ·
claims: [CLAIMS.md](CLAIMS.md) · gaps: [KNOWN_GAPS.md](KNOWN_GAPS.md) · design: [DESIGN.md](DESIGN.md) ·
recommendation: [MEMO.md](MEMO.md).

## Install the plugin (into Pi 1.8.0)

```bash
npm install --ignore-scripts                 # Pi 1.8.0 pinned in node_modules
pi -e ./extension/index.ts --model route/auto   # or: npm run pi:routed -- -p "task"
```

Needs `GEMINI_API_KEY` in the environment (`.env`, see `.env.example`). The policy is read from `policy/policy.json`
(override with `ROUTE_POLICY`); traces go to `ROUTE_TRACE_DIR`.

## Run the evaluation (Harbor, inside WSL, from the repo root)

```bash
bash scripts/harbor-pinned.sh A <task>...   # config A: stock Pi pinned to the frontier model
bash scripts/harbor-pinned.sh B <task>...   # config B: stock Pi pinned to the economy model
bash scripts/harbor-best.sh <task>...       # config Best: Pi + this plugin (route/auto)
bash scripts/heldout-rest.sh                # every (config, held-out task) not yet run, one at a time, to runs/heldout
python3 scripts/heldout-summary.py          # one row per held-out trial
python3 scripts/heldout-metrics.py          # the RESULTS.md figures, from the run files
npm run traces                              # gather Best's decision traces into traces/
```

Task names are the ids in [HELDOUT.md](HELDOUT.md), with or without the `swe-rebench/` prefix.

## Pinned platform

| Component | Version | Notes |
|---|---|---|
| Pi | `@earendil-works/pi-coding-agent@1.8.0` | needs Node ≥ 22.19.0; no install scripts (reviewed) |
| Node.js (local image) | 24.18 (`node:24.18-bookworm-slim`) | matches host |
| Node.js (Harbor task container) | latest 22.x via nvm v0.40.2 | Harbor's `DEFAULT_NODE_MAJOR = 22` |
| Harbor | `harbor==0.28.0` (PyPI) | installed in WSL with `uv tool` |
| Harbor agent adapter | `pi` (`harbor/agents/installed/pi.py`), extended by our subclass | stock adapter can't load a user extension, see below |
| Dataset | `swe-rebench/swe-rebench-leaderboard` (Harbor registry) | held-out ids in HELDOUT.md |

### How Harbor runs Pi (read from the 0.28.0 source, confirmed in runs)

- Installs Pi **inside each task container** with nvm + `npm install -g --ignore-scripts <pkg>@<version>`.
- Runs `pi --print --mode json --session-dir … --model … [--extension …] [--thinking …]`.
- Only adds `--extension` for its own MCP and max-turns helpers. Loading our plugin
  therefore needs a small adapter subclass passed as `--agent module:Class` (Milestone 3).
- Provider keys are passed with `--ae KEY=VALUE`.

## Models

Three Gemini models direct from Google AI Studio on a billed key (policy 1.7.0): economy
`google/gemini-3.1-flash-lite` (config B), standard `google/gemini-3.5-flash-lite`, frontier `google/gemini-3.8-flash`
(config A). History, prices and why earlier pools (OpenRouter) were dropped: [config/models.md](config/models.md).

## Development setup (now): Pi pinned in the project, on the host

1. `npm install --ignore-scripts` (installs Pi 1.8.0 into `node_modules/`, no global install).
2. `cp .env.example .env` and set `GEMINI_API_KEY` (use a key with a low spend limit; `OPENROUTER_API_KEY` only for the Jev engine).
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
3. **Key**: `cp .env.example .env` and set `GEMINI_API_KEY`.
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

- `extension/core/gemini.ts`: ours; the placeholder value `skip_thought_signature_validator` is Google's, from the
  Gemini API thought-signatures documentation.
- `harbor_agent/routed_pi.py`: ours, subclassing Harbor 0.28.0's `pi` agent adapter.
- `extension/subtask.ts`: process spawning and JSON-event parsing adapted from Pi's
  `examples/extensions/subagent` (MIT, Pi 1.8.0). The spec format, limits and routing of sub-tasks are ours.
- The virtual-model approach follows Pi's `examples/extensions/jev-router.ts` and `docs/virtual-models.md`;
  no code copied. Everything else in `extension/` is ours.
