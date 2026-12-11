// Shared types for the router. Pure data: no Pi imports, so every core module is unit-testable.

export type Effort = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
export const EFFORT_ORDER: Effort[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

/** Why Pi is making the request (Pi's ModelRouteReason) plus our own sub-task level. */
export type RequestReason = "user" | "continuation" | "retry" | "direct" | "subtask";

/** Signals read from the session. `null` means unknown (never observed), which is not the same as 0. */
export interface Signals {
  /** LLM calls made so far in this session (assistant messages with usage). */
  callsSoFar: number;
  /** Failed tool calls among the last 3 tool results. */
  recentToolErrors: number;
  /** Test runs observed, most recent last: true = passed. Empty when no test command ran. */
  testRuns: boolean[];
  /** Consecutive failing test runs at the end of testRuns; null when no test command ran. */
  failingTestStreak: number | null;
  /** Highest number of edits to one file. */
  maxEditsToOneFile: number;
  /** File with the most edits, if any. */
  mostEditedFile: string | null;
  /** Calls since the last successful edit or passing test; null before any tool call. */
  callsWithoutProgress: number | null;
  /** Paths touched (read, edited, mentioned in bash). Informational: floors use pathsWritten. */
  pathsTouched: string[];
  /** Paths the agent wrote or tried to write (edit/write tools, and what bash commands write). These set the floor. */
  pathsWritten: string[];
  /** Paths mentioned in the task text. Floors use them only for sub-tasks, which run without the action gate. */
  pathsInTask: string[];
  /** Tool calls at the end of the conversation that only read (no write, no error), counted back from the last. */
  readOnlyStreak: number;
  /** Tokens in the next request's prefix (estimated from last reported usage + new messages). */
  prefixTokens: number;
  /** Prefix tokens the last call reported (input + cacheRead + cacheWrite), 0 if no call yet. */
  lastPromptTokens: number;
  /** Mean output tokens per call so far (0 if none). */
  meanOutputTokens: number;
  /** Seconds since the last response finished; null if no call yet. */
  idleSeconds: number | null;
  /** A compaction happened since the last call: the cache is gone. */
  compactedSinceLastCall: boolean;
  /** Characters of task text (first user message). */
  taskChars: number;
}

/** A model the policy allows, with what the economics needs to price it. */
export interface TierModel {
  tier: string;
  /** Pi model reference, provider/id, e.g. openrouter/openai/gpt-6-luna */
  ref: string;
  /** USD per 1M tokens. */
  price: { input: number; output: number; cacheRead: number; cacheWrite: number };
  /** Set when `price` is a shadow price: the paid model whose list price and cache behaviour stand in for this one. */
  pricedAs?: string;
  /** Does writing a new cache cost more than plain input (Anthropic: yes; OpenAI: no)? */
  writePremium: boolean;
  /** Prompt-cache lifetime in seconds. */
  cacheTtlSeconds: number;
}

/** What an engine sees. The same for every engine. */
export interface EngineInput {
  reason: RequestReason;
  signals: Signals;
  /** Tiers cheapest first. */
  tiers: string[];
  currentTier: string | null;
  /** First user message (task text), truncated. Untrusted. */
  taskText: string;
  /** For sub-tasks: the written spec. */
  subtaskSpec?: string;
}

/** What an engine returns. Advice only: the policy decides. */
export interface Recommendation {
  tier: string;
  effort?: Effort;
  /** 0..1 */
  confidence: number;
  reason: string;
}

export interface Engine {
  name: string;
  recommend(input: EngineInput, signal?: AbortSignal): Promise<Recommendation>;
}

export interface CallEstimate {
  /** USD for the next call, input side + expected output. */
  usd: number;
  cachedTokens: number;
  uncachedTokens: number;
  cacheState: "warm" | "cold";
  /** Why the cache is cold, when it is. */
  coldBecause?: string;
}

export interface Estimates {
  stay: CallEstimate | null;
  switch: CallEstimate | null;
  /** USD over the payback horizon (next call + horizon-1 warm calls), stay vs switch. */
  horizonCalls: number;
  stayHorizonUsd: number | null;
  switchHorizonUsd: number | null;
  /** Expected cost to finish the task, stay vs switch (set when a voluntary switch was weighed). */
  finish?: FinishEstimate;
}

/** One option (stay or switch) priced to the end of the task. All USD; shadow prices on free models. */
export interface OptionCost {
  /** Token cost of the calls left, the first one warm or cold. */
  tokens: number;
  /** Waiting for a cold re-read, priced per second. */
  wait: number;
  /** Chance this model fails x the cost of recovering one tier up. */
  failure: number;
  total: number;
  firstCall: "warm" | "cold";
  failChance: number;
}

export interface FinishEstimate {
  callsLeft: number;
  /** Share of the prompt the cache is taken to hold on a warm call (measured when the provider reports it). */
  cachedShare: number;
  cachedShareSource: "measured" | "modelled";
  stay: OptionCost;
  switch: OptionCost;
}

export interface Decision {
  tier: string;
  ref: string;
  effort: Effort;
  switched: boolean;
  /** Policy rules that changed or confirmed the outcome, in the order they fired. */
  rules: string[];
  /** Plain-words explanation for /route. */
  explanation: string;
  recommendation: Recommendation | null;
  engineError?: string;
  estimates: Estimates;
}
