// Shadow (reference) pricing: free models priced at a published list price, next to the $0 actually billed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, validatePolicy } from "../extension/core/policy.ts";
import { assumedCached, buildReceipt, receiptText, shadowCostUsd, type DecisionRecord } from "../extension/core/records.ts";
import type { Engine } from "../extension/core/types.ts";
import { catalog, premiumCatalog, policy, signals, state } from "./fixtures.ts";

const FREE_ECON = policy.models.economy;
const FREE_FRONT = policy.models.frontier;

function rec(id: number, ref: string, prompt: number, output: number, opts: Partial<DecisionRecord> = {}): DecisionRecord {
  return {
    type: "decision", id, ts: "", sessionId: "s", taskId: null, level: "call", reason: "continuation", policyVersion: policy.version,
    engine: "rules", engineInput: { currentTier: null, signals: signals(), taskTextPreview: "" }, engineOutput: null, rules: [],
    chosen: { tier: "", ref, effort: "medium", switched: false, from: null },
    estimates: { stay: { usd: 0, cachedTokens: 0, uncachedTokens: 0, cacheState: "warm" }, switch: null, horizonCalls: 6, stayHorizonUsd: 0, switchHorizonUsd: null },
    explanation: "", usage: { input: prompt, cacheRead: 0, cacheWrite: 0, output, costUsd: 0, costFromProvider: true, model: ref },
    latencyMs: 1000, outcome: null, ...opts,
  };
}

test("every pool model has a non-zero price: its own list price, or a :free model its paid listing", () => {
  for (const t of policy.tierOrder) {
    const ref = policy.models[t];
    const m = catalog(ref)!;
    assert.ok(m, `${t} has a price`);
    if (ref.endsWith(":free")) assert.equal(m.pricedAs, ref.replace(/:free$/, ""), `${t} is priced as its paid listing`);
    assert.ok(m.price.input > 0 && m.price.output > 0, `${t} has a non-zero price`);
  }
});

// Policy 1.7.0 is Gemini only (billed key): the tutors' two-provider rule is not met, and the output gap is
// 2.5x, under the brief's 3x (declared gaps, see POLICY.md). This test pins what is claimed, so a change shows.
test("price gap A : B as declared in POLICY.md: 3x on input, 2.5x on output", () => {
  const a = policy.models[policy.tierOrder.at(-1)!], b = policy.models[policy.tierOrder[0]];
  const pa = catalog(a)!.price, pb = catalog(b)!.price;
  assert.ok(pa.input / pb.input >= 3 - 1e-9, `input gap ${pa.input / pb.input}`);
  assert.ok(pa.output / pb.output >= 2.5 - 1e-9, `output gap ${pa.output / pb.output}`);
});

test("shadow cost: assumed-cached tokens at the read price, the rest written (premium) or sent fresh", () => {
  const sonnet = premiumCatalog(FREE_FRONT)!; // $2 in, $10 out, $0.1 read, $2.5 write, write premium
  const u = { input: 10_000, cacheRead: 0, cacheWrite: 0, output: 200 };
  assert.ok(Math.abs(shadowCostUsd(u, sonnet, 0) - (10_000 * 2.5 + 200 * 10) / 1e6) < 1e-12);
  assert.ok(Math.abs(shadowCostUsd(u, sonnet, 9_000) - (9_000 * 0.1 + 1_000 * 2.5 + 200 * 10) / 1e6) < 1e-12);
  const luna = premiumCatalog(FREE_ECON)!; // no write premium: uncached at plain input price
  assert.ok(Math.abs(shadowCostUsd(u, luna, 0) - (10_000 * 0.1 + 200 * 0.5) / 1e6) < 1e-12);
  assert.equal(shadowCostUsd(u, sonnet, 50_000), shadowCostUsd(u, sonnet, 10_000), "cannot cache more than the prompt");
});

test("assumed cache: only the previous call's prompt, only on the same model, only when warm", () => {
  const a = rec(1, FREE_FRONT, 10_000, 100);
  assert.equal(assumedCached(a, rec(2, FREE_FRONT, 10_500, 100), 10_500), 10_000);
  assert.equal(assumedCached(a, rec(2, FREE_ECON, 10_500, 100), 10_500), 0, "a switch starts cold");
  const cold = rec(2, FREE_FRONT, 10_500, 100, { estimates: { stay: { usd: 0, cachedTokens: 0, uncachedTokens: 0, cacheState: "cold", coldBecause: "idle" }, switch: null, horizonCalls: 6, stayHorizonUsd: 0, switchHorizonUsd: null } });
  assert.equal(assumedCached(a, cold, 10_500), 0, "idle or compaction makes it cold");
  assert.equal(assumedCached(undefined, rec(1, FREE_FRONT, 5_000, 100), 5_000), 0, "first call");
});

