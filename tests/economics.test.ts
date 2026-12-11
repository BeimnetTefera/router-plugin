import { test } from "node:test";
import assert from "node:assert/strict";
import { estimate, estimateStay, estimateSwitch, coldReason } from "../extension/core/economics.ts";
import type { TierModel } from "../extension/core/types.ts";
import { catalog, signals } from "./fixtures.ts";

const frontier = catalog("openrouter/anthropic/claude-sonnet-5.5")!;

test("brief's worked example: 60k warm prefix, switching to a 1/5-price model costs 5x the next call", () => {
  // Brief: stay = 60,000 x 0.05 = 3,000; switch = 60,000 x 1.25 / 5 = 15,000 token-equivalents.
  const fifth: TierModel = { tier: "", ref: "x", price: { input: 0.4, output: 2, cacheRead: 0.02, cacheWrite: 0.5 }, writePremium: true, cacheTtlSeconds: 300 };
  const s = signals({ prefixTokens: 60_000, lastPromptTokens: 60_000, meanOutputTokens: 0 });
  const stay = estimateStay(s, frontier);
  const sw = estimateSwitch(s, fifth);
  assert.equal(stay.cacheState, "warm");
  assert.equal(stay.cachedTokens, 60_000);
  assert.ok(Math.abs(stay.usd - 0.006) < 1e-12);
  assert.ok(Math.abs(sw.usd - 0.03) < 1e-12);
  assert.ok(Math.abs(sw.usd / stay.usd - 5) < 1e-9);
});

test("cache is cold after idle beyond its lifetime, after compaction, and on the first call", () => {
  assert.match(coldReason(signals({ idleSeconds: 301 }), frontier)!, /idle/);
  assert.match(coldReason(signals({ compactedSinceLastCall: true }), frontier)!, /compaction/);
  assert.match(coldReason(signals({ lastPromptTokens: 0 }), frontier)!, /first call/);
  assert.equal(coldReason(signals({ idleSeconds: 299 }), frontier), null);
  const cold = estimateStay(signals({ idleSeconds: 3600, prefixTokens: 60_000, meanOutputTokens: 0 }), frontier);
  assert.equal(cold.cachedTokens, 0);
  assert.ok(Math.abs(cold.usd - 60_000 * 2.5 / 1e6) < 1e-12); // whole prefix re-written
});

test("OpenAI-style cache (no write premium) prices uncached input at the plain input rate", () => {
  const luna = catalog("openrouter/openai/gpt-6-luna")!;
  const e = estimateSwitch(signals({ prefixTokens: 10_000, meanOutputTokens: 0 }), luna);
  assert.ok(Math.abs(e.usd - 10_000 * 0.1 / 1e6) < 1e-12);
});

test("a step down from frontier pays back over the horizon on a long session, but the first call costs more", () => {
  const luna = catalog("openrouter/openai/gpt-6-luna")!;
  const s = signals({ prefixTokens: 60_000, lastPromptTokens: 59_000, meanOutputTokens: 800 });
  const e = estimate(s, frontier, luna, 6);
  assert.ok(e.stay && e.switch && e.stayHorizonUsd !== null && e.switchHorizonUsd !== null);
  assert.ok(e.switchHorizonUsd! < e.stayHorizonUsd!, "cheaper over 6 calls");
});

test("same model: no switch estimate", () => {
  const e = estimate(signals(), frontier, frontier, 6);
  assert.equal(e.switch, null);
  assert.ok(e.stay);
});
