import "../src/server/db/env";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { spawn, type ChildProcess } from "node:child_process";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEvalUserAndToken } from "../src/server/auth";
import { getDb, getPool } from "../src/server/db";
import { confirmations, orders, users } from "../src/server/db/schema";

const hasDb = Boolean(process.env.DATABASE_URL);
const createdUserIds: string[] = [];
const TEST_PORT = 3099;
const BASE_URL = process.env.MCP_TEST_URL ?? `http://localhost:${TEST_PORT}`;

let serverProc: ChildProcess | null = null;

async function waitForServer(url: string, timeoutMs = 45_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/mcp`, { method: "POST" });
      if (res.status === 401 || res.status === 200 || res.status === 403) return;
    } catch {
      // still starting
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Server at ${url} did not become ready within ${timeoutMs}ms`);
}

function parseJson(res: unknown): Record<string, unknown> {
  const r = res as {
    structuredContent?: Record<string, unknown>;
    content?: Array<{ type: string; text?: string }>;
  };
  if (r.structuredContent) return r.structuredContent;
  return JSON.parse(r.content?.[0]?.text ?? "{}") as Record<string, unknown>;
}

describe.skipIf(!hasDb)("MCP server end-to-end tests (@modelcontextprotocol/client)", { timeout: 60_000 }, () => {
  beforeAll(async () => {
    if (!process.env.MCP_TEST_URL) {
      serverProc = spawn("npx", ["next", "start", "-p", String(TEST_PORT)], {
        stdio: "ignore",
        shell: process.platform === "win32",
        env: { ...process.env },
      });
    }
    await waitForServer(BASE_URL);
  }, 60_000);

  afterAll(async () => {
    if (serverProc) {
      serverProc.kill();
    }
    if (createdUserIds.length > 0) {
      const db = getDb();
      await db.delete(orders).where(inArray(orders.userId, createdUserIds));
      await db.delete(confirmations).where(inArray(confirmations.userId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await getPool().end();
  }, 30_000);

  it("rejects missing token with 401 + WWW-Authenticate and untrusted Origin with 403", async () => {
    const r401 = await fetch(`${BASE_URL}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(r401.status).toBe(401);
    expect(r401.headers.get("www-authenticate")?.toLowerCase()).toContain("bearer");

    const r403 = await fetch(`${BASE_URL}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://untrusted.example" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(r403.status).toBe(403);
  });

  it("serves both 2026-07-28 modern and 2025-era legacy stateless requests", async () => {
    const u = await createEvalUserAndToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    createdUserIds.push(u.userId);

    // 2025-era initialize handshake
    const legacyRes = await fetch(`${BASE_URL}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${u.token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "legacy-test", version: "1.0.0" },
        },
      }),
    });
    expect(legacyRes.status).toBe(200);
    const legacyText = await legacyRes.text();
    expect(legacyText).toContain("twiggy-genie");

    // 2026-07-28 modern per-request tools/list envelope
    const modernRes = await fetch(`${BASE_URL}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": "tools/list",
        Authorization: `Bearer ${u.token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
        params: {
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
            "io.modelcontextprotocol/clientInfo": { name: "modern-test", version: "1.0.0" },
          },
        },
      }),
    });
    const modernText = await modernRes.text();
    expect(modernRes.status, modernText).toBe(200);
    expect(modernText).toContain("search_restaurants");
    expect(modernText).toContain("cancel_order");
  });

  it("runs full ordering flow via official MCP client, isolates two users, and never leaks description", async () => {
    const a = await createEvalUserAndToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
    const b = await createEvalUserAndToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    createdUserIds.push(a.userId, b.userId);

    const clientA = new Client({ name: "test-client-a", version: "1.0.0" });
    const clientB = new Client({ name: "test-client-b", version: "1.0.0" });

    await clientA.connect(
      new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${a.token}` } },
      }),
    );
    await clientB.connect(
      new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${b.token}` } },
      }),
    );

    try {
      const tools = await clientA.listTools();
      expect(tools.tools.map((t) => t.name).sort()).toEqual([
        "add_to_cart",
        "cancel_order",
        "get_menu",
        "place_order",
        "preview_order",
        "search_restaurants",
        "track_order",
        "view_cart",
      ]);

      // Search & verify no description leak
      const searchRes = await clientA.callTool({
        name: "search_restaurants",
        arguments: { query: "lunch", limit: 5 },
      });
      expect(searchRes.isError).not.toBe(true);
      expect(JSON.stringify(searchRes)).not.toContain('"description"');

      // get_menu R001 -> add_to_cart D0001 works for Bengaluru user
      const menuRes = await clientA.callTool({
        name: "get_menu",
        arguments: { restaurant_id: "R001" },
      });
      expect(menuRes.isError).not.toBe(true);
      expect(JSON.stringify(menuRes)).not.toContain('"description"');

      const addRes = await clientA.callTool({
        name: "add_to_cart",
        arguments: { dish_id: "D0001", quantity: 1 },
      });
      expect(addRes.isError).not.toBe(true);

      // Isolation: User B's cart is still empty
      const cartB = await clientB.callTool({ name: "view_cart", arguments: {} });
      expect((parseJson(cartB).items as unknown[]).length).toBe(0);

      // Preview & Place & Track & Cancel
      const previewRes = await clientA.callTool({ name: "preview_order", arguments: {} });
      const confirmationId = String(parseJson(previewRes).confirmation_id);

      // User B cannot use A's confirmation_id
      const crossPlace = await clientB.callTool({
        name: "place_order",
        arguments: { confirmation_id: confirmationId },
      });
      expect(crossPlace.isError).toBe(true);
      expect(parseJson(crossPlace).code).toBe("CONFIRMATION_INVALID");

      const placeRes = await clientA.callTool({
        name: "place_order",
        arguments: { confirmation_id: confirmationId },
      });
      expect(placeRes.isError).not.toBe(true);
      const orderId = String(parseJson(placeRes).order_id);

      const trackA = await clientA.callTool({ name: "track_order", arguments: { order_id: orderId } });
      expect(trackA.isError).not.toBe(true);
      expect((parseJson(trackA).order as { status: string }).status).toBe("PLACED");

      // User B cannot see A's order
      const trackB = await clientB.callTool({ name: "track_order", arguments: { order_id: orderId } });
      expect(trackB.isError).toBe(true);
      expect(parseJson(trackB).code).toBe("NOT_FOUND");

      const cancelA = await clientA.callTool({ name: "cancel_order", arguments: { order_id: orderId } });
      expect(cancelA.isError).not.toBe(true);
      expect(parseJson(cancelA).status).toBe("CANCELLED");
    } finally {
      await clientA.close();
      await clientB.close();
    }
  });
});
