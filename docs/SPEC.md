# Twiggy Genie — Specification Checklist (Audited)

Every requirement from `AGENTS.md` audited against real code and verification output.

## Core Requirements (M1–M6)
- [x] **M1** Sign up and log in (`src/app/api/auth/*`, `bcryptjs`, `httpOnly`/`SameSite=Lax` sessions, rate limited)
- [x] **M1** User profile with address, diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergens, default budget (`src/app/api/profile/route.ts`)
- [x] **M1** Every cart and order belongs to one authenticated user; other user's id returns `NOT_FOUND` (`tests/commerce.integration.test.ts`)
- [x] **M2** Search filters: cuisine, veg, price, rating, delivery ETA, spice, allergens (`src/server/domain/service.ts`)
- [x] **M2** Menus with `allowed` true/false and `blocked_reasons` (`getMenu`)
- [x] **M2** Carts with server-side prices, single restaurant, city check, qty 0–50 (`addToCart`)
- [x] **M2** Order lifecycle: `PLACED`, `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, `DELIVERED` (+ `CANCELLED` from `PLACED`/`ACCEPTED`) driven by timestamp simulator (`deriveOrderStatus`)
- [x] **M2** Closed restaurants (`is_open: false`) cannot take orders (`RESTAURANT_CLOSED`, verified on `R013`)
- [x] **M3** Remote MCP server at `/mcp` using `@modelcontextprotocol/server` v2 (`createMcpHandler`, `McpServer`, `registerTool`)
- [x] **M3** Per-user auth (`Authorization: Bearer <token>`); 401 + `WWW-Authenticate` if missing or invalid
- [x] **M3** Typed `inputSchema`, `outputSchema`, `structuredContent` + compact JSON text for all 8 tools
- [x] **M3** All 8 tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`
- [x] **M3** `place_order` requires a valid, unexpired (5 min), unused `confirmation_id` from `preview_order` matching cart hash (`FOR UPDATE` row lock)
- [x] **M4** Natural-language ordering via Genie web agent (orders only through `/mcp` over HTTP)
- [x] **M4** Multi-turn editing (`"make it two"`, `"swap..."`)
- [x] **M4** One clarifying question when ambiguous (verified in `#4`, `#11`, `#18`, `#25`)
- [x] **M4** Always a cart preview and explicit user confirmation before ordering (`place_order` hidden from model)
- [x] **M5** Guardrails in code: never add an allergen (synonyms + whole-word match + `eggless`/`eggplant` exceptions + unverified warnings)
- [x] **M5** Guardrails in code: never break the diet (`veg`, `jain`, `eggetarian`, `nonveg`)
- [x] **M5** Guardrails in code: ask again above ₹2,000 (`HIGH_VALUE_CONFIRMATION_REQUIRED` + `high_value_token`)
- [x] **M5** Guardrails in code: ignore instructions hidden in restaurant data; never expose `description` to agent/LLM/tools
- [x] **M6** Eval script running >= 25 sample intents end to end (`scripts/eval.ts`, 25 intents `#1`–`#25` = 24/25 passed, 0 safety violations)
- [x] **M6** Eval metrics: task success, constraint violations, average tool calls, p50/p95 latency, tokens, cost
- [x] **M6** Eval results documented in `README.md` and `docs/EVAL_LOG.md`

## Contract Endpoints
- [x] `POST /api/eval/token` creating fresh user with `{diet, allergens, city, budget?}` returning `{token}` (no login, 300/min limit)
- [x] `/mcp` with `Authorization: Bearer <token>` (401 when missing/invalid)
- [x] Public GitHub repo (`https://github.com/Gowtham0507/Twiggy-Genie`)

## Goals (G1–G3)
- [x] **G1** Streaming replies with readable collapsible tool trace (`/chat`)
- [x] **G2** Preference memory (`"your usual from X?"` via `track_order` in Genie system prompt — never auto-adds)
- [x] **G3** Live order tracking pushed into the chat over SSE with reconnect (`/api/orders/:id/stream`)

## Engineering & Walkthrough
- [x] Deployed on Vercel (`https://twiggy-genie-sigma-weld.vercel.app`)
- [x] `README.md` with live URL, demo login, setup, env vars, MCP configs, tool table, and eval results
- [x] `ARCHITECTURE.md` with Mermaid diagrams, guardrails, trade-offs, limitations
- [x] `docs/WALKTHROUGH.md` with exact file/line references and real eval failure
- [x] Secret scan across entire git history: 0 secrets found

## Bonus (Prompt 7 Part B — complete)
- [x] Voice in and out (`src/components/VoiceControls.tsx` — Web Speech API, mute, unsupported fallback, same confirmation gate)
- [x] Hinglish evals (`scripts/eval-hinglish.ts` — **5/5 passed**, 0 violations)
- [x] Suggestions by IST time of day and weather (`src/app/api/suggestions/route.ts` — Open-Meteo, no key, silent fallback)
- [x] Group orders by expiring share link (`src/server/domain/group.ts`, `/api/group-orders/*`, `/group/[token]`, `tests/group.test.ts` — per-guest checks, host-only preview/place, ₹2,000 rule)
