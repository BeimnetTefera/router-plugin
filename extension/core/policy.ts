// The policy decides. The engine's answer is advice; floors are applied last, after everything else,
// so nothing (engine, economics, task text) can end below a floor.
import type { Decision, Effort, Engine, EngineInput, Estimates, FinishEstimate, OptionCost, Recommendation, RequestReason, Signals, TierModel } from "./types.ts";
import { EFFORT_ORDER } from "./types.ts";
import { estimate, optionCost, stayIsWarm, type FinishParams } from "./economics.ts";
import { normPath } from "./writes.ts";

export interface Policy {
  version: string;
  models: Record<string, string>;
  tierOrder: string[];
  /** maxTier: the highest tier a first call may get from the engine (words alone never buy more; floors can). */
  start: { tier: string; maxTier?: string; hardTaskEffort?: Effort };
  effort: Record<string, Effort>;
  costCeilingPerTaskUsd: { value: number };
  latencyTarget: { medianCallSeconds: number };
  sensitivePaths: { rules: { pathContains: string; minTier: string; minEffort: Effort }[] };
  stepUp: { failingTestRunsInARow: number; toolErrorsInLast3: number; editsToSameFile: number; callsWithoutProgress: number };
  stepDown: { requireLastTestRunPassed: boolean; maxToolErrorsInLast3: number; minCallsOnCurrentModel: number; requireSavingsOverHorizon: boolean; readOnlyCalls?: number };
  noSwitch: { minEngineConfidence: number; minCallsBetweenSwitches: number; paybackHorizonCalls: number; stickyOnRetry: boolean };
  subtasks: { maxPerTask: number; timeoutSeconds: number; maxDepth: number };
  compactionSummaryTier: string;
  /** Free models report $0 and no cache. Each listed model is priced (and its cache modelled) as a paid one. */
  shadowPricing?: { models: Record<string, { priceAs: string }> };
  /** How a voluntary switch is weighed: expected cost to finish the task, stay vs switch (economics.ts). */
  switching?: {
    /** Chance a stretch of work on each tier fails and has to be redone one tier up. */
    failRisk: Record<string, number>;
    /** Fewest calls a recovery takes; it redoes the rest of the task (the calls left) one tier up. */
    recoveryCalls: number;
    /** Calls left is estimated as the calls so far (a task is assumed half done), kept within these bounds. */
    callsLeft: { min: number; max: number };
    usdPerWaitSecond: number;
    coldSecondsPer10kTokens: number;
    /** On free (shadow-priced) models: what one request of the daily cap is worth. */
    freeRequestUsd: number;
    /** A cache idle for more than this share of its lifetime counts as going cold. */
    nearlyColdAt: number;
  };
  /** Execution guardrails: retries, cooldowns, the shared request budget and the hard cost stop. */
  execution?: {
    /** On a request that failed because its model was busy: "switch" retries on another allowed model. */
    onModelBusy: "switch" | "stay";
    /** A model that answered busy is avoided for this long. */
    cooldownSeconds: number;
    /** Requests a minute for the task and its sub-tasks together; the router waits rather than exceed it. 0: no limit. */
    requestsPerMinute: number;
    /** A sub-task is stopped after this many calls. */
    maxCallsPerSubtask: number;
    /** Spend at which the task stops (the ceiling above only drops to the cheapest tier). */
    hardStopUsd: number;
  };
}

