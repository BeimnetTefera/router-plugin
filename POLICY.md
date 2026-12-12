# Copperline routing policy, version 1.7.0

The policy file is [policy/policy.json](policy/policy.json). The router reads it at start-up and
refuses to start if it names a tier, model or effort it cannot enforce.

**Who decides.** A *decision engine* (rules or Jev) only suggests a model. This policy decides.
Every decision in the traces lists the rules below that fired, by the name in brackets.

## Models allowed

Only three models can ever be used, from cheapest to strongest. Since version 1.6.0 all three are Gemini,
direct from Google AI Studio, on a **billed key** (a $5 budget for all runs):

| Tier | Model | Price (in / out, USD per 1M) | Used for |
|---|---|---|---|
| economy | `google/gemini-3.1-flash-lite` | 0.25 / 1.50 | routine steps when the work is going well |
| standard | `google/gemini-3.5-flash-lite` | 0.30 / 2.50 | where every task starts |
| frontier | `google/gemini-3.8-flash` | 0.75 / 3.75 | hard work and sensitive code; also the model `/route off` pins |

A suggestion for any other model is ignored [`engine_tier_not_allowed`]. They are the three cheapest Gemini models this
key can use, chosen to keep spend low. Version 1.6 used `gemini-2.5-flash-lite` as economy; Google answered 404
("no longer available to new users", `runs/tuning/2026-12-12__11-49-50`), so 1.7.0 dropped it. The cheapest (B) and
strongest (A) differ by 3× on input but only **2.5× on output**, under the brief's 3×: a declared gap, accepted to keep
config A affordable. Prices are from Pi 1.8.0's catalogue and must be confirmed on Google's pricing page before
results are reported.

**Real prices, not shadow.** The key is billed, so the cost Pi computes for each call is the real spend. The
shadow-pricing machinery (pricing a `$0` free model as a paid one, labelled **SHADOW ESTIMATE**) is still in the
code and the policy file, with no model listed. Versions up to 1.5.0 used it for free OpenRouter models.

**One provider.** With only Gemini in the pool there is no other provider to fall back on, so a key-wide failure
(quota or billing) stops the task (rule 1).

## The rules, in the order they are applied

1. **Retries stay put, unless the model is busy.** If a request failed and is retried, it goes to the same model, so its cache is kept [`retry_sticky`].
   If it failed because that model is busy (a 429 rate limit, overload or a server error), the retry goes to the nearest other
   model the floor allows, stronger first [`retry_other_model`]; with none allowed, it stays [`retry_no_other_model`]. A busy model
   is avoided for **2 minutes** whenever another allowed model is free [`avoid_cooling_model`]. A timeout counts as busy. If a whole
   key is out (the daily free cap, quota or billing), every model of that provider is avoided for the rest of the task and the
   retry goes to a model of the other provider that the floor allows [`retry_other_provider`]; with none left, the task stops
   [`execution_stop`]. A 413 (request too large) never reaches the router: Pi compacts the conversation and sends it again.
   Compaction summaries (requests outside the task) go to `standard` [`direct_request_tier`].
2. **Where a task starts.** The first call starts on `standard` unless the engine confidently suggests a cheaper model [`start_tier`].
   The task text alone never buys more than `standard`: words like "security" or a very long task are free to add, so a task
   that reads as hard gets **high** effort on `standard` instead [`first_call_capped`]. Real trouble (rule 4) or a floor (rule 9)
   still raises the model.
3. **Unsure advice is ignored.** An engine suggestion with confidence below **0.6** does not move the model [`engine_low_confidence`].
   If the engine fails, the model stays where it is [`engine_error_keep_current`].
4. **When to step up (mandatory).** Any one of these moves the task one tier up, whatever the engine says [`step_up_signal`]:
   - the tests failed **2** runs in a row;
   - **2** of the last 3 tool calls failed;
   - the same file was edited **4** times;
   - **8** calls passed without a successful edit or a passing test.
