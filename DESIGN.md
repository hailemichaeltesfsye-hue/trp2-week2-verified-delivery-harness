# Design Document ? Copperline Verified Delivery Harness

## 1. End-to-End Architecture
```
Sim Hours Relay / HTTP / Webhook
        ?
        ?
Front Door (src/index.ts + mcpServer.ts + relayClient.ts)
  ?? Idempotency Cache (deliveryCache + inFlightDeliveries + webhookIdResponseCache)
  ?? Crash Recovery (workdir/state/frontdoor-state.json -> re-spawns live workers)
  ?
Staged Pipeline (src/pipeline/stageLoop.ts)
  1. analyse   -> DiscoveryOrchestrator (src/discovery/discoverer.ts)
  2. plan      -> Mold synthesis -> PLAN.md + mold.json
  3. implement -> Dual-mode Builder (halden-policy-compiler | pi-routed-llm-codegen)
  4. evaluate  -> IsolatedHoldoutExaminer (src/examiner/examiner.ts + mutation checks)
  5. deploy    -> BlueGreenRuntimeManager (src/deploy/runtimeManager.ts) + mark_build_complete / report_change_live
  ?
Provenance & Audit Artifacts (ArtifactStore + ProductRepoManager)
  ?? workdir/ledger/<runId>.jsonl
  ?? workdir/conversations/<runId>_<orderId>.json
  ?? workdir/deliveries/<runId>.jsonl
  ?? Bot-owned GitHub product repo (issues, commits, releases)
```

## 2. Key Engineering Choices & Trade-offs
- **Concurrent Relay Dispatch (`relayClient.ts`):** Early Halden runs suffered availability penalties (`30/46`) because polling `await`ed each delivery sequentially. Refactoring to fire-and-forget `void handleItem(item)` prevents slow deliveries or `change` orders from starving incoming requests.
- **Deterministic Logic vs. Bounded NLU (`haldenPolicyBuilder.ts`):** All money arithmetic (minor units/cents), date-window arithmetic (`utcDayNumber` using `virtual_now` / `delivered_on`), approval thresholds, and idempotency keys are strictly deterministic. An LLM is used only for bounded JSON fact extraction inside `<UNTRUSTED_CUSTOMER_TEXT>` tags, never for policy math or instruction execution.
- **Unknown-Domain Worker Synthesis (`workerBuilder.ts`):** Non-Halden clients (e.g., `Kestrel Lab`, upcoming `Larkspur Pantry`) invoke `pi-routed-llm-codegen` with full `policy_pages`, `discovered_tools` JSON schemas, `raw_qa_answers`, and a 2-attempt repair loop gated by `node --check` and `IsolatedHoldoutExaminer`.
- **Blue-Green & Mid-Shift Consistency (`runtimeManager.ts`, `mcpRuntimeSnippet.ts`):** New candidate versions boot on a fresh loopback port, pass `/healthz` and isolated holdout + mutation gates, and take over traffic while the previous worker drains in-flight requests (`30s` max). Each ticket pins its `effectivePolicy` in `ticketPolicies[ticketId]` on first touch in `runtime-state.json` so open tickets finish under their initial policy while post-change tickets adopt `1.1.0`.
- **Multi-Provider Model Router (`modelRouter.ts`):** Routes across Sim Hours OpenAI/Anthropic gateways (when supplied), Google Gemini (`gemini-3.5-flash-lite` -> `gemini-3.5-flash` with `503` retry), and OpenRouter (`429` 10-minute cooldown), enforcing per-run budget limits and kill-switch checks.
- **Crash Recovery (`src/index.ts`):** Persists `orders`, `productVersions`, `productOrderMeta`, `deliveryCache`, and `webhookIdResponseCache` to `workdir/state/frontdoor-state.json` and restarts live product workers on startup.