/** Throws on a policy the code cannot enforce, so a typo never silently disables a rule. */
export function validatePolicy(p: Policy): Policy {
  const fail = (m: string) => { throw new Error(`policy ${p?.version ?? "?"}: ${m}`); };
  if (!p.version) fail("missing version");
  if (!Array.isArray(p.tierOrder) || p.tierOrder.length < 2) fail("tierOrder needs at least two tiers");
  for (const t of p.tierOrder) {
    if (!p.models[t]) fail(`tier ${t} has no model`);
    if (!EFFORT_ORDER.includes(p.effort[t])) fail(`tier ${t} has no valid effort`);
  }
  const tiers = new Set(p.tierOrder);
  if (!tiers.has(p.start.tier)) fail(`start tier ${p.start.tier} unknown`);
  if (p.start.maxTier !== undefined && !tiers.has(p.start.maxTier)) fail(`start maxTier ${p.start.maxTier} unknown`);
  if (p.start.hardTaskEffort !== undefined && !EFFORT_ORDER.includes(p.start.hardTaskEffort)) fail(`start hardTaskEffort ${p.start.hardTaskEffort} unknown`);
  if (p.stepDown.readOnlyCalls !== undefined && !(p.stepDown.readOnlyCalls >= 1)) fail(`stepDown.readOnlyCalls must be at least 1`);
  if (!tiers.has(p.compactionSummaryTier)) fail(`compactionSummaryTier unknown`);
  for (const r of p.sensitivePaths.rules) {
    if (!tiers.has(r.minTier)) fail(`sensitive path ${r.pathContains}: unknown tier ${r.minTier}`);
    if (!EFFORT_ORDER.includes(r.minEffort)) fail(`sensitive path ${r.pathContains}: unknown effort ${r.minEffort}`);
  }
  const pool = new Set(Object.values(p.models));
  for (const [ref, s] of Object.entries(p.shadowPricing?.models ?? {})) {
    if (!pool.has(ref)) fail(`shadow price for ${ref}, which is not a policy model`);
    // priceAs may be the model itself: a model on a free-tier key, priced at its own list price.
    if (!s?.priceAs) fail(`shadow price for ${ref} needs priceAs naming the model whose list price it takes`);
  }
  const w = p.switching;
  if (w) {
    for (const t of p.tierOrder) if (!(w.failRisk?.[t] >= 0 && w.failRisk[t] < 1)) fail(`switching.failRisk.${t} must be from 0 up to (not including) 1`);
    if (!(w.recoveryCalls >= 1)) fail(`switching.recoveryCalls must be at least 1`);
    if (!(w.callsLeft?.min >= 1 && w.callsLeft.max >= w.callsLeft.min)) fail(`switching.callsLeft needs 1 <= min <= max`);
    for (const k of ["usdPerWaitSecond", "coldSecondsPer10kTokens", "freeRequestUsd"] as const) if (!(w[k] >= 0)) fail(`switching.${k} must be 0 or more`);
    if (!(w.nearlyColdAt > 0 && w.nearlyColdAt <= 1)) fail(`switching.nearlyColdAt must be above 0 and at most 1`);
  }
  const x = p.execution;
  if (x) {
    if (x.onModelBusy !== "switch" && x.onModelBusy !== "stay") fail(`execution.onModelBusy must be "switch" or "stay"`);
    if (!(x.cooldownSeconds >= 0)) fail(`execution.cooldownSeconds must be 0 or more`);
    if (!(x.requestsPerMinute >= 0)) fail(`execution.requestsPerMinute must be 0 or more`);
    if (!(x.maxCallsPerSubtask >= 1)) fail(`execution.maxCallsPerSubtask must be at least 1`);
    if (!(x.hardStopUsd >= p.costCeilingPerTaskUsd.value)) fail(`execution.hardStopUsd must be at or above costCeilingPerTaskUsd`);
  }
  return p;
}

/** Session facts the policy needs beyond the signals. */
export interface RouteState {
  currentTier: string | null;
  callsOnCurrentModel: number;
  callsSinceSwitch: number;
  spentUsd: number;
  /** Recent call durations on the current model, seconds. */
  recentCallSeconds: number[];
  /** Tiers whose model is cooling down after answering busy (execution guardrail). */
  coolingTiers?: string[];
  /** Share of the prompt the provider reported as cached on recent warm calls of the current model, if it reports any. */
  measuredCachedShare?: number | null;
}

