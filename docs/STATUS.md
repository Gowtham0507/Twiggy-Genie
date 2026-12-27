# Twiggy Genie — Status

## Done (Prompt 1 — Foundation + Neon DB)
- Created `AGENTS.md` with exact binding rules.
- Profiled `twiggy_genie_v1/` with a script (all `AGENTS.md` data facts confirmed accurate).
- Scaffolded Next.js App Router, TypeScript strict, ESLint, Vitest, Drizzle (`node-postgres`), Zod 4.
- Applied SQL migrations (`drizzle/0000_purple_scarecrow.sql`) to Neon Postgres.
- Ran `npm run db:seed` **twice**: both printed `Seed OK: restaurants=120, dishes=3000, closed=9`.
- Added `.github/workflows/ci.yml`, `docs/SPEC.md`, `docs/STATUS.md`.

## Done (Prompt 2 — Auth, Business Rules, Commerce API)
- Auth, profile, MCP API tokens (SHA-256 hash only), `POST /api/eval/token`, `requireUser()`.
- All 10 domain invariants implemented in `src/server/domain/*` and tested (including real Neon transaction fix for `HIGH_VALUE_CONFIRMATION_REQUIRED`).
- Full REST API + reconnect-safe SSE stream (`/api/orders/:id/stream`).

## Done (Prompt 3 — Remote MCP Server)
- Installed `@modelcontextprotocol/server@2.6.0` and `@modelcontextprotocol/client@2.6.0`.
- Built stateless `/mcp` (`src/app/mcp/route.ts` + `src/server/mcp/server.ts`) using `createMcpHandler`, `McpServer`, and `server.registerTool`:
  - Per-request `McpServer` bound to authenticated user via `authInfo.extra.user` (zero module-level user state).
  - Returns `401` with `WWW-Authenticate: Bearer realm="twiggy-genie"` before any tool runs.
  - Rejects untrusted browser `Origin` headers with `403`.
  - All 8 tools have Zod 4 `inputSchema`, `outputSchema`, `annotations`, LLM-ready descriptions, and `structuredContent` + short text.
  - Verified support for both `2026-07-28` modern (with `Mcp-Method` header + `_meta` envelope) and `2025-era` legacy requests.
- Enhanced `search_restaurants` to handle dish, cuisine, and restaurant names plus `lunch`/`dinner` → main dishes and `dessert` → desserts (`classifyDishCategory`, `parseSearchQueryIntent`).
- Added `scripts/smoke.ts <url>` and `tests/mcp.integration.test.ts` (official `@modelcontextprotocol/client` end-to-end tests).
- Documented "Get a test token and connect" in `README.md` (`curl`, MCP Inspector, Cursor, Antigravity `.agents/mcp_config.json`, Claude Desktop via `mcp-remote`).
- Verified: `typecheck`, `lint`, `next build`, all 32 tests (unit + live Neon commerce + live MCP client), and local `scripts/smoke.ts`.

## Pending
- **Vercel CLI login needed**: `vercel whoami` reported `No existing credentials found`. Once the user runs `vercel login` in their terminal (or provides a Vercel token), link project, set production env vars, deploy with `vercel --prod`, ensure Deployment Protection does not block `/mcp` or `/api/eval/token`, and run `npx tsx scripts/smoke.ts <live-url>`.
- Prompt 4+: Genie web agent (AI SDK + `@ai-sdk/mcp`), evals (>= 25 intents), `ARCHITECTURE.md`, bonus features.

## Decisions
- **MCP SDK v2 APIs**: `createMcpHandler`, `McpServer`, `registerTool` from `@modelcontextprotocol/server` v2.6.0; `Client`, `StreamableHTTPClientTransport` from `@modelcontextprotocol/client` v2.6.0.
- **Dish categories**: General regex + cuisine classification (`dessert`, `side`, `main`) with zero hardcoded dish or restaurant IDs.
- **CORS / Origin**: Non-browser requests (no `Origin`) allowed; browser `Origin` must match host, `APP_BASE_URL`, or `localhost`/`127.0.0.1`. `Mcp-Method` included in `Access-Control-Allow-Headers` for `2026-07-28` clients.

## How to Run
```bash
npm install
cp .env.example .env.local   # fill in DATABASE_URL, SESSION_SECRET, GROQ_API_KEY
npm run db:migrate && npm run db:seed
npm run typecheck && npm run lint && npm test && npm run build
npx tsx scripts/smoke.ts http://localhost:3000
```
