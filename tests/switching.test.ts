// The switching rule (since policy 1.4.0): a voluntary switch must lower the expected cost to finish the task.
// Priced on a write-premium pool (premiumCatalog), where a switch costs most, so the tests do not follow the pool.
// One test per question; each changes one input and checks the decision moves the way it should.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, finishEstimate, validatePolicy, type Policy } from "../extension/core/policy.ts";
import type { Engine, Recommendation } from "../extension/core/types.ts";
import { premiumCatalog as catalog, policy, signals, state } from "./fixtures.ts";

const fixed = (r: Recommendation): Engine => ({ name: "fixed", recommend: async () => r });
const down = fixed({ tier: "economy", confidence: 0.9, reason: "cheap" }); // from frontier: one tier, to standard
const withSwitching = (over: Partial<NonNullable<Policy["switching"]>>): Policy => validatePolicy({ ...structuredClone(policy), switching: { ...policy.switching!, ...over } });
// A step-down candidate: frontier now, tests pass (so step-down is allowed), warm cache.
const stepDown = (p: Policy, s: any = {}, st: any = {}) =>
  decide(p, down, { reason: "continuation", signals: signals({ testRuns: [true], ...s }), state: state({ currentTier: "frontier", ...st }), taskText: "" }, catalog);

test("2. calls left: near the end the re-read never pays back; on a long task it does", async () => {
  const short = await stepDown(policy, { callsSoFar: 2 });
  assert.equal(short.tier, "frontier");
  assert.ok(short.rules.includes("switch_does_not_pay"));
  const long = await stepDown(policy, { callsSoFar: 20 });
  assert.equal(long.tier, "standard");
  assert.ok(long.rules.includes("switch_pays"));
  assert.equal(long.estimates.finish!.callsLeft, 20);
});

test("1. failure: a cheap model likely to fail is not worth moving to, even on a long task", async () => {
  const risky = await stepDown(withSwitching({ failRisk: { economy: 0.5, standard: 0.6, frontier: 0.04 } }), { callsSoFar: 20 });
  assert.equal(risky.tier, "frontier");
  assert.ok(risky.estimates.finish!.switch.failure > risky.estimates.finish!.stay.failure);
});

test("1. trouble on the current model raises its own failure chance", () => {
  const calm = finishEstimate(policy, signals(), state({ currentTier: "standard" }), "standard", "frontier", catalog);
  const rough = finishEstimate(policy, signals({ recentToolErrors: 1, failingTestStreak: 1 }), state({ currentTier: "standard" }), "standard", "frontier", catalog);
  assert.ok(rough.stay.failChance > calm.stay.failChance);
  assert.equal(rough.switch.failChance, calm.switch.failChance, "the other model's chance is its own");
});

test("3. waiting: when a second of waiting is dear, the cold re-read stops paying", async () => {
  const cheapWait = await stepDown(policy, { callsSoFar: 20 });
  assert.equal(cheapWait.tier, "standard");
  const dearWait = await stepDown(withSwitching({ usdPerWaitSecond: 0.05 }), { callsSoFar: 20 });
  assert.equal(dearWait.tier, "frontier");
  const f = dearWait.estimates.finish!;
  assert.ok(f.stay.wait < f.switch.wait / 10, "a warm stay re-reads only the newest part, a switch re-reads it all");
});

test("4. going cold anyway: a cache near the end of its lifetime counts as cold, so staying loses its edge", () => {
  const st = state({ currentTier: "frontier" });
  const warm = finishEstimate(policy, signals({ idleSeconds: 5 }), st, "frontier", "standard", catalog);
  const nearlyCold = finishEstimate(policy, signals({ idleSeconds: 250 }), st, "frontier", "standard", catalog); // 250 s > 0.8 x 300 s
  assert.equal(warm.stay.firstCall, "warm");
  assert.equal(nearlyCold.stay.firstCall, "cold");
  assert.ok(nearlyCold.stay.total > warm.stay.total);
  assert.equal(nearlyCold.switch.total, warm.switch.total, "the switch was cold either way");
});

test("4. compaction already rewrote the prompt: staying is cold too", () => {
  const f = finishEstimate(policy, signals({ compactedSinceLastCall: true }), state({ currentTier: "frontier" }), "frontier", "standard", catalog);
  assert.equal(f.stay.firstCall, "cold");
});

test("5. cache share: the provider's measured share is used when it reports one", () => {
  const modelled = finishEstimate(policy, signals(), state({ currentTier: "frontier" }), "frontier", "standard", catalog);
  const measured = finishEstimate(policy, signals(), state({ currentTier: "frontier", measuredCachedShare: 0.3 }), "frontier", "standard", catalog);
  assert.equal(modelled.cachedShareSource, "modelled");
  assert.equal(measured.cachedShareSource, "measured");
  assert.ok(measured.stay.tokens > modelled.stay.tokens, "less cached means staying costs more");
});

test("6. step-ups are priced too; a mandatory step-up is not", async () => {
  const up = fixed({ tier: "frontier", confidence: 0.9, reason: "looks hard" });
  const voluntary = await decide(policy, up, { reason: "continuation", signals: signals(), state: state({ currentTier: "standard" }), taskText: "" }, catalog);
  assert.equal(voluntary.tier, "standard");
  assert.ok(voluntary.rules.includes("switch_does_not_pay"));
  const forced = await decide(policy, up, { reason: "continuation", signals: signals({ recentToolErrors: 2 }), state: state({ currentTier: "standard" }), taskText: "" }, catalog);
  assert.equal(forced.tier, "frontier");
  assert.ok(forced.rules.includes("step_up_signal"));
  assert.equal(forced.estimates.finish, undefined, "real trouble is not vetoed by price");
});

test("7. free models: each request costs a share of the daily cap", () => {
  const st = state({ currentTier: "frontier" });
  const none = finishEstimate(withSwitching({ freeRequestUsd: 0 }), signals(), st, "frontier", "standard", catalog);
  const some = finishEstimate(withSwitching({ freeRequestUsd: 0.01 }), signals(), st, "frontier", "standard", catalog);
  assert.ok(Math.abs((some.stay.tokens - none.stay.tokens) - none.callsLeft * 0.01) < 1e-9);
});

test("the comparison respects the floor: a switch below it is priced at the floor's tier", async () => {
  const d = await stepDown(policy, { callsSoFar: 20, pathsWritten: ["db/migrations/0042.sql"] });
  assert.equal(d.tier, "standard", "economy was suggested; migrations/ holds it at standard");
});

test("policy: a bad switching section is refused at start-up", () => {
  assert.throws(() => withSwitching({ failRisk: { economy: 1.2, standard: 0.1, frontier: 0.04 } }), /failRisk/);
  assert.throws(() => withSwitching({ callsLeft: { min: 5, max: 2 } }), /callsLeft/);
  assert.throws(() => withSwitching({ nearlyColdAt: 0 }), /nearlyColdAt/);
});
