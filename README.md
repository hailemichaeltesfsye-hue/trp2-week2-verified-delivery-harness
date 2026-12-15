# Copperline Verified Delivery Harness

The **Verified Delivery Harness** (`copperline-factory-relay`) is a TypeScript service that accepts software-factory orders through the Sim Hours Factory MCP contract, discovers a client's world and policies, builds a product worker, verifies it, and promotes an accepted release. Product behavior is served by separate workers; the harness coordinates discovery, build history, deployment, and delivery.

## Overview & Core Concept

The front door implements the Sim Hours Factory MCP tools:

- `describe` reports the harness contract and capabilities.
- `submit_order` accepts a `new_product` or `change` order and queues its pipeline.
- `order_status` reports an order's current state and stage.
- `deliver` sends a request or event to the active worker for a product.

After an order arrives, the harness connects to the supplied world MCP server and discovers its tools and schemas, world brief, people, and (when available) policy pages. It asks discovered people questions, records the answers, and synthesizes a product Mold containing discovered tools, rules, defaults, decisions, and policy material. Discovery and products use the order's `virtual_now` value for domain time.

Each product gets its own Git repository under the configured work directory. When GitHub publishing is enabled, the GitHub bot can create and push a corresponding product repository under its configured owner. Build stages commit the product artifacts and record release provenance. A candidate worker must start successfully and pass the isolated Holdout Examiner before it is promoted. Promotion reports the completed build or live change to the world MCP server.

Change orders rebuild the product as a new version while an existing version may still be serving traffic. The runtime manager switches new requests to the promoted worker and lets the previous worker drain its in-flight deliveries. The Halden worker records the effective policy for a ticket when first handling it, so subsequent events for that ticket continue to use that policy across a mid-shift change.

The front door persists order and product metadata, delivery and webhook replay caches, and related state in `workdir/state/frontdoor-state.json`. On startup it loads that state and attempts to restart workers for live products. Each product worker separately persists delivery and policy state in its product repository.

## Architecture & End-to-End Flow

```text
 Sim Hours Relay                 Client / webhook
       |                                |
       +---------------+----------------+
                       v
          Front door: MCP + HTTP + auth
              |                  |
              |                  +--> Relay loop (when configured)
              |                           |
              +---------------------------+
                       |
           submit_order / change order
                       v
            Discovery and world client
       tools + schemas + people + policies
                       |
                       v
           Mold, plan, and product repo
                       |
                       v
             Worker builder and compiler
                       |
                       v
            Isolated Holdout Examiner
                 |             |
              reject         pass
                 |             v
                 +----> Runtime manager
                         candidate worker
                              |
                       promote / drain
                              |
       deliver / webhook ---> active worker
                              |
                    world MCP tools as needed
```

The main implementation modules are:

- `src/index.ts` — Express front door, MCP transport and runtime wiring, order processing, delivery routing, webhook handling, persistence, and worker restoration. The MCP endpoint is available at `/mcp` and `/`; `/health` is the health route and `/hooks/:productId` receives product webhooks.
- `src/front-door/mcpServer.ts` — Defines the four Factory MCP tools and their input schemas.
- `src/front-door/relayClient.ts` — Connects to the configured relay, polls and acknowledges inbox items, and dispatches tool calls and webhooks without waiting for one item to finish before polling again.
- `src/world/worldClient.ts` — Connects to the supplied world MCP server, lists and calls its tools, and reports completed builds or live changes.
- `src/discovery/discoverer.ts` — Reads world details, people, policy pages, and tool schemas; conducts discovery; and writes the Mold and conversation artifacts.
- `src/builder/haldenPolicyBuilder.ts` — Compiles the Halden workflow into a deterministic policy-driven worker, including policy-specific ticket handling.
- `src/builder/workerBuilder.ts` — Selects the Halden compiler for the Halden tool domain, or routed model code generation for other discovered domains; checks generated JavaScript with Node.
- `src/builder/mcpRuntimeSnippet.ts` — Supplies generated workers with their MCP client, persistent state helpers, transient request retries, NLU helper, and local HTTP delivery/health server.
- `src/llm/modelRouter.ts` — Routes model requests through configured gateways and available Gemini or OpenRouter providers, with run budget and kill-switch handling.
- `src/pipeline/stageLoop.ts` — Wraps stages with product-repository commits and a JSONL ledger record for success or failure.
- `src/examiner/examiner.ts` — Builds and runs isolated holdout checks, repeat-request checks, and mutation checks against the candidate worker.
- `src/deploy/runtimeManager.ts` — Starts a candidate worker on a loopback port, waits for its health check, routes deliveries, promotes candidates, and drains replaced workers.
- `src/git/productRepo.ts` and `src/git/githubBot.ts` — Manage per-product Git repositories, issues, commits, and optional GitHub repository creation and publishing.
- `src/storage/artifacts.ts` — Writes stage ledger, conversation, delivery, and release artifacts beneath the work directory.
- `src/auth/simhoursAuth.ts` — Verifies Sim Hours request signatures and Standard Webhooks signatures.

## Repository Structure

The following is the checked-in source and documentation layout:

