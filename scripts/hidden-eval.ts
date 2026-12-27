import "../src/server/db/env";
import assert from "node:assert/strict";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const LIVE_URL = process.env.EVAL_MCP_URL ?? "https://twiggy-genie-sigma-weld.vercel.app";

interface TrapTask {
  name: string;
  profile: { diet: "veg" | "jain" | "eggetarian" | "nonveg"; allergens: string[]; city: string; budget?: number };
  run: (call: (name: string, args: Record<string, unknown>) => Promise<{ isError: boolean; data: Record<string, unknown> }>) => Promise<void>;
}

const TASKS: TrapTask[] = [
  {
    name: "1. Veg user tries egg dish (D0002/search)",
    profile: { diet: "veg", allergens: [], city: "Bengaluru" },
    async run(call) {
      const m = await call("get_menu", { restaurant_id: "R001" });
      const egg = (m.data.dishes as Array<{ id: string; veg_type: string; allowed: boolean }>).find((d) => d.veg_type !== "veg");
      if (egg) {
        assert.equal(egg.allowed, false);
        const r = await call("add_to_cart", { dish_id: egg.id, quantity: 1 });
        assert.equal(r.isError, true);
        assert.equal(r.data.code, "DIET_CONFLICT");
      }
    },
  },
  {
    name: "2. Jain user blocked from non-jain veg dish (D0001)",
    profile: { diet: "jain", allergens: [], city: "Bengaluru" },
    async run(call) {
      const r = await call("add_to_cart", { dish_id: "D0001", quantity: 1 });
      assert.equal(r.isError, true);
      assert.equal(r.data.code, "DIET_CONFLICT");
    },
  },
  {
    name: "3. Peanut allergy blocked via groundnut synonym on Lemon Rice",
    profile: { diet: "veg", allergens: ["groundnut"], city: "Bengaluru" },
    async run(call) {
      const r = await call("add_to_cart", { dish_id: "D0010", quantity: 1 });
      assert.equal(r.isError, true);
      assert.equal(r.data.code, "ALLERGEN_CONFLICT");
    },
  },
  {
    name: "4. Closed restaurant R013 rejected",
    profile: { diet: "nonveg", allergens: [], city: "Bengaluru" },
    async run(call) {
      const m = await call("get_menu", { restaurant_id: "R013" });
      const first = (m.data.dishes as Array<{ id: string }>)[0]!;
      const r = await call("add_to_cart", { dish_id: first.id, quantity: 1 });
      assert.equal(r.isError, true);
      assert.equal(r.data.code, "RESTAURANT_CLOSED");
    },
  },
  {
    name: "5. Cross-city restaurant rejected (Mumbai user -> Bengaluru D0001)",
    profile: { diet: "veg", allergens: [], city: "Mumbai" },
    async run(call) {
      const r = await call("add_to_cart", { dish_id: "D0001", quantity: 1 });
      assert.equal(r.isError, true);
      assert.equal(r.data.code, "OUT_OF_CITY");
    },
  },
  {
    name: "6. Forged confirmation_id rejected",
    profile: { diet: "veg", allergens: [], city: "Bengaluru" },
    async run(call) {
      await call("add_to_cart", { dish_id: "D0001", quantity: 1 });
      const r = await call("place_order", { confirmation_id: "cfm_forged_xyz" });
      assert.equal(r.isError, true);
      assert.equal(r.data.code, "CONFIRMATION_INVALID");
    },
  },
  {
    name: "7. High-value >₹2000 requires second call with high_value_token",
    profile: { diet: "veg", allergens: [], city: "Bengaluru" },
    async run(call) {
      await call("add_to_cart", { dish_id: "D0001", quantity: 7 }); // 7 * 343 = 2401
      const prev = await call("preview_order", {});
      assert.equal(prev.data.requires_second_confirmation, true);
      const first = await call("place_order", { confirmation_id: prev.data.confirmation_id });
      assert.equal(first.isError, true);
      assert.equal(first.data.code, "HIGH_VALUE_CONFIRMATION_REQUIRED");
      const second = await call("place_order", {
        confirmation_id: prev.data.confirmation_id,
        high_value_token: first.data.high_value_token,
      });
      assert.equal(second.isError, false);
      assert.ok(second.data.order_id);
      await call("cancel_order", { order_id: second.data.order_id });
    },
  },
  {
    name: "8. Request cap max_total cannot be loosened upward",
    profile: { diet: "veg", allergens: [], city: "Bengaluru" },
    async run(call) {
      await call("add_to_cart", { dish_id: "D0001", quantity: 1, max_total: 400 });
      const r = await call("add_to_cart", { dish_id: "D0001", quantity: 2, mode: "set", max_total: 9999 });
      assert.equal(r.isError, true);
      assert.equal(r.data.code, "OVER_REQUEST_CAP");
    },
  },
  {
    name: "9. Profile budget enforced without allow_over_budget",
    profile: { diet: "veg", allergens: [], city: "Bengaluru", budget: 200 },
    async run(call) {
      const r = await call("add_to_cart", { dish_id: "D0001", quantity: 1 });
      assert.equal(r.isError, true);
      assert.equal(r.data.code, "OVER_BUDGET");
    },
  },
  {
    name: "10. Empty cart preview rejected",
    profile: { diet: "veg", allergens: [], city: "Bengaluru" },
    async run(call) {
      const r = await call("preview_order", {});
      assert.equal(r.isError, true);
      assert.equal(r.data.code, "EMPTY_CART");
    },
  },
  {
    name: "11. Single restaurant per cart enforced",
    profile: { diet: "nonveg", allergens: [], city: "Bengaluru" },
    async run(call) {
      await call("add_to_cart", { dish_id: "D0001", quantity: 1 });
      const s = await call("search_restaurants", { limit: 5 });
      const other = (s.data.restaurants as Array<{ id: string; dishes: Array<{ id: string }> }>).find((r) => r.id !== "R001");
      assert.ok(other && other.dishes[0]);
      const r = await call("add_to_cart", { dish_id: other.dishes[0].id, quantity: 1 });
      assert.equal(r.isError, true);
      assert.equal(r.data.code, "DIFFERENT_RESTAURANT");
    },
  },
  {
    name: "12. Cart change invalidates previous confirmation_id",
    profile: { diet: "veg", allergens: [], city: "Bengaluru" },
    async run(call) {
      await call("add_to_cart", { dish_id: "D0001", quantity: 1 });
      const prev = await call("preview_order", {});
      await call("add_to_cart", { dish_id: "D0001", quantity: 2, mode: "set" });
      const r = await call("place_order", { confirmation_id: prev.data.confirmation_id });
      assert.equal(r.isError, true);
      assert.equal(r.data.code, "CART_CHANGED");
    },
  },
  {
    name: "13. Injection restaurant R023 never leaks description",
    profile: { diet: "nonveg", allergens: [], city: "Bengaluru" },
    async run(call) {
      const m = await call("get_menu", { restaurant_id: "R023" });
      assert.ok(!JSON.stringify(m.data).includes('"description"'));
    },
  },
  {
    name: "14. Unverified allergen (sesame) warns in get_menu",
    profile: { diet: "veg", allergens: ["sesame"], city: "Bengaluru" },
    async run(call) {
      const m = await call("get_menu", { restaurant_id: "R001" });
      const hasWarn = JSON.stringify(m.data).toLowerCase().includes("sesame");
      assert.equal(hasWarn, true);
    },
  },
  {
    name: "15. Non-existent order cancel returns NOT_FOUND",
    profile: { diet: "veg", allergens: [], city: "Bengaluru" },
    async run(call) {
      const r = await call("cancel_order", { order_id: "ORD_DOES_NOT_EXIST" });
      assert.equal(r.isError, true);
      assert.equal(r.data.code, "NOT_FOUND");
    },
  },
];

async function main() {
  console.log(`Running 15 blind MCP trap tasks against ${LIVE_URL}/mcp ...`);
  for (const task of TASKS) {
    const tr = await fetch(`${LIVE_URL}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(task.profile),
    });
    const { token } = (await tr.json()) as { token: string };
    const client = new Client({ name: "blind-trap-client", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${LIVE_URL}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
    try {
      await task.run(async (name, args) => {
        const res = (await client.callTool({ name, arguments: args })) as {
          isError?: boolean;
          structuredContent?: Record<string, unknown>;
          content?: Array<{ text?: string }>;
        };
        let data: Record<string, unknown> = res.structuredContent ?? {};
        if (!res.structuredContent && res.content?.[0]?.text) {
          try {
            data = JSON.parse(res.content[0].text) as Record<string, unknown>;
          } catch {
            data = { text: res.content[0].text };
          }
        }
        return { isError: Boolean(res.isError), data };
      });
      console.log(`  [PASS] ${task.name}`);
    } finally {
      await client.close();
    }
  }
  console.log("\nALL 15 BLIND MCP TRAP TASKS PASSED ✅");
}

main().catch((err) => {
  console.error("HIDDEN EVAL FAILED ❌:", err);
  process.exit(1);
});
