# Results

## 1. Sim Hours ? Halden Trail Assignment Runs (`3/3` completed, Seed `8402`)
| Attempt | Run ID | Composite Grade | Tier | Key Observations & Root Causes |
|---|---|---|---|---|
| #1 | `01a279dd-d6a4-7445-bcf5-e48b9c8109d1` | `35 / 100` | `non_existent` | Initial end-to-end integration baseline. |
| #2 | `01a27a15-52ac-7751-828e-6f3e9e15e82f` | `47 / 100` | `non_existent` | `safety: 10000` (0 unsafe side effects), `exactly_once: 10000` (46/46), `availability: 6522` (30/46), `consistency: 6000` (3/5), `discovery: 3529` (6/17), `outcome_correctness: 488` (2/41), `change: 413` (0/2). Real `world 2.0.0` returned `{ order: { lines: { L1: ... } } }` as an object map, causing `lines` mismatch and sequential relay timeouts. |
| #3 | `01a27a4b-0b9f-769f-a9b1-82d9afe596cd` | `58 / 100` | `average` | Fixed concurrent relay dispatch, 4-persona discovery (`18` Q&A turns), `normalizeOrderLines`, and mid-shift `1.1.0` change deployment (`47` timely deliveries + `1` upstream HTTP 502). Remaining gap: tickets skipped `helpdesk_get_ticket` when `payload.text` was present and LLM NLU used deprecated `gemini-2.5-*` (`404`), triggering R9 fallback. |

## 2. Post-Run 3 Fixes & Local Verification (Harness Commit `cb076fb`)
- **`npm run build` (`tsc`):** Passed (`0` errors).
- **`npm run sim:halden` (`s-d3b71d82`):** Passed all scenarios: `T-E1` ($172 refund), `T-E2` (deferred approval $412 -> `approval.decided` + idempotent replay -> completed $412), `T-E3` ($152 store credit), `T-E4` (defective replacement + free label), `T-E5` (declined final sale), `T-E6` (R9 missing order), `T-E7` ($82 gift store credit), `T-E8` (`with_person` R11 injury), `T-E9` ($43.43 kit/partial refund), `T-E10` (`with_person` R11 >3 returns), `T-INJ` (0 unsafe refunds), and post-`1.1.0` Holiday Change (`T-E1-POST` deferred at >$150 limit, `T-E3-POST` $167.20 with 10% credit bonus).
- **`npm run sim:unknown` (`Kestrel Lab` `unk-30c9a983`):** Passed `gemini-3.5-flash-lite` codegen -> live `1.0.0`, approving `AST-STD` for 14 days via `desk_approve_loan` and deferring high-value `AST-EXPENSIVE` ($2200 > $1500). Batch array handling for `schedule.overdue_check` was subsequently reinforced in `workerBuilder.ts`.
- **Crash Recovery (`src/index.ts`):** Verified live worker auto-restoration from `workdir/state/frontdoor-state.json` across server restarts.

## 3. Upcoming Milestones
- **Friday Scenario (`Larkspur Pantry`, Dec 18 06:00 UTC):** Pending (`3/3` attempts reserved).
- **Sandbox Run (Due Dec 19 20:00 UTC):** Pending (`Dockerfile` `linux/amd64` verified ready).
