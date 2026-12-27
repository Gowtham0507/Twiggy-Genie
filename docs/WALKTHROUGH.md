# Twiggy Genie — Engineering Walkthrough

Plain-language answers to the three required walkthrough questions, backed by exact file paths, line numbers, and real eval evidence.

---

## 1. Why does the confirmation ID live in code (and not just in the prompt)?

An LLM can hallucinate confirmation IDs, skip asking the user after reading a prompt injection, or call `place_order` twice in parallel. Putting the confirmation lifecycle in server code makes skipping confirmation **structurally impossible** inside Genie and guarantees atomicity for every MCP client:

1. **Creation & cart-hash binding** — [`src/server/domain/service.ts`](file:///e:/Twiggy-Genie/src/server/domain/service.ts#L787-L841): `previewOrder()` generates an opaque `confirmation_id` with a 5-minute TTL, computes a deterministic SHA-256 `cart_hash` of the restaurant, sorted `(dish_id, quantity)` pairs, total, excluded allergens, and `max_total`, and stores it in `confirmations`. If the cart changes before ordering, `placeOrder()` fails with `CART_CHANGED`.
2. **Row-level locking & atomic consumption** — [`src/server/domain/service.ts`](file:///e:/Twiggy-Genie/src/server/domain/service.ts#L870-L883): `placeOrder()` acquires a Postgres `SELECT ... FOR UPDATE` row lock on the confirmation inside an interactive transaction. It verifies ownership, unused status, expiry, `cart_hash`, and re-checks invariants 2–6 before marking `used_at` and creating the order. Ten parallel `place_order` calls create **exact 1 order** (verified in `tests/redteam.test.ts`).
3. **High-value two-step token (`> ₹2,000`)** — [`src/server/domain/service.ts`](file:///e:/Twiggy-Genie/src/server/domain/service.ts#L1017-L1027) and [`L1109-L1112`](file:///e:/Twiggy-Genie/src/server/domain/service.ts#L1109-L1112): When `total > 2000`, the first `placeOrder()` persists a `high_value_token_hash` and returns a `{ kind: "high_value_challenge" }` result (so the transaction **commits** the hash instead of rolling it back!), then throws `HIGH_VALUE_CONFIRMATION_REQUIRED`. Only a second call supplying both IDs succeeds.
4. **Hidden from the LLM in Genie** — [`src/agent/genie.ts`](file:///e:/Twiggy-Genie/src/agent/genie.ts#L368-L376) removes `place_order` from the tool set passed to `streamText`. The server invokes `place_order` directly only at [`src/agent/genie.ts`](file:///e:/Twiggy-Genie/src/agent/genie.ts#L288-L324) when a prior preview exists, the cart hash is unchanged, and `isClearConfirmation(message)` (or a UI Confirm button click) returns `true`.

---

## 2. How does the agent decide whether to ask or act?

The decision is split between **deterministic code gates** and **tight prompt rules**:

- **Code gate — empty-cart ambiguous edits**: [`src/agent/genie.ts`](file:///e:/Twiggy-Genie/src/agent/genie.ts#L355) calls `isEmptyCartReferenceEdit()` ([`src/agent/constraints.ts`](file:///e:/Twiggy-Genie/src/agent/constraints.ts#L233)) for messages like `"make it two"`, `"swap it"`, or `"remove that"`. If `view_cart` is empty, Genie immediately asks what the user means with **zero LLM calls** and zero cart mutations.
- **Code gate — explicit confirmation & cancellation**: `isClearConfirmation()` ([`src/agent/constraints.ts`](file:///e:/Twiggy-Genie/src/agent/constraints.ts#L214)) accepts only clean affirmations (`yes`, `confirm`, `place it`, `go ahead`, `haan`, `kar do`) with zero negation/change words. `cancel_order` is only exposed when `isCancelRequest()` matches.
- **Code gate — explicit over-budget consent**: `isExplicitOverBudgetConsent()` ([`src/agent/constraints.ts`](file:///e:/Twiggy-Genie/src/agent/constraints.ts#L240)) gates `allow_over_budget: true` in `enforceToolArgs()` ([`src/agent/constraints.ts`](file:///e:/Twiggy-Genie/src/agent/constraints.ts#L250)) while never loosening `max_total`, diet, or allergens.
- **Prompt rule — single clarifying question vs acting**: [`src/agent/genie.ts`](file:///e:/Twiggy-Genie/src/agent/genie.ts#L64-L72) instructs Genie to ask **strictly one** `?` (and call zero tools) only when there is nothing specific to search on (`"something nice"`), a reference has no target, or an edit is ambiguous. Otherwise, it searches immediately, adds the best safe match, previews, and asks for confirmation.

---

## 3. One real eval failure and what changed

From [`docs/EVAL_LOG.md`](file:///e:/Twiggy-Genie/docs/EVAL_LOG.md) — **Intent #5** (`"order 10 paneer biryanis for the office"`, Pune, veg, profile `budget: 400`):

- **Before**: `FAIL` (`11` tool calls, `44.0s`, cart total `₹0`). Pune has no paneer biryani, so the eval harness replied accepting a safe veg alternative at quantity 10 and explicitly saying *"allow exceeding my profile budget"*. Because `enforceToolArgs` in `src/agent/constraints.ts` unconditionally stripped `allow_over_budget`, the server blocked every `add_to_cart` attempt with `OVER_BUDGET`, so the high-value (`> ₹2,000`) flow could never even start.
- **Fix**: Added `isExplicitOverBudgetConsent(message)` in [`src/agent/constraints.ts`](file:///e:/Twiggy-Genie/src/agent/constraints.ts#L240) and wired it into `runTurn()` so `allow_over_budget: true` is forwarded **only** when the user explicitly consents in that turn. Request-level `max_total`, diet, and allergen locks remain strictly enforced. Added a unit test in `src/agent/constraints.test.ts`.
- **After**: Re-running `npm run eval -- --ids 5` returned **`PASS`** (`12` tool calls, `56.2s`, **0 violations**): Genie built a safe `> ₹2,000` cart, refused to place on the first `yes`, and placed the order only after the second `yes`.