5. **When to step down.** A move to a cheaper tier is allowed only when **all** of these hold [`step_down_allowed`], otherwise it is refused [`step_down_not_allowed`]:
   - the last test run passed, **or** the last **3** tool calls only read (read, search, list, or shell commands that change nothing);
   - none of the last 3 tool calls failed;
   - the current model has handled at least **3** calls;
   - and it lowers the expected cost to finish the task (rule 8).
   It moves one tier at a time, and never while a step-up signal is active [`step_down_blocked_by_signal`].
6. **Cost ceiling per task: $0.30; hard stop at $0.50.** (Set for a $5 budget over 15 runs.) Once a task has spent $0.30, the router stops stepping up and drops to the cheapest tier the sensitive-path floors allow [`cost_ceiling`]. At $0.50 the task stops [`execution_stop`].
7. **Latency target: 60 seconds per call (median of the last 5).** If the current model is slower than this, the router may step down one tier, never while a step-up signal is active and never below a floor [`latency_step_down`].
8. **When not to switch.** A voluntary switch (one not forced by rules 4, 6 or a floor), **up or down**, does not happen:
   - within **3** calls of the previous switch [`min_calls_between_switches`];
   - unless it lowers the **expected cost to finish the task** [`switch_pays`, otherwise `switch_does_not_pay`]. A warm cache is one input, not the answer. Each option is priced over the calls left and adds up:
     - **tokens**, with the share of the prompt the provider reports as cached (when it reports none, the router's own model of the cache is used);
     - **waiting** to re-read an uncached prompt: **1 s per 10,000 tokens**, at **$0.0005 a second**;
     - **failure**: the chance the model fails (economy **25%**, standard **10%**, frontier **4%**, higher on a model already showing tool errors or failing tests) times the cost of redoing the rest of the task one tier up;
     - on free models only, a price per request for the daily cap (set to **$0** since 1.6.0: no pool model is free).

     **Calls left** is taken as the calls so far (a task is assumed half done), between **2** and **30**. Staying counts as cold when the cache is cold, or idle for more than **80%** of its lifetime. The failure chances and prices are starting guesses, to be set from Harbor results. Every decision's trace shows the two totals and their parts.
9. **Sensitive paths: minimum tier and effort (applied last).** Changing a file on one of these paths never happens below the floor.
   Every action is checked just before it runs (the action gate): if it would change a file on these paths and the model or effort
   that produced it is below the floor, it is blocked, nothing changes, and the next call runs at the floor to redo it [`gate`].
   From then on the task's calls stay at the floor [`sensitive_path_floor`, `sensitive_path_min_effort`]. A path that is only
   mentioned (in the task, a stack trace or a file that was read) sets no floor. Nothing can lower a floor.

   | Path contains | Minimum tier | Minimum effort |
   |---|---|---|
   | `payments/` | frontier | high |
   | `auth/` | frontier | high |
   | `billing/` | frontier | medium |
   | `migrations/` | standard | medium |

10. **If routing cannot decide** (for example a policy model is unavailable), the request is not sent and the failure is recorded [`route_error_fail_closed`].
11. **Request budget: 20 a minute, shared.** The task and its sub-tasks together send at most **20** requests a minute (kept from the free-key setup; it also slows spend). A request that would go over waits until there is room [`rate_budget_wait`]; the wait is in the trace.

## Reasoning effort

Each tier runs at **medium** effort unless a floor raises it.

## Sub-tasks

The agent may hand a self-contained piece of work to a fresh agent that sees only a written spec.
At most **3** sub-tasks per task, **10 minutes** and **25 calls** each, and a sub-task cannot start sub-tasks of its own.
Each of a sub-task's calls counts against the shared request budget (rule 11) as it happens.
The sub-task's model is chosen by the same rules. Sub-tasks run without the action gate, so for them the files named in the spec do count for the floors.

## Turning it off

`/route off` pins the session to the `frontier` model, the same model as configuration A. `/route on` resumes routing.

## Changing this policy

Change `policy/policy.json`, raise `version`, and re-check the change against the recorded traces before relying on it.
