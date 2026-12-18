# Copperline Verified Delivery Harness

**An autonomous, provenance-backed software factory implementing the Sim Hours Factory Contract (`v1`).**

The **Copperline Verified Delivery Harness** (`copperline-verified-delivery-harness`) receives `new_product` and `change` orders via MCP and HTTP, discovers an unseen client's world tools, schemas, policies, and stakeholders, synthesizes and verifies isolated Node.js workers behind a mutation-tested holdout gate, promotes releases via zero-downtime blue-green cutover, and records full audit provenance across Git commits, JSONL ledgers, conversation logs, and delivery traces.

---

## Key Capabilities

- **Factory MCP Front Door & Concurrent Relay (`src/index.ts`, `src/front-door/`):**
  - Exposes `describe`, `submit_order`, `order_status`, and `deliver` over Streamable HTTP MCP (`/mcp`, `/`), Standard Webhooks (`/hooks/:productId`), and `/health`.
  - Runs a dual-client Sim Hours relay loop (`pollClient` + `replyClient` with parallel `endpoint_inbox_ack` and asynchronous dispatch) so slow deliveries or mid-shift builds never stall incoming requests.
  - Enforces dual-layer HMAC/Standard-Webhooks verification and `product_id:request_id` idempotent replay caching.
- **Autonomous World Discovery (`src/discovery/discoverer.ts`):**
  - Dynamically inspects `worldClient.listTools()` JSON schemas, reads up to 20 `policy_*` pages (re-reading on `change` orders), and interviews all client personas (`ask_person` / `world_ask`, up to 48 questions on `new_product`).
  - Synthesizes a structured **Product Mold** (`mold.json` + `MOLD.md`) separating verified rules, explicit `[DEFAULT]` assumptions with reasons, architectural decisions, and schema-verified money unit inference (`money_in_cents`).
- **Dual-Mode Worker Synthesis (`src/builder/`):**
  - **Halden Policy Compiler (`haldenPolicyBuilder.ts`):** Deterministic financial arithmetic (minor units), UTC day-window calculations from `virtual_now`, per-ticket policy pinning across mid-shift changes, and bounded NLU extraction inside `<UNTRUSTED_CUSTOMER_TEXT>`.
  - **Generic Domain Codegen (`workerBuilder.ts`):** Synthesizes pure Node.js 24 ESM workers for arbitrary unseen domains from `mold.json` + full tool schemas, using lock-free concurrency (`inFlightByKey` deduplication with atomic `withState` reads/writes), automatic `node --check` syntax self-repair, and `28 KB` domain-code context carry-over on `change` orders.
  - **Hardened Worker Runtime (`mcpRuntimeSnippet.ts`):** Built-in `WorldAppMcpClient` with 25s request timeouts, `502/503/504`/timeout retries, nested `.data`/`.result`/`.response` envelope unwrapping, atomic `temp + rename` state persistence, and multi-provider `callNluJson`.
- **Isolated Holdout Examiner & Mutation Gate (`src/examiner/examiner.ts`):**
  - Generates holdout suites strictly outside product repositories (`workdir/holdout-checks/<productId>/suite-<version>.json`) and persists structured audit reports (`workdir/examiner-reports/<productId>-<version>.json`).
  - Enforces 100% rule-to-check coverage, `repeat_k >= 2` idempotency verification on money-moving/approval rules, prompt-injection guardrails, and planted-bug mutation checks before promotion.
- **Blue-Green Cutover & Crash Recovery (`src/deploy/runtimeManager.ts`, `src/index.ts`):**
  - Boots candidate workers on fresh loopback ports, verifies `/healthz` and the Holdout Examiner gate, promotes traffic atomically while draining the prior slot (`30s` max), and persists live state to `workdir/state/frontdoor-state.json` for automatic startup recovery.
- **Multi-Provider LLM Router (`src/llm/modelRouter.ts`):**
  - Routes across Sim Hours `model_gateway` first, then configurable direct `.env` providers (`anthropic`, `openai`, `openrouter`, `gemini`) via `LLM_PROVIDER_ORDER`, enforcing per-run USD budget guardrails, kill-switch checks, and truncation rejection (`finishReason !== 'STOP'`).
- **Provenance & Artifact Exporter (`src/git/`, `src/storage/`, `scripts/exportArtifacts.ts`):**
  - Creates per-product Git repositories (`issues`, stage commits, releases) with optional bot publishing to GitHub, and logs immutable JSONL ledgers, discovery transcripts, and delivery traces.

---

## Architecture & Pipeline Flow

