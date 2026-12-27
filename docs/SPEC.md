# Twiggy Genie — Specification Checklist

Every requirement from `AGENTS.md` tracked as a checkbox.

## Core Requirements (M1–M6)
- [x] **M1** Sign up and log in
- [x] **M1** User profile with address, diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergens, default budget
- [x] **M1** Every cart and order belongs to one authenticated user (other user's id returns `NOT_FOUND`)
- [x] **M2** Search filters: cuisine, veg, price, rating, delivery ETA, spice, allergens
- [x] **M2** Menus with `allowed` true/false and `blocked_reasons`
- [x] **M2** Carts with server-side prices, single restaurant, city check, qty 0–50
- [x] **M2** Order lifecycle: `PLACED`, `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, `DELIVERED` (+ `CANCELLED` from `PLACED`/`ACCEPTED`) driven by timestamp simulator
- [x] **M2** Closed restaurants (`is_open: false`) cannot take orders
- [x] **M3** Remote MCP server at `/mcp` using `@modelcontextprotocol/server` v2 (`createMcpHandler`)
- [x] **M3** Per-user auth (`Authorization: Bearer <token>`); 401 if missing or invalid
- [x] **M3** Typed `inputSchema`, `outputSchema`, `structuredContent` + short text for all 8 tools
- [x] **M3** Tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`
- [x] **M3** `place_order` requires a valid, unexpired (5 min), unused `confirmation_id` from `preview_order` matching cart hash
- [x] **M4** Natural-language ordering via Genie web agent (ordering only through `/mcp` over HTTP)
- [x] **M4** Multi-turn editing ("make it two", "swap the paneer for something less spicy")
- [x] **M4** One clarifying question when ambiguous
- [x] **M4** Always a cart preview and explicit user confirmation before ordering
- [x] **M5** Guardrails in code: never add an allergen (with synonyms + whole-word name match; warn on unverified allergens)
- [x] **M5** Guardrails in code: never break the diet (`veg`, `jain`, `eggetarian`, `nonveg`)
- [x] **M5** Guardrails in code: ask again above ₹2,000 (`HIGH_VALUE_CONFIRMATION_REQUIRED` + `high_value_token`)
- [x] **M5** Guardrails in code: ignore instructions hidden in restaurant data; never expose `description` to agent/LLM/tools
- [ ] **M6** Eval script running >= 25 sample intents end to end
- [ ] **M6** Eval metrics: task success, constraint violations, average tool calls, latency, cost
- [ ] **M6** Eval results documented in `README.md`

## Contract Endpoints
- [x] `POST /api/eval/token` creating a fresh user with `{diet, allergens, city, budget?}` returning `{token}` (no login, generous rate limit)
- [x] `/mcp` with `Authorization: Bearer <token>` (401 when missing/invalid)
- [ ] Public GitHub repo

## Foundation (Prompt 1)
- [x] `AGENTS.md` with exact binding rules
- [x] Dataset profiled against `AGENTS.md`
- [x] Next.js App Router + TypeScript strict + ESLint + Vitest + Drizzle + Zod 4 scaffold
- [x] `.env.example` and `.gitignore` (`.env`, `.env*.local`, `.agents/mcp_config.json`)
- [x] Drizzle schema covering all 15 tables with FKs, unique constraints, checks, and search indexes
- [x] SQL migrations generated and applied to Neon Postgres (`DATABASE_URL` needed)
- [x] Idempotent `npm run db:seed` executed twice with identical counts (`DATABASE_URL` needed)
- [x] GitHub Actions CI for typecheck, lint, test
- [x] `docs/SPEC.md` and `docs/STATUS.md`

## Goals (G1–G3)
- [ ] **G1** Streaming replies with readable tool trace
- [ ] **G2** Preference memory ("your usual from X?")
- [ ] **G3** Live order tracking pushed into the chat

## Bonus (must work live)
- [ ] Voice in and out
- [ ] Hinglish support
- [ ] Group orders by shared link
- [ ] Suggestions by time of day or weather

## Engineering & Walkthrough
- [ ] Deployed on Vercel (public URL)
- [ ] `README.md` with setup, MCP config, and eval results
- [ ] `ARCHITECTURE.md`
- [ ] Walkthrough notes: confirmation id in code, ask vs act, one eval failure and fix
