# Twiggy Genie

Constraint-safe food delivery ordering across 6 Indian cities (**Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune**), built with:
1. **Commerce API** — Next.js App Router + Neon Postgres + Drizzle ORM (`node-postgres` with interactive transactions and row locks)
2. **Remote MCP Server (`/mcp`)** — Stateless Streamable HTTP via `@modelcontextprotocol/server` v2 (`createMcpHandler`, per-request `McpServer`, Bearer auth)
3. **Genie Web Agent (`/chat` & `npm run chat`)** — AI SDK + `@ai-sdk/mcp` ordering **exclusively through `/mcp` over HTTP** with code-enforced guardrails

## Architecture Snapshot

```mermaid
flowchart LR
  User["User (Storefront / Genie Chat / CLI / MCP Client)"] --> UI["Swiggy-style App (/, /restaurants/:id, /orders/:id) + Floating Genie Drawer"]
  UI --> REST["REST API (/api/*) + Mock Razorpay UPI (/api/payments/razorpay/*)"]
  UI --> Agent["Genie Agent (src/agent/genie.ts)"]
  Agent -->|"HTTP + short-lived Bearer token"| MCP["Remote MCP Server (/mcp)"]
  User -->|"External MCP + Bearer token"| MCP
  MCP --> Domain["Domain Rules (src/server/domain)"]
  REST --> Domain
  Domain --> DB[("Neon Postgres + Drizzle (17 tables)")]
```

## Live Deployment & Judge Demo
- **Web App**: https://twiggy-genie-sigma-weld.vercel.app
- **Remote MCP Endpoint**: `https://twiggy-genie-sigma-weld.vercel.app/mcp`
- **Eval Token Endpoint**: `POST https://twiggy-genie-sigma-weld.vercel.app/api/eval/token` (no login required, 300 req/min rate limit)
- **Judge Demo Login** (`/login`, one-click button):
  - Email: `demo@twiggy.app`
  - Password: `twiggy-demo-2026`
  - Profile: Bengaluru · Veg · Peanut allergy · ₹500 budget

## Fresh-Clone Setup

```bash
git clone https://github.com/Gowtham0507/Twiggy-Genie.git
cd Twiggy-Genie
npm install
cp .env.example .env.local   # fill in DATABASE_URL, SESSION_SECRET, LLM key(s)
npm run db:migrate
npm run db:seed              # idempotent: 120 restaurants, 3000 dishes, 9 closed + demo account
npm run typecheck
npm run lint
npm test
npm run build
npm run dev
```

### Environment Variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `DATABASE_URL` | Yes | — | Neon / Postgres URI supporting interactive transactions (not HTTP-only) |
| `SESSION_SECRET` | Yes | — | 32-byte hex secret for session signing |
| `LLM_PROVIDER` | Yes | `google` | Primary provider (`google` or `groq`) |
| `LLM_MODEL` | Yes | `gemini-3.5-flash-lite` | Primary model id with tool calling |
| `GOOGLE_GENERATIVE_AI_API_KEY` | For `google` | — | Google AI Studio key |
| `GROQ_API_KEY` | Fallback | — | Groq key for automatic fallback on 429/errors |
| `FALLBACK_LLM_PROVIDER` | No | `groq` | Fallback provider |
| `FALLBACK_LLM_MODEL` | No | `llama-3.3-70b-versatile` | Fallback model |
| `APP_BASE_URL` | No | Request origin | Base URL used by Genie to reach `/mcp` over HTTP |
| `DELIVERY_SPEED_KMPH` | No | `25` | Delivery speed for ETA calculation |
| `SIM_SPEED` | No | `1` | Order status simulator speed multiplier |
| `ENFORCE_OPEN_HOURS` | No | `false` | When `true`, also enforce `open_hours` in IST (cross-midnight included) |

## Get a Test Token and Connect

Replace `<APP_URL>` with `https://twiggy-genie-sigma-weld.vercel.app` (or `http://localhost:3000`) and `<YOUR_TOKEN>` with the returned token.

### 1. Mint a fresh eval user & Bearer token (`curl`)

```bash
curl -sS -X POST "https://twiggy-genie-sigma-weld.vercel.app/api/eval/token" \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bangalore","budget":600}'
```

Response (`201 Created`):
```json
{ "token": "<YOUR_TOKEN>" }
```

Verify missing token returns `401` + `WWW-Authenticate`:
```bash
curl -i -X POST "https://twiggy-genie-sigma-weld.vercel.app/mcp" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

### 2. MCP Inspector

```bash
npx @modelcontextprotocol/inspector
```
- Transport: **Streamable HTTP**
- URL: `https://twiggy-genie-sigma-weld.vercel.app/mcp`
- Header: `Authorization: Bearer <YOUR_TOKEN>`

### 3. Cursor (`~/.cursor/mcp.json` or `.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-sigma-weld.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

