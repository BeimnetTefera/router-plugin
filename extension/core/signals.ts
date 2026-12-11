// Signals computed from the conversation Pi is about to send. Deterministic: no LLM.
// Input shape follows pi-ai Message (user / assistant / toolResult); only the fields used here are typed.
import type { Signals } from "./types.ts";
import { bashWrites } from "./writes.ts";

interface Block { type: string; text?: string; name?: string; id?: string; arguments?: Record<string, unknown> }
export interface Msg {
  role: string;
  content?: string | Block[];
  usage?: { input: number; output: number; cacheRead: number; cacheWrite: number };
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  timestamp?: number;
}

const TEST_COMMAND = /\b(pytest|py\.test|tox|nox|unittest|npm (run )?test|yarn test|pnpm test|jest|vitest|mocha|go test|cargo test|mvn test|gradle test|rspec|phpunit|make test)\b/;
const EDIT_TOOLS = new Set(["edit", "write"]);
/** Tools that can only look. bash counts when the command writes nothing (checked per call). */
const READ_TOOLS = new Set(["read", "grep", "find", "ls", "bash"]);
const PATH_LIKE = /(?:^|[\s'"`(=])((?:\.{0,2}\/)?(?:[\w.-]+\/)+[\w.-]+)/g;

function text(content: Msg["content"]): string {
  if (typeof content === "string") return content;
  return (content ?? []).filter(b => b.type === "text").map(b => b.text ?? "").join("\n");
}

/** Rough token estimate for messages that have no reported usage yet (chars / 4). */
export function estimateTokens(msgs: Msg[]): number {
  let chars = 0;
  for (const m of msgs) chars += typeof m.content === "string" ? m.content.length : JSON.stringify(m.content ?? "").length;
  return Math.ceil(chars / 4);
}

export function pathsIn(s: string): string[] {
  const out = new Set<string>();
  for (const m of s.matchAll(PATH_LIKE)) out.add(m[1].replace(/^\.\//, ""));
  return [...out];
}

export interface SignalExtras {
  now: number;
  compactedSinceLastCall: boolean;
}

export function computeSignals(messages: Msg[], extras: SignalExtras): Signals {
  const nonSystem = messages.filter(m => m.role !== "system");
  const firstUser = nonSystem.find(m => m.role === "user");
  const taskText = firstUser ? text(firstUser.content) : "";

  // Index tool calls by id so each result can be matched to its arguments.
  const calls = new Map<string, Block>();
  const assistants: Msg[] = [];
  for (const m of nonSystem) {
    if (m.role !== "assistant") continue;
    assistants.push(m);
    if (Array.isArray(m.content)) for (const b of m.content) if (b.type === "toolCall" && b.id) calls.set(b.id, b);
  }

  const results = nonSystem.filter(m => m.role === "toolResult");
  const recentToolErrors = results.slice(-3).filter(r => r.isError).length;

  const testRuns: boolean[] = [];
  const edits = new Map<string, number>();
  const touched = new Set<string>();
  const written = new Set<string>();
  const readOnly: boolean[] = []; // per tool result, in order: did it only read?
  // Progress: index (in assistant-call count) of the last successful edit or passing test.
  let lastProgressCall: number | null = null;
  let callIndex = 0;
  for (const m of nonSystem) {
    if (m.role === "assistant") { callIndex++; continue; }
    if (m.role !== "toolResult") continue;
    const call = m.toolCallId ? calls.get(m.toolCallId) : undefined;
    const args = call?.arguments ?? {};
    const path = typeof args.path === "string" ? args.path : typeof args.file_path === "string" ? args.file_path : null;
    if (path) touched.add(path.replace(/^\.\//, ""));
    let writes = false;
    if (m.toolName && EDIT_TOOLS.has(m.toolName)) { writes = true; if (path) written.add(path.replace(/^\.\//, "")); }
    if (m.toolName && EDIT_TOOLS.has(m.toolName) && path && !m.isError) {
      edits.set(path, (edits.get(path) ?? 0) + 1);
      lastProgressCall = callIndex;
    }
    if (m.toolName === "bash" && typeof args.command === "string") {
      for (const p of pathsIn(args.command)) touched.add(p);
      for (const w of bashWrites(args.command)) { writes = true; written.add((w.cwd === "." ? w.file : `${w.cwd}/${w.file}`).replace(/\\/g, "/").replace(/^\.\//, "")); }
      if (TEST_COMMAND.test(args.command)) {
        const passed = !m.isError;
        testRuns.push(passed);
        if (passed) lastProgressCall = callIndex;
      }
    }
    readOnly.push(!m.isError && !writes && !!m.toolName && READ_TOOLS.has(m.toolName));
  }
  let readOnlyStreak = 0;
  for (let i = readOnly.length - 1; i >= 0 && readOnly[i]; i--) readOnlyStreak++;

  let failingTestStreak: number | null = null;
  if (testRuns.length > 0) {
    failingTestStreak = 0;
    for (let i = testRuns.length - 1; i >= 0 && !testRuns[i]; i--) failingTestStreak++;
  }

  let mostEditedFile: string | null = null;
  let maxEditsToOneFile = 0;
  for (const [f, n] of edits) if (n > maxEditsToOneFile) { maxEditsToOneFile = n; mostEditedFile = f; }

  const callsSoFar = assistants.length;
  const callsWithoutProgress = results.length === 0 ? null : callsSoFar - (lastProgressCall ?? 0);

  // Prefix: last reported prompt + its output + everything appended since, estimated.
  const lastIdx = nonSystem.map(m => m.role === "assistant" && !!m.usage).lastIndexOf(true);
  const last = lastIdx >= 0 ? nonSystem[lastIdx] : undefined;
  const lastPromptTokens = last?.usage ? last.usage.input + last.usage.cacheRead + last.usage.cacheWrite : 0;
  const prefixTokens = last?.usage
    ? lastPromptTokens + last.usage.output + estimateTokens(nonSystem.slice(lastIdx + 1))
    : estimateTokens(messages);
  const outputs = assistants.filter(a => a.usage).map(a => a.usage!.output);
  const meanOutputTokens = outputs.length ? Math.round(outputs.reduce((a, b) => a + b, 0) / outputs.length) : 0;
  const lastTs = last?.timestamp;
  const idleSeconds = typeof lastTs === "number" ? Math.max(0, (extras.now - lastTs) / 1000) : null;

  return {
    callsSoFar,
    recentToolErrors,
    testRuns,
    failingTestStreak,
    maxEditsToOneFile,
    mostEditedFile,
    callsWithoutProgress,
    pathsTouched: [...touched],
    pathsWritten: [...written],
    pathsInTask: pathsIn(taskText),
    readOnlyStreak,
    prefixTokens,
    lastPromptTokens,
    meanOutputTokens,
    idleSeconds,
    compactedSinceLastCall: extras.compactedSinceLastCall,
    taskChars: taskText.length,
  };
}

export function taskTextOf(messages: Msg[]): string {
  const firstUser = messages.find(m => m.role === "user");
  return firstUser ? text(firstUser.content) : "";
}
