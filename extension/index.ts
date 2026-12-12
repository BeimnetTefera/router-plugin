// route-extension: cache-aware model routing for Pi 1.8.0.
//
// Level 1 (between LLM calls): the virtual model `route/auto`. Pi calls route() before every request;
//   we compute signals from the conversation, ask the engine, apply the policy (floors last), price the
//   switch, log the decision and return the physical model. Pi's own context handling is untouched.
// Level 2 (sub-tasks): the `delegate_subtask` tool runs a child Pi on a written spec (extension/subtask.ts).
//
// Usage: pi -e ./extension/index.ts --model route/auto [--route-engine rules|jev]
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { EFFORT_ORDER, type Engine, type RequestReason, type TierModel } from "./core/types.ts";
import { computeSignals, taskTextOf, type Msg } from "./core/signals.ts";
import { decide, floorForPaths, StopTask, tierModel, validatePolicy, type DecideInput, type Policy, type RouteState } from "./core/policy.ts";
import { classifyFailure, Ledger, sleep } from "./core/guard.ts";
import { rulesEngine } from "./core/engines/rules.ts";
import { jevEngine } from "./core/engines/jev.ts";
import { TraceWriter, buildReceipt, explain, receiptText, shadowCostUsd, type DecisionRecord, type ReportedUsage } from "./core/records.ts";
import { writeTargets } from "./core/writes.ts";
import { signForeignToolCalls } from "./core/gemini.ts";
import { renderSpec, runChild, type SubtaskSpec } from "./subtask.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const loadJson = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const JEV_REF = { provider: "openrouter", id: "typesafe/jev-1.14" };

interface CacheFacts { providers: Record<string, { writePremium: boolean; ttlSeconds: number }>; default: { writePremium: boolean; ttlSeconds: number } }

