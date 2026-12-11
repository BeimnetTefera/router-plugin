// Print a decision trace (one JSONL record per decision) as a short table. Usage: node scripts/show-trace.mjs <trace.jsonl>
import { readFileSync } from "node:fs";

for (const file of process.argv.slice(2)) {
  const rows = readFileSync(file, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
  console.log(`\n${file}`);
  for (const r of rows) {
    if (r.type === "task_end") { console.log(`task_end outcome=${r.outcome} calls=${r.receipt.calls} switches=${r.receipt.switches} cost=$${r.receipt.costUsd.toFixed(4)} pinnedEst=$${r.receipt.estimatedPinnedCostUsd.toFixed(4)}`); continue; }
    if (r.type === "gate") { console.log(`gate ${r.verdict} ${r.tool} ${r.targets.join(",")} floor=${r.floor.tier}@${r.floor.effort} actor=${r.actor.tier}@${r.actor.effort}`); continue; }
    if (r.type !== "decision") continue;
    const s = r.engineInput.signals;
    const est = r.estimates;
    const fmt = x => (x == null ? "-" : `$${x.toFixed(5)}`);
    console.log([
      `#${r.id}`.padEnd(4), r.level.padEnd(7), r.reason.padEnd(12),
      `${r.chosen.from ?? "-"}->${r.chosen.tier}${r.chosen.switched ? "*" : ""}`.padEnd(22), r.chosen.effort.padEnd(6),
      `fails=${s.failingTestStreak ?? "?"} errs=${s.recentToolErrors} paths=${s.pathsTouched.length}`.padEnd(26),
      `stay=${fmt(est.stay?.usd)}(${est.stay?.cacheState ?? "-"}) switch=${fmt(est.switch?.usd)}`.padEnd(42),
      `used in=${r.usage?.input ?? "-"} cR=${r.usage?.cacheRead ?? "-"} cW=${r.usage?.cacheWrite ?? "-"} out=${r.usage?.output ?? "-"}`.padEnd(40),
      r.rules.join(","),
    ].join(" "));
  }
}
