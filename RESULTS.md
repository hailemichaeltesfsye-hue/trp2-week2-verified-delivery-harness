# Results and Run Evidence

## Evidence basis

All counts below were recomputed from the sanitized JSON/JSONL files committed in this repository. [evidence-index.json](./evidence-index.json) lists each exported file, its record count, and the SHA-256 of its exported bytes. The export contains 213 stage-ledger rows, 925,747 input tokens, 190,026 output tokens, and `cost_usd` sum `1.9093821`; 103 rows are marked `estimated_cost: true`. This is the harness ledger's model-cost figure, not an invoice: Sim Hours gateway/platform charges were not measured.

The export contains 30 delivery files with 1,525 rows, 46 release rows, and 17 examiner reports. Some conversation and mold records contain a `grade` field set to `null`; [evidence-index.json](./evidence-index.json) found no populated scorecard fields. Therefore official grades, availability, outcome correctness, change, and consistency scores are unmeasured here. A Run #2 score of 60 and Run #4 change score of 0 were reported in the user-provided run history, but are not independently corroborated by a scorecard in this repository.

## Official Halden Trail runs

Latency median is the standard median (the average of the two middle values for even-sized runs). A `served_by_version` value of `error` means the front door did not record a worker version for that delivery.

| Attempt | Run ID | Delivery evidence | Rows / handled / deferred / rejected | Served versions | Median / max latency (ms) |
|---|---|---|---|---|---:|
| #1 | `01a279dd-d6a4-7445-bcf5-e48b9c8109d1` | No delivery JSONL file is present; release and stage records exist in [ledger/01a279dd-d6a4-7445-bcf5-e48b9c8109d1.jsonl](./ledger/01a279dd-d6a4-7445-bcf5-e48b9c8109d1.jsonl) and [RELEASES.md](./RELEASES.md). | Not measured | Not measured | Not measured |
| #2 | `01a27a15-52ac-7751-828e-6f3e9e15e82f` | [delivery JSONL](./deliveries/01a27a15-52ac-7751-828e-6f3e9e15e82f.jsonl) | 38 / 37 / 0 / 1 | `1.0.0`: 37; `error`: 1 | 10,233 / 163,682 |
| #3 | `01a27a4b-0b9f-769f-a9b1-82d9afe596cd` | [delivery JSONL](./deliveries/01a27a4b-0b9f-769f-a9b1-82d9afe596cd.jsonl) | 48 / 47 / 0 / 1 | `1.0.0`: 24; `1.1.0`: 23; `error`: 1 | 3,533 / 46,006 |
| #4 | `01a27e6d-728a-7750-b5dc-079256960b9d` | [delivery JSONL](./deliveries/01a27e6d-728a-7750-b5dc-079256960b9d.jsonl) | 41 / 37 / 0 / 4 | `1.0.0`: 25; `1.1.0`: 12; `error`: 4 | 37,266 / 242,538 |
| #5 | `01a27ea2-033e-772d-a74e-cf68b3c3f4a4` | [delivery JSONL](./deliveries/01a27ea2-033e-772d-a74e-cf68b3c3f4a4.jsonl) | 13 / 11 / 0 / 2 | `1.0.0`: 8; `1.1.0`: 3; `error`: 2 | 102,516 / 251,793 |

These are delivery-log outcomes, not official availability or outcome-correctness scores. Release commits and recorded models are in [RELEASES.md](./RELEASES.md).

## Official Larkspur Pantry runs

