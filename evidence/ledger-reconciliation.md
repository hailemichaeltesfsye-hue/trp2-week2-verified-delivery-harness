# Ledger Reconciliation

Source: committed `ledger/*.jsonl`. The routing-switch log is counted separately and excluded from stage-row totals.

Ledger rows are recorded pipeline stage entries, not individual provider API calls. Cost is the recorded ledger estimate/reported value; it is not a gateway invoice.

- Ledger rows: 213
- Unique runs: 37
- Input tokens: 925747
- Output tokens: 190026
- Recorded cost USD: 1.9093821
- Estimated-cost rows: 103
- Routing-switch records: 11
- Routing switches matched to an order by observed event time within a ledger stage interval: 11
- Ambiguous/unmatched routing switches: 0

## By Stage

| Stage | Ledger rows | Unique runs | Input tokens | Output tokens | Recorded cost USD | Duration ms total | Estimated rows | Routing switches |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| analyse | 56 | 37 | 734266 | 80606 | 0.9649052 | 3553596 | 53 | 0 |
| change-policy-parse | 0 | 0 | 0 | 0 | 0.0000000 | 0 | 0 | 1 |
| discovery-mold | 0 | 0 | 0 | 0 | 0.0000000 | 0 | 0 | 3 |
| discovery-plan | 0 | 0 | 0 | 0 | 0.0000000 | 0 | 0 | 5 |
| evaluate | 50 | 32 | 0 | 0 | 0.0000000 | 251747 | 0 | 0 |
| implement | 54 | 36 | 191481 | 109420 | 0.9444769 | 1154580 | 50 | 0 |
| implement-generic-worker | 0 | 0 | 0 | 0 | 0.0000000 | 0 | 0 | 2 |
| plan | 53 | 36 | 0 | 0 | 0.0000000 | 286557 | 0 | 0 |

## By Order and Change

| Order kind / ID | Ledger rows | Unique runs | Input tokens | Output tokens | Recorded cost USD | Duration ms total | Estimated rows | Routing switches |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| change:halden-change-1 | 12 | 3 | 83200 | 3595 | 0.0146370 | 447270 | 6 | 3 |
| change:larkspur-change-1 | 12 | 3 | 424777 | 34340 | 0.8515508 | 463232 | 6 | 0 |
| order:halden-order-1 | 20 | 5 | 45697 | 3530 | 0.0089725 | 683011 | 10 | 2 |
| order:larkspur-order-1 | 23 | 5 | 173422 | 73042 | 0.5996404 | 1506598 | 11 | 3 |
| order:ord-halden-1 | 56 | 14 | 42744 | 19850 | 0.0865225 | 818768 | 28 | 1 |
| order:ord-halden-2 | 44 | 11 | 93268 | 25385 | 0.1538276 | 591237 | 22 | 2 |
| order:ord-smoke-1 | 2 | 1 | 0 | 0 | 0.0000000 | 52 | 0 | 0 |
| order:ord-unk-11c3e801 | 3 | 1 | 0 | 0 | 0.0000000 | 24368 | 1 | 0 |
| order:ord-unk-21a31bcd | 3 | 1 | 3076 | 1529 | 0.0013788 | 50020 | 1 | 0 |
| order:ord-unk-2de38b89 | 4 | 1 | 9944 | 6072 | 0.0628928 | 80252 | 2 | 0 |
| order:ord-unk-30c9a983 | 4 | 1 | 4644 | 1275 | 0.0014616 | 98609 | 2 | 0 |
| order:ord-unk-31615a1c | 4 | 1 | 3228 | 1870 | 0.0016062 | 65332 | 2 | 0 |
| order:ord-unk-36afbe88 | 4 | 1 | 10548 | 5432 | 0.0587440 | 57323 | 2 | 0 |
| order:ord-unk-396a3c0e | 3 | 1 | 338 | 631 | 0.0004293 | 110889 | 1 | 0 |
| order:ord-unk-5e12fd95 | 4 | 1 | 9980 | 5703 | 0.0599232 | 57962 | 2 | 0 |
| order:ord-unk-648d69f2 | 4 | 1 | 7232 | 2723 | 0.0027186 | 89948 | 2 | 0 |
| order:ord-unk-906827fb | 4 | 1 | 7082 | 2352 | 0.0024735 | 49617 | 2 | 0 |
| order:ord-unk-a46d7290 | 4 | 1 | 6567 | 2697 | 0.0026033 | 34512 | 2 | 0 |
| order:ord-unk-bd72427c | 3 | 1 | 0 | 0 | 0.0000000 | 17480 | 1 | 0 |

