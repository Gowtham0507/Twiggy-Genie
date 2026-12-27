# Twiggy Genie — Architecture

## System Overview

```mermaid
flowchart LR
  User["User (Web UI / CLI / Cursor / Claude)"] --> Web["Next.js App Router (/chat, /orders, /profile)"]
  User --> ExtMCP["External MCP Client"]
  Web --> Agent["Genie Agent (src/agent/genie.ts)"]
  Agent -->|"HTTP + short-lived Bearer token"| MCP["Remote MCP Server (/mcp)"]
  ExtMCP -->|"HTTP + Bearer token"| MCP
  Web --> REST["REST API (/api/*)"]
  MCP --> Domain["Domain Layer (src/server/domain)"]
  REST --> Domain
  Domain --> DB[("Neon Postgres + Drizzle (pg)")]
  Agent --> LLM["Gemini 3.5 Flash-Lite (+ Groq Llama 3.3 fallback)"]
```

- **Strict layering**:
  - `src/server/domain/*`: Every invariant, calculation, allergen/diet check, confirmation lifecycle, and order simulator written **once**.
  - `src/app/api/*` and `src/app/mcp/route.ts`: Thin authenticated wrappers over domain.
  - `src/agent/*` (Genie): Never imports DB domain mutations directly to place orders — it mints a short-lived Bearer token per turn, connects to `/mcp` over HTTP via `@ai-sdk/mcp`, and revokes the token in `finally`.

## Data Model (15 tables + Bonus)

- **Identity & Auth**: `users`, `profiles` (`address`, `city`, `diet`, `allergens[]`, `default_budget`, optional `lat`/`lng`), `sessions` (SHA-256 hash only), `api_tokens` (SHA-256 hash only, revocable), `rate_limits`.
- **Catalog**: `restaurants` (`R001`–`R120`, `is_open`, `open_hours`, `lat`/`lng`), `dishes` (`D0001`–`D3000`, `veg_type`, `jain_friendly`, `spice_level`, GIN-indexed `allergens[]`, `price`, `prep_minutes`). `restaurants.description` is **never** selected in any agent-facing or user-facing query.
- **Commerce**: `carts` (locked `excluded_allergens[]`, `stricter_diet`, `max_total`, `allow_over_budget`), `cart_items` (`qty` 1–50 check), `confirmations` (SHA-256 `cart_hash`, 5-min `expires_at`, `used_at`, `high_value_token_hash`), `orders`, `order_items` (price/name snapshot), `order_events` (unique `(order_id, status)`).
- **Agent State**: `chats` (`state` JSONB storing locked constraints + `pendingPreview`), `chat_messages` (with `tool_trace` JSONB).

## Order Confirmation Sequence

```mermaid
sequenceDiagram
  participant U as User
  participant G as Genie Server (src/agent)
  participant L as LLM
  participant M as /mcp (Domain + Postgres)

  U->>G: "order something spicy under 300, no peanuts, veg"
  G->>G: Extract & lock constraints (English + Hinglish)
  G->>L: streamText (tools WITHOUT place_order)
  L->>M: search_restaurants (locked args merged in code)
  L->>M: add_to_cart (enforced in DB transaction)
  L->>M: preview_order
  M-->>G: confirmation_id + cart_hash + expires_at (5m)
  G->>U: Shows preview card (items, total, ETA, address)
  U->>G: "yes" (or Confirm click)
  G->>M: view_cart (verify cart hash unchanged)
  G->>M: place_order(confirmation_id) [SELECT ... FOR UPDATE]
  alt total > ₹2,000 (first call)
    M-->>G: HIGH_VALUE_CONFIRMATION_REQUIRED + high_value_token
    G->>U: Second confirmation card ("above ₹2,000")
    U->>G: Second "yes"
    G->>M: place_order(confirmation_id, high_value_token)
  end
  M-->>G: order_id, status=PLACED
  G->>U: Live SSE tracking card (/api/orders/:id/stream)
```

## Guardrail Layers (Defense in Depth)

1. **Input & Constraint Layer (`src/agent/constraints.ts`)**: Extracts English + Hinglish constraints (`moongfali`, `doodh`, `bina`, `ke andar`, `shakahari`, `can't have nuts`), persists them on `chats.state`, and merges them strictly (never loosens) into every `search_restaurants` and `add_to_cart` call.
2. **Tool Exposure Layer (`src/agent/genie.ts`)**: `place_order` is **removed** from the LLM tool list; `cancel_order` is exposed only when the current message explicitly asks to cancel. `allow_over_budget` is stripped unless the user explicitly consents in that turn.
3. **MCP Protocol Layer (`src/app/mcp/route.ts`, `src/server/mcp/server.ts`)**: Rejects untrusted browser `Origin` headers (`403`), enforces Bearer auth (`401` + `WWW-Authenticate`) before any tool runs, instantiates a fresh `McpServer` per request (zero module-level user state), validates Zod 4 `inputSchema`/`outputSchema`, and omits `description` from all projections.
4. **Domain & DB Layer (`src/server/domain/service.ts`, `schema.ts`)**: Re-checks diet, allergens (with synonyms, whole-word name matches, `eggless`/`eggplant` exceptions, unverified allergen warnings), `is_open`, `open_hours`, city, single restaurant, DB prices, qty 0–50, `max_total`, confirmation hash/expiry/owner, and `> ₹2,000` inside a Postgres transaction with `SELECT ... FOR UPDATE`.

