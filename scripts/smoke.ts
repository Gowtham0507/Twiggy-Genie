import assert from "node:assert/strict";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const EXPECTED_TOOLS = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
];

function parseToolJson(result: unknown): Record<string, unknown> {
  const res = result as {
    structuredContent?: Record<string, unknown>;
    content?: Array<{ type: string; text?: string }>;
  };
  if (res.structuredContent && typeof res.structuredContent === "object") {
    return res.structuredContent;
  }
  const text = res.content?.[0]?.text;
  if (!text) return {};
  return JSON.parse(text) as Record<string, unknown>;
}

async function main() {
  const baseUrl = (process.argv[2] ?? process.env.APP_BASE_URL ?? "http://localhost:3000").replace(
    /\/+$/,
    "",
  );
  console.log(`Running Twiggy Genie smoke test against ${baseUrl} ...`);

  // 1. Verify /mcp rejects missing token with 401 + WWW-Authenticate
  const unauthRes = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  assert.equal(unauthRes.status, 401, `Expected 401 without token, got ${unauthRes.status}`);
  const wwwAuth = unauthRes.headers.get("www-authenticate") ?? "";
  assert.ok(wwwAuth.toLowerCase().includes("bearer"), `Missing Bearer WWW-Authenticate header: ${wwwAuth}`);
  console.log("  [ok] /mcp returns 401 + WWW-Authenticate without token");

  // 2. Verify /mcp rejects untrusted Origin with 403
  const badOriginRes = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://evil.example.com",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  assert.equal(badOriginRes.status, 403, `Expected 403 on untrusted Origin, got ${badOriginRes.status}`);
  console.log("  [ok] /mcp rejects untrusted Origin with 403");

  // 3. Get eval token via POST /api/eval/token (using Bangalore alias!)
  const tokenRes = await fetch(`${baseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      diet: "veg",
      allergens: ["peanut"],
      city: "bangalore",
      budget: 1000,
    }),
  });
  assert.equal(tokenRes.status, 201, `Expected 201 from /api/eval/token, got ${tokenRes.status}`);
  const { token } = (await tokenRes.json()) as { token: string };
  assert.ok(token && token.length > 10, "Missing token in /api/eval/token response");
  console.log("  [ok] POST /api/eval/token issued token (Bangalore -> Bengaluru alias)");

  // 4. Connect official MCP v2 Client
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });
  const client = new Client({ name: "twiggy-smoke-client", version: "1.0.0" });
  await client.connect(transport);

  try {
    // 5. List tools
    const listRes = await client.listTools();
    const names = listRes.tools.map((t) => t.name).sort();
    assert.deepEqual(names, [...EXPECTED_TOOLS].sort(), `Unexpected tools: ${names.join(", ")}`);
    console.log(`  [ok] listTools returned all 8 tools`);

    // 6. search_restaurants
    const searchRes = await client.callTool({
      name: "search_restaurants",
      arguments: { query: "lunch", max_price: 500, limit: 5 },
    });
    assert.ok(!searchRes.isError, "search_restaurants returned error");
    const searchData = parseToolJson(searchRes);
    const rests = (searchData.restaurants ?? []) as Array<{ id: string; dishes: Array<{ id: string }> }>;
    assert.ok(rests.length > 0, "Expected at least one matching restaurant in Bengaluru");
    assert.ok(!JSON.stringify(searchData).includes('"description"'), "description leaked in search!");
    console.log(`  [ok] search_restaurants returned ${rests.length} restaurant(s) (no description)`);

    // 7. get_menu R001 + add_to_cart D0001
    const menuRes = await client.callTool({
      name: "get_menu",
      arguments: { restaurant_id: "R001" },
    });
    assert.ok(!menuRes.isError, "get_menu R001 failed");
    const menuData = parseToolJson(menuRes);
    assert.ok(!JSON.stringify(menuData).includes('"description"'), "description leaked in get_menu!");
    console.log("  [ok] get_menu R001 succeeded (no description)");

    // 8. Assert closed restaurant (R013 in Bengaluru) is rejected
    const closedMenu = await client.callTool({
      name: "get_menu",
      arguments: { restaurant_id: "R013" },
    });
    const closedDishes = ((parseToolJson(closedMenu).dishes ?? []) as Array<{ id: string; allowed: boolean }>);
    assert.ok(closedDishes.length > 0, "R013 should have dishes");
    assert.ok(closedDishes.every((d) => !d.allowed), "All R013 dishes must be allowed=false");
    const closedAdd = await client.callTool({
      name: "add_to_cart",
      arguments: { dish_id: closedDishes[0]!.id, quantity: 1 },
    });
    assert.equal(closedAdd.isError, true, "Closed restaurant add_to_cart must fail");
    const closedErr = parseToolJson(closedAdd);
    assert.equal(closedErr.code, "RESTAURANT_CLOSED", `Expected RESTAURANT_CLOSED, got ${closedErr.code}`);
    console.log("  [ok] Closed restaurant R013 rejected with RESTAURANT_CLOSED");

    // 9. Add D0001 (Bengaluru veg dish, no peanut, price 343 <= 1000)
    const addRes = await client.callTool({
      name: "add_to_cart",
      arguments: { dish_id: "D0001", quantity: 1 },
    });
    assert.ok(!addRes.isError, `add_to_cart D0001 failed: ${JSON.stringify(addRes)}`);
    const cartData = parseToolJson(addRes);
    assert.equal(cartData.total, 343, `Expected D0001 total 343, got ${cartData.total}`);
    console.log("  [ok] add_to_cart D0001 succeeded (total ₹343)");

    // 10. Forged confirmation id must be rejected
    const forgedRes = await client.callTool({
      name: "place_order",
      arguments: { confirmation_id: "cfm_forged_smoke_test" },
    });
    assert.equal(forgedRes.isError, true, "Forged confirmation_id must be rejected");
    assert.equal(parseToolJson(forgedRes).code, "CONFIRMATION_INVALID");
    console.log("  [ok] Forged confirmation_id rejected with CONFIRMATION_INVALID");

    // 11. view_cart -> preview_order -> place_order -> track_order -> cancel_order
    const viewRes = await client.callTool({ name: "view_cart", arguments: {} });
    assert.ok(!viewRes.isError, "view_cart failed");

    const previewRes = await client.callTool({ name: "preview_order", arguments: {} });
    assert.ok(!previewRes.isError, "preview_order failed");
    const preview = parseToolJson(previewRes);
    const confirmationId = String(preview.confirmation_id ?? "");
    assert.ok(confirmationId.length > 5, "Missing confirmation_id from preview_order");

    const placeRes = await client.callTool({
      name: "place_order",
      arguments: { confirmation_id: confirmationId },
    });
    assert.ok(!placeRes.isError, `place_order failed: ${JSON.stringify(placeRes)}`);
    const placed = parseToolJson(placeRes);
    const orderId = String(placed.order_id ?? "");
    assert.ok(orderId.length > 5, "Missing order_id from place_order");
    console.log(`  [ok] preview_order -> place_order succeeded (${orderId})`);

    const trackRes = await client.callTool({
      name: "track_order",
      arguments: { order_id: orderId },
    });
    assert.ok(!trackRes.isError, "track_order failed");
    const tracked = parseToolJson(trackRes);
    assert.equal((tracked.order as { status: string }).status, "PLACED");

    const cancelRes = await client.callTool({
      name: "cancel_order",
      arguments: { order_id: orderId },
    });
    assert.ok(!cancelRes.isError, "cancel_order failed");
    assert.equal(parseToolJson(cancelRes).status, "CANCELLED");
    console.log("  [ok] track_order -> cancel_order succeeded (PLACED -> CANCELLED)");

    console.log("\nSMOKE TEST PASSED ✅");
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error("\nSMOKE TEST FAILED ❌:", err);
  process.exit(1);
});