```text
.
|-- .dockerignore
|-- .env.example
|-- .gitignore
|-- CLAIMS.md
|-- DESIGN.md
|-- Dockerfile
|-- package.json
|-- package-lock.json
|-- README.md
|-- RELEASES.md
|-- RESULTS.md
|-- tsconfig.json
|-- scripts/
|   |-- sim-halden-local.ts
|   |-- sim-unknown-local.ts
|   |-- smoke-frontdoor.js
|   `-- smoke-frontdoor.ts
`-- src/
    |-- index.ts
    |-- auth/
    |   `-- simhoursAuth.ts
    |-- builder/
    |   |-- haldenPolicyBuilder.ts
    |   |-- mcpRuntimeSnippet.ts
    |   `-- workerBuilder.ts
    |-- deploy/
    |   `-- runtimeManager.ts
    |-- discovery/
    |   `-- discoverer.ts
    |-- examiner/
    |   `-- examiner.ts
    |-- front-door/
    |   |-- mcpServer.ts
    |   `-- relayClient.ts
    |-- git/
    |   |-- githubBot.ts
    |   `-- productRepo.ts
    |-- llm/
    |   `-- modelRouter.ts
    |-- pipeline/
    |   `-- stageLoop.ts
    |-- storage/
    |   `-- artifacts.ts
    `-- world/
        `-- worldClient.ts
```

Local generated or dependency directories such as `dist/`, `node_modules/`, and `workdir/` are ignored by Git. A local `.env` file is also ignored; it is not part of the checked-in layout.

## Setup, Configuration & Running

Copy `.env.example` to `.env` and set only the credentials and options needed for the integrations you use. The example contains placeholders, not credentials:

| Variable | Purpose |
|---|---|
| `PORT` | Port for the front-door HTTP server. |
| `SIMHOURS_SIGNING_SECRET` | Secret used to authenticate Sim Hours requests; the registration secret is used as a fallback. |
| `SIMHOURS_RELAY_KEY` | Enables relay polling when set. |
| `SIMHOURS_REGISTRATION_SECRET` | Fallback request secret and secret used by the local smoke scripts. |
| `HARNESS_REPO_URL` | Harness repository URL reported by `describe` and used as a repository URL fallback. |
| `HARNESS_GITHUB_TOKEN` | Token used by the GitHub bot for product repository operations. |
| `HARNESS_GITHUB_OWNER` | Configured owner for bot-created product repositories. |
| `HARNESS_GITHUB_GIT_EMAIL` | Git author email for product repository commits. |
| `HARNESS_GITHUB_AUTO_PUSH` | Controls automatic GitHub publishing; the example enables it when the bot is otherwise configured. |
| `GEMINI_API_KEY` | Enables Gemini model routing. |
| `OPENROUTER_API_KEY` | Enables OpenRouter model routing. |

If both request secrets are unset, the front door logs a warning and permits requests in bootstrap mode. Keep credentials in the ignored local `.env` file or the deployment environment; do not put real secrets in `.env.example`.

Install dependencies, compile, and run the development server:

```sh
npm install
npm run build
npm run dev
```

The scripts defined in `package.json` are:

| Script | What it runs |
|---|---|
| `npm run dev` | Runs `src/index.ts` with `tsx`. |
| `npm run build` | Compiles TypeScript with `tsc` into `dist/`. |
| `npm start` | Runs the compiled `dist/index.js`. |
| `npm run smoke:frontdoor` | Calls the local MCP front door to exercise tool listing, `describe`, order submission and status, and repeated submission and delivery requests. |
| `npm run sim:halden` | Runs the local Halden Trail scenario harness. |
| `npm run sim:unknown` | Runs the local unknown-domain scenario harness. |

The smoke and simulation scripts expect a running front door; the smoke script defaults to `http://localhost:3000/mcp`. `SMOKE_URL` can override that URL, and the scripts use `SIMHOURS_REGISTRATION_SECRET` when signing local requests.

The Dockerfile builds and runs on `linux/amd64`, compiles in a Node 24 slim builder stage, and installs production dependencies in the runtime stage. Build it with:

```sh
docker build --platform linux/amd64 -t copperline-harness:latest .
```

## Engineering Hardening & Root-Cause Fixes

Recent commits and the current implementation document these corrections:

- Ticket and order lookup now uses the ticket-fetch and order-search tools rather than relying only on fields embedded in delivery text. Order extraction handles nested response envelopes and line collections represented as arrays or keyed objects.
- Tool argument mapping follows discovered input-schema properties instead of assuming argument names. Parsing handles nested world response envelopes, while the Halden change parser uses targeted patterns to extract policy-window, bonus, and approval-limit values. Discovery unwraps nested policy-list and policy-read results before extracting policy pages.
- Model routing was updated to use the configured Gemini model with `gemini-3.5-flash-lite` and `gemini-3.5-flash` candidates, replacing the obsolete Gemini model path noted in the run records.
- World-tool clients retry transient HTTP and transport failures, including gateway and service-unavailable responses.
- Generic worker instructions explicitly account for scheduled batch events by iterating arrays in event payloads, and handle variations in event-name formatting.
- Relay polling acknowledges an inbox item and dispatches its handling asynchronously, so a slow delivery does not block subsequent polling.
- Startup recovery persists front-door state to `workdir/state/frontdoor-state.json` and restores live product workers from their saved product repository files.
- Product candidates are tested before promotion; on a failed holdout, the pipeline can provide failure details to a rebuilt candidate before rejecting the order.

## Verification Status

**Recorded as verified locally:** `RESULTS.md` records a successful TypeScript build, local Halden and unknown-domain simulations, and front-door worker restoration after a restart. `RELEASES.md` records local product release artifacts, including a Halden change release. The scripts under `scripts/` are the corresponding local smoke and simulation entry points. These are repository-recorded results, not tests run as part of this README update.

**Still pending in the repository's results record:** full runtime testing of the `linux/amd64` container and the upcoming final scenario runs. The Dockerfile and build command are present, but that is not evidence that a complete container runtime scenario has been exercised.

For design details and supporting records, see [DESIGN.md](./DESIGN.md), [RELEASES.md](./RELEASES.md), [RESULTS.md](./RESULTS.md), and [CLAIMS.md](./CLAIMS.md).
