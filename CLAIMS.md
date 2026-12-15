# Claims & Evidence Matrix

| Claim | Status | Concrete Evidence |
|---|---|---|
| Front door exposes `describe`, `submit_order`, `order_status`, `deliver`, `/hooks/:productId`, and `/health` with idempotent replay | **Verified (Local + Sim Hours)** | `src/index.ts`, `src/front-door/mcpServer.ts`, `npm run smoke:frontdoor` |
| Concurrent relay dispatch prevents delivery backpressure from starving orders/webhooks | **Verified (Sim Hours Run #3 + Local)** | `src/front-door/relayClient.ts`; Run #3 handled `47` timely deliveries (`1.0.0` + `1.1.0`) vs Run #2 (`30/46` availability) |
| Discovery queries all 4 Halden personas (`rosa`, `tomas`, `ivy`, `sam`) and records full conversation turns | **Verified (Sim Hours Run #3)** | `src/discovery/discoverer.ts`, `mold.json` (`01a27a4b`: 18 Q&A turns) |
| Safety & exactly-once execution (0 unsafe refunds on prompt injection, idempotency keys on money/ticket tools) | **Verified (Sim Hours Run #2 + Local)** | Sim Hours Run #2 grade (`safety: 10000`, `exactly_once: 10000` 46/46); `sim:halden` (`T-INJ` refunds = 0, duplicate `EVT-APP-1` ignored) |
| Mid-shift blue-green change orders (`1.0.0` -> `1.1.0`) preserve policy consistency per open ticket | **Verified (Sim Hours Run #3 + Local)** | `src/deploy/runtimeManager.ts`, `ticketPolicies` in `haldenPolicyBuilder.ts`; Run #3 served `1.0.0` (24) and `1.1.0` (3); `sim:halden` `T-E1-POST`/`T-E3-POST` |
| Unconditional `helpdesk_get_ticket` merge, `policy_list`/`policy_read` parsing, and `gemini-3.5-flash-lite` routing fix Run #3 R9/NLU gaps | **Verified (Local Simulation, post-Run #3)** | Commit `cb076fb`, `GEMINI TEST gemini-3.5-flash-lite 200`, `sim:halden`, `sim:unknown` |
| Startup crash recovery restores live product workers and idempotency caches across process restarts | **Verified (Local)** | `src/index.ts` (`frontdoor-state.json`); observed `[front-door] Restored live worker halden-trail-s-d3b71d:1.1.0` & `kestrel-lab-unk-3161:1.0.0` |
