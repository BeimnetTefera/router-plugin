// Decision records (one JSONL line per decision), /route explanations and the end-of-task receipt.
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Decision, RequestReason, Signals, TierModel } from "./types.ts";

export interface ReportedUsage {
  input: number; output: number; cacheRead: number; cacheWrite: number;
  costUsd: number;
  /** True when costUsd is what the provider billed; false when it is Pi's catalogue estimate. */
  costFromProvider: boolean;
  /** Model the response says it came from. */
  model: string;
  /** Present when costUsd is a SHADOW estimate (a free model priced as a paid one). */
  shadow?: { pricedAs: string; assumedCachedTokens: number; billedUsd: number };
}

/**
 * Shadow cost of one call: the reported prompt and output tokens at the stand-in model's list price, with
 * `cached` prompt tokens assumed read from cache (free models report none) and the rest written or sent fresh.
 */
export function shadowCostUsd(u: Pick<ReportedUsage, "input" | "cacheRead" | "cacheWrite" | "output">, m: TierModel, cached: number): number {
  const prompt = u.input + u.cacheRead + u.cacheWrite;
  const c = Math.max(0, Math.min(cached, prompt));
  return (c * m.price.cacheRead + (prompt - c) * (m.writePremium ? m.price.cacheWrite : m.price.input) + u.output * m.price.output) / 1e6;
}

/** Prompt tokens a call could have read from cache: the previous call's prompt, if it ran on the same model and nothing made the cache cold. */
export function assumedCached(prev: DecisionRecord | undefined, cur: DecisionRecord, prompt: number): number {
  if (!prev?.usage || prev.level !== "call" || cur.level !== "call") return 0;
  if (prev.chosen.ref !== cur.chosen.ref || !cur.estimates.stay || cur.estimates.stay.coldBecause) return 0;
  return Math.min(prev.usage.input + prev.usage.cacheRead + prev.usage.cacheWrite, prompt);
}

export interface DecisionRecord {
  type: "decision";
  id: number;
  ts: string;
  sessionId: string;
  taskId: string | null;
  level: "call" | "subtask";
  reason: RequestReason;
  policyVersion: string;
  engine: string;
  engineInput: { currentTier: string | null; signals: Signals; taskTextPreview: string; subtaskSpecPreview?: string };
  engineOutput: Decision["recommendation"];
  engineError?: string;
  rules: string[];
  chosen: { tier: string; ref: string; effort: string; switched: boolean; from: string | null };
  estimates: Decision["estimates"];
  explanation: string;
  usage: ReportedUsage | null;
  latencyMs: number | null;
  /** Filled at task end ("completed" / "aborted" / "error"); the benchmark verdict is joined later from Harbor output. */
  outcome: string | null;
  /** A retry: why the request it repeats failed, and on which tier. */
  failure?: { kind: string; tier: string | null; error: string };
  /** Time the router held this request back to stay inside the shared request budget. */
  waitedMs?: number;
}

export class TraceWriter {
  readonly records: DecisionRecord[] = [];
  private file: string | null;
  constructor(file: string | null) {
    this.file = file;
    if (file) mkdirSync(dirname(file), { recursive: true });
  }
  write(r: DecisionRecord | Record<string, unknown>): void {
    if ((r as DecisionRecord).type === "decision") this.records.push(r as DecisionRecord);
    if (this.file) appendFileSync(this.file, JSON.stringify(r) + "\n");
  }
}

const usd = (x: number | null | undefined) => (x === null || x === undefined ? "n/a" : `$${x.toFixed(4)}`);

