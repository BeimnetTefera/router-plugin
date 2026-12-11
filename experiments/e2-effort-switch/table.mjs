// Usage: node sess.mjs <session.jsonl> — per-entry model/effort/usage table
import { readFileSync } from "node:fs";
const es = readFileSync(process.argv[2], "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
let n = 0, prev = 0;
for (const e of es) {
  if (e.type === "message" && e.message.role === "assistant") {
    const m = e.message, u = m.usage ?? {};
    const prompt = (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);
    const pred = Math.floor(prev / 4384) * 4384;
    const tc = (m.content ?? []).filter(b => b.type === "toolCall").map(b => b.name + ":" + JSON.stringify(b.arguments).slice(0, 40)).join(" ");
    const th = (m.content ?? []).filter(b => b.type === "thinking").reduce((a, b) => a + b.thinking.length, 0);
    console.log(`#${++n} ${e.timestamp?.slice(11, 19)} ${m.provider}/${m.model} think=${m.thinkingLevel} stop=${m.stopReason} prompt=${prompt} in=${u.input} cR=${u.cacheRead} cW=${u.cacheWrite} out=${u.output} reas=${u.reasoning} | predFromPrev=${pred} | thinkChars=${th} ${tc}${m.errorMessage ? " ERR " + m.errorMessage.slice(0, 120) : ""}`);
    if (m.stopReason !== "error" && m.stopReason !== "aborted") prev = prompt;
  } else if (e.type === "message" && e.message.role === "user") {
    const c = e.message.content; console.log(`  user: ${(typeof c === "string" ? c : c.map(b => b.text ?? "").join("")).slice(0, 60)}`);
  } else if (e.type !== "message") console.log(`  [${e.type}] ${e.type === "model_change" ? e.provider + "/" + e.modelId : ""}${e.type === "thinking_level_change" ? e.thinkingLevel : ""} ${e.timestamp?.slice(11, 19) ?? ""}`);
}
