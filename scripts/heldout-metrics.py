#!/usr/bin/env python3
"""RESULTS.md figures from the counted held-out runs, computed from run files only.

    python3 scripts/heldout-metrics.py            per-run table + per-config table (markdown)

Counted run = the FIRST finished (PASS/fail) 40-turn trial per (config, task) under runs/heldout.
Setup failures, errors from our own bugs, 25-turn runs and later duplicates are not counted.

Per LLM call (Pi's message_end events in agent/pi.txt, assistant role, non-zero usage):
  uncached input = usage.input, cached input = usage.cacheRead, output = usage.output (incl. reasoning)
  cost split     = usage.cost.input / .cacheRead / .output (Pi's catalogue prices for the model)
  latency        = durationMs
Cache hit rate   = cached / (cached + uncached) input tokens.
Wall-clock       = Harbor's agent_execution span (agent start to finish; excludes container and Pi install).
Switches         = model changes between consecutive LLM calls.
"""
import json
import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from importlib import import_module

summary = import_module("heldout-summary")
ROOT = summary.ROOT
BASE = ROOT / "runs" / "heldout"


def ts(s):
    from datetime import datetime
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def calls(trial):
    out = []
    for line in (trial / "agent" / "pi.txt").read_text(encoding="utf-8", errors="replace").splitlines():
        try:
            ev = json.loads(line)
        except Exception:
            continue
        if ev.get("type") != "message_end":
            continue
        m = ev.get("message") or {}
        u = m.get("usage") or {}
        if m.get("role") != "assistant" or not (u.get("input") or u.get("cacheRead") or u.get("output")):
            continue
        c = u.get("cost") or {}
        out.append({
            "model": m.get("model"), "ms": m.get("durationMs"),
            "unc": u.get("input", 0), "cac": u.get("cacheRead", 0), "out": u.get("output", 0),
            "c_unc": c.get("input", 0), "c_cac": c.get("cacheRead", 0), "c_out": c.get("output", 0),
        })
    return out


# Runs made before the last plugin code change (the Gemini thought-signature fix, before 14-43-00).
# Listed in FAILURES.md as plugin failure F1; not a valid measurement of the fixed plugin.
BEFORE_LAST_FIX = {"2026-12-12__14-29-47"}


def counted():
    seen = {}
    for r in summary.rows(BASE):
        key = (r["config"], r["task"])
        if r["run"] in BEFORE_LAST_FIX:
            continue
        if r["turns_cap"] == 40 and r["status"] in ("PASS", "fail") and key not in seen:
            seen[key] = r
    return seen


def trial_dir(r):
    job = BASE / r["run"]
    for p in job.iterdir():
        cfg = summary.load(p / "config.json") if p.is_dir() else None
        if cfg and cfg.get("task", {}).get("name", "").split("/")[-1] == r["task"]:
            return p
    raise FileNotFoundError(r)


def main():
    rows = []
    for (cfg, task), r in sorted(counted().items(), key=lambda kv: (kv[0][1], "B Best A".split().index(kv[0][0]))):
        t = trial_dir(r)
        cs = calls(t)
        res = json.loads((t / "result.json").read_text(encoding="utf-8"))
        ae = res["agent_execution"]
        wall = (ts(ae["finished_at"]) - ts(ae["started_at"])).total_seconds()
        sw = sum(1 for a, b in zip(cs, cs[1:]) if a["model"] != b["model"])
        rows.append({"cfg": cfg, "task": task, "run": r["run"], "pass": r["status"] == "PASS",
                     "tests": r["tests"], "edits": r["edits"], "calls": cs, "wall": wall, "switches": sw,
                     "cost": sum(c["c_unc"] + c["c_cac"] + c["c_out"] for c in cs)})

    print("## Per run (counted runs only)\n")
    print("| Task | Config | Run folder | Result | Tests | Edits | LLM calls | Switches | Cost $ | Cache hit | Median call s | Wall-clock s |")
    print("|---|---|---|---|---|---|---|---|---|---|---|---|")
    for x in rows:
        cs = x["calls"]
        unc, cac = sum(c["unc"] for c in cs), sum(c["cac"] for c in cs)
        med = statistics.median(c["ms"] for c in cs if c["ms"] is not None) / 1000
        print(f"| {x['task']} | {x['cfg']} | `runs/heldout/{x['run']}` | {'PASS' if x['pass'] else 'fail'} | {x['tests']} | {x['edits']} "
              f"| {len(cs)} | {x['switches']} | {x['cost']:.4f} | {cac / (unc + cac):.1%} | {med:.1f} | {x['wall']:.0f} |")

    print("\n## Per configuration\n")
    print("| Config | Passed / total | Total cost $ | Cost per passed task $ (cached in + uncached in + output) | Cache hit rate | Median latency per LLM call s | Median wall-clock per task s | Switches (total; per task) |")
    print("|---|---|---|---|---|---|---|---|")
    for cfg in ("A", "B", "Best"):
        xs = [x for x in rows if x["cfg"] == cfg]
        cs = [c for x in xs for c in x["calls"]]
        p = sum(x["pass"] for x in xs)
        cu, cc, co = (sum(c[k] for c in cs) for k in ("c_unc", "c_cac", "c_out"))
        tot = cu + cc + co
        unc, cac = sum(c["unc"] for c in cs), sum(c["cac"] for c in cs)
        per = f"{tot / p:.4f} ({cc / p:.4f} + {cu / p:.4f} + {co / p:.4f})" if p else f"no pass (spent {tot:.4f}: {cc:.4f} + {cu:.4f} + {co:.4f})"
        med = statistics.median(c["ms"] for c in cs if c["ms"] is not None) / 1000
        wall = statistics.median(x["wall"] for x in xs)
        sw = sum(x["switches"] for x in xs)
        print(f"| {cfg} | {p} / {len(xs)} | {tot:.4f} | {per} | {cac / (unc + cac):.1%} | {med:.1f} | {wall:.0f} | {sw}; {sw / len(xs):.1f} |")


if __name__ == "__main__":
    main()
