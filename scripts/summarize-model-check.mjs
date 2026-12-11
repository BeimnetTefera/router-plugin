// One JSON line per model for scripts/model-check.sh, from a `pi --mode json` event log.
// Args: <model> <wall_ms> <events.jsonl> <path of check.txt the task should have written>
import { existsSync, readFileSync } from "node:fs";

const [model, wallMs, file, checkFile] = process.argv.slice(2);
const calls = [];   // one entry per assistant message = one LLM call
const tools = [];   // one entry per finished tool execution
for (const line of readFileSync(file, "utf8").split("\n")) {
  if (!line.trim()) continue;
  let ev;
  try { ev = JSON.parse(line); } catch { continue; }
  if (ev.type === "message_end" && ev.message?.role === "assistant") calls.push(ev.message);
  if (ev.type === "tool_execution_end") tools.push({ tool: ev.toolName, error: Boolean(ev.isError) });
}

const u = (m) => m.usage ?? {};
const first = calls[0];
const last = calls.at(-1);
const written = checkFile && existsSync(checkFile) ? readFileSync(checkFile, "utf8").trim() : null;
const reply = last ? (last.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("").trim() : "";

console.log(JSON.stringify({
  model,
  wall_ms: Number(wallMs),
  calls: calls.length,
  // (1) the first request: everything Pi sent before the model's first answer
  first_request_tokens: first ? (u(first).input ?? 0) + (u(first).cacheRead ?? 0) + (u(first).cacheWrite ?? 0) : null,
  first_call_error: first?.errorMessage ?? null,
  // (2) tool calls
  tool_calls: tools,
  // the model-check task only (no checkFile argument: another task, e.g. the bake-off, grades itself)
  ...(checkFile ? { file_written_correctly: written === "routed-harness-ok", reply_correct: reply.includes("routed-harness-ok") } : {}),
  // (3) usage as the provider reported it, per call
  usage_per_call: calls.map((m) => ({
    input: u(m).input, cacheRead: u(m).cacheRead, cacheWrite: u(m).cacheWrite, output: u(m).output,
    billedUsd: u(m).cost?.total ?? null, stop: m.stopReason, error: m.errorMessage ?? null,
  })),
  resolved: last ? `${last.provider}/${last.model}` : null,
}));
