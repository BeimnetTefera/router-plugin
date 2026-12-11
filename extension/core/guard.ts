// Execution guardrails: what happens around the provider call, whatever the model or the router wants.
// - A failed request is classified: one model busy (switch models), the whole key out (switch provider), or other.
// - A model that answered "busy" cools down and is avoided for a while.
// - One request budget per minute is shared by the task and its sub-tasks; the router waits rather than exceed it.

/** Why a request failed, as far as routing cares. */
export type FailureKind =
  /** This model is rate-limited or overloaded; another model on the same key can still answer. */
  | "model_busy"
  /** The key or account is out (daily free cap, quota, billing): every model of that provider will fail the same way. */
  | "key_limit"
  | "other";

// Checked first: limits of the whole key, which no model switch can fix. OpenRouter's daily free cap
// ("free-models-per-day") arrives as a 429 that Pi would otherwise retry three times.
const KEY_LIMIT = /free-models-per-day|per.?day|daily (?:limit|cap|quota)|insufficient.?(?:quota|credits)|quota exceeded|out of budget|billing|\b402\b|credits? (?:exhausted|required)|key limit/i;
// One model's limit: OpenRouter's "temporarily rate-limited upstream" (seen live), overload, 5xx, and
// timeouts (Gemini 3.8 Flash: "fetch failed: Headers Timeout Error", runs/model-check/20261211T121731Z).
const MODEL_BUSY = /(?<![a-z0-9])(?:429|500|502|503|504|529)(?![a-z0-9])|rate.?limit|too many requests|overloaded|at capacity|high demand|temporarily|server.?busy|provider.?returned.?(?:an.?)?error|timed? ?out|fetch failed/i;

export function classifyFailure(errorMessage: string | undefined | null): FailureKind {
  const m = errorMessage ?? "";
  if (!m) return "other";
  if (KEY_LIMIT.test(m)) return "key_limit";
  if (MODEL_BUSY.test(m)) return "model_busy";
  return "other";
}

/**
 * Cooldowns and the shared request budget for one task (parent and sub-tasks together).
 * Pure bookkeeping on timestamps: the caller passes `now`, so tests need no clock.
 */
export class Ledger {
  private until = new Map<string, number>();
  private sent: number[] = [];

  /** Avoid this model until `untilMs`. */
  cool(ref: string, untilMs: number) { this.until.set(ref, Math.max(untilMs, this.until.get(ref) ?? 0)); }
  cooling(ref: string, now: number): boolean { return (this.until.get(ref) ?? 0) > now; }
  coolingRefs(now: number): string[] { return [...this.until].filter(([, u]) => u > now).map(([r]) => r); }

  /** Count one request (a routed call, or a sub-task's call reported back). */
  record(now: number) { this.sent.push(now); this.prune(now); }
  inLastMinute(now: number): number { this.prune(now); return this.sent.length; }

  /** Milliseconds to wait before one more request fits under `rpm` (0: send now). */
  waitMs(now: number, rpm: number): number {
    this.prune(now);
    if (rpm <= 0 || this.sent.length < rpm) return 0;
    // The oldest request that must leave the window before there is room for one more.
    return Math.max(0, this.sent[this.sent.length - rpm] + 60_000 - now);
  }

  reset() { this.until.clear(); this.sent.length = 0; }
  private prune(now: number) { while (this.sent.length && this.sent[0] <= now - 60_000) this.sent.shift(); }
}

/** An abortable wait. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (ms <= 0) return resolve();
    if (signal?.aborted) return reject(new Error("aborted"));
    const t = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(new Error("aborted")); };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
