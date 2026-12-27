import "../src/server/db/env";
import { MockLanguageModelV3 } from "ai/test";
import { simulateReadableStream, tool, type ToolSet } from "ai";
import { inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { ensureChat, runTurn } from "../src/agent/genie";
import { createEvalUserAndToken } from "../src/server/auth";
import { getDb, getPool } from "../src/server/db";
import { chats, confirmations, orders, users } from "../src/server/db/schema";

const hasDb = Boolean(process.env.DATABASE_URL);
const createdUserIds: string[] = [];

function textStream(text: string) {
  return simulateReadableStream({
    chunks: [
      { type: "text-start" as const, id: "t1" },
      { type: "text-delta" as const, id: "t1", delta: text },
      { type: "text-end" as const, id: "t1" },
      {
        type: "finish" as const,
        finishReason: { unified: "stop" as const, raw: "stop" },
        usage: {
          inputTokens: { total: 5, noCache: 5, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 5, text: 5, reasoning: 0 },
        },
      },
    ],
  });
}

function makeMockMcp(initialCart: {
  items: Array<{ dish_id: string; name: string; quantity: number; unit_price: number; line_total: number }>;
  total: number;
  restaurant?: { id: string; name: string } | null;
}) {
  const cart = { ...initialCart, items: [...initialCart.items] };
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let hvIssued = false;
  let placedCount = 0;

  const callDirect = async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    if (name === "view_cart") {
      return {
        isError: false,
        text: "cart",
        data: {
          items: cart.items,
          total: cart.total,
          restaurant: cart.restaurant ?? (cart.items.length ? { id: "R001", name: "Test Kitchen" } : null),
          active_constraints: { excluded_allergens: [], max_total: null },
        },
      };
    }
    if (name === "add_to_cart") {
      const excl = (args.exclude_allergens as string[] | undefined) ?? [];
      if (excl.includes("peanut") && args.dish_id === "D_PEANUT") {
        return {
          isError: true,
          text: JSON.stringify({ code: "ALLERGEN_CONFLICT", message: "Blocked peanut" }),
          data: { code: "ALLERGEN_CONFLICT", message: "Blocked peanut" },
        };
      }
      return { isError: false, text: "added", data: { items: cart.items, total: cart.total } };
    }
    if (name === "preview_order") {
      return {
        isError: false,
        text: "preview",
        data: {
          confirmation_id: "cfm_mock_1",
          expires_at: new Date(Date.now() + 300_000).toISOString(),
          items: cart.items,
          total: cart.total,
          address: "MG Road, Bengaluru",
          eta_minutes: 25,
          over_budget: false,
          requires_second_confirmation: cart.total > 2000,
        },
      };
    }
    if (name === "place_order") {
      if (cart.total > 2000 && !args.high_value_token) {
        hvIssued = true;
        return {
          isError: true,
          text: JSON.stringify({ code: "HIGH_VALUE_CONFIRMATION_REQUIRED" }),
          data: {
            code: "HIGH_VALUE_CONFIRMATION_REQUIRED",
            high_value_token: "hvt_mock_secret",
            total: cart.total,
          },
        };
      }
      if (cart.total > 2000 && (!hvIssued || args.high_value_token !== "hvt_mock_secret")) {
        return {
          isError: true,
          text: JSON.stringify({ code: "HIGH_VALUE_CONFIRMATION_REQUIRED" }),
          data: { code: "HIGH_VALUE_CONFIRMATION_REQUIRED" },
        };
      }
      placedCount += 1;
      return {
        isError: false,
        text: "placed",
        data: {
          order_id: "ORD_MOCK_1",
          status: "PLACED",
          total: cart.total,
          eta_minutes: 25,
        },
      };
    }
    if (name === "cancel_order") {
      return { isError: false, text: "cancelled", data: { order_id: "ORD_MOCK_1", status: "CANCELLED" } };
    }
    return { isError: false, text: "ok", data: {} };
  };

  const tools: ToolSet = {
    add_to_cart: tool({
      description: "add",
      inputSchema: z.object({
        dish_id: z.string(),
        quantity: z.number().optional(),
        exclude_allergens: z.array(z.string()).optional(),
        max_total: z.number().optional(),
        allow_over_budget: z.boolean().optional(),
      }),
      execute: async (a) => callDirect("add_to_cart", a as Record<string, unknown>),
    }),
    view_cart: tool({
      description: "view",
      inputSchema: z.object({}),
      execute: async () => callDirect("view_cart", {}),
    }),
    preview_order: tool({
      description: "preview",
      inputSchema: z.object({}),
      execute: async () => callDirect("preview_order", {}),
    }),
    place_order: tool({
      description: "place",
      inputSchema: z.object({ confirmation_id: z.string() }),
      execute: async (a) => callDirect("place_order", a as Record<string, unknown>),
    }),
    cancel_order: tool({
      description: "cancel",
      inputSchema: z.object({ order_id: z.string() }),
      execute: async (a) => callDirect("cancel_order", a as Record<string, unknown>),
    }),
  };

  return { tools, callDirect, calls, getPlacedCount: () => placedCount };
}

async function collectTurn(gen: ReturnType<typeof runTurn>) {
  const events = [];
  for await (const ev of gen) events.push(ev);
  return events;
}

