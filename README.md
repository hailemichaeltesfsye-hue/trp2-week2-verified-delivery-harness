# Copperline Verified Delivery Harness

This repository implements a staged software factory for the Sim Hours Factory Contract. It accepts product and change orders, discovers an unfamiliar client's tools and rules, builds a worker, evaluates it, deploys a version, and records the work as source-controlled product repositories plus JSON/JSONL evidence.

## What the repository does

1. **Front door and relay.** The Express/MCP front door accepts `describe`, `submit_order`, `order_status`, and `deliver`, plus health and webhook routes. `submit_order` persists an accepted record and starts pipeline work in the background. The relay uses separate poll and reply clients, acknowledges inbox messages without waiting for the build, dispatches independent work, and applies jittered exponential polling backoff with `Retry-After` support. See [src/index.ts](./src/index.ts), [src/front-door/mcpServer.ts](./src/front-door/mcpServer.ts), and [src/front-door/relayClient.ts](./src/front-door/relayClient.ts).
2. **Discovery and planning.** The discovery stage reads tool schemas and policies, asks client personas questions, and records a Product Mold with rules, assumptions, and tool metadata. See [src/discovery/discoverer.ts](./src/discovery/discoverer.ts).
3. **Build routing.** The builder selects the deterministic Halden policy compiler for that domain and generic LLM worker generation for other discovered domains. The generic worker is checked with ESLint `no-undef` and Node syntax checking before it proceeds. The model router tries configured providers in order; the stage ledger records the selected model and harness, while provider-switch rows are recorded only for fallback transitions. See [src/builder/workerBuilder.ts](./src/builder/workerBuilder.ts), [src/builder/haldenPolicyBuilder.ts](./src/builder/haldenPolicyBuilder.ts), and [src/llm/modelRouter.ts](./src/llm/modelRouter.ts).
4. **Examiner gate.** A candidate worker is health-checked and evaluated against generated rule probes, an injection probe, a non-mutating runtime smoke delivery, repeated requests for selected money rules, and simulated mutant outputs. Passing the gate is required for promotion. Rule and injection probes use a fixture that bypasses domain logic; the real smoke case is a harmless empty-payload path. Passing the gate does not establish live business outcome correctness. See [src/examiner/examiner.ts](./src/examiner/examiner.ts) and [CLAIMS.md](./CLAIMS.md).
5. **Deployment and delivery.** A candidate starts on a new loopback port. Promotion changes the active product slot; deliveries already dispatched continue on their captured old slot while it drains for at most 30 seconds. Deliveries dispatched after the slot change use the new version. The old process is then stopped, even if a request exceeded the drain period. An automated integration test records both graceful drain and expected interruption after a short test-only deadline in [evidence/changeover-test.json](./evidence/changeover-test.json). See [src/deploy/runtimeManager.ts](./src/deploy/runtimeManager.ts) and [src/index.ts](./src/index.ts).

## Product repositories and issue records

The GitHub integration creates or reuses product repositories and pushes product commits under the configured bot identity; the local audit found 30 product `origin` URLs owned by `Hailemichaeltesfaye-bot`. Whether each remote was newly created or reused is not recorded for every run. Product issue IDs are **local JSON records**, not GitHub Issue API objects: [src/git/productRepo.ts](./src/git/productRepo.ts) writes `.harness/issues/<issue-id>.json`, while [src/git/githubBot.ts](./src/git/githubBot.ts) handles repository creation/reuse and pushes. The sanitized issue copies and repository mapping are in [product-issues/index.json](./product-issues/index.json) and [product-issues/](./product-issues/).

## Committed evidence snapshot

`npm run export:artifacts` copies sanitized evidence from the configured ignored local work directory. The current snapshot is indexed by [evidence-index.json](./evidence-index.json), which records exported file paths, record counts, and SHA-256 digests of the exported bytes.

| Evidence | Committed location | Count |
|---|---|---:|
| Stage ledger | [ledger/](./ledger/) | 38 files; 213 stage rows |
| Discovery conversations | [conversations/](./conversations/) | 53 files |
| Delivery traces | [deliveries/](./deliveries/) | 30 files; 1,525 rows |
| Examiner reports | [examiner-reports/](./examiner-reports/) | 17 files |
| Release log | [releases/releases.jsonl](./releases/releases.jsonl) | 46 rows |
| Holdout suites | [holdout-checks/](./holdout-checks/) | 17 suites |
| Product molds | [molds/](./molds/) | 33 `mold.json` and 33 `MOLD.md` files |
| Local issue records | [product-issues/](./product-issues/) | 51 records across 34 product directories |

The exporter does not copy local environment secrets, saved runtime state or backups, product Git metadata, or worker runtime state. It validates JSON/JSONL strictly and redacts recognized credential fields and token patterns. The original holdout suites lived in the ignored local work directory, outside the product repositories; sanitized suite copies are now committed under [holdout-checks/](./holdout-checks/). The original work directory remains local and ignored, as configured by [.gitignore](./.gitignore).

Mold rules, defaults, and decisions carry `source_ref` only when their field text is found exactly in a saved conversation question or answer. Otherwise they have `source_ref: null` and an honest `origin` such as `unmatched` or a known `default_fallback`. The deterministic backfill and its linked/unmatched counts are in [evidence/mold-provenance-summary.json](./evidence/mold-provenance-summary.json). It does not claim that all mold fields were sourced from dialogue.

To inspect a run, start with its exact delivery file in [deliveries/](./deliveries/), then use [evidence-index.json](./evidence-index.json) for row counts, status/version totals, latency statistics, and summary-marker counts. Trace a release commit to its stage, issue record, run, order, and recorded model in [RELEASES.md](./RELEASES.md); inspect the matching mold in [molds/](./molds/), suite in [holdout-checks/](./holdout-checks/), and examiner report in [examiner-reports/](./examiner-reports/). Reconciliation by stage, order/change, and model is linked from [RESULTS.md](./RESULTS.md) and stored in [evidence/ledger-reconciliation.md](./evidence/ledger-reconciliation.md).

## Verification commands

| Command | Purpose |
|---|---|
| `npm run build` | TypeScript compile (`tsc`) |
| `npm run smoke:frontdoor` | Local front-door MCP and idempotency smoke |
| `npm run sim:halden` | Local Halden policy simulation |
| `npm run sim:unknown` | Local generic-domain simulation |
| `npm run test:changeover` | Start local worker processes and test live slot promotion, in-flight drain, and drain timeout |
| `npm run summarize:ledger` | Reconcile committed ledger stage/order/model groups and routing-switch fields |
| `npm run backfill:mold-provenance` | Add source references only for exact saved-conversation field matches |
| `npm run index:artifacts` | Re-index current committed evidence without recopying molds from the ignored work directory |
| `npm run export:artifacts -- --dry-run` | Strictly validate source evidence and summarize without writing |
| `npm run export:artifacts` | Export sanitized evidence and regenerate the release traceability table |

Historical run evidence and verification status are in [RESULTS.md](./RESULTS.md). Design and runtime boundaries are in [DESIGN.md](./DESIGN.md); claim-level support and known gaps are in [CLAIMS.md](./CLAIMS.md).