| Attempt | Run ID | Delivery counts and observed failures | Served versions | Median / max latency (ms) |
|---|---|---|---|---:|
| #1 | `01a28a44-3584-743c-8e5d-56ecb430a1ef` | [19 rows](./deliveries/01a28a44-3584-743c-8e5d-56ecb430a1ef.jsonl): 0 handled, 0 deferred, 19 rejected; 18 summaries contain HTTP 500 and 1 contains `fetch failed`. | `error`: 19 | 232,890 / 303,783 |
| #2 | `01a28d44-a999-7165-8ed1-e65340d43bd5` | [209 rows](./deliveries/01a28d44-a999-7165-8ed1-e65340d43bd5.jsonl): 28 handled, 181 deferred; 32 summaries say “Ticket not found.” The score 60 is user-reported, not present in the delivery or scorecard artifacts. | `1.0.0`: 162; `1.1.0`: 47 | 5,028 / 85,854 |
| #3 | `01a28dd3-f163-75aa-ae7a-5a35b9894d3f` | [304 rows](./deliveries/01a28dd3-f163-75aa-ae7a-5a35b9894d3f.jsonl): 15 handled, 289 deferred; all 289 deferred summaries say “Ticket not found.” The run diagnosis called it a `resetSdkClient` self-DDoS/pool storm after an isolated timeout; the delivery file directly proves the repeated symptom, not that causal diagnosis. | `1.0.0`: 304 | 66,627 / 128,371 |
| #4 | `01a28e43-08e2-718e-807f-ee73a9409974` | [312 rows](./deliveries/01a28e43-08e2-718e-807f-ee73a9409974.jsonl): 2 handled, 108 deferred, 202 rejected; 43 summaries contain `input_request_id`, 115 match the “could not determine” action-summary marker, 108 match the no-action marker, 39 match the outside-window marker; HTTP 500: 43, HTTP 503: 5. | `1.0.0`: 110; `1.1.0`: 154; `error`: 48 | 3,408.5 / 92,273 |
| #5 | `01a28eb8-b3dd-7214-9e36-a1ffdb06b35c` | [309 rows](./deliveries/01a28eb8-b3dd-7214-9e36-a1ffdb06b35c.jsonl): 11 handled, 70 deferred, 228 rejected; HTTP 500: 1, HTTP 503: 194; `error` version: 199. Summary markers overlap: 198 contain `fetch failed`, 105 contain `timed out`, and 175 contain `MCP`; do not sum these as distinct failures. | `1.0.0`: 29; `1.1.0`: 81; `error`: 199 | 56,136 / 98,861 |

Run #4 deployed the `1.1.0` change worker; its release and issue trace is linked in [RELEASES.md](./RELEASES.md). The prior code review noted that its €20 action-specific approval threshold extended beyond the intended missing-item scope to spoiled/damaged refunds. The committed [Run #4 holdout suite](./holdout-checks/larkspur-pantry-01a28e43/suite-1.1.0.json) describes R11 as a threshold for missing items and R12 as the spoiled-item refund rule. The generated worker snapshots are not included in this export, so the reported implementation scope finding cannot be independently rechecked from committed source here. The reported change score of 0 is also not backed by a populated evaluator scorecard.

Run #5's raw handled/deferred/rejected counts show poor delivery outcomes despite passing generated examiner reports: [version 1.0.0 report](./examiner-reports/larkspur-pantry-01a28eb8-1.0.0.json) passed 12/12 checks and killed 3/3 simulated mutants; [version 1.1.0 report](./examiner-reports/larkspur-pantry-01a28eb8-1.1.0.json) passed 14/14 and killed 3/3. The reports describe the generated probes, not official availability scores or successful real-world action outcomes.

## Larkspur release timestamps and route evidence

The source [release log](./releases/releases.jsonl) records eight Larkspur release rows. Their UTC weekdays are Friday, 2026-12-18, or Saturday, 2026-12-19; the earliest is Friday at `2026-12-18T17:57:37.772Z`, after 06:00 UTC. Exact commit, order, issue, run, recorded model/harness, and repository links are in [RELEASES.md](./RELEASES.md). For example, Run #4's change is commit `91c1c037af10ba72d45d4f1ad5a30226f837dd31`, local issue `ISS-002`, order `larkspur-change-1`, and recorded model/harness `openai/gpt-4.1` / `pi-routed-llm-codegen`. No provider fallback row matches that stage; the ledger does not record an initial provider field.

## Local simulations and remaining gaps

- The latest recorded generic unknown-domain ledger run is `unk-5e12fd95`, with an evaluation row at `2026-12-19T12:19:52.304Z` in [ledger/unk-5e12fd95.jsonl](./ledger/unk-5e12fd95.jsonl). No later unknown-domain run is present for harness commit `661713b`; `npm run sim:unknown` was **not rerun on that commit**. The previously reported `ee7bdc0` `reminders=0` simulation failure is historical operator-provided information and is not recorded as a structured result in the exported evidence.
- The prior review marked requirement 7 as missing, but the rubric text and a corresponding requirement-7 evaluation artifact are absent from this export; its scope and current status are unmeasured.
- The prior review described outcome-correctness, change, consistency, and Run #5 availability as low/dropped. Their numerical official dimension scores are absent here. Raw delivery records above are the measured replacement; no score has been inferred from them.
- The holdout suites were originally stored outside product repos under `workdir/holdout-checks/`; sanitized copies are committed under [holdout-checks/](./holdout-checks/). The scope and limitations of these checks are detailed in [DESIGN.md](./DESIGN.md).
- Sim Hours gateway/provider charges are not measured by the ledger cost sum. No production-wide availability, latency SLO, or official scorecard is claimed.

The current source build was run with `npm run build` during final preparation and passed. That local command result is not itself a persisted run artifact.