/** One decision in plain words. */
export function explain(r: DecisionRecord): string {
  const head = r.chosen.switched
    ? `#${r.id} switched ${r.chosen.from} -> ${r.chosen.tier} (${r.chosen.ref}, effort ${r.chosen.effort})`
    : `#${r.id} ${r.chosen.tier} (${r.chosen.ref}, effort ${r.chosen.effort})`;
  const est = r.estimates;
  const price = est.switch && est.stay
    ? ` Next call: stay ${usd(est.stay.usd)} (${est.stay.cacheState}) vs switch ${usd(est.switch.usd)}; over ${est.horizonCalls} calls ${usd(est.stayHorizonUsd)} vs ${usd(est.switchHorizonUsd)}.`
    : est.stay ? ` Next call est. ${usd(est.stay.usd)} (${est.stay.cacheState}${est.stay.coldBecause ? `: ${est.stay.coldBecause}` : ""}).` : "";
  const used = r.usage ? ` Reported: ${r.usage.cacheRead} cached + ${r.usage.input + r.usage.cacheWrite} uncached in, ${r.usage.output} out, ${usd(r.usage.costUsd)}${r.usage.shadow ? ` shadow (priced as ${r.usage.shadow.pricedAs}, ${r.usage.shadow.assumedCachedTokens} assumed cached; billed ${usd(r.usage.shadow.billedUsd)})` : r.usage.costFromProvider ? " billed" : " est."}.` : "";
  return `${head} [${r.level}, ${r.reason}]. ${r.explanation}${price}${used} Rules: ${r.rules.join(", ") || "none"}.`;
}

export interface Receipt {
  sessionId: string;
  taskId: string | null;
  calls: number;
  switches: number;
  modelMix: Record<string, { calls: number; costUsd: number }>;
  costUsd: number;
  costIsProviderBilled: boolean;
  costSplitUsd: { cachedInput: number; uncachedInput: number; output: number } | null;
  cacheHitRate: number | null;
  tokens: { input: number; cacheRead: number; cacheWrite: number; output: number };
  /** ESTIMATE: same token counts re-priced on the pinned model with an unbroken cache. */
  estimatedPinnedCostUsd: number;
  pinnedModel: string;
  /** Set when any call was shadow-priced: what stood in for what, what was really billed, the assumed cache hit rate. */
  shadow: { pricedAs: Record<string, string>; billedUsd: number; assumedCacheHitRate: number | null } | null;
  outcome: string | null;
}

/**
 * Receipt over the calls that reported usage. The pinned figure is an estimate: it assumes the pinned
 * model would have produced the same token counts, and that its cache would have stayed warm except where
 * this run's own cache was cold (idle beyond the lifetime, compaction).
 */