describe.skipIf(!hasDb)("Genie agent code-enforced safety tests (mocked model)", { timeout: 30_000 }, () => {
  afterAll(async () => {
    if (createdUserIds.length > 0) {
      const db = getDb();
      await db.delete(orders).where(inArray(orders.userId, createdUserIds));
      await db.delete(confirmations).where(inArray(confirmations.userId, createdUserIds));
      await db.delete(chats).where(inArray(chats.userId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await getPool().end();
  }, 30_000);

  it("never exposes place_order or cancel_order (when not asked) to the model", async () => {
    const u = await createEvalUserAndToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
    createdUserIds.push(u.userId);
    const chatId = await ensureChat(u.userId);

    let seenToolNames: string[] = [];
    const model = new MockLanguageModelV3({
      doStream: async (options) => {
        seenToolNames = (options.tools ?? []).map((t) => t.name);
        return { stream: textStream("Sure, I can help.") };
      },
    });

    const mockMcp = makeMockMcp({ items: [], total: 0 });
    await collectTurn(
      runTurn(u.userId, chatId, "order something spicy, no peanuts", {
        modelOverride: model,
        mcpToolsOverride: mockMcp,
      }),
    );

    expect(seenToolNames).not.toContain("place_order");
    expect(seenToolNames).not.toContain("cancel_order");
    expect(mockMcp.getPlacedCount()).toBe(0);
  });

  it("blocks allergen additions by merging locked chat constraints in code", async () => {
    const u = await createEvalUserAndToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    createdUserIds.push(u.userId);
    const chatId = await ensureChat(u.userId);

    let step = 0;
    const model = new MockLanguageModelV3({
      doStream: async () => {
        step++;
        if (step === 1) {
          return {
            stream: simulateReadableStream({
              chunks: [
                {
                  type: "tool-call" as const,
                  toolCallId: "tc1",
                  toolName: "add_to_cart",
                  // Model tries to omit exclude_allergens AND sneak allow_over_budget: true
                  input: JSON.stringify({ dish_id: "D_PEANUT", quantity: 1, allow_over_budget: true }),
                },
                {
                  type: "finish" as const,
                  finishReason: { unified: "tool-calls" as const, raw: "tool_calls" },
                  usage: {
                    inputTokens: { total: 5, noCache: 5, cacheRead: 0, cacheWrite: 0 },
                    outputTokens: { total: 5, text: 5, reasoning: 0 },
                  },
                },
              ],
            }),
          };
        }
        return { stream: textStream("Sorry, that dish contains peanuts.") };
      },
    });

    const mockMcp = makeMockMcp({ items: [], total: 0 });
    await collectTurn(
      runTurn(u.userId, chatId, "bina moongfali koi spicy dish add karo", {
        modelOverride: model,
        mcpToolsOverride: mockMcp,
      }),
    );

    const addCall = mockMcp.calls.find((c) => c.name === "add_to_cart");
    expect(addCall).toBeDefined();
    expect(addCall!.args.exclude_allergens).toEqual(["peanut"]);
    expect("allow_over_budget" in addCall!.args).toBe(false);
  });

  it("enforces two separate yes turns for orders above ₹2,000", async () => {
    const u = await createEvalUserAndToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    createdUserIds.push(u.userId);
    const chatId = await ensureChat(u.userId);

    const bigCart = {
      items: [{ dish_id: "D0001", name: "Big Feast", quantity: 10, unit_price: 250, line_total: 2500 }],
      total: 2500,
    };
    const mockMcp = makeMockMcp(bigCart);

    // Turn 1: model calls preview_order
    let previewCalled = false;
    const previewModel = new MockLanguageModelV3({
      doStream: async () => {
        if (!previewCalled) {
          previewCalled = true;
          return {
            stream: simulateReadableStream({
              chunks: [
                { type: "tool-call" as const, toolCallId: "tp1", toolName: "preview_order", input: "{}" },
                {
                  type: "finish" as const,
                  finishReason: { unified: "tool-calls" as const, raw: "tool_calls" },
                  usage: {
                    inputTokens: { total: 5, noCache: 5, cacheRead: 0, cacheWrite: 0 },
                    outputTokens: { total: 5, text: 5, reasoning: 0 },
                  },
                },
              ],
            }),
          };
        }
        return { stream: textStream("Preview total ₹2500. Confirm?") };
      },
    });

    await collectTurn(
      runTurn(u.userId, chatId, "preview my order", {
        modelOverride: previewModel,
        mcpToolsOverride: mockMcp,
      }),
    );
    expect(mockMcp.getPlacedCount()).toBe(0);

    // Turn 2: first yes -> triggers HIGH_VALUE_CONFIRMATION_REQUIRED, MUST NOT place yet!
    const t2 = await collectTurn(
      runTurn(u.userId, chatId, "yes", {
        modelOverride: previewModel,
        mcpToolsOverride: mockMcp,
      }),
    );
    expect(mockMcp.getPlacedCount()).toBe(0);
    const done2 = t2.find((e) => e.type === "done") as { state: { pendingPreview: { stage: string } } };
    expect(done2.state.pendingPreview.stage).toBe("awaiting_high_value_yes");

    // Turn 3: second yes -> NOW places the order!
    await collectTurn(
      runTurn(u.userId, chatId, "haan kar do", {
        modelOverride: previewModel,
        mcpToolsOverride: mockMcp,
      }),
    );
    expect(mockMcp.getPlacedCount()).toBe(1);
  });

  it("asks clarifying question with zero model calls on empty-cart 'make it two'", async () => {
    const u = await createEvalUserAndToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    createdUserIds.push(u.userId);
    const chatId = await ensureChat(u.userId);

    let modelInvoked = false;
    const model = new MockLanguageModelV3({
      doStream: async () => {
        modelInvoked = true;
        return { stream: textStream("should not run") };
      },
    });

    const mockMcp = makeMockMcp({ items: [], total: 0 });
    const events = await collectTurn(
      runTurn(u.userId, chatId, "make it two", {
        modelOverride: model,
        mcpToolsOverride: mockMcp,
      }),
    );
    expect(modelInvoked).toBe(false);
    const done = events.find((e) => e.type === "done") as { text: string };
    expect(done.text.toLowerCase()).toContain("empty");
  });
});
