# Twiggy Genie — Status

## Done (Prompt 1 — Foundation + Neon DB)
- Created `AGENTS.md`, profiled `twiggy_genie_v1/`, scaffolded Next.js + TS strict + ESLint + Vitest + Drizzle (`node-postgres`) + Zod 4.
- Applied SQL migrations (`0000`, `0001`) to Neon Postgres; double-seed verified (`120` restaurants, `3000` dishes, `9` closed).

## Done (Prompt 2 — Auth, Business Rules, Commerce API)
- Auth, profile, MCP API tokens (SHA-256 hash only), `POST /api/eval/token`, `requireUser()`.
- All 10 domain invariants enforced in `src/server/domain/*`, REST API + reconnect-safe SSE stream.

## Done (Prompt 3 — Remote MCP Server + Live Vercel Deploy)
- Stateless `/mcp` (`@modelcontextprotocol/server@2.6.0`, `createMcpHandler`, `McpServer`, `registerTool`).
- Live production URL: `https://twiggy-genie-sigma-weld.vercel.app` (`scripts/smoke.ts` passes 11/11).

## Done (Prompt 4 — Genie Agent)
- `runTurn(userId, chatId, message)` with `ai@7.1.21`, `@ai-sdk/mcp@2.0.122`, Google `gemini-3.5-flash-lite` primary + Groq `llama-3.3-70b-versatile` fallback.
- Code-enforced guardrails (English + Hinglish constraints, `place_order` hidden from model, explicit yes + cart hash, `> ₹2,000` second confirm, empty-cart ambiguous edit short-circuit, `cancel_order` gated).
- `npm run chat` CLI and mocked-model safety tests passing.

## Done (Prompt 5 — Web App UI: M4 UI, G1, G3)
- Warm, realistic Indian food-delivery design system (`Plus Jakarta Sans`, off-white canvas `#f8f7f4`, terracotta brand `#e14d12`, coriander veg green `#15803d`, hairline borders, zero raw HTML via `SafeText`).
- Pages built and live:
  - `/` (landing), `/login` (one-click demo judge fill), `/signup` (with allergen chips)
  - `/profile` (diet, allergies, budget, address + MCP token create/list/revoke + copy-ready Cursor, Antigravity, Claude Desktop configs)
  - `/chat` (streaming replies, collapsible tool trace with args/summary/duration/errors, preview card with **Confirm** & **Change**, separate high-value `> ₹2,000` confirmation card, live cart panel with qty `+/−`/remove + budget bar + diet/allergen badges + ETA, live SSE order status card with cancel button, mobile tabs)
  - `/orders` and `/orders/[id]` (live SSE timeline with reconnect & cancel)
- Chat API routes (`/api/chats`, `/api/chats/[id]`, `/api/chats/[id]/message` with 25/min per-user LLM quota rate limit).
- Seeded demo judge account in `src/server/db/seed.ts`: `demo@twiggy.app` / `twiggy-demo-2026`.
- Verified live on `https://twiggy-genie-sigma-weld.vercel.app`:
  - `scripts/smoke.ts` passed (11/11).
  - Full live HTTP walkthrough passed (all 6 UI routes 200, demo login, signup with peanut allergy, `"make it two"`, `"something nice"`, streaming order preview ₹272, live cart sync, Confirm click → `ORD_X702q7cAwf8mWzQMpaWNFj7sgVqqpVLl`, SSE live status event).
  - *Note*: `browser` subagent could not run because `chrome_devtools` MCP was not connected in this session.

## Pending
- Prompt 6: Eval script (>= 25 intents, task success, constraint violations, avg tool calls, latency, cost) + results table in `README.md`.
- Prompt 7: `ARCHITECTURE.md`, walkthrough notes, final polish & bonus features.

## How to Run
```bash
npm install
cp .env.example .env.local
npm run db:migrate && npm run db:seed
npm run typecheck && npm run lint && npm test && npm run build
npx tsx scripts/smoke.ts https://twiggy-genie-sigma-weld.vercel.app
npm run chat
```