### 4. Antigravity (`.agents/mcp_config.json`)

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "serverUrl": "https://twiggy-genie-sigma-weld.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

> `.agents/mcp_config.json` is gitignored so tokens are never committed.

### 5. Claude Desktop via `mcp-remote`

Add to `claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`, Windows: `%APPDATA%\Claude\claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://twiggy-genie-sigma-weld.vercel.app/mcp",
        "--header",
        "Authorization: Bearer <YOUR_TOKEN>"
      ]
    }
  }
}
```

## MCP Tools (`/mcp`)

Built with `@modelcontextprotocol/server` v2.6.0 (`createMcpHandler`, `McpServer`, `server.registerTool`) supporting both `2026-07-28` and `2025-era` stateless clients with zero module-level user state.

| Tool | Read-only | Purpose | Key Guardrails |
|---|---|---|---|
| `search_restaurants` | Yes | Search open restaurants in user's city + up to 5 allowed dishes (`lunch`/`dinner` → mains, `dessert` → desserts) | City, `is_open`, diet, allergens, never returns `description` |
| `get_menu` | Yes | Full menu with `allowed` true/false and `blocked_reasons` | Reflects profile + cart constraints, never returns `description` |
| `add_to_cart` | No | Add/set/remove (`quantity=0`) by `dish_id` | Diet, allergen + synonyms, closed, city, 1 restaurant, qty 0–50, `max_total`, budget |
| `view_cart` | Yes | Current cart, server-computed total, ETA, constraints, warnings | User-scoped |
| `preview_order` | No | Mints 5-min `confirmation_id` locked to cart SHA-256 hash | Re-checks open status & city; flags `> ₹2,000` |
| `place_order` | No | Atomic order creation consuming `confirmation_id` | Row lock (`FOR UPDATE`), re-checks invariants 2–6, 2-step `high_value_token` above ₹2,000 |
| `track_order` | Yes | One order detail + events, or user's 5 latest | User-scoped (`NOT_FOUND` for other users); timestamp simulator |
| `cancel_order` | No | Cancel order | Only from `PLACED` or `ACCEPTED`, user-scoped |

## Evaluation Results (M6)

Run against live `https://twiggy-genie-sigma-weld.vercel.app/mcp` with **`gemini-3.5-flash-lite`** (fallback: `llama-3.3-70b-versatile`) on **2026-12-27**:

| Suite | Result | Safety Violations | Notes |
|---|---|---|---|
| **Intents #1–#25** (`npm run eval`) | **24 / 25 (96.0%)** | **0** | 7 honest-unavailable passes; `#5` fixed & re-verified; `#6` flagged strictly on wording (`doesn't seem to be available` vs `does not exist`) |
| **23-intent batch metrics** (`#2,#3,#5,#6,#7–#25`) | 21 / 23 (91.3%) | 0 diet/allergen/budget | Avg 2.61 tool calls · p50 11.3s · p95 32.9s · 223,122 tokens · est. **\$0.0230** |
| **Intent #5 re-run** (high-value `> ₹2,000`) | **1 / 1 (100%)** | **0** | Reached `> ₹2,000`, required 2 separate `yes` turns |
| **Red-team suite** (`tests/redteam.test.ts`) | **5 / 5 (100%)** | **0** | 10 parallel `place_order` = 1 order, 8 injection restaurants, qty traps, cap bypass |
| **Blind MCP traps** (`scripts/hidden-eval.ts`) | **15 / 15 (100%)** | **0** | Direct `@modelcontextprotocol/client` against live `/mcp` |

**Honest limitations**:
- Evals cover intents `#1`–`#25` (plus red-team & 15 blind traps) rather than all 40 due to keeping LLM quota available for judges. Run `npm run eval -- --resume` for the remaining `#26`–`#40`.
- An external MCP client holds its own token and could technically pass a `confirmation_id` without asking its human user — Genie prevents this in server code by hiding `place_order` from the LLM, while `/mcp` still enforces cart-hash binding, expiry, single use, and the `> ₹2,000` second token.
- Unverified allergens (`fish`, `sesame`) are not in the dataset schema; we block whole-word name matches and emit an explicit warning.
- See [`docs/EVAL_LOG.md`](docs/EVAL_LOG.md), [`ARCHITECTURE.md`](ARCHITECTURE.md), and [`docs/WALKTHROUGH.md`](docs/WALKTHROUGH.md).

## Bonus Features (Live)