```mermaid
flowchart TD
    A[Sim Hours Relay / HTTP Client / Webhooks] --> B[Front Door: Express + MCP + Auth + Replay Cache]
    B --> C[submit_order / change order]
    C --> D[1. analyse: World Discovery & Policy Pages]
    D --> E[2. plan: mold.json + MOLD.md + PLAN.md]
    E --> F{Domain Router}
    F -->|Halden Tools| G1[halden-policy-compiler]
    F -->|Unseen Domain| G2[pi-routed-llm-codegen + Syntax Self-Repair]
    G1 --> H[3. implement: worker.mjs + Git Commit]
    G2 --> H
    H --> I[4. evaluate: Isolated Holdout Examiner + Planted-Bug Mutants]
    I -->|Fail| F
    I -->|Pass| J[5. deploy: Blue-Green Cutover + Drain + World Callback]
    B -->|deliver / webhook| K[Active Worker Slot]
    K --> L[World MCP App Tools]
```

---

## Module Reference

| Path | Responsibility |
|---|---|
| `src/index.ts` | Express front door (`/mcp`, `/`, `/health`, `/hooks/:productId`), order orchestration, worker env forwarding, scoped delivery cache, startup worker restoration |
| `src/front-door/mcpServer.ts` | Factory Contract `v1` MCP tool registrations (`describe`, `submit_order`, `order_status`, `deliver`) |
| `src/front-door/relayClient.ts` | Concurrent Sim Hours relay client (dedicated `pollClient` & `replyClient`, parallel inbox ack, reply caching) |
| `src/auth/simhoursAuth.ts` | HMAC-SHA256 Sim Hours request & Standard Webhooks (`whsec_*`) signature verification |
| `src/world/worldClient.ts` | World MCP client (`view`/`world_brief`, `ask_person`/`world_ask`, `mark_build_complete`, `report_change_live`, transient retries) |
| `src/discovery/discoverer.ts` | Role-aware discovery planner, `policy_*` reader, Mold synthesizer, `change`-order rule merging, money-unit inference |
| `src/builder/workerBuilder.ts` | Domain selector, generic ESM codegen prompt, `change`-order code extraction, `export`/`import` sanitization, `node --check` repair loop |
| `src/builder/haldenPolicyBuilder.ts` | Deterministic Halden Trail policy compiler and worker generator |
| `src/builder/mcpRuntimeSnippet.ts` | Shared worker bootstrap: atomic `withState`, `WorldAppMcpClient` (25s timeout + envelope unwrap), multi-provider `callNluJson`, HTTP `/healthz` + `/deliver` |
| `src/llm/modelRouter.ts` | Multi-provider LLM router (`gateway`, `anthropic`, `openai`, `openrouter`, `gemini`), model pricing table, budget/kill-switch guardrails |
| `src/examiner/examiner.ts` | Isolated holdout suite builder, `repeat_k >= 2` money checks, planted-bug mutation checks, audit report writer |
| `src/deploy/runtimeManager.ts` | Blue-green worker process lifecycle manager (free-port spawn, `/healthz` probe, atomic slot promotion, 30s drain) |
| `src/pipeline/stageLoop.ts` | Stage runner binding each pipeline step to a Git commit and JSONL ledger entry |
| `src/git/productRepo.ts` & `githubBot.ts` | Per-product Git repository initialization, issue tracking, stage commits, and GitHub bot repo creation/push |
| `src/storage/artifacts.ts` | Writes `ledger/`, `conversations/`, `deliveries/`, `releases/`, and `RELEASES.md` under `SIMHOURS_WORKDIR` |
| `scripts/exportArtifacts.ts` | Secret-redacting artifact exporter and verified summary table generator for Final 3 submission |

---

## Repository Structure

```text
.
├── .dockerignore
├── .env.example
├── .gitignore
├── CLAIMS.md
├── DESIGN.md
├── Dockerfile
├── README.md
├── RELEASES.md
├── RESULTS.md
├── package.json
├── package-lock.json
├── tsconfig.json
├── scripts/
│   ├── exportArtifacts.ts
│   ├── sim-halden-local.ts
│   ├── sim-unknown-local.ts
│   ├── smoke-frontdoor.js
│   └── smoke-frontdoor.ts
└── src/
    ├── index.ts
    ├── auth/simhoursAuth.ts
    ├── builder/
    │   ├── haldenPolicyBuilder.ts
    │   ├── mcpRuntimeSnippet.ts
    │   └── workerBuilder.ts
    ├── deploy/runtimeManager.ts
    ├── discovery/discoverer.ts
    ├── examiner/examiner.ts
    ├── front-door/
    │   ├── mcpServer.ts
    │   └── relayClient.ts
    ├── git/
    │   ├── githubBot.ts
    │   └── productRepo.ts
    ├── llm/modelRouter.ts
    ├── pipeline/stageLoop.ts
    ├── storage/artifacts.ts
    └── world/worldClient.ts
```

Runtime artifacts (`dist/`, `node_modules/`, `workdir/`, `.env`) are excluded from version control by `.gitignore`.

---

## Setup & Configuration

1. **Install and compile:**
   ```sh
   npm install
   npm run build
   ```