export default function routeExtension(pi: ExtensionAPI) {
  const policy: Policy = validatePolicy(loadJson(process.env.ROUTE_POLICY ?? join(ROOT, "policy", "policy.json")));
  const cacheFacts: CacheFacts = loadJson(join(ROOT, "config", "cache.json"));
  const pinnedTier = policy.tierOrder[policy.tierOrder.length - 1]; // configuration A's model
  const depth = Number(process.env.ROUTE_DEPTH ?? "0");

  pi.registerFlag("route-engine", { description: "Routing decision engine: rules | jev", type: "string", default: process.env.ROUTE_ENGINE ?? "rules" });

  // ---- per-session state (reset on session_start) ----
  let sessionId = "unknown";
  let writer = new TraceWriter(null);
  let finalFile: string | null = null;
  let pending: { rec: DecisionRecord; started: number } | null = null;
  let compacted = false;
  let subtasksRun = 0;
  let nextId = 1;
  const callSeconds: { ref: string; s: number }[] = [];
  const gatePaths = new Set<string>(); // sensitive files an action tried to change: they hold the floor from then on
  const gates: Record<string, unknown>[] = []; // gate verdicts, kept for the final trace
  const ledger = new Ledger(); // execution guardrail: cooldowns and the request budget shared with sub-tasks
  const coolingTiers = () => policy.tierOrder.filter(t => ledger.cooling(policy.models[t], Date.now()));
  const coolIfBusy = (ref: string, error: string | undefined) => {
    if (!policy.execution) return;
    const kind = classifyFailure(error);
    if (kind === "model_busy") ledger.cool(ref, Date.now() + policy.execution.cooldownSeconds * 1000);
    // A key out (daily cap, quota) fails every model behind that key: take the whole provider out for the task.
    if (kind === "key_limit") {
      const provider = ref.split("/")[0];
      for (const m of Object.values(policy.models)) if (m.split("/")[0] === provider) ledger.cool(m, Number.MAX_SAFE_INTEGER);
    }
  };

  // Price and cache facts for a model. A shadow-priced (free) model takes all of them from its stand-in,
  // so decisions are made as if the pool were the paid one; records label every such figure.
  const catalog = (ctx: ExtensionContext) => (ref: string): TierModel | null => {
    if (!ctx.modelRegistry.find(ref.split("/")[0], ref.split("/").slice(1).join("/"))) return null;
    const priceAs = policy.shadowPricing?.models[ref]?.priceAs;
    const [provider, ...rest] = (priceAs ?? ref).split("/");
    const id = rest.join("/");
    const m = ctx.modelRegistry.find(provider, id);
    if (!m) return null;
    const facts = Object.entries(cacheFacts.providers).find(([k]) => id.startsWith(k))?.[1] ?? cacheFacts.default;
    return {
      tier: "", ref,
      price: { input: m.cost.input, output: m.cost.output, cacheRead: m.cost.cacheRead, cacheWrite: m.cost.cacheWrite },
      writePremium: facts.writePremium,
      cacheTtlSeconds: m.promptCache?.short ?? facts.ttlSeconds,
      ...(priceAs ? { pricedAs: priceAs } : {}),
    };
  };
  const tierOf = (ref: string | null) => (ref ? policy.tierOrder.find(t => policy.models[t] === ref) ?? null : null);
  const findModel = (ctx: ExtensionContext, ref: string) => {
    const [provider, ...rest] = ref.split("/");
    const m = ctx.modelRegistry.find(provider, rest.join("/"));
    if (!m) throw new Error(`route: policy model ${ref} is not in the catalogue (credentials?)`);
    return m;
  };

  const engineFor = (ctx: ExtensionContext): Engine => {
    const name = String(pi.getFlag("route-engine") ?? "rules");
    if (name === "rules") return rulesEngine;
    if (name === "jev") {
      return jevEngine(async (request, signal) => {
        const jev = ctx.modelRegistry.findOfType("classifier", JEV_REF.provider, JEV_REF.id);
        if (!jev) throw new Error(`classifier ${JEV_REF.provider}/${JEV_REF.id} not available`);
        return (await ctx.modelRegistry.classify(jev, request as any, { signal })) as any;
      });
    }
    throw new Error(`route: unknown engine "${name}" (use rules or jev)`);
  };

  /**
   * Spend so far: reported cost of every call in the conversation (sub-task tool results included), except that
   * a shadow-priced call counts at its shadow cost from our records, so the cost ceiling still means something.
   */
  const spentIn = (messages: Msg[]) => {
    const shadowed = writer.records.filter(r => r.usage?.shadow);
    const shadowModels = new Set(shadowed.map(r => r.usage!.model));
    const reported = messages.reduce((sum, m: any) => (shadowModels.has(`${m.provider}/${m.model}`) ? sum : sum + (m.usage?.cost?.total ?? 0)), 0);
    return reported + shadowed.reduce((sum, r) => sum + r.usage!.costUsd, 0);
  };

  /**
   * Replace a free call's cost with its reference (shadow) cost, keeping what was really billed. Billed is what the
   * provider reported; a cost Pi computed from its catalogue (Gemini on a free-tier key) is not a bill, so it is $0.
   */
  const shadowPrice = (u: ReportedUsage, tm: TierModel | null, cached: number): ReportedUsage =>
    tm?.pricedAs
      ? { ...u, costUsd: shadowCostUsd(u, tm, cached), costFromProvider: false, shadow: { pricedAs: tm.pricedAs, assumedCachedTokens: cached, billedUsd: u.costFromProvider ? u.costUsd : 0 } }
      : u;

  /**
   * Share of the prompt the provider reported as cached on the current model's recent warm calls (its first call
   * after a switch is cold by nature and left out). Null when the provider reported no cache reads (Gemini on the
   * free key so far): then the router keeps its model of the cache.
   */
  const measuredShare = (messages: Msg[], ref: string | null): number | null => {
    if (!ref) return null;
    const mine = (messages as any[]).filter(m => m.role === "assistant" && `${m.provider}/${m.model}` === ref && m.usage);
    const warm = mine.slice(1).slice(-3);
    const prompt = warm.reduce((n, m) => n + (m.usage.input ?? 0) + (m.usage.cacheRead ?? 0) + (m.usage.cacheWrite ?? 0), 0);
    const read = warm.reduce((n, m) => n + (m.usage.cacheRead ?? 0), 0);
    return prompt > 0 && read > 0 ? read / prompt : null;
  };

  const routeState = (messages: Msg[], prevRef: string | null): RouteState => {
    let streak = 0;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m: any = messages[i];
      if (m.role !== "assistant") continue;
      if (`${m.provider}/${m.model}` !== prevRef) break;
      streak++;
    }
    return {
      currentTier: tierOf(prevRef),
      callsOnCurrentModel: streak,
      callsSinceSwitch: streak,
      spentUsd: spentIn(messages),
      recentCallSeconds: callSeconds.filter(c => c.ref === prevRef).slice(-5).map(c => c.s),
      measuredCachedShare: measuredShare(messages, prevRef),
    };
  };

  const usageOf = (m: any): ReportedUsage => ({
    input: m.usage?.input ?? 0, output: m.usage?.output ?? 0, cacheRead: m.usage?.cacheRead ?? 0, cacheWrite: m.usage?.cacheWrite ?? 0,
    costUsd: m.usage?.cost?.total ?? 0, costFromProvider: !!m.usage?.cost?.totalFromProvider, model: `${m.provider}/${m.model}`,
  });

  const flushPending = () => {
    if (!pending) return;
    writer.write(pending.rec);
    pending = null;
  };

  const record = (partial: Omit<DecisionRecord, "type" | "id" | "ts" | "sessionId" | "taskId" | "policyVersion" | "usage" | "latencyMs" | "outcome">): DecisionRecord => ({
    type: "decision", id: nextId++, ts: new Date().toISOString(), sessionId, taskId: process.env.ROUTE_TASK_ID ?? null,
    policyVersion: policy.version, usage: null, latencyMs: null, outcome: null, ...partial,
  });

  // ---- Level 1: route every LLM call ----
  pi.registerVirtualModel({
    provider: "route",
    id: "auto",
    name: "Route (policy-governed)",
    thinkingLevels: ["medium"],
    async route(request, ctx) {
      flushPending(); // a previous request that produced no assistant message (e.g. compaction summary)
      const messages = request.messages as unknown as Msg[];
      const signals = computeSignals(messages, { now: Date.now(), compactedSinceLastCall: compacted });
      compacted = false;
      if (gatePaths.size) signals.pathsWritten = [...new Set([...signals.pathsWritten, ...gatePaths])];
      const prevRef = request.previous ? `${request.previous.model.provider}/${request.previous.model.id}` : null;
      const state = routeState(messages, prevRef);
      // A retry repeats a failed request: say why it failed, and cool that model down if it was busy.
      const failed: any = (request as any).failed;
      let failure: (DecideInput["failure"] & { error: string }) | undefined;
      if (request.reason === "retry" && failed?.model) {
        const fref = `${failed.model.provider}/${failed.model.id}`;
        const error = String(failed.message?.errorMessage ?? "");
        failure = { kind: classifyFailure(error), tier: tierOf(fref), error: error.slice(0, 300) };
        coolIfBusy(fref, error);
      }
      state.coolingTiers = coolingTiers();
      const taskText = taskTextOf(messages);
      const engine = engineFor(ctx);
      let d;
      try {
        d = await decide(policy, engine, { reason: request.reason as RequestReason, signals, state, taskText, failure }, catalog(ctx), request.signal);
      } catch (e) {
        // Fail closed (the request errors), but leave a record of the failed decision.
        const msg = e instanceof Error ? e.message : String(e);
        writer.write(record({
          level: "call", reason: request.reason as RequestReason, engine: engine.name,
          engineInput: { currentTier: state.currentTier, signals, taskTextPreview: taskText.slice(0, 300) },
          engineOutput: null, engineError: msg, rules: [e instanceof StopTask ? "execution_stop" : "route_error_fail_closed"],
          ...(failure ? { failure } : {}),
          chosen: { tier: "none", ref: "none", effort: "off", switched: false, from: state.currentTier },
          estimates: { stay: null, switch: null, horizonCalls: policy.noSwitch.paybackHorizonCalls, stayHorizonUsd: null, switchHorizonUsd: null },
          explanation: `Routing failed, request not sent: ${msg}`,
        }));
        throw e;
      }
      const rec = record({
        level: "call", reason: request.reason as RequestReason, engine: engine.name,
        engineInput: { currentTier: state.currentTier, signals, taskTextPreview: taskText.slice(0, 300) },
        engineOutput: d.recommendation, ...(d.engineError ? { engineError: d.engineError } : {}),
        rules: d.rules, chosen: { tier: d.tier, ref: d.ref, effort: d.effort, switched: d.switched, from: state.currentTier },
        estimates: d.estimates, explanation: d.explanation, ...(failure ? { failure } : {}),
      });
      // The shared request budget: hold this request back rather than push the key over its limit.
      const rpm = policy.execution?.requestsPerMinute ?? 0;
      const wait = ledger.waitMs(Date.now(), rpm);
      if (wait > 0) {
        rec.rules.push("rate_budget_wait");
        rec.waitedMs = wait;
        rec.explanation += ` Held ${(wait / 1000).toFixed(1)}s: the task and its sub-tasks already sent ${rpm} requests in the last minute.`;
        await sleep(wait, request.signal);
      }
      ledger.record(Date.now());
      pending = { rec, started: Date.now() };
      return { model: findModel(ctx, d.ref), thinkingLevel: d.effort };
    },
  });

  // After a switch between Gemini models, earlier tool calls go out without the thought signature Gemini 3
  // requires (Pi drops another model's signatures): add Google's placeholder so the switch does not 400.
  pi.on("before_provider_request", (event: any) => {
    const { payload, fixed } = signForeignToolCalls(event.payload);
    return fixed ? payload : undefined;
  });

  pi.on("message_end", async (event, ctx) => {
    const m: any = event.message;
    if (m.role === "assistant" && m.stopReason === "error") coolIfBusy(`${m.provider}/${m.model}`, m.errorMessage);
    if (m.role !== "assistant" || !pending) return;
    const u = usageOf(m);
    // Reference cost counts the cached tokens the provider reported (both our providers report them), not a model of them.
    pending.rec.usage = shadowPrice(u, catalog(ctx)(pending.rec.chosen.ref), u.cacheRead);
    pending.rec.latencyMs = Date.now() - pending.started;
    callSeconds.push({ ref: pending.rec.chosen.ref, s: pending.rec.latencyMs / 1000 });
    flushPending();
  });

  // ---- The policy gate: check every action against the floor, just before it runs ----
  // Routing picks the model before anyone knows what that model will do. So the floor is checked a second
  // time here, on the files the action will actually change (edit/write paths, and what a shell command writes
  // after cd, sed -i, >, tee, mv...), against the model and effort that produced it. Below the floor, the
  // action is blocked; its paths join the signals, so the next routing decision is lifted to the floor and the
  // action is redone by a model the policy allows.
  pi.on("tool_call", async (event: any, ctx) => {
    const targets = writeTargets(event.toolName, event.input ?? {}, ctx.cwd);
    if (!targets.length) return;
    const fl = floorForPaths(policy, targets);
    if (!fl.because.length) return;
    for (const t of targets) gatePaths.add(t);
    const routed = ctx.model?.provider === "route";
    const last = writer.records.filter(r => r.level === "call").at(-1);
    const tier = routed ? last?.chosen.tier ?? null : tierOf(ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : null);
    const effort = routed ? last?.chosen.effort ?? "off" : null; // pinned (routing off): effort is the user's choice
    const tierOk = tier !== null && policy.tierOrder.indexOf(tier) >= policy.tierOrder.indexOf(fl.tier);
    const effortOk = effort === null || EFFORT_ORDER.indexOf(effort as any) >= EFFORT_ORDER.indexOf(fl.effort);
    const gate = {
      type: "gate", ts: new Date().toISOString(), sessionId, taskId: process.env.ROUTE_TASK_ID ?? null, policyVersion: policy.version,
      afterDecision: last?.id ?? null, tool: event.toolName, targets, floor: { tier: fl.tier, effort: fl.effort, because: fl.because },
      actor: { tier, effort }, verdict: tierOk && effortOk ? "allowed" : "blocked",
    };
    gates.push(gate);
    writer.write(gate);
    if (tierOk && effortOk) return;
    return {
      block: true,
      reason: `Blocked by the routing policy: changes to ${fl.because.join(", ")} must be made by the ${fl.tier} model at ${fl.effort} effort, ` +
        `and this action came from the ${tier ?? "unknown"} model at ${effort} effort. Nothing was changed. Do the same step again; ` +
        `the next call will run on the required model.`,
    };
  });

  pi.on("session_compact", async () => { compacted = true; });

  pi.on("session_start", async (_e, ctx) => {
    sessionId = ctx.sessionManager.getSessionId?.() ?? `s${Date.now()}`;
    const dir = process.env.ROUTE_TRACE_DIR ?? join(ctx.cwd, ".route-traces");
    mkdirSync(dir, { recursive: true });
    writer = new TraceWriter(join(dir, `${sessionId}.live.jsonl`));
    finalFile = join(dir, `${sessionId}.jsonl`);
    pending = null; compacted = false; subtasksRun = 0; nextId = 1; callSeconds.length = 0; gatePaths.clear(); gates.length = 0; ledger.reset();
  });

  // Task end: attach the outcome to every decision, write the final trace and the receipt.
  pi.on("agent_settled", async (event, ctx) => {
    flushPending();
    if (!writer.records.length || !finalFile) return;
    const last: any = ctx.sessionManager.getBranch?.().filter((e: any) => e.type === "message" && e.message?.role === "assistant").at(-1)?.message;
    const outcome = event.aborted ? "aborted" : last?.stopReason === "error" ? "error" : "completed";
    for (const r of writer.records) r.outcome ??= outcome;
    const pinned = tierModel(policy, pinnedTier, catalog(ctx));
    const receipt = buildReceipt(writer.records, pinned, catalog(ctx), sessionId, process.env.ROUTE_TASK_ID ?? null, outcome);
    writeFileSync(finalFile, [...writer.records, ...gates, { type: "task_end", sessionId, outcome, receipt, gates: { checked: gates.length, blocked: gates.filter(g => g.verdict === "blocked").length } }].map(r => JSON.stringify(r)).join("\n") + "\n");
    writeFileSync(finalFile.replace(/\.jsonl$/, ".receipt.json"), JSON.stringify(receipt, null, 2));
    const text = receiptText(receipt);
    if (ctx.hasUI) ctx.ui.notify(text, "info"); else process.stderr.write(text + "\n");
  });

  // ---- The engineer can see and stop it ----
  pi.registerCommand("route", {
    description: "Explain recent routing decisions. /route [n] | off | on | receipt",
    handler: async (args, ctx) => {
      const arg = (args ?? "").trim();
      if (arg === "off") {
        const ok = await pi.setModel(findModel(ctx, policy.models[pinnedTier]));
        ctx.ui.notify(ok ? `Routing off. Pinned to ${policy.models[pinnedTier]}. /route on to resume.` : "Could not pin: no credentials.", ok ? "info" : "error");
        return;
      }
      if (arg === "on") {
        const v = ctx.modelRegistry.find("route", "auto");
        const ok = v ? await pi.setModel(v) : false;
        ctx.ui.notify(ok ? "Routing on (route/auto)." : "Could not select route/auto.", ok ? "info" : "error");
        return;
      }
      if (arg === "receipt") {
        const r = buildReceipt(writer.records, tierModel(policy, pinnedTier, catalog(ctx)), catalog(ctx), sessionId, process.env.ROUTE_TASK_ID ?? null, null);
        ctx.ui.notify(receiptText(r), "info");
        return;
      }
      const n = Number(arg) > 0 ? Number(arg) : 5;
      const recent = writer.records.slice(-n);
      const active = ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : "none";
      ctx.ui.notify(recent.length
        ? `Policy ${policy.version}, engine ${String(pi.getFlag("route-engine"))}, selected model ${active}.\n` + recent.map(explain).join("\n")
        : `No routing decisions yet (selected model ${active}; routing runs only with route/auto).`, "info");
    },
  });

  // ---- Level 2: fresh-context sub-tasks ----
  pi.registerTool({
    name: "delegate_subtask",
    label: "Delegate sub-task",
    description: "Hand one independent, well-scoped piece of work to a fresh agent that does NOT see this conversation. Write everything it needs into the spec. Returns its report.",
    promptSnippet: "Delegate an independent, well-specified sub-task to a fresh agent",
    promptGuidelines: [
      "Use delegate_subtask only for self-contained work (e.g. investigate one module, write one test file) whose spec you can write completely.",
      "The sub-agent cannot see this conversation: put file paths, what you found, constraints and how to tell it is done into the spec.",
    ],
    parameters: Type.Object({
      objective: Type.String({ description: "What the sub-agent must achieve" }),
      relevantFiles: Type.Optional(Type.Array(Type.String(), { description: "Paths it should look at" })),
      findings: Type.Optional(Type.String({ description: "What you already know that it should not rediscover" })),
      constraints: Type.Optional(Type.String()),
      acceptanceCriteria: Type.Optional(Type.String({ description: "How to tell the sub-task is done" })),
      expectedOutput: Type.Optional(Type.String()),
    }),
    async execute(_id, params, signal, _onUpdate, ctx) {
      const fail = (text: string): never => { throw new Error(text); };
      if (depth >= policy.subtasks.maxDepth) return fail("Sub-tasks cannot delegate further (max depth reached).");
      if (subtasksRun >= policy.subtasks.maxPerTask) return fail(`Sub-task limit reached (${policy.subtasks.maxPerTask} per task). Do the work in this session.`);
      subtasksRun++;

      const spec = renderSpec(params as SubtaskSpec);
      const parentMessages = (ctx.sessionManager.getBranch?.() ?? []).filter((e: any) => e.type === "message").map((e: any) => e.message) as Msg[];
      // The child starts cold: signals come from the spec alone. Files named in the spec can raise the floor.
      const signals = computeSignals([{ role: "user", content: spec }], { now: Date.now(), compactedSinceLastCall: false });
      const state: RouteState = { currentTier: null, callsOnCurrentModel: 0, callsSinceSwitch: 0, spentUsd: spentIn(parentMessages), recentCallSeconds: [], coolingTiers: coolingTiers() };
      const engine = engineFor(ctx);
      const d = await decide(policy, engine, { reason: "subtask", signals, state, taskText: spec, subtaskSpec: spec }, catalog(ctx), signal);
      const rec = record({
        level: "subtask", reason: "subtask", engine: engine.name,
        engineInput: { currentTier: null, signals, taskTextPreview: "", subtaskSpecPreview: spec.slice(0, 1500) },
        engineOutput: d.recommendation, ...(d.engineError ? { engineError: d.engineError } : {}),
        rules: d.rules, chosen: { tier: d.tier, ref: d.ref, effort: d.effort, switched: false, from: null },
        estimates: d.estimates, explanation: `Sub-task in a fresh context (no cache to lose). ${d.explanation}`,
      });

      // The child has no router of its own: its calls count against the parent's request budget as they
      // happen, so the parent holds back while a child is busy, and the child is stopped past its call limit.
      const rpm = policy.execution?.requestsPerMinute ?? 0;
      const wait = ledger.waitMs(Date.now(), rpm);
      if (wait > 0) { rec.rules.push("rate_budget_wait"); rec.waitedMs = wait; await sleep(wait, signal); }
      const res = await runChild({
        spec, modelRef: d.ref, effort: d.effort, cwd: ctx.cwd, timeoutMs: policy.subtasks.timeoutSeconds * 1000, signal,
        maxCalls: policy.execution?.maxCallsPerSubtask,
        onCall: (m) => { ledger.record(Date.now()); if (m.stopReason === "error") coolIfBusy(`${m.provider}/${m.model}`, m.errorMessage); },
      });
      // A fresh context: nothing cached beyond what the child itself reported.
      rec.usage = shadowPrice({ ...res.usage }, catalog(ctx)(d.ref), res.usage.cacheRead);
      rec.latencyMs = res.wallMs;
      rec.outcome = res.status;
      writer.write(rec);

      const u = res.usage;
      return {
        content: [{ type: "text" as const, text: `[sub-task ${res.status} on ${d.ref}, ${res.calls} calls, $${u.costUsd.toFixed(4)}]${res.error ? ` ${res.error}` : ""}\n${res.text || "(no report)"}` }],
        details: { decisionId: rec.id, model: d.ref, status: res.status, calls: res.calls },
        usage: {
          input: u.input, output: u.output, cacheRead: u.cacheRead, cacheWrite: u.cacheWrite,
          totalTokens: u.input + u.output + u.cacheRead + u.cacheWrite,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: u.costUsd, totalFromProvider: u.costFromProvider },
        },
      } as any;
    },
  });
}

