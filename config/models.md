# Model pool

## Current: policy 1.7.0 (2026-12-12), Gemini only, billed key

`gemini-2.5-flash-lite` answered 404 "no longer available to new users" (`runs/tuning/2026-12-12__11-49-50`),
so the pool moved up one step. `gemini-3.1-flash-lite` and `gemini-3.5-flash-lite` answered on this key in
Harbor runs the same day; `gemini-3.8-flash` answered on 2026-12-11 (model-check, bake-off).

| Tier | Pi model id | In | Out | Cache read |
|---|---|---|---|---|
| economy (B) | `google/gemini-3.1-flash-lite` | 0.25 | 1.50 | 0.025 |
| standard | `google/gemini-3.5-flash-lite` | 0.30 | 2.50 | 0.03 |
| frontier (A) | `google/gemini-3.8-flash` | 0.75 | 3.75 | 0.075 |

A : B = 3× on input, 2.5× on output (brief: ≥ 3×; output gap declared). Budget: $5 for all runs.

## Superseded: policy 1.6.0 (2026-12-12)

OpenRouter dropped: its free tier (50 requests a day) could not cover A, B and Best on the held-out tasks.
All three tiers are Gemini, direct from Google AI Studio (`GEMINI_API_KEY`, billed, $10 budget), the three
cheapest Gemini models in Pi 1.8.0's catalogue (USD per 1M tokens; confirm on Google's pricing page):

| Tier | Pi model id | In | Out | Cache read |
|---|---|---|---|---|
| economy (B) | `google/gemini-2.5-flash-lite` | 0.10 | 0.40 | 0.01 |
| standard | `google/gemini-3.1-flash-lite` | 0.25 | 1.50 | 0.025 |
| frontier (A) | `google/gemini-3.5-flash-lite` | 0.30 | 2.50 | 0.03 |

A : B = 3× on input, 6.25× on output (brief: ≥ 3×). One provider only, so the tutors' "A and B from two
providers" rule is not met, and a key-wide failure has no other provider to fall back on. Not yet checked
live with `scripts/model-check.sh`.

Everything below is the history up to policy 1.5.0.

---

All models were reached through OpenRouter (one key, `OPENROUTER_API_KEY`). The key is on OpenRouter's
free tier: 50 requests a day to `:free` models, no paid calls.

## In use: free models, shadow-priced (policy 1.1.0)

| Tier | Pi model id | Priced as (shadow) | Smoke test 2026-12-08 |
|---|---|---|---|
| frontier (A, pinned) | `openrouter/nvidia/nemotron-3-ultra-550b-a55b:free` | `anthropic/claude-sonnet-5.5` | PONG, 16.3 s |
| standard | `openrouter/nvidia/nemotron-3.5-super-vl:free` | `openai/gpt-6.1-terra` | PONG, 4.8 s |
| economy (B) | `openrouter/nvidia/nemotron-3.5-lightning:free` | `openai/gpt-6-luna` | PONG, 4.7 s |

- Free models bill $0. Cache reporting varies: super-vl reported `cacheRead` 0 on a 2k-token prompt, while
  lightning reported 25,344 cached of 35,483 prompt tokens over a 10-call sub-task (2026-12-08). Costs are therefore
  SHADOW ESTIMATES at the stand-in's list price, never measured spend. See POLICY.md, "Shadow prices".
- All three run upstream at NVIDIA: one upstream provider, not the two the brief asks for. `google/gemma-4-31b-it:free`
  was tried for diversity and was rate-limited upstream (429); retry it before the final runs.
- Quality of these models on SWE-rebench tasks is not yet known.

## A/B evidence for the two-provider rule (2026-12-11)

The tutors' "Free API keys menu" requires A and B from two different providers, ≥ 3× price gap on input
and on output, $0 actual spend. Checked with `scripts/model-check.sh` (real Pi 1.8.0 task: write a file,
read it back; pinned model, no router). Evidence: `runs/model-check/20261211T121535Z/` (small request),
`20261211T121627Z/` and `20261211T121731Z/` (first request padded with `PAD_TOKENS`).

