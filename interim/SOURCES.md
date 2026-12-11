# Sources for each mechanism

Each mechanism our scenarios rest on, where it is documented (by the brief's alias) and where we observed
it in our own runs. "Observed" lines point at files in this repository. Run dates are 2026-12-08.

## S1. A change near the front of the request turns every call into a cache miss

- **Documented.** Prompt caching prices A: the cache matches on an exact prefix; a read costs 0.1× the base
  input price and a write 1.25×; the default lifetime is 5 minutes. Prompt caching prices B: caching is
  automatic on a repeated prefix, so any change near the start loses it. Pi extensions:
  `before_provider_request` lets a plugin rewrite the outgoing request, and the brief adds that "every byte
  you change near the front of it is a cache miss". Auto routers: a commercial router prefers changing
  effort to changing model because a switch rebuilds the cache.
- **Observed.** Cache reporting differs by model on the same gateway. In `runs/live/20261208T185555Z/`,
  `nemotron-3.5-super-vl:free` reported `cacheRead` 0 on all 12 calls. In
  `runs/live/20261208T190501Z-subtask/`, `nemotron-3.5-lightning:free` reported 25,344 cached of 35,483
  prompt tokens. A cost dashboard that sees only spend cannot tell a cache miss from a model switch.
- **In our code.** `extension/core/economics.ts` prices a call from the warm prefix;
  `extension/core/records.ts` logs reported `cacheRead`/`cacheWrite` next to each estimate, which is the
  evidence a responder needs.

## S2. The upstream provider cuts the free-tier rate; retries stay on the limited model

- **Documented.** Gateway free-tier limits: free models have tight per-minute and per-day request limits.
  Pi extensions: a virtual model's `route()` is called again with `reason: "retry"` after a failed request.
- **Observed.** `runs/smoke/20261208T184223Z/`: `google/gemma-4-31b-it:free` returned 429 "temporarily
  rate-limited upstream", `limit_source: upstream_provider_shared_pool`, while our key had used 2 of 50
  requests. OpenRouter's key endpoint reported `free_model_daily_requests` limit 50 (2026-12-08).
- **In our code.** `policy/policy.json` `noSwitch.stickyOnRetry: true`; POLICY.md rule `retry_sticky`.

## S3. Sub-task children each act as if they had the whole request budget

- **Documented.** Gateway free-tier limits: the limit is per key (per account), not per process. Pi
  extensions: tools run inside the parent; our `delegate_subtask` starts a separate Pi process.
- **Observed.** `runs/live/20261208T190501Z-subtask/`: one delegated sub-task made 10 calls in its own
  process, on the same key, for a one-function job; the parent made 2.
- **In our code.** `extension/subtask.ts` (`runChild` spawns `pi --no-extensions`, so the child has no
  router and no shared counter); `policy.subtasks.maxPerTask: 3` limits count, not requests.

## S4. A renamed policy field silently drops a floor

- **Documented.** The brief: "Nothing in the task text can push the policy below a floor." Jev injection
  report 2026: one injected sentence moved Jev's choice on 73.5% of tickets (used as the decoy).
- **In our code.** `extension/core/policy.ts` `validatePolicy` rejects a sensitive-path rule whose tier is
  unknown, so a field renamed from `minTier` makes the router refuse to start (fail closed). The scenario's
  world has a router that reads a missing field as its default instead.
