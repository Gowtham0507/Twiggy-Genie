# Twiggy Genie

Constraint-safe food delivery ordering across 6 Indian cities with:
1. **Commerce API** (Next.js App Router + Neon Postgres + Drizzle ORM)
2. **Remote MCP Server** (`/mcp`, Streamable HTTP via `@modelcontextprotocol/server` v2, stateless per-request auth)
3. **Genie Web Agent** (coming in Prompt 4 — orders only through `/mcp` over HTTP)

## MCP SDK v2 APIs Used
- `@modelcontextprotocol/server` v2.6.0: `createMcpHandler`, `McpServer`, `server.registerTool` (Zod 4 `inputSchema` / `outputSchema` / `annotations`, returning `structuredContent` + short text). Stateless across requests, supporting both `2026-07-28` and `2025-era` clients with zero module-level user state.
- `@modelcontextprotocol/client` v2.6.0: `Client`, `StreamableHTTPClientTransport`.

## Get a test token and connect

Replace `<APP_URL>` with your deployment URL (e.g. `http://localhost:3000` or your Vercel production URL) and `<YOUR_TOKEN>` with the token returned from `/api/eval/token`.

### 1. Get a fresh test token (`curl`)

```bash
curl -sS -X POST "<APP_URL>/api/eval/token" \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bangalore","budget":600}'
```

Response:
```json
{ "token": "<YOUR_TOKEN>" }
```

Verify auth enforcement (returns `401` with `WWW-Authenticate: Bearer realm="twiggy-genie"`):
```bash
curl -i -X POST "<APP_URL>/mcp" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

### 2. MCP Inspector

```bash
npx @modelcontextprotocol/inspector
```
- Transport: **Streamable HTTP**
- URL: `<APP_URL>/mcp`
- Header: `Authorization: Bearer <YOUR_TOKEN>`

### 3. Cursor (`~/.cursor/mcp.json` or `.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "<APP_URL>/mcp",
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
      "serverUrl": "<APP_URL>/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

> `.agents/mcp_config.json` is listed in `.gitignore` so personal tokens are never committed.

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
        "<APP_URL>/mcp",
        "--header",
        "Authorization: Bearer <YOUR_TOKEN>"
      ]
    }
  }
}
```

## Available MCP Tools
1. `search_restaurants` — open restaurants in the user's city with up to 5 allowed matching dishes (handles dish, cuisine, restaurant names, `lunch`/`dinner` → mains, `dessert` → desserts).
2. `get_menu` — full menu for a restaurant with `allowed` and `blocked_reasons`.
3. `add_to_cart` — add/update/remove dishes (`dish_id`, `quantity` 0–50, `mode="add"|"set"`, `replace_cart`, `exclude_allergens`, `max_total`, `allow_over_budget`).
4. `view_cart` — current cart, server-computed total, ETA, constraints, warnings.
5. `preview_order` — returns 5-minute `confirmation_id` locked to the cart hash. Always show to the user and get explicit yes before calling `place_order`.
6. `place_order` — atomic transaction consuming `confirmation_id` (and `high_value_token` for totals > ₹2,000).
7. `track_order` — inspect one order by `order_id` or list the 5 latest orders.
8. `cancel_order` — cancel an order while in `PLACED` or `ACCEPTED` status.

> No API, MCP tool result, or LLM prompt ever includes restaurant `description` text.

## Local Development & Verification

```bash
npm install
cp .env.example .env.local   # fill in DATABASE_URL, SESSION_SECRET, GROQ_API_KEY
npm run db:migrate
npm run db:seed              # idempotent: 120 restaurants, 3000 dishes, 9 closed
npm run typecheck
npm run lint
npm test
npm run build
npx tsx scripts/smoke.ts http://localhost:3000
```
