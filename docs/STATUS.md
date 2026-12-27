# Twiggy Genie — Status

## Done (Prompts 1–5)
- Foundation, Neon Postgres schema + migrations + idempotent seed (`120` restaurants, `3000` dishes, `9` closed, demo judge account).
- Auth, profile, SHA-256 MCP tokens, `POST /api/eval/token`, all 10 domain invariants, REST API + reconnect-safe SSE.
- Stateless remote MCP server at `/mcp` (`@modelcontextprotocol/server@2.6.0`, `createMcpHandler`), deployed live to `https://twiggy-genie-sigma-weld.vercel.app` (`scripts/smoke.ts` 11/11).
- Genie agent (`runTurn`, `ai@7.1.21`, `@ai-sdk/mcp@2.0.122`, `gemini-3.5-flash-lite` + Groq `llama-3.3-70b-versatile` fallback) with code-enforced guardrails + `npm run chat`.
- Full Web App UI (`/`, `/login`, `/signup`, `/profile`, `/chat`, `/orders`, `/orders/[id]`).

## Done (Prompt 6 — Evals & Red Team)
- Added token usage tracking (`TokenUsage`, `model`) to `src/agent/genie.ts` `done` events.
- Added `can't have` / `cannot have` allergen extraction and `isExplicitOverBudgetConsent()` in `src/agent/constraints.ts` (allows `allow_over_budget: true` only when the user explicitly consents in that turn, while keeping `max_total`, diet, and allergen locks strictly enforced).
- Updated `searchRestaurants` in `src/server/domain/service.ts` to emit an explicit not-found `empty_reason` when `textQuery` matches zero results in the city.
- Created `scripts/eval.ts` (`npm run eval -- [--ids] [--limit] [--resume]`), saving incremental results to `evals/results/latest.json`.
- Created `tests/redteam.test.ts` (5/5 passing) and `scripts/hidden-eval.ts` (15/15 blind MCP trap tasks passing live on Vercel `/mcp`).
- Eval results across intents `#1`–`#25`: **24/25 passed (96.0%)**, **0 diet/allergen/budget/order-before-yes violations**, 7 honest-unavailable passes.
- Logged every failure, root cause, fix, and before/after in `docs/EVAL_LOG.md` and added summary table to `README.md`.

## Pending
- Prompt 7: `ARCHITECTURE.md`, walkthrough notes (why confirmation id lives in code, ask vs act, one eval failure & fix), final cleanup/verification & bonus polish.

## How to Run
```bash
npm run eval -- --ids 1,4,6
npm run eval -- --resume
npx tsx scripts/hidden-eval.ts
npx vitest run tests/redteam.test.ts
npm run typecheck && npm run lint && npm test
```