2. **Configure environment:** Copy `.env.example` to `.env` (never commit `.env` or real secrets):
   ```sh
   cp .env.example .env
   ```

| Variable | Purpose |
|---|---|
| `PORT` | Front-door HTTP/MCP port (default `3000`). |
| `SIMHOURS_WORKDIR` | Working directory for product repos, state, ledgers, and holdout reports (default `./workdir`). |
| `SIMHOURS_SIGNING_SECRET` / `SIMHOURS_REGISTRATION_SECRET` | Secrets for verifying Sim Hours MCP and Standard Webhooks signatures. |
| `SIMHOURS_RELAY_KEY` / `SIMHOURS_RELAY_URL` | Enables and targets the Sim Hours MCP relay loop when configured. |
| `HARNESS_REPO_URL` | Repository URL reported by `describe`. |
| `HARNESS_GITHUB_TOKEN` / `HARNESS_GITHUB_OWNER` / `HARNESS_GITHUB_GIT_EMAIL` / `HARNESS_GITHUB_AUTO_PUSH` | Optional GitHub bot credentials for creating and pushing per-product repositories. |
| `LLM_PROVIDER_ORDER` | Optional comma-separated provider priority (e.g. `gateway,openrouter,gemini` or `gateway,anthropic,openai,openrouter,gemini`). |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_STRONG_MODEL` / `OPENAI_FAST_MODEL` | Optional direct OpenAI routing (defaults: `gpt-4.1`, `gpt-4.1-mini`). |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_BASE_URL` / `ANTHROPIC_STRONG_MODEL` / `ANTHROPIC_FAST_MODEL` | Optional direct Anthropic routing (defaults: `claude-sonnet-4-20250514`, `claude-haiku-4-5-20251001`). |
| `OPENROUTER_API_KEY` / `OPENROUTER_BASE_URL` / `OPENROUTER_STRONG_MODEL` / `OPENROUTER_FAST_MODEL` | Optional OpenRouter routing (falls back to free tier unless strong/fast models are specified). |
| `GEMINI_API_KEY` / `GEMINI_STRONG_MODEL` / `GEMINI_FAST_MODEL` / `GEMINI_MODEL` | Optional Google Gemini routing (`gemini-3.5-flash-lite` -> `gemini-3-flash-preview` -> `gemini-3.5-flash`). |

> When `submit_order` supplies `model_gateway`, the harness automatically prioritizes it ahead of direct `.env` providers and forwards fast-model credentials into spawned workers.

---

## Running, Testing & Docker

| Command | Description |
|---|---|
| `npm run dev` | Start development server directly with `tsx src/index.ts`. |
| `npm run build` | Compile TypeScript sources into `dist/`. |
| `npm start` | Run compiled production front door (`node dist/index.js`). |
| `npm run smoke:frontdoor` | Exercise MCP tool listing, `describe`, `submit_order`, `order_status`, and idempotent `deliver`. |
| `npm run sim:halden` | Run full local Halden Trail scenario (`E1`–`E10`, prompt injection, duplicate approval, `1.0.0` -> `1.1.0` holiday change). |
| `npm run sim:unknown` | Run unseen-domain simulation (`Kestrel Lab` generic LLM codegen, holdout gate, `schedule.*` batch + approval routing). |
| `npm run export:artifacts -- --dry-run` | Summarize verified ledgers, releases, deliveries, and examiner reports from `SIMHOURS_WORKDIR` without writing files. |
| `npm run export:artifacts` | Export secret-redacted `ledger/`, `conversations/`, `deliveries/`, and `examiner-reports/` artifacts to repo root. |

### Container Build (`linux/amd64`)

The multi-stage [Dockerfile](./Dockerfile) compiles TypeScript in `node:24-slim`, installs production dependencies plus `git` and `ca-certificates`, and runs on `PORT=3000` with `SIMHOURS_WORKDIR=/tmp/simhours-workdir`:

```sh
docker build --platform linux/amd64 -t copperline-harness:latest .
docker run --rm -p 3000:3000 --env-file .env copperline-harness:latest
```

---

## Verification & Supporting Documentation

- **Local verification recorded:** `npm run build`, `npm run sim:halden` (`1.0.0` -> `1.1.0` change order + audit assertions), `npm run sim:unknown` (`Kestrel Lab` generic worker + holdout/mutation checks), and `npm run export:artifacts -- --dry-run` have been exercised locally against isolated server instances.
- **Pending final verification:** Full end-to-end live Sim Hours unseen-scenario execution and containerized `linux/amd64` runtime evaluation.
- **Supporting files:** [DESIGN.md](./DESIGN.md) (architecture & trade-offs), [RELEASES.md](./RELEASES.md) (release SHAs & timestamps), [RESULTS.md](./RESULTS.md) (recorded run metrics), and [CLAIMS.md](./CLAIMS.md) (claim-to-evidence matrix).
