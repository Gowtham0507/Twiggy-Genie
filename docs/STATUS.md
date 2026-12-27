# Twiggy Genie — Status

## Done (Prompt 1 — Foundation + Neon DB)
- Created `AGENTS.md` with exact binding rules.
- Profiled `twiggy_genie_v1/` with a script (all `AGENTS.md` data facts confirmed accurate).
- Scaffolded Next.js App Router, TypeScript strict, ESLint, Vitest, Drizzle (`node-postgres`), Zod 4.
- Applied SQL migrations (`drizzle/0000_purple_scarecrow.sql`) to Neon Postgres.
- Ran `npm run db:seed` **twice** against Neon Postgres: both printed `Seed OK: restaurants=120, dishes=3000, closed=9`.
- Added `.github/workflows/ci.yml`, `docs/SPEC.md`, `docs/STATUS.md`.

## Done (Prompt 2 — Auth, Business Rules, Commerce API)
- **Auth & profile** (`src/server/auth.ts`, `src/app/api/auth/*`, `src/app/api/profile`, `src/app/api/tokens/*`, `src/app/api/eval/token`):
  - Signup, login, logout with `bcryptjs` password hashing and opaque session tokens in `httpOnly`, `Secure` (prod), `SameSite=Lax` cookies.
  - CSRF Origin check on cookie-authenticated mutations.
  - Postgres-backed rate limiting (`rate_limits`) on auth routes and `/api/eval/token` (generous 300/min).
  - MCP API tokens: create (shown once, SHA-256 hash stored), list, revoke.
  - `POST /api/eval/token` exact contract with case-insensitive city + `Bangalore`/`Bombay` aliases, normalized allergens, city-centre default address.
  - Unified `requireUser()` accepting session cookie or `Authorization: Bearer <token>`.
- **Domain rules & invariants** (`src/server/domain/errors.ts`, `rules.ts`, `service.ts`):
  - All 10 invariants enforced in domain code, zero `description` fields leaked.
  - Fixed real transaction bug caught by integration tests: `placeOrder` commits `highValueTokenHash` before throwing `HIGH_VALUE_CONFIRMATION_REQUIRED`.
- **REST API & SSE**:
  - `GET /api/restaurants`, `GET /api/restaurants/:id/menu`, `GET`/`POST /api/cart`, `POST /api/orders/preview`, `GET`/`POST /api/orders`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel`, `GET /api/orders/:id/stream` (reconnect-safe SSE).
- **Tests**: 27/27 passing (`src/server/domain/rules.test.ts` + `tests/foundation.test.ts` + live Neon `tests/commerce.integration.test.ts`). `typecheck` and `lint` pass with 0 errors.

## Pending
- Prompt 3: Remote MCP server at `/mcp` using `@modelcontextprotocol/server` v2 (`createMcpHandler`).
- Prompt 4+: Genie web agent (AI SDK + `@ai-sdk/mcp`, Groq configured with fallback support later).
- Evals script (>= 25 intents), `README.md`, `ARCHITECTURE.md`, bonus features, Vercel deployment.
- GitHub push authentication (`gh auth login` needed in user terminal).

## Decisions
- **Database driver**: `pg` (`node-postgres`) for full interactive transactions and row-level locks (`FOR UPDATE`) on Neon.
- **Password hashing**: `bcryptjs` (pure JS, zero native binary issues on Windows/Vercel).
- **High-value threshold**: Strictly `> 2000` (₹2,000 is 1-step, >₹2,000 requires `high_value_token`).
- **LLM provider**: Groq configured in `.env.local` (`LLM_PROVIDER=groq`, `LLM_MODEL=llama-3.3-70b-versatile`); additional fallback keys planned later.

## How to Run
```bash
npm install
cp .env.example .env.local   # fill in DATABASE_URL, SESSION_SECRET, GROQ_API_KEY
npm run db:migrate
npm run db:seed              # idempotent (120 restaurants, 3000 dishes, 9 closed)
npm run typecheck
npm run lint
npm test
npm run dev
```
