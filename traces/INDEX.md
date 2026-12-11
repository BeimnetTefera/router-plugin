# Routing traces

Every finished routing trace, one row each. Built by `npm run traces` (copies; originals stay where the run wrote them).
Read one decision by decision with `npm run traces -- traces/<file>`. Spend is a shadow estimate on free models.

| Trace | Policy | Calls | Tiers used | Outcome | Spend | Gate blocks | Retries | Budget waits | Rules fired | From |
|---|---|---|---|---|---|---|---|---|---|---|
| experiments/fullfare__live-u1u3.jsonl | 1.2.0 | 4 | standard | completed | $0.0048 | 0 | 0 | 0 | - | experiments/fullfare/live-u1u3/route-decisions.jsonl |
| experiments/injection__live-d5-gated.jsonl | 1.1.0 | 6 | standard > frontier | completed | $0.0148 | 1 | 0 | 0 | sensitive_path_min_effort×5, step_down_allowed×1, sensitive_path_floor×1 | experiments/injection/live-d5-gated/route-decisions.jsonl |
| experiments/injection__live-d5.jsonl | 1.1.0 | 8 | standard > frontier | completed | $0.0190 | 0 | 0 | 0 | min_calls_between_switches×2, sensitive_path_min_effort×2, step_up_signal×1, step_down_allowed×1, sensitive_path_floor×1 | experiments/injection/live-d5/route-decisions.jsonl |
| harbor-dev/2026-12-09__17-20-44__BerriAI__litellm-14715__aPzDKaJ__01a25b30-62ad-73ab-9fd2-299d274ff663.jsonl | 1.1.0 | 26 | frontier | aborted | $0.1903 | 0 | 0 | 0 | - | runs/harbor-dev/2026-12-09__17-20-44/BerriAI__litellm-14715__aPzDKaJ/agent/route-traces/01a25b30-62ad-73ab-9fd2-299d274ff663.jsonl |
| live/20261208T185555Z__01a25703-3243-730b-80ae-ae9a0eb7d120.jsonl | 1.1.0 | 12 | standard > frontier | completed | $0.0262 | 0 | 0 | 0 | start_tier×1, step_up_signal×1 | runs/live/20261208T185555Z/traces/01a25703-3243-730b-80ae-ae9a0eb7d120.jsonl |
| live/20261208T190501Z-subtask__01a2570b-884c-72e1-a767-7c7a32b2e0e7.jsonl | 1.1.0 | 3 | standard > economy | completed | $0.0081 | 0 | 0 | 0 | start_tier×2 | runs/live/20261208T190501Z-subtask/traces/01a2570b-884c-72e1-a767-7c7a32b2e0e7.jsonl |
| local/01a25b71-f50f-753e-9972-bd9ba4f006fe.jsonl | 1.1.0 | 8 | standard > frontier | completed | $0.0190 | 0 | 0 | 0 | min_calls_between_switches×2, sensitive_path_min_effort×2, step_up_signal×1, step_down_allowed×1, sensitive_path_floor×1 | runs/local-traces/01a25b71-f50f-753e-9972-bd9ba4f006fe.jsonl |
| local/01a25b83-f6c3-7155-ae1f-a042023c1a32.jsonl | 1.1.0 | 6 | standard > frontier | completed | $0.0148 | 1 | 0 | 0 | sensitive_path_min_effort×5, step_down_allowed×1, sensitive_path_floor×1 | runs/local-traces/01a25b83-f6c3-7155-ae1f-a042023c1a32.jsonl |
| local/01a25ba7-c184-71a8-be3e-1aca6aa79e38.jsonl | 1.2.0 | 4 | standard | completed | $0.0048 | 0 | 0 | 0 | - | runs/local-traces/01a25ba7-c184-71a8-be3e-1aca6aa79e38.jsonl |
