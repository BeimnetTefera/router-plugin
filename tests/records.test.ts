import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReceipt, explain, receiptText, type DecisionRecord } from "../extension/core/records.ts";
import { renderSpec } from "../extension/subtask.ts";
import { catalog, signals } from "./fixtures.ts";

const SONNET = "openrouter/anthropic/claude-sonnet-5.5";
const LUNA = "openrouter/openai/gpt-6-luna";

function rec(id: number, ref: string, u: [number, number, number, number], opts: Partial<DecisionRecord> = {}): DecisionRecord {
  return {
    type: "decision", id, ts: "", sessionId: "s", taskId: null, level: "call", reason: "continuation", policyVersion: "1.0.0",
    engine: "rules", engineInput: { currentTier: null, signals: signals(), taskTextPreview: "" }, engineOutput: null, rules: [],
    chosen: { tier: "", ref, effort: "medium", switched: false, from: null },
    estimates: { stay: { usd: 0, cachedTokens: 0, uncachedTokens: 0, cacheState: "warm" }, switch: null, horizonCalls: 6, stayHorizonUsd: 0, switchHorizonUsd: null },
    explanation: "", usage: { input: u[0], cacheRead: u[1], cacheWrite: u[2], output: u[3], costUsd: 0.01, costFromProvider: true, model: ref },
    latencyMs: 1000, outcome: null, ...opts,
  };
}

test("receipt: model mix, switches, cache hit rate, and a labelled pinned estimate", () => {
  const first = rec(1, SONNET, [1000, 0, 9000, 200], { estimates: { stay: null, switch: null, horizonCalls: 6, stayHorizonUsd: null, switchHorizonUsd: null } });
  const second = rec(2, SONNET, [500, 10_000, 0, 200]);
  const third = rec(3, LUNA, [10_700, 0, 0, 200], { chosen: { tier: "economy", ref: LUNA, effort: "medium", switched: true, from: "frontier" } });
  const r = buildReceipt([first, second, third], catalog(SONNET)!, catalog, "s", null, "completed");
  assert.equal(r.calls, 3);
  assert.equal(r.switches, 1);
  assert.equal(r.modelMix[SONNET].calls, 2);
  assert.equal(r.costIsProviderBilled, true);
  assert.ok(Math.abs(r.cacheHitRate! - 10_000 / 31_200) < 1e-9);
  // Pinned: call 1 cold (10k write), call 2 warm (10k read + 500 write), call 3 warm on Sonnet (10.5k read + 200 write).
  const expected = (10_000 * 2.5 + 200 * 10 + 10_000 * 0.1 + 500 * 2.5 + 200 * 10 + 10_500 * 0.1 + 200 * 2.5 + 200 * 10) / 1e6;
  assert.ok(Math.abs(r.estimatedPinnedCostUsd - expected) < 1e-12);
  assert.match(receiptText(r), /ESTIMATE, not measured/);
});

test("explain() says what was chosen, why, and what the provider reported", () => {
  const t = explain(rec(7, LUNA, [100, 900, 0, 50], { explanation: "Stepping down one tier: tests pass.", rules: ["step_down_allowed"], chosen: { tier: "economy", ref: LUNA, effort: "medium", switched: true, from: "standard" } }));
  assert.match(t, /#7 switched standard -> economy/);
  assert.match(t, /900 cached/);
  assert.match(t, /step_down_allowed/);
});

test("sub-task spec carries what the child cannot see", () => {
  const spec = renderSpec({ objective: "Add a test for parse()", relevantFiles: ["src/parse.py"], findings: "parse() drops trailing commas", acceptanceCriteria: "pytest tests/test_parse.py passes" });
  for (const part of ["## Objective", "src/parse.py", "drops trailing commas", "## Done when", "You do not see its conversation"]) assert.ok(spec.includes(part), part);
  assert.ok(!spec.includes("## Constraints"), "empty sections are omitted");
});
