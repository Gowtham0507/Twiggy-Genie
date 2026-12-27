import { getTableName } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as schema from "../src/server/db/schema";

describe("database schema foundation", () => {
  it("exports all 15 required tables", () => {
    const tables = [
      schema.users,
      schema.profiles,
      schema.sessions,
      schema.apiTokens,
      schema.restaurants,
      schema.dishes,
      schema.carts,
      schema.cartItems,
      schema.confirmations,
      schema.orders,
      schema.orderItems,
      schema.orderEvents,
      schema.chats,
      schema.chatMessages,
      schema.rateLimits,
    ].map((t) => getTableName(t));

    expect(tables).toEqual([
      "users",
      "profiles",
      "sessions",
      "api_tokens",
      "restaurants",
      "dishes",
      "carts",
      "cart_items",
      "confirmations",
      "orders",
      "order_items",
      "order_events",
      "chats",
      "chat_messages",
      "rate_limits",
    ]);
  });

  it("stores token hashes instead of raw tokens in api_tokens and sessions", () => {
    expect("tokenHash" in schema.apiTokens).toBe(true);
    expect("token" in schema.apiTokens).toBe(false);
    expect("tokenHash" in schema.sessions).toBe(true);
    expect("token" in schema.sessions).toBe(false);
  });

  it("snapshots unitPrice on order_items", () => {
    expect("unitPrice" in schema.orderItems).toBe(true);
    expect("dishNameSnapshot" in schema.orderItems).toBe(true);
    expect("lineTotal" in schema.orderItems).toBe(true);
  });
});
