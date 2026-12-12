# Memo: should Copperline route its coding agent across models?

**To:** VP Engineering, Copperline · **From:** route-extension team · **Date:** 12 December 2026

## Recommendation

**Do not adopt routing with this model pool yet. Pin the agent to the cheapest model (`gemini-3.1-flash-lite`) for now,
and keep the router as a cost-and-safety layer to switch on once a capability-ordered pool has been measured.**

On five held-out coding tasks, the cheapest model alone matched the router's pass rate for less than a quarter of the
cost, and the most expensive model passed nothing. The router did beat the expensive model on cost (25% less) and on
passes (1 vs 0), which is what it was built to do. But the evidence shows the "expensive = stronger" ordering it relies
on is wrong for this pool.

## What we measured

Five SWE-rebench tasks chosen by the program team, run in Harbor, each once per configuration:

| | Tasks passed | Total cost | Cost per task passed |
|---|---|---|---|
| A: always the frontier model (`gemini-3.8-flash`) | 0 of 5 | $1.28 | no pass |
| B: always the economy model (`gemini-3.1-flash-lite`) | 1 of 5 | $0.22 | $0.22 |
| Best: our router across three Gemini models | 1 of 5 | $0.96 | $0.96 |

Details and the run file behind every number: RESULTS.md.

## Why

- **The frontier model reads but never fixes.** It made no code change in any of 9 runs. The router sends difficult moments
  to it, so 65% of the router's spend went to the model least likely to finish.
- **Switching has a cost.** On 3 of 5 tasks the router spent more than its own estimate for staying on one model, and on
  2 tasks (both failed by every setup) it spent more than the frontier model did.
- **The sample is small.** Five tasks with one pass each for B and Best cannot rank them with confidence. The direction
  (economy model is the best value here) is consistent, but one more pass anywhere could change the order.

## What an engineer will see

- **`/route`** in a Pi session explains the latest decisions in plain words: which model ran, which rule fired, and what
  staying on the previous model would have cost.
- **A receipt at the end of each task:** the model mix, the cost, the cache hit rate, and the estimated cost of staying on
  the frontier model, labelled as an estimate.
- **A trace of every decision** (one JSON line each), so a cost spike can be explained after the fact.
- **Hard limits that routing cannot cross:** changes under `payments/` and `auth/` are never made by a model below the
  frontier tier (checked just before the change runs), and a task stops at $0.50. All rules are in one readable file,
  POLICY.md, with a version number.

## How to turn it off

Type **`/route off`** in the session: Pi is pinned to one model (the frontier model, the same as today's setup) until
**`/route on`**. To remove routing entirely, start Pi without the plugin (`-e ./extension/index.ts`) and with a fixed
`--model`.

## What it would take to say yes

1. Order the tiers by **measured** results on 20–30 tuning tasks (tasks passed per dollar), not by list price. About 2 days
   and $15–25 of model spend.
2. Price forced switches too, and add a hard per-task limit at the ceiling. Both are small code changes.
3. Re-run the held-out comparison with at least 3 runs per task, so a difference can be told from noise.

Open risks are listed in KNOWN_GAPS.md. The most important are a single provider (no fallback if Google's key fails) and
costs taken from list prices that have not yet been checked against Google's invoice.
