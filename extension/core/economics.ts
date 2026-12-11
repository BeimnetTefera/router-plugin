// Price the next call if we stay on the current model vs switch to another.
// A new model cannot read the old model's cache: switching writes the whole prefix again.
import type { CallEstimate, Estimates, OptionCost, Signals, TierModel } from "./types.ts";

const M = 1_000_000;

/** Input-side cost of a call: cached part at the read price, the rest at the write (or plain input) price. */
function inputUsd(model: TierModel, cached: number, uncached: number): number {
  const uncachedRate = model.writePremium ? model.price.cacheWrite : model.price.input;
  return (cached * model.price.cacheRead + uncached * uncachedRate) / M;
}

/** Why the current model's cache is cold, or null when it is warm. */
export function coldReason(s: Signals, current: TierModel): string | null {
  if (s.lastPromptTokens === 0) return "first call of the session";
  if (s.compactedSinceLastCall) return "compaction rewrote the prefix";
  if (s.idleSeconds !== null && s.idleSeconds > current.cacheTtlSeconds)
    return `idle ${Math.round(s.idleSeconds)}s > cache lifetime ${current.cacheTtlSeconds}s`;
  return null;
}

export function estimateStay(s: Signals, current: TierModel): CallEstimate {
  const cold = coldReason(s, current);
  const cached = cold ? 0 : Math.min(s.lastPromptTokens, s.prefixTokens);
  const uncached = s.prefixTokens - cached;
  const usd = inputUsd(current, cached, uncached) + (s.meanOutputTokens * current.price.output) / M;
  return { usd, cachedTokens: cached, uncachedTokens: uncached, cacheState: cold ? "cold" : "warm", ...(cold ? { coldBecause: cold } : {}) };
}

export function estimateSwitch(s: Signals, target: TierModel): CallEstimate {
  const usd = inputUsd(target, 0, s.prefixTokens) + (s.meanOutputTokens * target.price.output) / M;
  return { usd, cachedTokens: 0, uncachedTokens: s.prefixTokens, cacheState: "cold", coldBecause: "new model has no cache for this prefix" };
}

/** A later warm call on a model: last call's prompt is cached, about one output's worth is new. */
function warmCallUsd(s: Signals, m: TierModel): number {
  const growth = Math.max(s.meanOutputTokens, 500);
  return inputUsd(m, s.prefixTokens, growth) + (s.meanOutputTokens * m.price.output) / M;
}

// ---- Expected cost to finish the task (the seven switching questions) ----
// A warm cache is one input, not the answer. Each option (stay, switch) is priced to the end of the task:
//  1. failure: the chance this model fails x the cost of redoing the work one tier up (a cold re-read there)
//  2. calls left: the task's remaining calls, estimated, not a fixed 6
//  3. waiting: seconds to re-read an uncached prompt, at a price per second
//  4. going cold anyway: a cache near the end of its lifetime counts as cold for staying
//  5. cache share: what the provider measured, when it reports it
//  6. every voluntary switch is priced, up as well as down (the caller applies this to both)
//  7. free models: each extra request (recovery calls) also costs a share of the daily cap

export interface FinishParams {
  callsLeft: number;
  /** Share of the prompt cached on a warm call: measured, or 1 when only modelled. */
  cachedShare: number;
  usdPerWaitSecond: number;
  coldSecondsPer10kTokens: number;
  recoveryCalls: number;
  /** Value of one request when the models are free (the daily cap); 0 on paid models. */
  requestUsd: number;
  /** A cache idle for more than this share of its lifetime is treated as about to go cold. */
  nearlyColdAt: number;
}

const outUsd = (s: Signals, m: TierModel) => (s.meanOutputTokens * m.price.output) / M;

/** Whether staying would read from a warm cache on the next call (questions 4 and 5). */
export function stayIsWarm(s: Signals, current: TierModel, nearlyColdAt: number): boolean {
  if (coldReason(s, current)) return false;
  return !(s.idleSeconds !== null && s.idleSeconds > current.cacheTtlSeconds * nearlyColdAt);
}

export function optionCost(s: Signals, m: TierModel, warmStart: boolean, failChance: number, recover: TierModel, fp: FinishParams): OptionCost {
  const n = Math.max(1, Math.round(fp.callsLeft));
  const cached = warmStart ? Math.min(s.lastPromptTokens, s.prefixTokens) * fp.cachedShare : 0;
  const coldTokens = s.prefixTokens - cached;
  const tokens = inputUsd(m, cached, coldTokens) + outUsd(s, m) + (n - 1) * warmCallUsd(s, m) + n * fp.requestUsd;
  const reread = (tokens: number) => (tokens / 10_000) * fp.coldSecondsPer10kTokens * fp.usdPerWaitSecond;
  const wait = reread(coldTokens);
  const k = Math.max(fp.recoveryCalls, n); // a failure means redoing the rest of the task one tier up
  const recovery = inputUsd(recover, 0, s.prefixTokens) + outUsd(s, recover) + (k - 1) * warmCallUsd(s, recover) + k * fp.requestUsd + reread(s.prefixTokens);
  const failure = failChance * recovery;
  return { tokens, wait, failure, total: tokens + wait + failure, firstCall: warmStart ? "warm" : "cold", failChance };
}

export function estimate(s: Signals, current: TierModel | null, target: TierModel, horizonCalls: number): Estimates {
  const sw = estimateSwitch(s, target);
  if (!current || current.ref === target.ref) {
    const stay = current ? estimateStay(s, current) : null;
    return { stay, switch: null, horizonCalls, stayHorizonUsd: stay ? stay.usd + (horizonCalls - 1) * warmCallUsd(s, current!) : null, switchHorizonUsd: null };
  }
  const stay = estimateStay(s, current);
  return {
    stay,
    switch: sw,
    horizonCalls,
    stayHorizonUsd: stay.usd + (horizonCalls - 1) * warmCallUsd(s, current),
    switchHorizonUsd: sw.usd + (horizonCalls - 1) * warmCallUsd(s, target),
  };
}
