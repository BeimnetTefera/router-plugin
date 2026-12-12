import { readFileSync } from "node:fs";
import type { Signals, TierModel } from "../extension/core/types.ts";
import { validatePolicy, type Policy, type RouteState } from "../extension/core/policy.ts";

export const policy: Policy = validatePolicy(JSON.parse(readFileSync(new URL("../policy/policy.json", import.meta.url), "utf8")));

// Prices from config/models.md (OpenRouter catalogue, 2026-12-08), USD per 1M tokens.
const PRICES: Record<string, TierModel> = {
  "openrouter/anthropic/claude-sonnet-5.5": { tier: "", ref: "openrouter/anthropic/claude-sonnet-5.5", price: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 }, writePremium: true, cacheTtlSeconds: 300 },
  "openrouter/openai/gpt-6.1-terra": { tier: "", ref: "openrouter/openai/gpt-6.1-terra", price: { input: 1, output: 5, cacheRead: 0.05, cacheWrite: 1.25 }, writePremium: false, cacheTtlSeconds: 300 },
  "openrouter/openai/gpt-6-luna": { tier: "", ref: "openrouter/openai/gpt-6-luna", price: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 }, writePremium: false, cacheTtlSeconds: 300 },
  // The policy 1.5.0 pool's reference prices (Pi 1.8.0 catalogue, read 2026-12-11; see config/models.md).
  "openrouter/nvidia/nemotron-3.5-lightning": { tier: "", ref: "openrouter/nvidia/nemotron-3.5-lightning", price: { input: 0.05, output: 0.16, cacheRead: 0.01, cacheWrite: 0 }, writePremium: false, cacheTtlSeconds: 300 },
  "openrouter/nvidia/nemotron-3.5-super-vl": { tier: "", ref: "openrouter/nvidia/nemotron-3.5-super-vl", price: { input: 0.15, output: 0.47, cacheRead: 0.02, cacheWrite: 0 }, writePremium: false, cacheTtlSeconds: 300 },
  "google/gemini-3.8-flash": { tier: "", ref: "google/gemini-3.8-flash", price: { input: 0.75, output: 3.75, cacheRead: 0.075, cacheWrite: 0 }, writePremium: false, cacheTtlSeconds: 300 },
  // The policy 1.6.0 pool: three cheapest Gemini models, billed key (Pi 1.8.0 catalogue, read 2026-12-12).
  "google/gemini-2.5-flash-lite": { tier: "", ref: "google/gemini-2.5-flash-lite", price: { input: 0.1, output: 0.4, cacheRead: 0.01, cacheWrite: 0 }, writePremium: false, cacheTtlSeconds: 300 },
  "google/gemini-3.1-flash-lite": { tier: "", ref: "google/gemini-3.1-flash-lite", price: { input: 0.25, output: 1.5, cacheRead: 0.025, cacheWrite: 0 }, writePremium: false, cacheTtlSeconds: 300 },
  "google/gemini-3.5-flash-lite": { tier: "", ref: "google/gemini-3.5-flash-lite", price: { input: 0.3, output: 2.5, cacheRead: 0.03, cacheWrite: 0 }, writePremium: false, cacheTtlSeconds: 300 },
};
/** Same lookup as the extension: a shadow-priced (free) model takes its stand-in's price and cache facts. */
export const catalog = (ref: string): TierModel | null => {
  const priceAs = policy.shadowPricing?.models[ref]?.priceAs;
  if (!priceAs) return PRICES[ref] ?? null;
  const m = PRICES[priceAs];
  return m ? { ...m, ref, pricedAs: priceAs } : null;
};

/**
 * The switch-cost mechanism on a pool whose cache writes cost extra (Anthropic-style frontier), where a switch
 * is dearest: the policy 1.4.0 stand-ins, by tier. Tests of the mechanism use this so they do not depend on
 * the current pool's prices (policy 1.5.0 has no write premium, so stepping down almost always pays there).
 */
const PREMIUM_BY_TIER: Record<string, string> = {
  economy: "openrouter/openai/gpt-6-luna", standard: "openrouter/openai/gpt-6.1-terra", frontier: "openrouter/anthropic/claude-sonnet-5.5",
};
export const premiumCatalog = (ref: string): TierModel | null => {
  const tier = policy.tierOrder.find(t => policy.models[t] === ref);
  const m = tier ? PRICES[PREMIUM_BY_TIER[tier]] : undefined;
  return m ? { ...m, ref, pricedAs: m.ref } : null;
};

export function signals(over: Partial<Signals> = {}): Signals {
  return {
    callsSoFar: 5, recentToolErrors: 0, testRuns: [], failingTestStreak: null, maxEditsToOneFile: 0, mostEditedFile: null,
    callsWithoutProgress: 1, pathsTouched: [], pathsWritten: [], pathsInTask: [], readOnlyStreak: 0, prefixTokens: 20_000, lastPromptTokens: 19_000,
    meanOutputTokens: 400, idleSeconds: 5, compactedSinceLastCall: false, taskChars: 500, ...over,
  };
}

export function state(over: Partial<RouteState> = {}): RouteState {
  return { currentTier: "standard", callsOnCurrentModel: 5, callsSinceSwitch: 5, spentUsd: 0.1, recentCallSeconds: [], ...over };
}
