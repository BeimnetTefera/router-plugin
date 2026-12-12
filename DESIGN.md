# Design

route-extension is a Pi 1.8.0 plugin. It chooses a model and reasoning effort for every LLM call of a coding task, under
a written policy ([POLICY.md](POLICY.md), [policy/policy.json](policy/policy.json)), and records why.

## Engines and their interface

An **engine** suggests; the **policy** decides. Both engines implement one interface (`extension/core/types.ts`):

```ts
interface Engine { name: string; recommend(i: EngineInput, signal?): Promise<Recommendation> }
// EngineInput: signals, task text, allowed tiers, current tier, request reason, sub-task spec
// Recommendation: { tier, effort?, confidence (0-1), reason }
```

- **rules** (`engines/rules.ts`, no LLM): start in the middle tier; step up on a failing test with a tool error or a
  file edited 3 times; step down after a passing test or 3 read-only calls. Used for every Harbor run.
- **jev** (`engines/jev.ts`): asks a hosted classifier (TypeSafe Jev, through Pi's `classify()`) for probabilities over the
  tiers, from session features and the truncated task text. The task text is untrusted, which is one reason floors apply last.

**Signals** (`core/signals.ts`) are read from the conversation with no LLM: calls so far, test runs and failing streak,
tool errors in the last 3 results, edits per file, calls without progress, paths written, read-only streak, prefix
tokens, idle time, and whether a compaction happened since the last call.

**The policy pipeline** (`core/policy.ts`) applies the rules in POLICY.md order: retry handling, start tier, ignore
low-confidence advice, mandatory step-up, step-down conditions, cost ceiling, latency, the switch-cost check, and
sensitive-path floors **last**, so nothing can lower a floor. It returns the model, effort, and the names of the rules that fired.

## Routing levels and the context each sees

- **Level 1, between calls.** The plugin registers a virtual model `route/auto`. Pi calls our `route()` before every
  request; we return a physical model and effort. The conversation is Pi's own and is untouched: the next model sees the
  full history. The **action gate** (`core/guard.ts`, Pi's `tool_call` event) checks each tool call just before it runs:
  a write to a floored path made by a model below the floor is blocked and redone at the floor.
- **Level 2, sub-tasks.** The `delegate_subtask` tool (`extension/subtask.ts`) starts a child Pi that sees **only a
  written spec**, not the parent conversation. It is routed by the same rules from its spec; at most 3 per task, 25 calls
  and 10 minutes each, no nesting, sharing the parent's request budget. No Harbor agent ever chose to delegate (KNOWN_GAPS G17).

## The switch-cost model

`core/economics.ts` prices **staying** against **switching** for the calls likely left (calls so far, assuming half done,
between 2 and 30):

- **Tokens.** Staying reads the warm prefix at the cache price and the new part at the input price. A new model cannot
  read the old one's cache, so switching pays the whole prefix uncached once, then cached. The cache is taken as cold on the
  first call, after a compaction, or after idling past the provider's lifetime (`config/cache.json`; Gemini: implicit
  caching, no write premium). When the provider reports cached tokens, the reported share is used.
- **Waiting.** Re-reading an uncached prompt costs 1 s per 10,000 tokens at $0.0005 a second.
- **Failure.** The chance the model fails times the cost of redoing the rest one tier up.

A voluntary switch happens only if it lowers the total [`switch_pays`] and not within 3 calls of the last switch. Every
decision's trace holds both totals and their parts (`core/records.ts` → `traces/`).

**How the estimates held** (`runs/heldout/estimate-check.md`, 167 Best calls): the prompt size was right (median
estimated / reported 1.00). The cache share was not: a warm stay was priced at 98% cached and Google reported 89%; and
12 of 24 switches, priced as fully cold, got cached tokens because Gemini keeps each model's cache across calls to other
models (FAILURES.md F6). So a switch pays here when it goes back to a model used in the last few calls, or when the
cache is cold anyway (first call, after compaction, after idling past the lifetime). Otherwise staying wins on input
cost: at 60k prompt tokens a warm stay on `gemini-3.8-flash` costs about $0.005 in input at 98% cached, $0.009 at the
89% Google actually served, against $0.015 for a cold switch to `gemini-3.1-flash-lite`; the switch pays back only if
the calls after it save more than that $0.006–0.010.

## What a switch loses

1. **The prompt cache** of the old model: the first call on the new model is uncached. This is priced (above).
2. **The old model's reasoning.** Pi keeps thinking blocks and Gemini thought signatures only for the same provider and
   model. On Gemini 3 the missing signatures made the provider **reject** the request (FAILURES.md F1). The plugin now
   adds Google's placeholder signature to earlier tool calls (`core/gemini.ts`, Pi's `before_provider_request` hook).
   The reasoning text itself is still lost.
3. **Effort settings** are re-chosen per call; a floor's minimum effort stays.

Forced switches (step-up, floors, cost ceiling) are not priced; that is a known gap (KNOWN_GAPS G2).

## Compaction

Compaction is Pi's, not ours. When the context is too large (or a provider answers 413), Pi summarises the conversation
and continues. The plugin (1) routes the summary request itself, which Pi marks `direct`, to the `standard` tier
[`direct_request_tier`], and (2) listens for `session_compact` and marks the cache cold for the next decision, because
the prefix was rewritten.

## Testing that a model change takes effect on the next call

- **Offline end-to-end** (`npm run e2e`, `scripts/e2e-faux.sh`): a real Pi loop with our plugin and a scripted faux
  provider, no network. It prints the decision trace; Pi's event log (`scratch/e2e/events.jsonl`) shows the model that
  answered each call. Last run: 5 calls, 1 switch, the switched-to model answered the very next call, and the gate
  blocked a `payments/` write below the floor. The comparison is read by eye, not asserted by the script.
- **On Harbor:** each Best run's trace (`traces/heldout/`) lists the chosen model per call, and Pi's own event log
  (`agent/pi.txt`) lists the model that answered. They agree call by call (for example hermes: switch to frontier at
  call 6, call 6 answered by `gemini-3.8-flash`).
- **Unit tests** (`npm test`, 81 tests): signals, economics, policy pipeline, floors and gate, records, Gemini signatures.

## How it runs under Harbor

`harbor_agent/routed_pi.py` subclasses Harbor's Pi adapter: `StockPi` adds install retries (configs A and B), and
`RoutedPi` copies `extension/`, `policy/` and `config/` into the container and adds `--extension`, `--model route/auto`
(config Best). Scripts: `scripts/harbor-pinned.sh` (A, B) and `scripts/harbor-best.sh` (Best).