/** Expected cost to finish the task if we stay on `from` vs switch to `to` (the seven switching questions). */
export function finishEstimate(p: Policy, s: Signals, st: RouteState, fromTier: string, toTier: string, catalog: (ref: string) => TierModel | null): FinishEstimate {
  const w = p.switching!;
  const order = p.tierOrder;
  const up = (t: string) => order[Math.min(order.length - 1, order.indexOf(t) + 1)];
  const from = tierModel(p, fromTier, catalog), to = tierModel(p, toTier, catalog);
  // 2. Calls left: a task is taken to be half done, so as many calls again, within bounds. (A passing test is
  // not "nearly done": it is also what allows a step-down, so it must not shut step-downs out.)
  const callsLeft = Math.min(w.callsLeft.max, Math.max(w.callsLeft.min, s.callsSoFar));
  // 1. Failure: trouble on the current model (tool errors, failing tests) raises its chance of failing.
  const trouble = 1 + s.recentToolErrors + Math.min(3, s.failingTestStreak ?? 0);
  const stayFail = Math.min(0.9, w.failRisk[fromTier] * trouble);
  const switchFail = w.failRisk[toTier];
  // 5. Measured cache share when the provider reports one; otherwise the model (all of the last prompt).
  const measured = st.measuredCachedShare;
  const cachedShare = measured != null ? Math.max(0, Math.min(1, measured)) : 1;
  // 7. Free models: requests are what is scarce.
  const requestUsd = from.pricedAs || to.pricedAs ? w.freeRequestUsd : 0;
  const fp: FinishParams = { callsLeft, cachedShare, usdPerWaitSecond: w.usdPerWaitSecond, coldSecondsPer10kTokens: w.coldSecondsPer10kTokens, recoveryCalls: w.recoveryCalls, requestUsd, nearlyColdAt: w.nearlyColdAt };
  // Recovery runs one tier up (the top tier redoes the work on itself).
  const rec = (t: string) => tierModel(p, up(t), catalog);
  return {
    callsLeft, cachedShare, cachedShareSource: measured != null ? "measured" : "modelled",
    // 4. Staying is warm only if the cache is not cold and not about to expire.
    stay: optionCost(s, from, stayIsWarm(s, from, w.nearlyColdAt), stayFail, rec(fromTier), fp),
    switch: optionCost(s, to, false, switchFail, rec(toTier), fp),
  };
}

export interface DecideInput {
  reason: RequestReason;
  signals: Signals;
  state: RouteState;
  taskText: string;
  subtaskSpec?: string;
  /** For a retry: why the request failed, and on which tier. */
  failure?: { kind: "model_busy" | "key_limit" | "other"; tier: string | null };
}

/** Thrown when the task must stop; route() turns it into a failed request that Pi does not retry. */
export class StopTask extends Error {}

/**
 * Another tier for a model that is busy or cooling: never below the floor, never one that is cooling.
 * Nearest first, going up before down at each distance (up keeps the capability the task had).
 */
