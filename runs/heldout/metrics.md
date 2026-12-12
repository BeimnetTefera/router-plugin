## Per run (counted runs only)

| Task | Config | Run folder | Result | Tests | Edits | LLM calls | Switches | Cost $ | Cache hit | Median call s | Wall-clock s |
|---|---|---|---|---|---|---|---|---|---|---|---|
| copier-org__copier-2646 | B | `runs/heldout/2026-12-12__17-21-33` | fail | 6/7 | 0 | 40 | 0 | 0.0436 | 69.5% | 1.2 | 61 |
| copier-org__copier-2646 | Best | `runs/heldout/2026-12-12__17-29-45` | fail | 6/7 | 0 | 40 | 7 | 0.3069 | 81.3% | 2.7 | 240 |
| copier-org__copier-2646 | A | `runs/heldout/2026-12-12__17-42-15` | fail | 6/7 | 0 | 40 | 0 | 0.2092 | 87.4% | 2.7 | 294 |
| nesquena__hermes-webui-330_interface | B | `runs/heldout/2026-12-12__15-08-42` | fail | 5/8 | 4 | 22 | 0 | 0.0380 | 85.0% | 2.0 | 158 |
| nesquena__hermes-webui-330_interface | Best | `runs/heldout/2026-12-12__15-36-51` | fail | 4/8 | 2 | 32 | 3 | 0.1151 | 82.6% | 1.8 | 151 |
| nesquena__hermes-webui-330_interface | A | `runs/heldout/2026-12-12__15-24-01` | fail | 4/8 | 0 | 40 | 0 | 0.1960 | 88.8% | 3.1 | 211 |
| olofk__fusesoc-776_interface | B | `runs/heldout/2026-12-12__18-00-19` | PASS | 15/15 | 4 | 21 | 0 | 0.0269 | 64.1% | 1.2 | 40 |
| olofk__fusesoc-776_interface | Best | `runs/heldout/2026-12-12__14-43-00` | PASS | 15/15 | 1 | 40 | 3 | 0.1389 | 77.1% | 2.1 | 340 |
| olofk__fusesoc-776_interface | A | `runs/heldout/2026-12-12__18-07-16` | fail | 14/15 | 0 | 40 | 0 | 0.2124 | 84.4% | 3.0 | 485 |
| pyinfra-dev__pyinfra-1679_interface | B | `runs/heldout/2026-12-12__16-48-08` | fail | 10/13 | 5 | 13 | 0 | 0.0207 | 74.4% | 1.4 | 27 |
| pyinfra-dev__pyinfra-1679_interface | Best | `runs/heldout/2026-12-12__16-04-45` | fail | 10/13 | 1 | 24 | 5 | 0.0630 | 73.4% | 1.4 | 81 |
| pyinfra-dev__pyinfra-1679_interface | A | `runs/heldout/2026-12-12__19-10-35` | fail | 10/13 | 0 | 40 | 0 | 0.3824 | 88.6% | 3.6 | 367 |
| sigma67__ytmusicapi-909_interface | B | `runs/heldout/2026-12-12__18-21-38` | fail | 0/1 | 7 | 40 | 0 | 0.0926 | 88.0% | 1.2 | 138 |
| sigma67__ytmusicapi-909_interface | Best | `runs/heldout/2026-12-12__18-45-22` | fail | 0/1 | 2 | 36 | 6 | 0.3397 | 81.9% | 4.1 | 252 |
| sigma67__ytmusicapi-909_interface | A | `runs/heldout/2026-12-12__18-57-23` | fail | 0/1 | 0 | 40 | 0 | 0.2845 | 91.8% | 4.3 | 294 |

## Per configuration

| Config | Passed / total | Total cost $ | Cost per passed task $ (cached in + uncached in + output) | Cache hit rate | Median latency per LLM call s | Median wall-clock per task s | Switches (total; per task) |
|---|---|---|---|---|---|---|---|
| A | 0 / 5 | 1.2845 | no pass (spent 1.2845: 0.3830 + 0.4750 + 0.4264) | 89.0% | 3.2 | 294 | 0; 0.0 |
| B | 1 / 5 | 0.2218 | 0.2218 (0.0602 + 0.1273 + 0.0342) | 82.6% | 1.3 | 61 | 0; 0.0 |
| Best | 1 / 5 | 0.9636 | 0.9636 (0.2634 + 0.5309 + 0.1694) | 80.7% | 2.1 | 240 | 24; 4.8 |
