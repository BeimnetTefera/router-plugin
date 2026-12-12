// Execution guardrails: retries after a busy model, cooldowns, the whole key out, the shared request budget,
// the per-sub-task call limit and the hard cost stop.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { classifyFailure, Ledger } from "../extension/core/guard.ts";
import { alternativeTier, decide, StopTask, validatePolicy } from "../extension/core/policy.ts";
import { rulesEngine } from "../extension/core/engines/rules.ts";
import { runChild } from "../extension/subtask.ts";
import { catalog, policy, signals, state } from "./fixtures.ts";

// The 429 we really got (runs/smoke/20261208T184223Z), trimmed.
const UPSTREAM_429 = '429: {"message":"Provider returned error","code":429,"metadata":{"raw":"google/gemma-4-31b-it:free is temporarily rate-limited upstream. Please retry shortly, or add your own provider key to use your own limits: https://openrouter.ai/workspaces/default/byok","provider_name":"Google AI Studio","is_byok":false,"provider_error_code":"429","limit_source":"upstream_provider_shared_pool"}}';
const DAILY_CAP = '429: {"error":{"message":"Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day","code":429}}';

const retry = (over: { failure?: any; st?: any; s?: any } = {}) =>
  decide(policy, rulesEngine, { reason: "retry", signals: signals(over.s), state: state(over.st), taskText: "fix the bug", failure: over.failure }, catalog);

test("classify: the upstream 429 we saw is one busy model; the daily free cap is the whole key", () => {
  assert.equal(classifyFailure(UPSTREAM_429), "model_busy");
  assert.equal(classifyFailure("503 Service Unavailable"), "model_busy");
  assert.equal(classifyFailure("model is overloaded"), "model_busy");
  assert.equal(classifyFailure(DAILY_CAP), "key_limit");
  assert.equal(classifyFailure("402 insufficient credits"), "key_limit");
  assert.equal(classifyFailure("tool output could not be parsed"), "other");
  assert.equal(classifyFailure(undefined), "other");
});

test("F4: a retry after a busy model goes to another model, not back to the busy one", async () => {
  const d = await retry({ failure: { kind: "model_busy", tier: "standard" }, st: { currentTier: "standard" } });
  assert.equal(d.tier, "frontier", "up first: the retry keeps at least the capability it had");
  assert.ok(d.rules.includes("retry_other_model"));
});

test("a busy-model retry never goes below the floor", async () => {
  // frontier is busy and auth/ was written: nothing else is allowed, so it stays (after Pi's wait).
  const d = await retry({ failure: { kind: "model_busy", tier: "frontier" }, st: { currentTier: "frontier" }, s: { pathsWritten: ["src/auth/session.py"] } });
  assert.equal(d.tier, "frontier");
  assert.ok(d.rules.includes("retry_no_other_model"));
  // migrations/ (floor standard): frontier busy, so standard, never economy.
  const m = await retry({ failure: { kind: "model_busy", tier: "frontier" }, st: { currentTier: "frontier" }, s: { pathsWritten: ["db/migrations/0042.sql"] } });
  assert.equal(m.tier, "standard");
});

test("a retry after any other failure still stays on the same model (cache kept)", async () => {
  const d = await retry({ failure: { kind: "other", tier: "standard" }, st: { currentTier: "standard" } });
  assert.equal(d.tier, "standard");
  assert.ok(d.rules.includes("retry_sticky"));
});

test("a key out moves the request to the other provider (its own models already cooling)", async () => {
  // Policy 1.6.0 is Gemini only, so the mechanism is tested on a two-provider pool (the 1.5.0 shape):
  // OpenRouter's daily cap hit on standard: the extension cools every OpenRouter model, so only Gemini is left.
  const twoProviders = validatePolicy({ ...policy, models: { ...policy.models, economy: "openrouter/nvidia/nemotron-3.5-lightning", standard: "openrouter/nvidia/nemotron-3.5-super-vl" } });
  const d = await decide(twoProviders, rulesEngine, { reason: "retry", signals: signals(), state: state({ currentTier: "standard", coolingTiers: ["economy", "standard"] }), taskText: "fix the bug", failure: { kind: "key_limit", tier: "standard" } }, catalog);
  assert.equal(d.tier, "frontier");
  assert.notEqual(twoProviders.models[d.tier].split("/")[0], twoProviders.models.standard.split("/")[0], "another provider");
  assert.ok(d.rules.includes("retry_other_provider"));
});

test("classify: timeouts and Gemini's 'high demand' 503 are a busy model", () => {
  assert.equal(classifyFailure("fetch failed: Headers Timeout Error (UND_ERR_HEADERS_TIMEOUT)"), "model_busy");
  assert.equal(classifyFailure('{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}'), "model_busy");
});

