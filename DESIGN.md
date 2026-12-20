# Design: Copperline Verified Delivery Harness

## Pipeline

```text
Sim Hours relay / MCP / HTTP / webhook
                 |
                 v
Front door: authenticate, deduplicate, persist accepted order
                 |
                 v
analyse -> discover tools, policies, and people
plan    -> write Product Mold and implementation plan
implement -> choose deterministic Halden builder or generic worker builder
evaluate  -> health check, holdout probes, smoke delivery, simulated mutants
deploy    -> promote candidate slot and report release upstream
                 |
                 v
versioned worker -> discovered World MCP tools
```

The orchestrator and front door are implemented in [src/index.ts](./src/index.ts) and [src/pipeline/stageLoop.ts](./src/pipeline/stageLoop.ts). Each tracked stage records a ledger row with the run/order/product, stage, harness, model, token counts, estimated USD cost, duration, outcome, commit SHA, and local issue ID. Release events are written separately to [src/storage/artifacts.ts](./src/storage/artifacts.ts).

## Discovery and build routing

[src/discovery/discoverer.ts](./src/discovery/discoverer.ts) uses discovered MCP tool names and schemas, policy pages, a world brief, and persona answers to construct the Product Mold. The builder routes the known Halden Trail policy shape to [src/builder/haldenPolicyBuilder.ts](./src/builder/haldenPolicyBuilder.ts); other domains use [src/builder/workerBuilder.ts](./src/builder/workerBuilder.ts) and its generated-worker validation/repair path. The generic worker receives discovered tool schemas and is required to use exact tool argument names, preserve domain errors, and avoid turning transport failures into empty records.

Rule/default/decision entries in mold JSON carry `source_ref: { file, turn_index, speaker_or_tool, excerpt }` only when the field text is an exact substring of a saved conversation question or answer. Otherwise the reference is `null`, with `origin: "unmatched"` unless the field was explicitly created as a deterministic fallback. The backfill script inspects committed [conversations/](./conversations/) and [molds/](./molds/); its summary is [evidence/mold-provenance-summary.json](./evidence/mold-provenance-summary.json). It does not treat the mold's `source` label, policy page text, or semantic similarity as a conversation citation. Most historical fields remain unmatched.

The model candidates are assembled by [src/llm/modelRouter.ts](./src/llm/modelRouter.ts). `LLM_PROVIDER_ORDER` overrides the default order; otherwise it is `gateway,anthropic,openai,gemini,openrouter`, or `gateway,anthropic,openai,openrouter,gemini` when a paid OpenRouter model is configured. The ledger records the model and harness, not a provider field on every stage. `ledger/routing-switches.jsonl` records successful fallback transitions, not every initial provider choice. Therefore, a missing switch row does not establish which provider served a first-choice call.

Successful fallback records now include `stage`, `fromModel`, `toModel`, `reason`, and observed before/after cost and duration fields; unavailable observations are `null`. Historical rows lack those fields and the reconciliation marks them `not_recorded_in_historical_run` rather than inferring them from free-text effects. Reconciliation output grouped by stage, order/change, and model is in [evidence/ledger-reconciliation.md](./evidence/ledger-reconciliation.md) and [evidence/ledger-reconciliation.json](./evidence/ledger-reconciliation.json).

The worker's shared World MCP client has a 30-second per-call timeout, up to three attempts for transient errors, and short jittered retry delays. It does not reset a shared client for an individual timeout; it resets only on recognized dead-session/connection errors, with identity checking. See [src/builder/mcpRuntimeSnippet.ts](./src/builder/mcpRuntimeSnippet.ts). The front-door World MCP client uses a 30-second timeout and up to four attempts with exponential backoff and `Retry-After`, as implemented in [src/world/worldClient.ts](./src/world/worldClient.ts). The relay poll loop uses exponential delays from 1 to 30 seconds, jitter, `Retry-After`, and stops on authentication/token-closure failures; see [src/front-door/relayClient.ts](./src/front-door/relayClient.ts).

## Product repositories, issues, and identity

[src/git/githubBot.ts](./src/git/githubBot.ts) creates or reuses a public GitHub product repository and pushes commits when bot credentials are enabled. [src/git/productRepo.ts](./src/git/productRepo.ts) creates a local issue JSON record at `.harness/issues/<issue-id>.json` and uses that identifier in stage commit messages. It does **not** create a GitHub Issue API object. The exported [product-issues/index.json](./product-issues/index.json) maps product IDs to observed `origin` repository slugs and local issue records. Thirty observed remotes are under `Hailemichaeltesfaye-bot`; four product directories have no GitHub remote. The evidence does not distinguish a newly-created remote from a pre-existing remote that the integration reused.