## By Model

| Model | Ledger rows | Unique runs | Input tokens | Output tokens | Recorded cost USD | Duration ms total | Estimated rows | Routing switches |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| deterministic-change-parser | 5 | 5 | 0 | 0 | 0.0000000 | 97766 | 5 | 0 |
| deterministic-discovery-fallback | 6 | 5 | 0 | 0 | 0.0000000 | 113828 | 6 | 0 |
| deterministic+mutation | 50 | 32 | 0 | 0 | 0.0000000 | 251747 | 0 | 0 |
| gemini-3-flash-preview | 5 | 4 | 13397 | 3961 | 0.0043861 | 478104 | 5 | 0 |
| gemini-3.5-flash | 0 | 0 | 0 | 0 | 0.0000000 | 0 | 0 | 1 |
| gemini-3.5-flash-lite | 35 | 18 | 217780 | 40974 | 0.0563396 | 1457417 | 35 | 7 |
| none | 60 | 37 | 0 | 0 | 0.0000000 | 419970 | 0 | 0 |
| nvidia/nemotron-3-ultra-550b-a55b:free | 4 | 2 | 48506 | 19977 | 0.0046356 | 551232 | 4 | 3 |
| openai/gpt-4.1 | 26 | 10 | 644645 | 123390 | 1.8406948 | 1724554 | 26 | 0 |
| openai/gpt-4.1-mini | 3 | 3 | 1419 | 1724 | 0.0033260 | 36868 | 3 | 0 |
| policy-defaults | 19 | 19 | 0 | 0 | 0.0000000 | 114994 | 19 | 0 |

## Routing Switch Comparison Fields

Historical switch rows missing each before/after field: beforeCostUsd=11, afterCostUsd=11, beforeDurationMs=11, afterDurationMs=11. These are labeled `not_recorded_in_historical_run` in JSON; they are not reconstructed from prose effects.

| Run | Stage | From model | To model | Before cost USD | After cost USD | Before duration ms | After duration ms |
|---|---|---|---|---|---|---|---|
| 01a279dd-d6a4-7445-bcf5-e48b9c8109d1 | discovery-plan | nvidia/nemotron-3-ultra-550b-a55b:free | gemini-3.5-flash-lite | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run |
| 01a27a15-52ac-7751-828e-6f3e9e15e82f | discovery-plan | nvidia/nemotron-3-ultra-550b-a55b:free | gemini-3.5-flash-lite | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run |
| s-2ffd0fa1 | discovery-plan | gemini-3-flash-preview | gemini-3.5-flash-lite | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run |
| s-2ffd0fa1 | discovery-mold | gemini-3-flash-preview | gemini-3.5-flash-lite | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run |
| 01a27e6d-728a-7750-b5dc-079256960b9d | discovery-plan | gemini-3-flash-preview | gemini-3.5-flash-lite | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run |
| 01a27e6d-728a-7750-b5dc-079256960b9d | discovery-mold | gemini-3-flash-preview | gemini-3.5-flash-lite | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run |
| 01a27e6d-728a-7750-b5dc-079256960b9d | change-policy-parse | gemini-3-flash-preview | gemini-3.5-flash-lite | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run |
| s-6545b276 | discovery-plan | gemini-3-flash-preview | gemini-3.5-flash | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run |
| 01a28a44-3584-743c-8e5d-56ecb430a1ef | discovery-mold | anthropic/claude-sonnet-4.6 | nvidia/nemotron-3-ultra-550b-a55b:free | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run |
| 01a28a44-3584-743c-8e5d-56ecb430a1ef | implement-generic-worker | anthropic/claude-sonnet-4.6 | nvidia/nemotron-3-ultra-550b-a55b:free | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run |
| 01a28a44-3584-743c-8e5d-56ecb430a1ef | implement-generic-worker | anthropic/claude-sonnet-4.6 | nvidia/nemotron-3-ultra-550b-a55b:free | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run | not_recorded_in_historical_run |