| Model (provider) | Large first request | Tool calls | Usage reported | Errors seen |
|---|---|---|---|---|
| `google/gemini-4-hydrogen` (Google AI Studio) | ✗ failed twice (~33K and ~62K) | ✓ only on a 1.4K request | ✓ (no cache reads) | 503 "high demand" on 9 of 12 calls |
| `google/gemini-3.8-flash` (Google AI Studio) | ✓ ~32K, after retries | ✓ write + read, correct | ✓, cacheRead 0 | 3× 503, 1 timeout; 407 s for 3 steps |
| `openrouter/nvidia/nemotron-3.5-super-vl:free` (OpenRouter → NVIDIA) | ✓ 62K | ✓ correct | ✓, 60.7K cached on calls 2–3 | none |
| `openrouter/nvidia/nemotron-3.5-lightning:free` (OpenRouter → NVIDIA) | ✓ 62K | ✓ correct | ✓, 61.2K cached | one 502, retried |

**Coding bake-off (2026-12-11, `runs/bakeoff/20261211T140045Z/`).** Same task for each model, pinned: implement
three documented functions (`scripts/bakeoff/pricing.py`), graded by 11 hidden tests the model never sees
(reference solution 11/11, empty starter 0/11). Reference cost at the prices below; actually billed $0.

| Model | Hidden tests | Calls | Wall-clock | Tokens in (uncached / cached) / out | Reference cost | Errors |
|---|---|---|---|---|---|---|
| Nemotron 3.5 Lightning | 11/11 | 8 | 71 s | 14,555 / 33,792 / 5,708 | $0.0020 | none |
| Nemotron 3.5 Super VL | 11/11 | 5 | 27 s | 8,588 / 8,672 / 3,907 | $0.0033 | none |
| Gemini 3.8 Flash | 11/11 | 9 | 776 s | 55,387 / 83,749 / 25,558 | $0.1437 | one 503, one tool error |

All three solved it, so this task does not separate them on quality; it does on cost and speed. Gemini used
6× the output tokens and took 11× longer than Super VL, and this time reported cache reads (83,749 tokens).

Note: Pi 1.8.0's own first request is small (~2.7K tokens even on a SWE-rebench task, run
`runs/harbor-dev/2026-12-09__17-20-44/`); requests reach 30K+ later in a task, so padding tests that size.

Reference prices from Pi 1.8.0's bundled catalogue, USD per 1M tokens, input / output (confirm on the
provider pricing pages and date them before reporting):

| Model | Input | Output | Gap vs Super VL (in / out) | Gap vs Lightning (in / out) |
|---|---|---|---|---|
| Gemini 4 Hydrogen | 1.50 | 7.50 | 10× / 16× | 30× / 47× |
| Gemini 3.8 Flash | 0.75 | 3.75 | 5× / 8× | 15× / 23× |
| Nemotron 3.5 Super VL | 0.15 | 0.47 | — | — |
| Nemotron 3.5 Lightning | 0.05 | 0.16 | — | — |

Nemotron 3 Ultra has no paid price in Pi's catalogue, so it has no published reference price to report.

## Stand-in prices (paid models; OpenRouter catalogue, read 2026-12-08, USD per 1M tokens)

| Pi model id | Upstream provider | Input | Output | Cache read | Cache write |
|---|---|---|---|---|---|
| `openrouter/anthropic/claude-sonnet-5.5` | Anthropic | 2.00 | 10.00 | 0.10 (0.05×) | 2.50 (1.25×) |
| `openrouter/openai/gpt-6.1-terra` | OpenAI | 1.00 | 5.00 | 0.05 (0.05×) | 1.25 (1.25×) |
| `openrouter/openai/gpt-6-luna` | OpenAI | 0.10 | 0.50 | 0.01 (0.10×) | 0.125 (1.25×) |

- Price ratio A : B = 20× on input and output (brief requires ≥ 3×).
- Cheapest paid option seen, if credits appear: `deepseek/deepseek-v4.1-flash` at 0.02 in / 0.20 out, with caching.
- Hosted decision engine: listed only as `typesafe/jev-router` (no public price); `typesafe/jev-1.14` not confirmed.

Re-check prices and free-model availability before the held-out runs; both change.