export function alternativeTier(p: Policy, from: string, floorTier: string, avoid: Set<string>): string | null {
  const order = p.tierOrder, i = order.indexOf(from), lo = order.indexOf(floorTier);
  for (let d = 1; d < order.length; d++) {
    for (const j of [i + d, i - d]) {
      if (j < 0 || j >= order.length || j < lo) continue;
      if (!avoid.has(order[j])) return order[j];
    }
  }
  return null;
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
const maxEffort = (a: Effort, b: Effort): Effort => (EFFORT_ORDER.indexOf(a) >= EFFORT_ORDER.indexOf(b) ? a : b);

/**
 * Lowest tier/effort any sensitive-path rule demands, from the files the agent wrote or tried to write.
 * A path only mentioned (task text, a stack trace, a file read) sets no floor: the action gate checks every
 * write against the floor as it happens. Sub-tasks run without the gate, so for them the spec's paths count.
 */
export function floorFor(p: Policy, s: Signals, reason?: RequestReason): { tier: string; effort: Effort; because: string[] } {
  return floorForPaths(p, reason === "subtask" ? [...s.pathsWritten, ...s.pathsInTask] : s.pathsWritten);
}

/** The floor for a list of paths. Case and slash direction are ignored: Auth\x and auth/x are the same folder. */
export function floorForPaths(p: Policy, paths: string[]): { tier: string; effort: Effort; because: string[] } {
  let tierIdx = 0;
  let effort: Effort = "off";
  const because: string[] = [];
  const norm = paths.map(normPath);
  for (const r of p.sensitivePaths.rules) {
    const want = normPath(r.pathContains);
    const i = norm.findIndex(x => x.includes(want) || ("/" + x + "/").includes("/" + want));
    const hit = i >= 0 ? paths[i] : undefined;
    if (!hit) continue;
    because.push(`${r.pathContains} (${hit})`);
    tierIdx = Math.max(tierIdx, p.tierOrder.indexOf(r.minTier));
    effort = maxEffort(effort, r.minEffort);
  }
  return { tier: p.tierOrder[tierIdx], effort, because };
}

export function stepUpTriggers(p: Policy, s: Signals): string[] {
  const t: string[] = [];
  if (s.failingTestStreak !== null && s.failingTestStreak >= p.stepUp.failingTestRunsInARow) t.push(`${s.failingTestStreak} failing test runs in a row`);
  if (s.recentToolErrors >= p.stepUp.toolErrorsInLast3) t.push(`${s.recentToolErrors} of the last 3 tool calls failed`);
  if (s.maxEditsToOneFile >= p.stepUp.editsToSameFile) t.push(`${s.mostEditedFile} edited ${s.maxEditsToOneFile} times`);
  if (s.callsWithoutProgress !== null && s.callsWithoutProgress >= p.stepUp.callsWithoutProgress) t.push(`${s.callsWithoutProgress} calls without progress`);
  return t;
}

export function stepDownAllowed(p: Policy, s: Signals, st: RouteState): { ok: boolean; why: string } {
  const reading = p.stepDown.readOnlyCalls !== undefined && s.readOnlyStreak >= p.stepDown.readOnlyCalls;
  if (p.stepDown.requireLastTestRunPassed && s.testRuns.at(-1) !== true && !reading) return { ok: false, why: "no passing test run yet, and not in a read-only stretch" };
  if (s.recentToolErrors > p.stepDown.maxToolErrorsInLast3) return { ok: false, why: `${s.recentToolErrors} recent tool errors` };
  if (st.callsOnCurrentModel < p.stepDown.minCallsOnCurrentModel) return { ok: false, why: `only ${st.callsOnCurrentModel} calls on current model` };
  return { ok: true, why: s.testRuns.at(-1) === true ? "tests pass, no recent errors" : `the last ${s.readOnlyStreak} calls only read, no errors` };
}

export function tierModel(p: Policy, tier: string, catalog: (ref: string) => TierModel | null): TierModel {
  const m = catalog(p.models[tier]);
  if (!m) throw new Error(`model for tier ${tier} (${p.models[tier]}) is not available`);
  return { ...m, tier };
}

/**
 * The full pipeline: engine -> allowed tiers -> mandatory step-up -> step-down gate -> ceiling/latency
 * -> no-switch (with economics) -> floors last.
 */
export async function decide(
  p: Policy,
  engine: Engine,
  input: DecideInput,
  catalog: (ref: string) => TierModel | null,
  signal?: AbortSignal,
): Promise<Decision> {
  const { reason, signals: s, state: st } = input;
  const order = p.tierOrder;
  const idx = (t: string) => order.indexOf(t);
  const rules: string[] = [];
  const notes: string[] = [];
  const current = st.currentTier && idx(st.currentTier) >= 0 ? st.currentTier : null;
  const cap = p.start.maxTier;
  let effortHint: Effort | null = null; // set when a first call is capped (2b); read by finish()
  const cooling = new Set(st.coolingTiers ?? []); // read by finish()
  let finishEst: FinishEstimate | undefined; // set when a voluntary switch is weighed (6b); read by finish()

  // 0. Requests outside the agent loop (compaction summaries) and retries.
  if (reason === "direct") {
    rules.push("direct_request_tier");
    return finish(p.compactionSummaryTier, null, undefined, ["Compaction summary or other request outside the task loop."]);
  }
  // 0a. Execution guardrails. The messages avoid Pi's retryable wording, so Pi does not try again.
  if (p.execution && st.spentUsd >= p.execution.hardStopUsd) {
    throw new StopTask(`route: task out of budget: spent $${st.spentUsd.toFixed(2)}, hard stop at $${p.execution.hardStopUsd}. Stopping instead of spending more.`);
  }
  if (reason === "retry" && input.failure?.kind === "key_limit") {
    // The caller has already marked every model of the exhausted provider as cooling (for the rest of the task).
    const from = input.failure.tier ?? current;
    const fl = floorFor(p, s, reason);
    const alt = from ? alternativeTier(p, from, fl.tier, new Set([...cooling, from])) : null;
    if (!alt) throw new StopTask(`route: quota exceeded on the API key, and no model of another provider is allowed here (floor ${fl.tier}). Stopping.`);
    rules.push("retry_other_provider");
    return finish(alt, null, undefined, [`The key behind the ${from} model is out for today; retrying on ${alt}, a model of another provider that the floor allows.`]);
  }
  if (reason === "retry" && input.failure?.kind === "model_busy" && p.execution?.onModelBusy === "switch") {
    const from = input.failure.tier ?? current;
    if (from) {
      const fl = floorFor(p, s, reason);
      const alt = alternativeTier(p, from, fl.tier, new Set([...cooling, from]));
      if (alt) {
        rules.push("retry_other_model");
        return finish(alt, null, undefined, [`The ${from} model is busy (rate-limited); retrying on ${alt}, which the floor allows.`]);
      }
      rules.push("retry_no_other_model");
      return finish(from, null, undefined, [`The ${from} model is busy, and no other model is allowed here (floor ${fl.tier}); retrying on it after Pi's wait.`]);
    }
  }
  if (reason === "retry" && current && p.noSwitch.stickyOnRetry) {
    rules.push("retry_sticky");
    return finish(current, null, undefined, ["Retrying the failed request on the same model keeps its cache."]);
  }

  // 1. Engine advice.
  let rec: Recommendation | null = null;
  let engineError: string | undefined;
  try {
    const ei: EngineInput = { reason, signals: s, tiers: order, currentTier: current, taskText: input.taskText, subtaskSpec: input.subtaskSpec };
    rec = await engine.recommend(ei, signal);
  } catch (e) {
    engineError = e instanceof Error ? e.message : String(e);
    rules.push("engine_error_keep_current");
  }

  let tier = current ?? p.start.tier;
  let adviceUsed = false;

  // 2. Allowed models: an unknown tier from the engine is ignored.
  if (rec) {
    if (idx(rec.tier) < 0) {
      rules.push("engine_tier_not_allowed");
      notes.push(`Engine suggested ${rec.tier}, which the policy does not allow.`);
    } else if (rec.confidence < p.noSwitch.minEngineConfidence) {
      rules.push("engine_low_confidence");
      notes.push(`Engine (${engine.name}) suggested ${rec.tier} at confidence ${rec.confidence.toFixed(2)}, below ${p.noSwitch.minEngineConfidence}.`);
    } else {
      tier = rec.tier;
      adviceUsed = true;
      notes.push(`Engine (${engine.name}) suggested ${rec.tier}: ${rec.reason}.`);
    }
  }
  // The start tier is the reason only when nothing better was available on a first call.
  if (!current && !adviceUsed) rules.push("start_tier");

  // 2b. Words can't buy the top model: before any work, advice is capped at start.maxTier. A task that reads
  // as hard gets more effort instead; real trouble (step-up signals) or a floor can still raise the model.
  if (!current && reason !== "subtask" && cap && idx(tier) > idx(cap)) {
    notes.push(`First call capped at ${cap} (advice was ${tier}): the task text alone does not buy a higher model.`);
    tier = cap;
    effortHint = p.start.hardTaskEffort ?? null;
    rules.push("first_call_capped");
  }

  // 3. Mandatory step-up from run signals.
  const ups = stepUpTriggers(p, s);
  let mandatoryUp = false;
  if (ups.length && current) {
    const target = order[Math.min(idx(current) + 1, order.length - 1)];
    if (idx(target) > idx(tier)) { tier = target; }
    if (idx(tier) > idx(current)) { mandatoryUp = true; rules.push("step_up_signal"); notes.push(`Stepping up: ${ups.join("; ")}.`); }
  }

  // 4. Step-down gate.
  if (current && idx(tier) < idx(current)) {
    if (ups.length) { tier = current; rules.push("step_down_blocked_by_signal"); notes.push("Not stepping down while a step-up signal is active."); }
    else {
      const sd = stepDownAllowed(p, s, st);
      if (!sd.ok) { tier = current; rules.push("step_down_not_allowed"); notes.push(`Not stepping down: ${sd.why}.`); }
      else { tier = order[Math.max(idx(tier), idx(current) - 1)]; rules.push("step_down_allowed"); notes.push(`Stepping down one tier: ${sd.why}.`); }
    }
  }

  // 5. Cost ceiling and latency target.
  if (st.spentUsd >= p.costCeilingPerTaskUsd.value) {
    tier = order[0];
    mandatoryUp = false;
    rules.push("cost_ceiling");
    notes.push(`Task has spent $${st.spentUsd.toFixed(3)}, at or over the $${p.costCeilingPerTaskUsd.value} ceiling.`);
  } else if (current && !ups.length && st.recentCallSeconds.length >= 5 && median(st.recentCallSeconds) > p.latencyTarget.medianCallSeconds && idx(tier) >= idx(current) && idx(current) > 0) {
    tier = order[idx(current) - 1];
    rules.push("latency_step_down");
    notes.push(`Median call time ${median(st.recentCallSeconds).toFixed(0)}s is over the ${p.latencyTarget.medianCallSeconds}s target.`);
  }

  // 6. No-switch rules, priced. Mandatory step-ups and the ceiling are not vetoed by price.
  // (Skipped when a floor will lift the result to or above the current tier anyway.)
  const floor = floorFor(p, s, reason);
  if (current && tier !== current && !mandatoryUp && !rules.includes("cost_ceiling") && idx(floor.tier) <= idx(current)) {
    if (st.callsSinceSwitch < p.noSwitch.minCallsBetweenSwitches) {
      tier = current; rules.push("min_calls_between_switches");
      notes.push(`Only ${st.callsSinceSwitch} calls since the last switch (minimum ${p.noSwitch.minCallsBetweenSwitches}).`);
    } else if (p.switching) {
      // 6b. Every voluntary switch, up or down, must lower the expected cost to finish the task (economics.ts).
      const to = idx(tier) < idx(floor.tier) ? floor.tier : tier; // compare against what the floor would make of it
      if (to !== current) {
        const f = finishEstimate(p, s, st, current, to, catalog);
        finishEst = f;
        const $ = (x: number) => `$${x.toFixed(4)}`;
        const parts = (o: OptionCost) => `${$(o.total)} (tokens ${$(o.tokens)} from a ${o.firstCall} start, waiting ${$(o.wait)}, failure ${(o.failChance * 100).toFixed(0)}% x recovery = ${$(o.failure)})`;
        const why = `Expected cost to finish, ${f.callsLeft} calls left, cache share ${(f.cachedShare * 100).toFixed(0)}% ${f.cachedShareSource}: stay on ${current} ${parts(f.stay)} vs switch to ${to} ${parts(f.switch)}.`;
        if (f.switch.total >= f.stay.total) { tier = current; rules.push("switch_does_not_pay"); notes.push(why); }
        else { rules.push("switch_pays"); notes.push(why); }
      }
    } else if (idx(tier) < idx(current) && p.stepDown.requireSavingsOverHorizon) {
      const e = estimate(s, tierModel(p, current, catalog), tierModel(p, tier, catalog), p.noSwitch.paybackHorizonCalls);
      if (e.switchHorizonUsd !== null && e.stayHorizonUsd !== null && e.switchHorizonUsd >= e.stayHorizonUsd) {
        tier = current; rules.push("switch_does_not_pay");
        notes.push(`Switching would cost $${e.switchHorizonUsd.toFixed(4)} vs $${e.stayHorizonUsd.toFixed(4)} staying over ${e.horizonCalls} calls.`);
      }
    }
  }

  return finish(tier, rec, engineError, notes);

  function finish(t: string, r: Recommendation | null, err: string | undefined, why: string[]): Decision {
    // 7. Floors last.
    const fl = floorFor(p, s, reason);
    let finalTier = t;
    let effort: Effort = (r?.effort && EFFORT_ORDER.includes(r.effort)) ? r.effort : p.effort[t];
    if (effortHint && t === cap) effort = maxEffort(effort, effortHint);
    if (idx(fl.tier) > idx(finalTier)) {
      finalTier = fl.tier; effort = p.effort[finalTier];
      rules.push("sensitive_path_floor"); why.push(`Sensitive path ${fl.because.join(", ")} requires at least ${fl.tier}.`);
    }
    // 8. A model cooling down after "busy" is avoided, if another one the floor allows is free.
    if (cooling.has(finalTier)) {
      const alt = alternativeTier(p, finalTier, fl.tier, cooling);
      if (alt) {
        why.push(`The ${finalTier} model is cooling down after a rate limit; using ${alt}.`);
        finalTier = alt; effort = p.effort[alt]; rules.push("avoid_cooling_model");
      }
    }
    if (fl.because.length && EFFORT_ORDER.indexOf(effort) < EFFORT_ORDER.indexOf(fl.effort)) {
      effort = fl.effort; rules.push("sensitive_path_min_effort");
    }
    const target = tierModel(p, finalTier, catalog);
    const cur = current ? tierModel(p, current, catalog) : null;
    const estimates: Estimates = { ...estimate(s, cur, target, p.noSwitch.paybackHorizonCalls), ...(finishEst ? { finish: finishEst } : {}) };
    const switched = current !== null && finalTier !== current;
    if (!switched && current) why.push(`Staying on ${current}.`);
    return {
      tier: finalTier, ref: target.ref, effort, switched, rules,
      explanation: why.join(" "), recommendation: r, ...(err ? { engineError: err } : {}), estimates,
    };
  }
}
