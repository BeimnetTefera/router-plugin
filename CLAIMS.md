# Claims

Each claim, how sure we are, and the file that shows it. Confidence: **high** = measured directly and repeatable;
**medium** = measured, but on few runs; **low** = suggested by the data, not shown.

| # | Claim | Confidence | Evidence |
|---|---|---|---|
| C1 | On the 5 held-out tasks, Best passed 1, B passed 1, A passed 0. | high (as a count); low (as a ranking, G9) | RESULTS.md; `runs/heldout/metrics.md`; verifier output in each run folder |
| C2 | Best cost 25% less than A ($0.96 vs $1.28 over 5 tasks). | medium | RESULTS.md; `agent/route-traces/*.receipt.json` |
| C3 | B cost less than a quarter of Best ($0.22 vs $0.96) for the same pass count. | medium | RESULTS.md |
| C4 | The frontier model `gemini-3.8-flash` made no edit in any of 9 Harbor runs (4 at 25 turns, 5 at 40). | high | `runs/heldout/2026-12-12__12-08-01`, the five 40-turn A runs; edit counts from `agent/trajectory.json` |
| C5 | 65% of Best's cost went to the frontier model, on 45% of its calls. | high | receipts in the 5 counted Best run folders |
| C6 | Routing cost more than Best's own pinned estimate on 3 of 5 tasks ($0.96 vs $0.87 overall). | medium (the pinned figure is an estimate) | receipts; FAILURES.md F3 |
| C7 | Every routing decision is recorded with the rules that fired and the stay/switch prices. | high | `traces/heldout/*.jsonl`, `traces/INDEX.md` |
| C8 | Sensitive-path floors hold: a write below the floor is blocked before it runs, and nothing lowers a floor. | high (offline); not exercised on held-out tasks | `tests/gate.test.ts`, `tests/policy.test.ts`, `npm run e2e` (gate blocked the `payments/` write), `traces/experiments/injection__live-d5-gated.jsonl` |
| C9 | A model switch on Gemini 3 no longer breaks the request. | high | FAILURES.md F1; `tests/gemini.test.ts`; no signature error in any Best run after the fix (24 switches in the 5 counted runs) |
| C10 | The prompt cache survives routing: Best kept an 81% cache hit rate against 83% (B) and 89% (A). | medium | RESULTS.md |
| C11 | A routing decision changes the model on the very next call. | high | `npm run e2e` (faux provider, checked by reading the trace and event log: 5 calls, 1 switch, the next call answered by the new model); e.g. hermes Best: the trace switches to frontier at call 6 and `agent/pi.txt` shows call 6 on `gemini-3.8-flash` |
| C12 | With this Gemini pool, pinning to the economy model is the cheapest way to get Best's pass rate. | low | C1, C3; 5 tasks only |
| C14 | The router's prompt-size estimate matches the tokens Google reported (median ratio 1.00 over 167 calls); its cached share does not (F6). | high | `runs/heldout/estimate-check.md`, `scripts/estimate-check.py` |
| C15 | Finding nobody asked about: Gemini kept a model's implicit cache across calls to other models, so a switch back can be cheap. | medium (12 of 24 switches, one provider) | `runs/heldout/estimate-check.md` "Every switch" |
| C13 | Our passes were not leaked by the task container. | medium (memorisation still possible, G13) | fusesoc: hidden test absent (`git grep parse_errors` empty), no fix in git history, only source files edited |
