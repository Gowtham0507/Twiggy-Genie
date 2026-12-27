# Twiggy Genie — Status

## Done (Prompt 1 — Foundation + Neon DB)
- Created `AGENTS.md` with exact binding rules.
- Profiled `twiggy_genie_v1/` with a script (all `AGENTS.md` data facts confirmed accurate).
- Scaffolded Next.js App Router, TypeScript strict, ESLint, Vitest, Drizzle (`node-postgres`), Zod 4.
- Applied SQL migrations (`drizzle/0000_purple_scarecrow.sql`, `drizzle/0001_ambitious_miracleman.sql`) to Neon Postgres.
- Ran `npm run db:seed` **twice**: both printed `Seed OK: restaurants=120, dishes=3000, closed=9`.
- Added `.github/workflows/ci.yml`, `docs/SPEC.md`, `docs/STATUS.md`.

## Done (Prompt 2 — Auth, Business Rules, Commerce API)
- Auth, profile, MCP API tokens (SHA-256 hash only), `POST /api/eval/token`, `requireUser()`.
- All 10 domain invariants implemented in `src/server/domain/*` and tested (including real Neon transaction fix for `HIGH_VALUE_CONFIRMATION_REQUIRED`).
- Full REST API + reconnect-safe SSE stream (`/api/orders/:id/stream`).

## Done (Prompt 3 — Remote MCP Server + Live Vercel Deploy)
- Installed `@modelcontextprotocol/server@2.6.0` and `@modelcontextprotocol/client@2.6.0`.
- Built stateless `/mcp` (`src/app/mcp/route.ts` + `src/server/mcp/server.ts`) using `createMcpHandler`, `McpServer`, and `server.registerTool`:
  - Per-request `McpServer` bound to authenticated user via `authInfo.extra.user` (zero module-level user state).
  - Returns `401` with `WWW-Authenticate: Bearer realm="twiggy-genie"` before any tool runs; rejects untrusted `Origin` with `403`.
  - All 8 tools return BOTH `structuredContent` and compact JSON in `content[0].text` so clients like `@ai-sdk/mcp` receive full payloads.
  - Verified support for both `2026-07-28` modern and `2025-era` legacy requests.
- Enhanced `search_restaurants` to handle dish, cuisine, restaurant names, `lunch`/`dinner` → mains, `dessert` → desserts, and strip constraint adjectives (`spicy`, `veg`, `jain`, `light`, etc.).
- Deployed live to **Vercel**: `https://twiggy-genie-sigma-weld.vercel.app`
- `npx tsx scripts/smoke.ts https://twiggy-genie-sigma-weld.vercel.app` → **`SMOKE TEST PASSED ✅`** (all 11 assertions).

## Done (Prompt 4 — Genie Agent)
- Installed `ai@7.1.21`, `@ai-sdk/mcp@2.0.122`, `@ai-sdk/google@4.0.149`, `@ai-sdk/groq@4.0.102`.
- Added `chats.state` JSONB column (`drizzle/0001_ambitious_miracleman.sql`) and migrated Neon Postgres.
- Built `src/agent/constraints.ts` and `src/agent/genie.ts`:
  - `runTurn(userId, chatId, message)` streams text & tool events, mints a short-lived Bearer token per turn, connects to `/mcp` over HTTP via `createMCPClient`, and revokes the token in `finally`.
  - Primary model: Google **`gemini-3.5-flash-lite`** (updated from `gemini-2.5-flash`, which Google retired for new users) with **Groq `llama-3.3-70b-versatile`** fallback, 429 backoff, 30s timeout, and `isStepCount(8)` limit.
  - Fixed AI SDK v7 streaming error handling: captures `part.type === "error"` from `fullStream` so 429 retries and fallback model switching trigger reliably.
  - Code-enforced guardrails:
    - Extracts English + Hinglish constraints (`moongfali`, `doodh`, `bina`, `ke andar`, `shakahari`) and merges them strictly into tool arguments.
    - Never exposes `place_order` to the model; executes it server-side only after a prior preview, unchanged cart hash, and explicit yes (`yes`, `confirm`, `place it`, `go ahead`, `haan`, `kar do`) with no negation/change.
    - Orders `> ₹2,000` require a second explicit yes in a later turn (`HIGH_VALUE_CONFIRMATION_REQUIRED`).
    - Empty-cart edits (`make it two`, `swap it`, `remove that`) ask what the user means with zero model tool calls.
    - `cancel_order` exposed only when the current message asks to cancel.
- Added `npm run chat` (`scripts/chat.ts`) for interactive terminal ordering.
- Tests: `src/agent/constraints.test.ts` (7/7), `tests/agent.test.ts` (4/4 mocked `MockLanguageModelV3` safety tests), `src/server/domain/rules.test.ts` (18/18), `tests/foundation.test.ts` (3/3). All `typecheck` and `lint` pass.
- Verified **real end-to-end transcript** against live `https://twiggy-genie-sigma-weld.vercel.app/mcp`:
  - `"order something spicy under 300 that arrives in 30 minutes, no peanuts, I'm vegetarian"` → `search_restaurants` → `add_to_cart(D2114)` → `preview_order` (₹272, 17 min, MG Road, Bengaluru) → `"yes"` → server-side `place_order` (`ORD_XHl-m_jCrAlfzjXKfiYAok1zj32w58Wq`, `PLACED`).

## Pending
- Prompt 5+: Genie Web UI (streaming chat, readable tool trace, live order tracking SSE in chat), evals script (>= 25 intents + README table), `ARCHITECTURE.md`, bonus features.

## How to Run
```bash
npm install
cp .env.example .env.local   # fill in DATABASE_URL, SESSION_SECRET, GOOGLE_GENERATIVE_AI_API_KEY, GROQ_API_KEY
npm run db:migrate && npm run db:seed
npm run typecheck && npm run lint && npm test && npm run build
npx tsx scripts/smoke.ts https://twiggy-genie-sigma-weld.vercel.app
npm run chat
```
