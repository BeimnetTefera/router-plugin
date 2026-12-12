# Results: held-out tasks only

Five SWE-rebench tasks from [HELDOUT.md](HELDOUT.md) (dataset `swe-rebench/swe-rebench-leaderboard`), three
configurations, one counted run each, all through Harbor 0.28.0 with Pi 1.8.0 and a 40-turn cap.

- **A**: stock Pi pinned to the frontier model `google/gemini-3.8-flash`.
- **B**: stock Pi pinned to the economy model `google/gemini-3.1-flash-lite`.
- **Best**: Pi with our plugin (`--model route/auto`, rules engine, policy 1.7.0).

Every number below is computed by `python3 scripts/heldout-metrics.py` from the run folders it names
(raw output: [runs/heldout/metrics.md](runs/heldout/metrics.md)). Best's per-decision traces are in
[traces/heldout/](traces/heldout/); its receipt is `agent/route-traces/*.receipt.json` in each Best run folder.

## The table

| Config | Passed / total | Total cost $ | Cost per passed task $ (cached in + uncached in + output) | Cache hit rate | Median latency per LLM call s | Median wall-clock per task s | Switches (total; per task) |
|---|---|---|---|---|---|---|---|
| A | **0 / 5** | 1.2845 | no pass (spent 1.2845: 0.3830 + 0.4750 + 0.4264) | 89.0% | 3.2 | 294 | 0; 0.0 |
| B | **1 / 5** | 0.2218 | **0.2218** (0.0602 + 0.1273 + 0.0342) | 82.6% | 1.3 | 61 | 0; 0.0 |
| Best | **1 / 5** | 0.9636 | **0.9636** (0.2634 + 0.5309 + 0.1694) | 80.7% | 2.1 | 240 | 24; 4.8 |

Cost is Pi's catalogue price per call on a **billed** Gemini key (real spend, not a shadow estimate; see
KNOWN_GAPS.md on why the invoice could not be checked). Wall-clock is Harbor's `agent_execution` span: agent
start to finish, without container start, Pi install or the test run.

Per-run rows (tests passed, edits, calls, switches, cost, cache, latency, wall-clock, run folder) are in
[runs/heldout/metrics.md](runs/heldout/metrics.md). "Tests" there counts the task's verifier tests that passed. Most partial counts are **baseline**: A made no edit in any run
and still scored 6/7, 4/8, 14/15 and 10/13, so those tests pass on the unchanged code. Only pass/fail carries information.

## Which run counts

The rule, fixed before the runs: **the first valid 40-turn run per (config, task) after the last plugin code change
counts, pass or fail.** Runs are repeated only when they produced no measurement of the agent.

- `runs/heldout/2026-12-12__12-08-01`, A on all 5: 25-turn cap (raised to 40 after A used all 25 turns with 0 edits on
  every task); copier also failed in setup.
- `runs/heldout/2026-12-12__14-29-47`, Best / fusesoc: plugin bug F1 (Gemini thought signature, FAILURES.md), fixed
  before the next run.
- `runs/heldout/2026-12-12__16-03-02`, `__16-55-57`, `__17-08-45`, A / pyinfra: Harbor setup timeout installing Node and
  Pi; no model call, $0. The fourth attempt (`__19-10-35`) counts.
- `runs/heldout/2026-12-12__18-32-19`, Best / ytmusicapi: Harbor setup timeout; no model call, $0.
- `runs/heldout/2026-12-12__16-06-13`, Best / pyinfra: accidental duplicate started 90 s after the counted run; kept as a
  variance observation (12/13 vs 10/13 tests, $0.3425 vs $0.0630).

Total model spend on held-out runs, counted or not: **$3.29** (`python3 scripts/heldout-summary.py`).

## What the table says

1. **Best vs A (the brief's question).** Best passed 1 of 5, A passed 0 of 5, and Best cost 25% less ($0.96 vs $1.28).
2. **B matched Best's pass rate at less than a quarter of its cost.** On fusesoc, the one task both passed, B spent
   $0.027 and Best $0.139.
3. **The frontier model never edited.** `gemini-3.8-flash` made 0 edits in all 5 runs (and in all 4 of the 25-turn runs that started):
   it reads until the turn cap. Best sent it 79 of its 174 calls (45%), which were 65% of Best's cost
   (receipts: $0.629 of $0.964). The policy's assumption that the dearer tier is the more capable one is false for this
   pool in this agent loop.
4. **Routing cost more than its own pinned estimate.** Best's receipts estimate the same work pinned to the frontier
   model at $0.873; Best spent $0.964. On fusesoc, copier and ytmusicapi Best spent more than that estimate.
5. **Where Best did worse than A.** On pass rate it never did: Best passed or matched A on every task. On cost
   it did worse on 2 of 5 tasks: copier ($0.307 vs A's $0.209) and ytmusicapi ($0.340 vs $0.285), both failed by all
   three configurations. Its median call latency (2.1 s) sits between B (1.3 s) and A (3.2 s).
6. **Five tasks, one run each, one pass per winning config.** No ranking here is statistically meaningful: one pass more
   or less on any task changes it. The duplicate pyinfra run shows run-to-run variance of 2 tests and 5× in cost.

Switches: model changes between consecutive LLM calls, counted from `agent/pi.txt`. Best's receipts count 25 because on
copier the last decision switched to a model whose call was cut off by the turn cap and used no tokens.
