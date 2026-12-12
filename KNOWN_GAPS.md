# Known gaps

Everything we know is missing, weak or unverified. Each one limits what RESULTS.md and CLAIMS.md can say.

## In the router and policy

- **G1. Tier order by price, not by measured capability.** The frontier model made no edit in 9 of 9 A runs
  (FAILURES.md F2), but the policy still steps up to it after 8 calls without progress. A tier order measured on tuning
  tasks (edits made, tests passed per dollar) was not done before the held-out runs.
- **G2. Forced switches are not priced.** Rule 8 compares stay and switch only for voluntary switches; step-ups from
  rule 4 and floors switch whatever the cache cost (FAILURES.md F3).
- **G3. The cost ceiling is soft.** $0.30 stops step-ups but not spending; three runs ended at $0.31–0.34. Only the
  $0.50 hard stop is a limit (FAILURES.md F4).
- **G4. No pre-flight check of the models against the provider.** The start-up check uses Pi's catalogue; a retired
  model is found only when the task first switches to it (FAILURES.md F5).
- **G5. The router cannot recover from errors Pi does not retry.** Pi gives up on 400, 404 and messages containing
  "billing" or "quota exceeded" (`NON_RETRYABLE_PROVIDER_LIMIT_ERROR_PATTERN`) before the router sees a retry, so rule 1
  (retry on another model or provider) never runs for them.
- **G6. One provider: this breaks the brief's pool requirement** (at least two providers). Since policy 1.6.0 every model is Gemini on one key. A key-wide failure stops the task; the
  other-provider path of rule 1 is tested only in unit tests (`tests/guard.test.ts`, two-provider variant).
- **G7. Gemini thought-signature workaround.** F1 is fixed with Google's placeholder signature, which tells Gemini to skip
  validation. Google documents it for exactly this case, but its effect on answer quality after a switch was not measured.
- **G8. Failure chances and latency cost in rule 8 are starting guesses** (economy 25%, standard 10%, frontier 4%;
  $0.0005 a second). They were never fitted to Harbor results.
- **G20. The cache model is wrong for Gemini in two directions** (FAILURES.md F6): switching back to a model used earlier
  in the task is priced as cold although Google served up to 97% from cache, and a warm stay is priced at 98% cached
  where Google reported 89%. The estimates were logged and checked (`runs/heldout/estimate-check.md`) but not corrected.

## In the evaluation

- **G9. Five tasks, one run each.** One pass each for B and Best, none for A. No difference between configurations is
  statistically meaningful. The one duplicate run (Best / pyinfra) differed by 2 tests and 5× in cost.
- **G10. Output price gap is 2.5×, under the brief's 3×: this breaks the pool requirement on output tokens.** A : B is 3× on input and 2.5× on output (POLICY.md). Chosen to
  keep A affordable on a $5 budget.
- **G11. Costs are Pi's catalogue prices, not the invoice.** The key is billed, but it belongs to a teammate's friend and we
  could not open its AI Studio billing page, so the $3.29 held-out spend was not reconciled with Google's bill. Prices
  should also be checked against Google's pricing page.
- **G12. The hermes task is under-specified.** Its Interface section is empty and its hidden tests need an environment
  variable (skip onboarding) the task never names; all three configurations failed it.
- **G13. Memorisation cannot be ruled out.** For both fusesoc passes we checked that the hidden test was not in the
  container (`git grep parse_errors`: nothing) and that git history held no fix. The models may still have seen the
  upstream fix in training.
- **G14. A ran with a 25-turn cap first.** Those runs are not counted; the 40-turn A runs are. Turns are capped by Harbor's
  `max_turns`, the same for all three configurations.
- **G15. Wall-clock and latency depend on this laptop** (WSL2, 6 GB RAM) and on Google's load at the time. Configurations
  ran at different times of day.
- **G16. The Jev engine was not evaluated on held-out tasks.** All Harbor runs used the rules engine; Jev still calls
  OpenRouter, which we dropped.
- **G17. Sub-tasks (level 2) were never used by the agent** on any Harbor task, so their routing and shared budget are
  tested only locally (`runs/live/20261208T190501Z-subtask`).

## In the deliverables

- **G18. `interim/ADMISSION.md` is missing.** The scenarios' Admission results were not recorded at the Interim.
- **G19. Shadow-pricing code remains** in the router and policy file with no model listed (POLICY.md). It is unused since
  1.6.0.
