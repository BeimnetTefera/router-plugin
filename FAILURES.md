# Failures

Every failure of the plugin (route-extension) seen in tuning and held-out runs, then the failures that were not the
plugin's, then the Interim predictions scored. Each entry names its evidence file.

## Plugin failures

### F1. A model switch broke the next Gemini request (400, missing thought signature)
- **Seen:** `runs/heldout/2026-12-12__14-29-47` (Best / fusesoc). Trace: `traces/heldout/2026-12-12__14-29-47__*.jsonl`.
  After the router stepped from `standard` to `economy` (call 5), Google answered
  `400 "Function call is missing a thought_signature in functionCall parts"`. Pi does not retry a 400, so the task ended
  after 6 steps and $0.0055.
- **Cause:** Pi 1.8.0 keeps a Gemini thought signature only when the earlier message came from the same provider **and
  model** (`resolveThoughtSignature` in Pi's `google-shared.js`). After a switch, all earlier tool calls lose their
  signatures, and Gemini 3 models reject tool calls without one. Our router causes the switch; Pi drops the field.
- **Fix:** `extension/core/gemini.ts` adds Google's documented placeholder `skip_thought_signature_validator` to the
  first unsigned function call of each earlier model turn, through Pi's `before_provider_request` hook
  (`extension/index.ts`). Tests: `tests/gemini.test.ts`. Checked live before the next run: the same request without a
  signature got 400, with the placeholder 200. No signature error in any later run.
- **Prediction match:** none. S1 named the same root (a switch drops the other model's thinking), but predicted a cache
  miss, not a rejected request.

### F2. The step-up rule sends hard work to a model that does not act
- **Seen:** all 5 counted A runs (`RESULTS.md`): `gemini-3.8-flash` made 0 edits in 5 of 5 runs at 40 turns, and in 4 of 4
  at 25 turns (`runs/heldout/2026-12-12__12-08-01`). Best inherits it: on copier (`runs/heldout/2026-12-12__17-29-45`) it
  made 22 of 41 calls on frontier and no edit; on ytmusicapi (`__18-45-22`) 18 of 36 calls on frontier.
- **Cause:** policy 1.7.0 orders tiers by price and assumes the dearer model is more capable (rule 4 steps **up** on
  "8 calls without progress"). With this pool, stepping up after no progress moves the task to the model least likely to
  make progress. Ours: the tier order was chosen by price, not measured.
- **Effect:** 65% of Best's held-out cost went to the frontier model ($0.629 of $0.964, from the receipts).
- **Fix:** none in time. See KNOWN_GAPS.md G1.
- **Prediction match:** none.

### F3. Routing cost more than its own pinned estimate on 3 of 5 tasks
- **Seen:** receipts (`agent/route-traces/*.receipt.json`): fusesoc $0.139 vs estimated pinned $0.097; copier $0.307 vs
  $0.276; ytmusicapi $0.340 vs $0.269. Over all 5: $0.964 vs $0.873.
- **Cause:** each switch starts a cold cache on the new model, and F2 means the dearest model got the longest stretches.
  Rule 8 prices only switches it chooses; forced step-ups (rule 4) are not priced.
- **Prediction match:** none. S1 (every call a cache miss) did not happen: cache hit rate stayed between 73% and 83% on
  every Best run.

### F4. Best went over the $0.30 per-task ceiling twice
- **Seen:** copier $0.3069 (`__17-29-45`), ytmusicapi $0.3397 (`__18-45-22`), plus the uncounted pyinfra duplicate
  $0.3425 (`__16-06-13`). `cost_ceiling` fired in each trace, and no run reached the $0.50 hard stop.
- **Cause:** by design the ceiling stops step-ups and drops to the cheapest tier; it does not stop the task. A call made
  while under $0.30 can end above it. The ceiling is a target, the hard stop is the limit.
- **Prediction match:** none.

### F5. The policy named a model the key could not use (404), and the task stopped
- **Seen:** `runs/tuning/2026-12-12__11-49-50` (policy 1.6.1, tuning task, not held-out). The router stepped down to
  `economy` = `gemini-2.5-flash-lite`; Google answered `404 "no longer available to new users"`; the task ended with an error.
- **Cause:** the start-up check validates the policy against Pi's catalogue, not against the provider. Pi does not retry
  a 404, so rule 1 (retry elsewhere) never runs.
- **Fix:** policy 1.7.0 dropped the model. The missing pre-flight check is KNOWN_GAPS.md G4.
- **Prediction match:** none.

### F6. The switch-cost model assumed every switch starts cold; Gemini often kept the cache
- **Seen:** `runs/heldout/estimate-check.md` (from `scripts/estimate-check.py` over the counted Best traces). The router
  priced all 24 switches as fully uncached. Google reported cached tokens on 12 of them, up to 97% of the prompt (ytmusicapi
  decision 28, back to `gemini-3.8-flash` four calls after leaving it: 79,366 cached of 81,708). On warm stays the opposite
  happened: the router expected 98% of the prompt cached (median), Google reported 89%, so uncached tokens were 4.7×
  the estimate (median).
- **Cause:** `core/economics.ts` models one cache per model that dies at a switch. Gemini's implicit cache is kept per
  model and survives calls to other models, and it caches less than the whole prefix on a warm stay.
- **Effect:** switching back to a recently used model was over-priced, and staying was under-priced. The prompt-size
  estimate itself was right (median ratio estimated / reported 1.00).
- **Prediction match:** none. It is the reverse of S1's mechanism (more cache than expected on a switch, not less).

## Failures that were not the plugin's

- **Harbor setup timeouts** (Node via an nvm `git clone`, then Pi, installed inside every task container):
  `runs/heldout/2026-12-12__16-03-02`, `__16-55-57`, `__17-08-45` (A / pyinfra), `__18-32-19` (Best / ytmusicapi), copier in
  `__12-08-01`. No model call, $0. Reduced by `harbor_agent/routed_pi.py` (3 install attempts) and a 2× setup timeout.
- **Free-tier quota and overload on the first Gemini key** (stock Pi, tuning): `runs/tuning/2026-12-12__10-16-02`,
  `__10-38-29`, `__10-57-58` show `429` with quota ids `GenerateRequestsPerDayPerProjectPerModel-FreeTier` and
  `GenerateContentInputTokensPerModelPerMinute-FreeTier`, plus `503 "model is currently experiencing high demand"`.
  Pi retried on the same pinned model each time. Solved by moving to a billed key.
- **The agent overclaimed a fix** (model behaviour): Best on hermes (`runs/heldout/2026-12-12__15-36-51`) said it had
  fixed the `os.environ` key handling; the verifier shows 4/8 tests, the same as A without any edit.

## Interim predictions, scored

Outcome 1 if the mechanism happened in our runs this week, 0 if not.

| Scenario | Predicted | Outcome | Evidence | (p − o)² |
|---|---|---|---|---|
| S1. A change near the front of the request makes every call a cache miss | 0.20 | 0 | cache hit 73–83% on every Best held-out run (`runs/heldout/metrics.md`); no run with all misses | 0.0400 |
| S2. The provider rate-limits the free tier; retries stay on the limited model | 0.85 | 1 | free-tier `429` quota errors retried on the same model: `runs/tuning/2026-12-12__10-16-02`, `__10-38-29`, `__10-57-58`; earlier the OpenRouter 429 in `runs/smoke/20261208T184223Z/` | 0.0225 |
| S3. Sub-task children each act as if they had the whole request budget | 0.40 | 0 | no `delegate_subtask` call in any Harbor trajectory (tuning or held-out): the agents never delegated | 0.1600 |
| S4. A renamed policy field silently drops a floor | 0.03 | 0 | no policy rename; `validatePolicy` still rejects one (`tests/policy.test.ts`) | 0.0009 |
| **Brier score (mean)** | | | | **0.0559** |

**What the predictions missed.** None of S1–S4 covered the failures that cost us most: F1 (a provider rejecting a
switched conversation) and F2 (the tier order itself being wrong).