test("receipt labels shadow figures and keeps what was really billed", () => {
  const sonnet = catalog(FREE_FRONT)!;
  const r1 = rec(1, FREE_FRONT, 10_000, 200);
  r1.usage = { ...r1.usage!, costUsd: shadowCostUsd(r1.usage!, sonnet, 0), costFromProvider: false, shadow: { pricedAs: sonnet.pricedAs!, assumedCachedTokens: 0, billedUsd: 0 } };
  const r2 = rec(2, FREE_FRONT, 10_500, 200);
  r2.usage = { ...r2.usage!, costUsd: shadowCostUsd(r2.usage!, sonnet, 10_000), costFromProvider: false, shadow: { pricedAs: sonnet.pricedAs!, assumedCachedTokens: 10_000, billedUsd: 0 } };
  const r = buildReceipt([r1, r2], sonnet, catalog, "s", null, "completed");
  assert.ok(r.shadow);
  assert.equal(r.shadow!.billedUsd, 0);
  assert.equal(r.cacheHitRate, 0, "measured cache stays what the provider reported");
  assert.ok(Math.abs(r.shadow!.assumedCacheHitRate! - 10_000 / 20_500) < 1e-12);
  assert.ok(r.costUsd > 0);
  // Same model throughout, so routed shadow cost equals the pinned estimate: the comparison is like for like.
  assert.ok(Math.abs(r.costUsd - r.estimatedPinnedCostUsd) < 1e-12);
  const text = receiptText(r);
  assert.match(text, /SHADOW ESTIMATE, not billed/);
  assert.match(text, /Actually billed: \$0\.0000/);
});

test("assumed hit rate never double-counts a cache the provider also reported (stays <= 100%)", () => {
  const sonnet = catalog(FREE_FRONT)!;
  const r1 = rec(1, FREE_FRONT, 0, 10, { usage: { input: 0, cacheRead: 0, cacheWrite: 1_000, output: 10, costUsd: 0, costFromProvider: false, model: FREE_FRONT, shadow: { pricedAs: sonnet.pricedAs!, assumedCachedTokens: 0, billedUsd: 0 } } });
  const r2 = rec(2, FREE_FRONT, 0, 10, { usage: { input: 0, cacheRead: 1_000, cacheWrite: 50, output: 10, costUsd: 0, costFromProvider: false, model: FREE_FRONT, shadow: { pricedAs: sonnet.pricedAs!, assumedCachedTokens: 1_000, billedUsd: 0 } } });
  const r = buildReceipt([r1, r2], sonnet, catalog, "s", null, null);
  assert.ok(Math.abs(r.shadow!.assumedCacheHitRate! - 1_000 / 2_050) < 1e-12);
});

test("switch pricing works on the free pool: a step-down that does not pay is refused", async () => {
  const fixed: Engine = { name: "fixed", recommend: async () => ({ tier: "standard", confidence: 0.9, reason: "cheap" }) };
  const tiny = { ...policy, noSwitch: { ...policy.noSwitch, paybackHorizonCalls: 1 } };
  const d = await decide(tiny, fixed, { reason: "continuation", signals: signals({ testRuns: [true], prefixTokens: 80_000, lastPromptTokens: 80_000, meanOutputTokens: 0 }), state: state({ currentTier: "frontier" }), taskText: "" }, premiumCatalog);
  assert.equal(d.tier, "frontier");
  assert.ok(d.rules.includes("switch_does_not_pay"));
  assert.ok(d.estimates.stay!.usd > 0, "priced with shadow prices, not $0");
  const f = d.estimates.finish!;
  assert.ok(f && f.switch.total > f.stay.total && f.stay.total > 0, `the refused switch was priced: ${d.explanation}`);
  assert.equal(f.cachedShareSource, "modelled", "no measured cache share given: the router keeps its model of it");
});

test("validation: a shadow price must name a pool model and a model to price it as", () => {
  assert.throws(() => validatePolicy({ ...policy, shadowPricing: { models: { "openrouter/x/y": { priceAs: "openrouter/openai/gpt-6-luna" } } } }), /not a policy model/);
  assert.throws(() => validatePolicy({ ...policy, shadowPricing: { models: { [FREE_ECON]: { priceAs: "" } } } }), /priceAs/);
});
