#!/usr/bin/env python3
"""One table of every held-out trial under runs/heldout (or the folder given), oldest first.

    python3 scripts/heldout-summary.py [runs/heldout]        table
    python3 scripts/heldout-summary.py --spent [runs/heldout] total model spend in USD, nothing else

Config: A = stock Pi pinned to the policy's frontier model, B = pinned to its economy model,
Best = RoutedPi (route/auto). Cost is Pi's catalogue cost from the trajectory (billed key: real spend).
A setup failure (no model call) shows as "setup: <exception>" and costs $0.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load(p):
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return None


def config_name(agent, models):
    name, model = agent.get("name") or "", agent.get("model_name") or ""
    if "RoutedPi" in name or model == "route/auto":
        return "Best"
    if model == models.get("frontier"):
        return "A"
    if model == models.get("economy"):
        return "B"
    return f"pinned {model}"


def tests(trial):
    out = trial / "verifier" / "test-stdout.txt"
    if not out.exists():
        return ""
    text = out.read_text(encoding="utf-8", errors="replace")
    passed = sum(1 for l in text.splitlines() if l.startswith("PASSED "))
    failed = sum(1 for l in text.splitlines() if l.startswith(("FAILED ", "ERROR ")))
    return f"{passed}/{passed + failed}" if passed + failed else ""


def rows(base):
    models = (load(ROOT / "policy" / "policy.json") or {}).get("models", {})
    for job in sorted(p for p in base.iterdir() if p.is_dir()):
        for trial in sorted(p for p in job.iterdir() if p.is_dir()):
            cfg, res = load(trial / "config.json"), load(trial / "result.json")
            if not cfg:
                continue
            agent = cfg.get("agent", {})
            traj = load(trial / "agent" / "trajectory.json") or {}
            fm = traj.get("final_metrics") or {}
            exc = (res or {}).get("exception_info") or {}
            reward = ((res or {}).get("verifier_result") or {}).get("rewards", {}).get("reward")
            edits = sum(1 for s in traj.get("steps", []) for c in s.get("tool_calls") or [] if c.get("function_name") in ("edit", "write"))
            if res is None:
                status = "running"
            elif exc and reward is None:
                status = f"setup: {exc.get('exception_type')}" if not fm else f"error: {exc.get('exception_type')}"
            else:
                status = "PASS" if reward == 1 else "fail"
            yield {
                "run": job.name, "task": cfg.get("task", {}).get("name", "").split("/")[-1],
                "config": config_name(agent, models), "turns_cap": agent.get("kwargs", {}).get("max_turns"),
                "status": status, "tests": tests(trial), "steps": len(traj.get("steps", [])) or "",
                "edits": edits if traj else "", "cost": fm.get("total_cost_usd") or 0.0,
            }


def main(argv):
    if argv[:1] == ["--has"]:
        # --has CONFIG TASK [TURNS]: exit 0 if a finished (not setup-failed, not running) trial exists.
        cfg, task, turns = argv[1], argv[2], int(argv[3]) if len(argv) > 3 else 40
        ok = any(r["config"] == cfg and r["task"] == task and r["turns_cap"] == turns
                 and r["status"] in ("PASS", "fail") for r in rows(ROOT / "runs" / "heldout"))
        sys.exit(0 if ok else 1)
    if argv[:1] == ["--last-setup-failed"]:
        # Exit 0 if the newest job's trial failed in setup (no model call): worth one free retry.
        last = list(rows(ROOT / "runs" / "heldout"))
        sys.exit(0 if last and last[-1]["status"].startswith("setup:") else 1)
    spent_only = "--spent" in argv
    args = [a for a in argv if a != "--spent"]
    base = Path(args[0]) if args else ROOT / "runs" / "heldout"
    rs = list(rows(base))
    total = sum(r["cost"] for r in rs)
    if spent_only:
        print(f"{total:.4f}")
        return
    cols = ["run", "task", "config", "turns_cap", "status", "tests", "steps", "edits", "cost"]
    table = [[r[c] if c != "cost" else f"${r[c]:.4f}" for c in cols] for r in rs]
    widths = [max(len(str(x)) for x in [c, *[t[i] for t in table]]) for i, c in enumerate(cols)]
    print("  ".join(c.ljust(w) for c, w in zip(cols, widths)))
    for t in table:
        print("  ".join(str(x).ljust(w) for x, w in zip(t, widths)))
    print(f"\nTotal model spend on held-out runs: ${total:.4f}")


if __name__ == "__main__":
    main(sys.argv[1:])