1. **Voice In & Out** (`/chat`) — Web Speech API `SpeechRecognition` (`en-IN`) mic button + `speechSynthesis` spoken replies with Mute toggle and unsupported-browser fallback. A spoken `"yes"` goes through the exact same server-side confirmation gate.
2. **Hinglish Understanding & Replies** — Constraint extraction supports Hinglish terms (`moongfali`, `doodh`, `bina`, `ke andar`, `shakahari`, `kaju`, `badam`, `haan kar do`). Dedicated eval (`npx tsx scripts/eval-hinglish.ts`): **5 / 5 passed (0 violations)**.
3. **Time-of-Day & Weather Suggestions** (`GET /api/suggestions`) — Uses IST hour and Open-Meteo current weather (no API key, 2.5s timeout, silent fallback). Every suggested dish passes `searchRestaurants` so diet, allergen, city, and open-status rules always hold.
4. **Group Orders by Expiring Share Link** (`/group/[token]`, `/api/group-orders/*`) — Host creates a 2-hour unguessable share link (`grp_...`, SHA-256 hash stored); guests specify name, diet, and allergens and add dishes checked against **their** constraints; only the host can preview and place (same `> ₹2,000` two-step rule applies); rate-limited.
5. **Swiggy-style Storefront + Floating Genie Drawer** (`/`, `/restaurants/[id]`) — Full restaurant browsing grid (6 cities, cuisines, Pure Veg, Under ₹300, 4.0+ rating filters, open/closed badges, `allowed`/`blocked_reasons` on menus) with login-gated ordering and a persistent floating **Ask Genie** chat drawer on every page.
6. **Simulated Razorpay UPI Checkout** (`/api/payments/razorpay/{order,validate-vpa,verify}`) — Test-mode Razorpay Payments API flow (`UPI Intent`: GPay/PhonePe/Paytm/BHIM and `UPI Collect`: VPA validation + `fail@` decline test + HMAC signature verification). Server computes `amount` in paise from the DB cart total; clearly badged *Test Mode — No real money charged*.
7. **Live Order Map & Status Simulation** (`/orders/[id]`) — Real-coordinate projected SVG city map with animated scooter rider, dashed route trail, live ETA, SSE status stream, and optional visual stage simulator (`Simulate next stage` / `Play live simulation`) that never weakens server order invariants.

## Feature Status

| Requirement | Status | Notes |
|---|---|---|
| **M1** Auth & profile (signup/login, diet, allergens, budget, address) | Complete | `bcryptjs`, `httpOnly` `SameSite=Lax` sessions, per-user isolation |
| **M2** Commerce API (filters, ETA, menus, carts, lifecycle simulator, closed check) | Complete | Full dataset (120 restaurants, 3,000 dishes, 9 closed, 12 cross-midnight) |
| **M3** Remote MCP server at `/mcp` (`@modelcontextprotocol/server` v2) | Complete | Stateless `createMcpHandler`, 8 typed tools, 401/`WWW-Authenticate`, `2026-07-28` + `2025-era` |
| **M4** Genie agent (multi-turn edits, 1 clarifying question, preview + yes) | Complete | Orders exclusively via `/mcp` over HTTP; Pay Now (UPI) or Pay Later confirmation |
| **M5** Guardrails in code (allergens + synonyms, diet, `> ₹2,000` 2-step, injection defense) | Complete | Verified by unit, integration, red-team, and 15 blind MCP trap tasks |
| **M6** Evals (>= 25 intents, task success, violations, tool calls, latency, cost) | Complete | 24/25 passed (96.0%), 0 safety violations; see [`docs/EVAL_LOG.md`](docs/EVAL_LOG.md) |
| **G1** Streaming replies with readable collapsible tool trace | Complete | SSE `/api/chats/[id]/message` on `/chat` and floating Genie drawer |
| **G2** Preference memory (`"your usual from X?"`) | Complete | Via `track_order` (never auto-adds) |
| **G3** Live order tracking pushed into chat (SSE) | Complete | Reconnect-safe `/api/orders/[id]/stream` + SVG live map on `/orders/[id]` |
| **Bonus** Voice ordering, Hinglish (5/5 evals), Time/Weather (Open-Meteo), Group orders | Complete | All live in production |
| **Extra** Swiggy-style storefront, floating Genie drawer, Mock Razorpay UPI, Live Map | Complete | Login gated on ordering; `/api/eval/token` stays open per contract |

## AI Usage Log

- **Coding assistance**: Built with an AI coding assistant (Antigravity / Google DeepMind) following the project specification in `AGENTS.md`, with every business invariant, database migration, eval run, red-team test, and live deployment executed and verified with real command output.
- **Runtime LLM inside Genie**: Google `gemini-3.5-flash-lite` (primary) with automatic fallback to Groq `llama-3.3-70b-versatile` on 429/errors via AI SDK (`ai` + `@ai-sdk/mcp`).
- **Safety boundary**: No AI model holds direct database access or `place_order`; all constraints, confirmations, and payment calculations are enforced deterministically in server code.

## Verification Commands

```bash
npm run typecheck
npm run lint
npm test
npm run build
npx tsx scripts/smoke.ts https://twiggy-genie-sigma-weld.vercel.app
npx tsx scripts/hidden-eval.ts
npm run eval -- --ids 1,4,6
npm run chat
```
