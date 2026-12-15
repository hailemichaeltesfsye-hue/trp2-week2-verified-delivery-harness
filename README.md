# Copperline Verified Delivery Harness (TRP2 Week 2)

An autonomous MCP-native software factory harness built for **Sim Hours** (`Factory contract v1`). Given a client build order (`submit_order`), the harness discovers requirements from domain people and policy docs, synthesizes a structured Mold, compiles/generates a candidate product worker, gates promotion behind an isolated Holdout Examiner with mutation & idempotency tests, promotes live traffic via blue-green port switching, and records end-to-end provenance.

## Repository Links
- **Harness Repo (owner-owned):** `https://github.com/hailemichaeltesfsye-hue/trp2-week2-verified-delivery-harness`
- **Product Repos (bot-owned):** Auto-created per order under `Hailemichaeltesfaye-bot`

## Front-Door Endpoints & MCP Tools
- `POST /mcp` (and `/` alias): Streamable HTTP MCP server exposing `describe`, `submit_order`, `order_status`, and `deliver` (verified via HMAC/Bearer when `SIMHOURS_SIGNING_SECRET` is configured).
- `POST /hooks/:productId`: Standard Webhooks endpoint (`webhook-id` deduplication + signature verification).
- `GET /health`: Readiness check (`{ ok: true, contract_version: "1" }`).
- **Relay Mode:** When `SIMHOURS_RELAY_KEY` is set, `src/front-door/relayClient.ts` polls `/api/mcp/relay` and dispatches `submit_order`, `deliver`, `order_status`, and webhooks concurrently.

## Quickstart & Verification
```bash
cp .env.example .env
npm install
npm run build       # TypeScript compilation (tsc)
npm run dev         # Start front-door + relay worker on PORT=3000
```

Local verification suites (run against a live `npm run dev` instance on `127.0.0.1:3000`):
```bash
npm run smoke:frontdoor   # Verifies MCP tools, describe(), and order idempotency
npm run sim:halden        # End-to-end Halden Trail E1-E10 + prompt injection + 1.1.0 change order
npm run sim:unknown       # End-to-end unknown domain (Kestrel Lab) LLM worker generation
```

Container build (`linux/amd64` for Sim Hours Sandbox):
```bash
docker build --platform linux/amd64 -t copperline-harness:latest .
```

## Documentation
- [DESIGN.md](./DESIGN.md) ? Architecture, discovery/build/examiner loop, blue-green switching, model routing, and crash recovery.
- [RELEASES.md](./RELEASES.md) ? Verified product release history (`new_product` & `change` orders).
- [RESULTS.md](./RESULTS.md) ? Observed Sim Hours Halden Trail runs (`35 -> 47 -> 58`) and local verification results.
- [CLAIMS.md](./CLAIMS.md) ? Evidence-backed claims matrix distinguishing Sim Hours observed runs from post-run local verifications.
