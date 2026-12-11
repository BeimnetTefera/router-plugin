// Level 2 routing: a sub-task runs in a fresh child Pi process that receives a written spec, not the
// parent's conversation. The child loads no extensions (--no-extensions), so it cannot delegate again.
// Process handling adapted from Pi's examples/extensions/subagent (MIT); spec, limits and routing are ours.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

export interface SubtaskSpec {
  objective: string;
  relevantFiles?: string[];
  findings?: string;
  constraints?: string;
  acceptanceCriteria?: string;
  expectedOutput?: string;
}

/** The only context the child gets. Everything it needs from the parent must be written here. */
export function renderSpec(s: SubtaskSpec): string {
  const sec = (title: string, body?: string | string[]) =>
    body && (Array.isArray(body) ? body.length : body.trim()) ? `## ${title}\n${Array.isArray(body) ? body.map(f => `- ${f}`).join("\n") : body.trim()}\n` : "";
  return [
    "You are doing one well-scoped sub-task for a parent coding agent. You do not see its conversation; this spec is all you know.",
    sec("Objective", s.objective),
    sec("Relevant files", s.relevantFiles),
    sec("What the parent already found", s.findings),
    sec("Constraints", s.constraints),
    sec("Done when", s.acceptanceCriteria),
    sec("Report back", s.expectedOutput ?? "A short summary of what you changed or found, with file paths."),
  ].filter(Boolean).join("\n");
}

export interface ChildUsage { input: number; output: number; cacheRead: number; cacheWrite: number; costUsd: number; costFromProvider: boolean; model: string }

export interface ChildResult {
  status: "completed" | "failed" | "aborted" | "timeout";
  text: string;
  usage: ChildUsage;
  calls: number;
  wallMs: number;
  error?: string;
}

function piInvocation(args: string[]): { command: string; args: string[] } {
  const script = process.argv[1];
  if (script && existsSync(script)) return { command: process.execPath, args: [script, ...args] };
  return { command: "pi", args };
}

export function runChild(opts: {
  spec: string; modelRef: string; effort: string; cwd: string; timeoutMs: number; signal?: AbortSignal;
  /** Stop the child after this many calls (execution guardrail). */
  maxCalls?: number;
  /** Called on each of the child's calls as it ends, so the parent can count it against the shared budget. */
  onCall?: (message: any) => void;
}): Promise<ChildResult> {
  const args = ["--mode", "json", "-p", "--no-session", "--no-extensions", "--model", opts.modelRef, "--thinking", opts.effort, opts.spec];
  const inv = piInvocation(args);
  const started = Date.now();
  const usage: ChildUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0, costFromProvider: true, model: opts.modelRef };
  let calls = 0;
  let lastText = "";
  let lastStop = "";
  let lastError: string | undefined;

  return new Promise(resolve => {
    let done = false;
    let timedOut = false;
    let aborted = false;
    let overLimit = false;
    let buf = "";
    let stderr = "";
    const proc = spawn(inv.command, inv.args, { cwd: opts.cwd, shell: false, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ROUTE_DEPTH: "1" } });
    const finish = (status: ChildResult["status"], error?: string) => {
      if (done) return; done = true;
      clearTimeout(timer);
      resolve({ status, text: lastText, usage, calls, wallMs: Date.now() - started, ...(error ? { error } : {}) });
    };
    const line = (l: string) => {
      if (!l.trim()) return;
      let ev: any; try { ev = JSON.parse(l); } catch { return; }
      if (ev.type !== "message_end" || ev.message?.role !== "assistant") return;
      const m = ev.message; const u = m.usage ?? {};
      calls++;
      usage.input += u.input ?? 0; usage.output += u.output ?? 0; usage.cacheRead += u.cacheRead ?? 0; usage.cacheWrite += u.cacheWrite ?? 0;
      usage.costUsd += u.cost?.total ?? 0; usage.costFromProvider &&= !!u.cost?.totalFromProvider;
      usage.model = `${m.provider}/${m.model}`;
      lastText = (m.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("") || lastText;
      lastStop = m.stopReason; lastError = m.errorMessage;
      try { opts.onCall?.(m); } catch { /* counting must never break the child */ }
      if (opts.maxCalls && calls >= opts.maxCalls && !overLimit && !done) { overLimit = true; proc.kill("SIGTERM"); }
    };
    const timer = setTimeout(() => { timedOut = true; proc.kill("SIGTERM"); }, opts.timeoutMs);
    opts.signal?.addEventListener("abort", () => { aborted = true; proc.kill("SIGTERM"); }, { once: true });
    proc.stdout.on("data", d => { const parts = (buf + d.toString()).split("\n"); buf = parts.pop() ?? ""; parts.forEach(line); });
    proc.stderr.on("data", d => { stderr += d.toString(); });
    proc.on("error", e => finish("failed", `spawn failed: ${e.message}`));
    proc.on("close", code => {
      line(buf);
      if (timedOut) return finish("timeout", `sub-task exceeded ${opts.timeoutMs / 1000}s`);
      if (aborted) return finish("aborted");
      if (overLimit) return finish("failed", `sub-task stopped after ${calls} calls (limit ${opts.maxCalls})`);
      if (code !== 0 || lastStop === "error") return finish("failed", lastError ?? (stderr.trim().slice(-500) || `exit ${code}`));
      finish("completed");
    });
  });
}