The [RELEASES.md](./RELEASES.md) table joins each release row to a ledger row using commit SHA, run ID, and order ID, then links the recorded local issue file. It records the model/harness chosen in the stage ledger and any matching fallback transition. The raw release log has no distinct release-ID field; its product/version/commit combination is the available release key.

## Examiner checks and limits

[src/examiner/examiner.ts](./src/examiner/examiner.ts) stores original suites and reports in the ignored local work directory, outside the product repository. For this submission, sanitized suite and report copies are committed under [holdout-checks/](./holdout-checks/) and [examiner-reports/](./examiner-reports/). Rule probes and the prompt-injection probe set `__dry_run_fixture: true`; the worker fixture path short-circuits domain logic, so those probes do not prove that the real refund/approval/business action executes correctly. The `CHK-RUNTIME-SMOKE` case uses a real non-mutating delivery but an empty payload; it checks only that this path does not surface a runtime error. Money-rule repeats exercise the same request ID, but do not prove exactly-once side effects if their case short-circuits. The planted mutants are simulated response objects run through assertions, not source-code mutations of the candidate worker.

Accordingly, a report marked `passed` means its generated assertions passed; it is not equivalent to a live domain outcome score. Poor live delivery results in the exported delivery logs demonstrate this gap. In particular, the live R11 refund/approval path was not exercised by these dry-run rule fixtures. See [RESULTS.md](./RESULTS.md) and [CLAIMS.md](./CLAIMS.md).

## Deployment and in-flight traffic

[src/deploy/runtimeManager.ts](./src/deploy/runtimeManager.ts) starts a candidate worker on a fresh loopback port and promotes it by replacing the active slot. A delivery that already captured the previous slot continues there while that slot drains; a delivery dispatched after promotion targets the candidate. The old slot is given up to 30 seconds to reach zero in-flight requests and is then sent `SIGTERM` (followed by `SIGKILL` if it remains alive). There is no cross-version queue at the slot change, so a request exceeding the drain limit can be interrupted. The front door's idempotency cache is keyed by product and request ID, allowing a caller retry to receive the cached result if one was recorded.

The runnable integration test [scripts/testChangeover.ts](./scripts/testChangeover.ts) starts real local worker processes, leaves a slow v1 request in flight across promotion, verifies a fresh request goes to v2, and confirms v1 exits after its request completes. It also constructs a manager with a short test-only drain deadline to show that an overlong request is interrupted while v2 remains available. Its raw result is committed at [evidence/changeover-test.json](./evidence/changeover-test.json). This demonstrates the slot semantics, not a production latency guarantee. Production live-delivery failures and observed timeouts remain in [RESULTS.md](./RESULTS.md).

The front door persists recovery state, including sensitive runtime credentials, in the ignored local work directory. Runtime state, environment secrets, and backups are intentionally excluded from the artifact export and version control; see [.gitignore](./.gitignore).

## Evidence and reproducibility

`npm run export:artifacts -- --dry-run` strictly validates source JSON/JSONL and prints counts without writing. `npm run export:artifacts` copies only the selected evidence directories, product molds, holdout suites, local issue JSON records, and release rows; it does not copy `.env`, state/backups, product `.git` directories, worker runtime state, or unrelated files. JSON/JSONL input errors stop the export rather than silently dropping rows. The sanitized export's file list, row counts, and SHA-256 digests are recorded in [evidence-index.json](./evidence-index.json).

Run `npm run backfill:mold-provenance` after exporting to update exact-match mold references, `npm run summarize:ledger` to create the reconciliation JSON/Markdown, and `npm run index:artifacts` to refresh hashes/counts for the existing committed evidence without recopying molds from the ignored local work directory.

To reproduce the run summaries, parse the per-run files in [deliveries/](./deliveries/) and compare their rows with [evidence-index.json](./evidence-index.json). To follow a build, start with [RELEASES.md](./RELEASES.md), open its linked local issue file, inspect the matching stage ledger and release row, then compare the associated mold, holdout suite, and examiner report. [RESULTS.md](./RESULTS.md) contains only figures supported by these exported records or explicitly labels them as user-reported/unmeasured.