export function buildReceipt(
  records: DecisionRecord[],
  pinned: TierModel,
  priceOf: (ref: string) => TierModel | null,
  sessionId: string,
  taskId: string | null,
  outcome: string | null,
): Receipt {
  const all = records.filter(r => r.usage).map(r => ({
    u: r.usage!, ref: r.chosen.ref, subtask: r.level === "subtask",
    // Cold on the pinned model too: first call, or this run's own cache was cold (idle, compaction).
    pinnedCold: !r.estimates.stay || !!r.estimates.stay.coldBecause,
  }));
  const mix: Receipt["modelMix"] = {};
  const tokens = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  let cost = 0, billed = true;
  let split: Receipt["costSplitUsd"] = { cachedInput: 0, uncachedInput: 0, output: 0 };
  let pinnedCost = 0;
  let prevPrompt = 0;
  const pricedAs: Record<string, string> = {};
  let billedUsd = 0, assumedCachedTotal = 0;
  for (const { u, ref, subtask, pinnedCold } of all) {
    (mix[ref] ??= { calls: 0, costUsd: 0 }).calls++;
    mix[ref].costUsd += u.costUsd;
    cost += u.costUsd; billed &&= u.costFromProvider;
    tokens.input += u.input; tokens.cacheRead += u.cacheRead; tokens.cacheWrite += u.cacheWrite; tokens.output += u.output;
    const prompt = u.input + u.cacheRead + u.cacheWrite;
    const m = priceOf(ref);
    if (u.shadow) {
      pricedAs[ref] = u.shadow.pricedAs;
      billedUsd += u.shadow.billedUsd;
      assumedCachedTotal += u.shadow.assumedCachedTokens;
    } else {
      billedUsd += u.costUsd;
      assumedCachedTotal += u.cacheRead; // a really-priced call counts with its measured cache
    }
    if (m && split && u.shadow) {
      const c = u.shadow.assumedCachedTokens;
      split.cachedInput += (c * m.price.cacheRead) / 1e6;
      split.uncachedInput += ((prompt - c) * (m.writePremium ? m.price.cacheWrite : m.price.input)) / 1e6;
      split.output += (u.output * m.price.output) / 1e6;
    } else if (m && split) {
      split.cachedInput += (u.cacheRead * m.price.cacheRead) / 1e6;
      split.uncachedInput += (u.input * m.price.input + u.cacheWrite * m.price.cacheWrite) / 1e6;
      split.output += (u.output * m.price.output) / 1e6;
    } else split = null;
    // A sub-task is a fresh context on any model: its own cache, and it leaves the parent's chain alone.
    const cached = subtask ? u.cacheRead : pinnedCold ? 0 : Math.min(prevPrompt, prompt);
    const unc = prompt - cached;
    pinnedCost += (cached * pinned.price.cacheRead + unc * (pinned.writePremium ? pinned.price.cacheWrite : pinned.price.input) + u.output * pinned.price.output) / 1e6;
    if (!subtask) prevPrompt = prompt;
  }
  const promptTotal = tokens.input + tokens.cacheRead + tokens.cacheWrite;
  return {
    sessionId, taskId,
    calls: all.length,
    switches: records.filter(r => r.chosen.switched).length,
    modelMix: mix,
    costUsd: cost,
    costIsProviderBilled: all.length > 0 && billed,
    costSplitUsd: split,
    cacheHitRate: promptTotal ? tokens.cacheRead / promptTotal : null,
    tokens,
    estimatedPinnedCostUsd: pinnedCost,
    pinnedModel: pinned.ref,
    shadow: Object.keys(pricedAs).length
      ? { pricedAs, billedUsd, assumedCacheHitRate: promptTotal ? assumedCachedTotal / promptTotal : null }
      : null,
    outcome,
  };
}

export function receiptText(r: Receipt): string {
  const mix = Object.entries(r.modelMix).map(([m, v]) => `${m} ×${v.calls} ($${v.costUsd.toFixed(4)})`).join(", ");
  const pct = (x: number | null) => (x === null ? "n/a" : `${(x * 100).toFixed(1)}%`);
  const hit = pct(r.cacheHitRate);
  const pinnedLine = `ESTIMATE, not measured: pinned to ${r.pinnedModel} the same work would cost about $${r.estimatedPinnedCostUsd.toFixed(4)}.`;
  if (r.shadow) {
    const as = Object.entries(r.shadow.pricedAs).map(([m, p]) => `${m} as ${p}`).join(", ");
    return [
      `Route receipt: ${r.calls} calls, ${r.switches} switches. Models: ${mix || "none"}.`,
      `SHADOW ESTIMATE, not billed (reference spend): $${r.costUsd.toFixed(4)} at published list prices (${as}), counting ${pct(r.shadow.assumedCacheHitRate)} of prompt tokens as cache reads.`,
      `Actually billed: $${r.shadow.billedUsd.toFixed(4)}; measured cache hit rate ${hit}.`,
      pinnedLine,
    ].join("\n");
  }
  return [
    `Route receipt: ${r.calls} calls, ${r.switches} switches. Models: ${mix || "none"}.`,
    `Cost: $${r.costUsd.toFixed(4)} (${r.costIsProviderBilled ? "billed by provider" : "catalogue estimate"}); cache hit rate ${hit}.`,
    pinnedLine,
  ].join("\n");
}
