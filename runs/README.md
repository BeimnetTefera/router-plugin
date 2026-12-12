# runs/

| Folder | What | In RESULTS.md? |
|---|---|---|
| `heldout/` | Harbor output of A, B and Best on the 5 HELDOUT.md ids, one folder per Harbor job | **yes** (counted runs listed in RESULTS.md) |
| `heldout/metrics.md` | Per-run figures behind the RESULTS.md table (`python3 scripts/heldout-metrics.py`) | source |
| `heldout/estimate-check.md` | Router estimates vs reported usage (`python3 scripts/estimate-check.py`) | no; DESIGN.md, FAILURES.md F6 |
| `tuning/` | Harbor runs on other SWE-rebench tasks (`BerriAI__litellm-14715`), used to tune | no |
| `model-check/`, `smoke/` | One call per model, to check keys, prices and cache reporting | no |
| `live/`, `local-traces/`, `bakeoff/` | Local Pi runs during development (Milestones 2–6) | no |

Inside a Harbor trial folder: `agent/pi.txt` (Pi's event log, with every call's model, usage and latency),
`agent/trajectory.json`, `verifier/` (`reward.txt`, `report.json`, `test-stdout.txt`), `result.json` (timings,
exception), and for Best `agent/route-traces/` (decision trace, `*.receipt.json`). Best's traces are also copied
to `traces/heldout/` by `npm run traces`.
