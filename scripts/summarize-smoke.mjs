// Print one JSON line: the last completed assistant message of a `pi --mode json` run,
// with the usage the provider reported. Args: <model> <wall_ms> <events.jsonl>
import { readFileSync } from "node:fs";

const [model, wallMs, file] = process.argv.slice(2);
let last = null;
for (const line of readFileSync(file, "utf8").split("\n")) {
  if (!line.trim()) continue;
  try {
    const ev = JSON.parse(line);
    if (ev.type === "message_end" && ev.message?.role === "assistant") last = ev.message;
  } catch { /* non-JSON line: ignore */ }
}

console.log(JSON.stringify(last ? {
  model,
  wall_ms: Number(wallMs),
  resolved: `${last.provider}/${last.model}`,
  upstream: last.responseModel ?? null,
  text: (last.content ?? []).filter(c => c.type === "text").map(c => c.text).join(""),
  usage: last.usage,
  stop: last.stopReason,
  error: last.errorMessage ?? null,
} : { model, wall_ms: Number(wallMs), error: "no assistant message_end event" }));