## Ask vs Act Rule

Genie asks **exactly one** clarifying question (with zero tool calls and no cart mutation) only when:
- There is nothing specific to search on (e.g. `"something nice"`).
- A reference edit (`"make it two"`, `"swap it"`, `"remove that"`) has an empty cart or could unambiguously refer to multiple items.

In every other case, Genie acts immediately using tools, returns a concrete preview (or an honest "not available" + safe alternative), and waits for explicit confirmation before ordering.

## Trade-offs & Decisions

- **`ENFORCE_OPEN_HOURS=false` by default**: Prevents tests/judges running at 3 AM IST from seeing most restaurants closed, while still enforcing `is_open: false` unconditionally. Enabling `ENFORCE_OPEN_HOURS=true` activates IST window checks including cross-midnight `18:00-02:00`.
- **ETA speed (`DELIVERY_SPEED_KMPH=25`)**: Configurable env var; uses city restaurant centroid when user coordinates are unset so ETA is always deterministic and positive.
- **`max_total` vs `defaultBudget`**: Request-level `max_total` is hard-locked on the cart and cannot be loosened upward (`OVER_REQUEST_CAP`). Profile `defaultBudget` can be overridden only with explicit user consent (`allow_over_budget: true`).
- **Stateless order simulator (`SIM_SPEED`)**: Status (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`) is computed from `placed_at` and `SIM_SPEED` and lazily persisted to `order_events`, so serverless functions need no background timers.

## Limitations

- **External MCP clients**: The server cannot cryptographically prove a human clicked "yes" inside an arbitrary external MCP client holding a user's Bearer token. Inside Twiggy's own Genie agent, this *is* enforced in code (`place_order` is never exposed to the LLM).
- **Unverified allergens**: The dataset lacks metadata for allergens such as `fish` and `sesame`. The domain blocks whole-word dish name matches and emits an explicit warning.
- **LLM latency / quota**: Multi-step tool-calling turns take ~10–30s p50–p95 on free-tier Gemini Flash-Lite; Groq fallback and 25/min per-user rate limits protect availability.

## Storefront, Mock Razorpay UPI & Live Map Simulation

```mermaid
flowchart TB
  Home["/ (Public Catalog Browse)"] -->|"Click Order (if logged out)"| LoginModal["Login Prompt Modal (with Demo Login)"]
  Home -->|"Click Restaurant (logged in)"| Menu["/restaurants/:id (allowed / blocked_reasons)"]
  Menu --> Cart["Sticky Cart Bar / Floating Genie Drawer"]
  Cart --> Rzp["Mock Razorpay UPI Checkout (/api/payments/razorpay/*)"]
  Rzp -->|"Server computes paise & verifies HMAC"| Place["preview_order -> place_order (FOR UPDATE)"]
  Place --> Track["/orders/:id (SSE + LiveOrderMap SVG Rider)"]
```

- **Storefront (`/`, `/api/catalog`)**: Public browsing shows cuisines, prices, ratings, ETAs, and open/closed status across all 6 cities (never `description`). Any ordering or Genie action prompts login if unauthenticated, while `/api/eval/token` remains open per contract.
- **Mock Razorpay UPI (`src/app/api/payments/razorpay/*`)**: Implements Razorpay's `POST /v1/orders`, `POST /v1/payments/validate/vpa`, and capture/HMAC verification payload shapes purely in test mode. MCP `place_order` remains untouched (`Total = sum(price * qty)`, no fees/tax).
- **Live Order Map (`src/components/LiveOrderMap.tsx`)**: Projects real `restaurant_lat`/`lng` and user/city-centroid coordinates onto a crisp SVG city map with animated rider marker, driven by live SSE snapshots from `/api/orders/:id/stream`. Optional client-side stage preview controls never mutate database order status.

## Next Steps

- Expand eval coverage to all 40 intents plus Hinglish & multi-turn swap regression checks.
- Add Redis/Upstash pub-sub for multi-region SSE fan-out beyond single-instance polling.
- Support true Postgres full-text/trigram search (`pg_trgm`) for fuzzy restaurant and dish matching.
