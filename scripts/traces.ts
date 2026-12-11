// One place for every routing trace: traces/.
//   npm run traces              gather final traces from runs/ and experiments/ into traces/, write traces/INDEX.md
//   npm run traces -- <file>    print one trace decision by decision, for debugging
// Copies only finished traces (<session>.jsonl, not .live.jsonl), never moves or deletes the originals, and
// blanks anything shaped like an OpenRouter key on the way, so a trace can be shared safely.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, statSync, existsSync } from "node:fs";
import { join, relative, basename, dirname, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "traces");
const KEY = /sk-or-[A-Za-z0-9_-]{8,}/g;

const walk = (dir: string): string[] => {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap(n => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? (n === "node_modules" ? [] : walk(p)) : [p];
  });
};
const parse = (file: string) => readFileSync(file, "utf8").split("\n").filter(Boolean).flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } });

/** Where a trace comes from, and a stable name for its copy. */
function place(file: string): { source: string; name: string } | null {
  const rel = relative(ROOT, file).split(sep).join("/");
  if (rel.endsWith(".live.jsonl") || !rel.endsWith(".jsonl")) return null;
  const parts = rel.split("/");
  if (rel.includes("/route-traces/") && parts[0] === "runs") return { source: parts[1], name: `${parts[2]}__${parts[3]}__${basename(rel)}` };
  if (parts[0] === "runs" && parts[1] === "local-traces") return { source: "local", name: basename(rel) };
  if (parts[0] === "runs" && parts[1] === "live" && parts[3] === "traces") return { source: "live", name: `${parts[2]}__${basename(rel)}` };
  if (parts[0] === "experiments" && basename(rel) === "route-decisions.jsonl") return { source: "experiments", name: `${parts[1]}__${parts[2]}.jsonl` };
  return null;
}

function summary(rows: any[]) {
  const calls = rows.filter(r => r.type === "decision");
  const models = [...new Set(calls.map(r => String(r.chosen?.tier ?? "?")))];
  const fired: Record<string, number> = {};
  for (const r of calls) for (const x of r.rules ?? []) fired[x] = (fired[x] ?? 0) + 1;
  const gates = rows.filter(r => r.type === "gate");
  const end = rows.find(r => r.type === "task_end");
  const spend = calls.reduce((s, r) => s + (r.usage?.costUsd ?? 0), 0);
  return {
    calls: calls.length, tiers: models.join(" > "), outcome: end?.outcome ?? calls.at(-1)?.outcome ?? "?",
    spend, gatesBlocked: gates.filter(g => g.verdict === "blocked").length,
    retries: calls.filter(r => r.reason === "retry").length, waits: calls.filter(r => r.waitedMs).length,
    rules: Object.entries(fired).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}×${v}`).join(", "),
    policy: calls[0]?.policyVersion ?? "?",
  };
}

function show(file: string) {
  const rows = parse(file);
  for (const r of rows) {
    if (r.type === "decision") {
      const u = r.usage ? ` in ${r.usage.input + r.usage.cacheRead} out ${r.usage.output} $${(r.usage.costUsd ?? 0).toFixed(4)}${r.usage.shadow ? " (shadow)" : ""}` : "";
      console.log(`#${r.id} ${r.level}/${r.reason}  ${r.chosen.from ?? "-"} -> ${r.chosen.tier} @${r.chosen.effort}${u}${r.latencyMs ? ` ${(r.latencyMs / 1000).toFixed(1)}s` : ""}`);
      if (r.rules?.length) console.log(`   rules: ${r.rules.join(", ")}`);
      if (r.failure) console.log(`   failed before: ${r.failure.kind} on ${r.failure.tier}: ${r.failure.error.slice(0, 120)}`);
      if (r.engineError) console.log(`   engine error: ${r.engineError}`);
      console.log(`   ${r.explanation}`);
    } else if (r.type === "gate") {
      console.log(`  [gate ${r.verdict}] ${r.tool} ${r.targets.join(", ")}: floor ${r.floor.tier}@${r.floor.effort}, actor ${r.actor.tier}@${r.actor.effort}`);
    } else if (r.type === "task_end") {
      const rc = r.receipt ?? {};
      console.log(`== task ${r.outcome}: ${JSON.stringify(rc.totals ?? rc).slice(0, 300)}`);
    }
  }
}

const arg = process.argv[2];
if (arg) { show(arg); process.exit(0); }

const found = [...walk(join(ROOT, "runs")), ...walk(join(ROOT, "experiments"))].map(f => ({ f, at: place(f) })).filter(x => x.at);
const index: string[] = [];
for (const { f, at } of found) {
  const dir = join(OUT, at!.source);
  mkdirSync(dir, { recursive: true });
  const text = readFileSync(f, "utf8").replace(KEY, "[key removed]");
  writeFileSync(join(dir, at!.name), text);
  const s = summary(parse(f));
  index.push(`| ${at!.source}/${at!.name} | ${s.policy} | ${s.calls} | ${s.tiers} | ${s.outcome} | $${s.spend.toFixed(4)} | ${s.gatesBlocked} | ${s.retries} | ${s.waits} | ${s.rules || "-"} | ${relative(ROOT, f).split(sep).join("/")} |`);
}
for (const f of walk(join(OUT, "local")).filter(f => f.endsWith(".jsonl") && !f.endsWith(".live.jsonl"))) {
  const name = `local/${basename(f)}`;
  if (index.some(l => l.startsWith(`| ${name} `))) continue;
  const s = summary(parse(f));
  index.push(`| ${name} | ${s.policy} | ${s.calls} | ${s.tiers} | ${s.outcome} | $${s.spend.toFixed(4)} | ${s.gatesBlocked} | ${s.retries} | ${s.waits} | ${s.rules || "-"} | written here |`);
}
writeFileSync(join(OUT, "INDEX.md"), [
  "# Routing traces",
  "",
  "Every finished routing trace, one row each. Built by `npm run traces` (copies; originals stay where the run wrote them).",
  "Read one decision by decision with `npm run traces -- traces/<file>`. Spend is a shadow estimate on free models.",
  "",
  "| Trace | Policy | Calls | Tiers used | Outcome | Spend | Gate blocks | Retries | Budget waits | Rules fired | From |",
  "|---|---|---|---|---|---|---|---|---|---|---|",
  ...index.sort(),
  "",
].join("\n"));
console.log(`${index.length} traces in traces/ (see traces/INDEX.md)`);