test("a key out with no other provider left: stop at once with a message Pi will not retry", async () => {
  await assert.rejects(retry({ failure: { kind: "key_limit", tier: "standard" }, st: { currentTier: "standard", coolingTiers: ["economy", "standard", "frontier"] } }), (e: unknown) => {
    assert.ok(e instanceof StopTask);
    assert.match((e as Error).message, /quota exceeded/); // in Pi's non-retryable list
    assert.doesNotMatch((e as Error).message, /429|rate.?limit|unavailable|server.?error/i); // nothing Pi retries on
    return true;
  });
});

test("a cooling model is avoided on ordinary calls while another allowed model is free", async () => {
  const d = await decide(policy, rulesEngine, { reason: "continuation", signals: signals(), state: state({ currentTier: "standard", coolingTiers: ["standard"] }), taskText: "fix" }, catalog);
  assert.equal(d.tier, "frontier");
  assert.ok(d.rules.includes("avoid_cooling_model"));
  // Everything at or above the floor is cooling: stay, never drop under it.
  const f = await decide(policy, rulesEngine, { reason: "continuation", signals: signals({ pathsWritten: ["payments/x.py"] }), state: state({ currentTier: "frontier", coolingTiers: ["frontier", "standard"] }), taskText: "fix" }, catalog);
  assert.equal(f.tier, "frontier");
});

test("alternativeTier: nearest, up before down, above the floor, skipping what is cooling", () => {
  assert.equal(alternativeTier(policy, "standard", "economy", new Set(["standard"])), "frontier");
  assert.equal(alternativeTier(policy, "standard", "economy", new Set(["standard", "frontier"])), "economy");
  assert.equal(alternativeTier(policy, "standard", "standard", new Set(["standard", "frontier"])), null);
  assert.equal(alternativeTier(policy, "frontier", "economy", new Set(["frontier"])), "standard");
});

test("hard stop: at hardStopUsd the task stops instead of spending more", async () => {
  await assert.rejects(
    decide(policy, rulesEngine, { reason: "continuation", signals: signals(), state: state({ spentUsd: policy.execution!.hardStopUsd + 0.2 }), taskText: "fix" }, catalog),
    (e: unknown) => e instanceof StopTask && /out of budget/.test((e as Error).message),
  );
  // Between the ceiling and the hard stop: still runs, on the cheapest tier.
  const d = await decide(policy, rulesEngine, { reason: "continuation", signals: signals(), state: state({ spentUsd: (policy.costCeilingPerTaskUsd.value + policy.execution!.hardStopUsd) / 2 }), taskText: "fix" }, catalog);
  assert.ok(d.rules.includes("cost_ceiling"));
});

test("shared budget: the 21st request in a minute waits for the oldest to leave the window", () => {
  const l = new Ledger();
  for (let i = 0; i < 20; i++) l.record(1000 + i * 100); // 20 requests over 2 s (parent and child mixed)
  assert.equal(l.waitMs(3000, 20), 1000 + 60_000 - 3000);
  assert.equal(l.waitMs(3000, 0), 0, "0 means no limit");
  assert.equal(l.waitMs(61_001, 20), 0, "the first one has left the window");
  assert.equal(l.inLastMinute(61_001), 19);
});

test("cooldown ends on time", () => {
  const l = new Ledger();
  l.cool("m", 10_000);
  assert.ok(l.cooling("m", 9_999));
  assert.ok(!l.cooling("m", 10_000));
  assert.deepEqual(l.coolingRefs(5_000), ["m"]);
});

test("policy: a bad execution section is refused at start-up", () => {
  const bad = (x: any) => () => validatePolicy({ ...structuredClone(policy), execution: { ...policy.execution!, ...x } });
  assert.throws(bad({ onModelBusy: "maybe" }));
  assert.throws(bad({ maxCallsPerSubtask: 0 }));
  assert.throws(bad({ hardStopUsd: policy.costCeilingPerTaskUsd.value / 2 }), /hardStopUsd/);
});

test("a sub-task is stopped past its call limit, and every call is counted as it happens", async () => {
  const argv1 = process.argv[1];
  process.argv[1] = fileURLToPath(new URL("./fake-pi.mjs", import.meta.url)); // runChild starts node <argv[1]>
  try {
    let counted = 0;
    const res = await runChild({ spec: "x", modelRef: "openrouter/fake", effort: "medium", cwd: process.cwd(), timeoutMs: 10_000, maxCalls: 5, onCall: () => { counted++; } });
    assert.equal(res.status, "failed");
    assert.match(res.error ?? "", /stopped after 5 calls \(limit 5\)/);
    assert.ok(counted >= 5 && counted <= 6, `counted ${counted}`);
  } finally {
    process.argv[1] = argv1;
  }
});
