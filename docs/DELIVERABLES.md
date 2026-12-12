# Deliverables map

Where each graded item from the TRP2 Week 1 documents lives in this repo, and
which milestone (see `.claude/skills/routed-harness-builder/SKILL.md`) produces it.
Status: ☐ not started · ◐ in progress · ☑ done.

## Interim — Wednesday 20:00 UTC (30%)

| Path | Holds | Milestone | Status |
|---|---|---|---|
| `interim/world/` | Sim Hours world + ≥3 scenarios, as loaded with Import & check | needs M2 observations | ☑ |
| `interim/ADMISSION.md` | Each scenario's Admission result | — | ☐ missing (KNOWN_GAPS G18) |
| `interim/SOURCES.md` | Where each mechanism is documented or observed, by alias | M2 | ☑ |
| `PREDICTIONS.md` | Probability (0–1) per scenario, with reasons; frozen at interim commit | — | ☑ |

Scenario mix required: ≥1 caused inside our plugin, ≥1 caused by Pi or a provider.
Top Realism score needs ≥1 scenario resting on behaviour **we observed** → Milestone 2 experiments feed this.

## Final — Saturday 20:00 UTC (70%)

| # | Path | Holds | Milestone | Status |
|---|---|---|---|---|
| 1 | `README.md` | Install-plugin command; Harbor run command; Pi, Harbor, adapter versions; credits + our parts marked | M1, M3 | ☑ |
| 2 | `POLICY.md` + policy file | Allowed models, cost ceiling/task, latency target, sensitive-path floors, step-up/down, no-switch; version number | M5 | ☑ |
| 3 | `DESIGN.md` (≤2 pages) | Engines + interface; routing levels + context; switch-cost model; what a switch loses; compaction; next-call model-change test | M2, M5, M6 | ☑ |
| 4 | `HELDOUT.md` | Program team's task-id list, **unchanged** (arrives Friday) | M7 | ☑ |
| 5 | `runs/` | Harbor output for A, B, Best on every held-out id: test result, provider usage, Best's receipt | M7 | ☑ |
| 6 | `traces/` | One JSONL record per Best decision | M6, M7 | ☑ |
| 7 | `RESULTS.md` | One table, held-out ids only | M7 | ☑ |
| 8 | `FAILURES.md` | Every plugin failure, matched to PREDICTIONS.md scenarios | M7 | ☑ |
| 9 | `CLAIMS.md`, `KNOWN_GAPS.md` | Claims with confidence + evidence file; every known gap | M7 | ☑ |
| 10 | `MEMO.md` (1 page) | To Copperline's VP Eng, recommendation first | M7 | ☑ |

Figures per configuration (RESULTS.md): passed / total; cost per passed task split into
cached input, uncached input, output; cache hit rate; median latency per LLM call;
wall-clock per task; number of switches.

Gates: a number with no run file or trace scores zero; a fabricated number disqualifies;
an undisclosed gap caps every row at 3.

## Other locations

| Path | Holds |
|---|---|
| `experiments/` | Milestone 2 capability spikes (scripts + raw evidence) |
| `runs/smoke/` | Milestone 1 evidence: one call per model |
| `runs/tuning/` | Tuning runs on non-held-out SWE-rebench tasks (never in RESULTS.md) |
