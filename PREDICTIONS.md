# Predictions

For each Interim scenario, the probability (0 to 1) that its mechanism happens in our own runs this week
(tuning and held-out runs of route-extension on the free OpenRouter pool, through Pi 1.8.0 and Harbor).
Scored at the Final against FAILURES.md with a Brier score (Brier 1950). Committed at the Interim deadline.

| Scenario | Probability |
|---|---|
| S1. A change near the front of the request turns every call into a cache miss | 0.20 |
| S2. The upstream provider rate-limits the free tier; retries stay on the limited model | 0.85 |
| S3. Sub-task children each act as if they had the whole request budget | 0.40 |
| S4. A renamed policy field silently drops a floor | 0.03 |

## Reasons

**S1, 0.20.** Our plugin does not use `before_provider_request` and `route()` returns only a model and an
effort, so the plugin itself does not rewrite the prefix (read in `extension/index.ts`). The way it can
still happen to us: a switch drops the other model's thinking blocks (the brief's "Context integrity"),
so every switch changes the prefix, and our pool switches. We already see one free model report no cache
at all (S1 in SOURCES.md), so a cost jump with an unchanged model mix is plausible on some runs. Not higher,
because a whole-fleet prefix change needs a code change we are not planning.

**S2, 0.85.** We hit an upstream 429 on our fourth live call (`runs/smoke/20261208T184223Z/`), the key
allows 50 free requests a day, and one SWE-rebench task takes tens of calls (our trivial live task took 12).
Harbor runs of A, B and Best will exceed the limit unless they are spread over days. Our policy is sticky
on retry, so a retry goes back to the limited model. Not 1.0, because the 429s may come only from the
daily cap (which Pi reports as an error) rather than an upstream cut.

**S3, 0.40.** `delegate_subtask` starts a child Pi with no router and no shared request counter, and one
child used 10 calls on a trivial job. Whether it causes a visible 429 burst depends on whether agents
choose to delegate on SWE-rebench tasks, which we have not measured; in our runs so far the model
delegated only when told to.

**S4, 0.03.** `validatePolicy` throws on a sensitive-path rule with an unknown tier, so a renamed
`minTier` stops the router at start-up instead of dropping the floor; the unit test
"a renamed floor field (minTier -> min_tier) stops the router" in tests/policy.test.ts checks it. The remaining chance is a rename that keeps a
valid-looking value, such as a rule copied without its tier into a field we do not read.
