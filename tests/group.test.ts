import "../src/server/db/env";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createEvalUserAndToken, loadUserProfile } from "../src/server/auth";
import { getDb, getPool } from "../src/server/db";
import { confirmations, dishes, groupOrders, orders, restaurants, users } from "../src/server/db/schema";
import { DomainError } from "../src/server/domain/errors";
import {
  addGuestGroupItem,
  createGroupOrder,
  placeGroupOrder,
  previewGroupOrder,
} from "../src/server/domain/group";

const hasDb = Boolean(process.env.DATABASE_URL);
const createdUserIds: string[] = [];

describe.skipIf(!hasDb)("group orders bonus integration tests", { timeout: 30_000 }, () => {
  afterAll(async () => {
    if (createdUserIds.length > 0) {
      const db = getDb();
      await db.delete(groupOrders).where(inArray(groupOrders.hostUserId, createdUserIds));
      await db.delete(orders).where(inArray(orders.userId, createdUserIds));
      await db.delete(confirmations).where(inArray(confirmations.userId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await getPool().end();
  }, 30_000);

  it("enforces per-guest diet/allergens, host-only preview/place, and >₹2,000 two-step", async () => {
    const db = getDb();
    const hostRes = await createEvalUserAndToken({ diet: "nonveg", allergens: [], city: "Bengaluru" });
    const otherRes = await createEvalUserAndToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    createdUserIds.push(hostRes.userId, otherRes.userId);
    const host = (await loadUserProfile(hostRes.userId, "bearer"))!;
    const other = (await loadUserProfile(otherRes.userId, "bearer"))!;

    const grp = await createGroupOrder(host, { restaurant_id: "R001", title: "Office Lunch" });
    expect(grp.share_token.startsWith("grp_")).toBe(true);

    // Find a dish with peanut allergen in R001 or any restaurant
    const [r1Peanut] = await db
      .select({ id: dishes.id })
      .from(dishes)
      .where(sql`${dishes.restaurantId} = 'R001' AND 'peanut' = ANY(${dishes.allergens})`)
      .limit(1);
    if (r1Peanut) {
      await expect(
        addGuestGroupItem(grp.share_token, {
          guest_name: "Priya",
          guest_diet: "veg",
          guest_allergens: ["peanut"],
          dish_id: r1Peanut.id,
          quantity: 1,
        }),
      ).rejects.toThrow(DomainError);
    }

    // Dish from another restaurant blocked
    const [otherRestDish] = await db
      .select({ id: dishes.id })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(sql`${dishes.restaurantId} <> 'R001' AND ${restaurants.city} = 'Bengaluru'`)
      .limit(1);
    await expect(
      addGuestGroupItem(grp.share_token, {
        guest_name: "Kiran",
        guest_diet: "veg",
        guest_allergens: [],
        dish_id: otherRestDish!.id,
        quantity: 1,
      }),
    ).rejects.toThrow(DomainError);

    // Safe guest item pushed above ₹2,000 (D0001 = ₹343, 7 * 343 = ₹2401)
    await addGuestGroupItem(grp.share_token, {
      guest_name: "Ananya",
      guest_diet: "veg",
      guest_allergens: ["peanut"],
      dish_id: "D0001",
      quantity: 7,
    });

    // Non-host CANNOT preview
    await expect(previewGroupOrder(other, grp.share_token)).rejects.toThrow(DomainError);

    // Host preview -> requires second confirmation above ₹2,000
    const prev = await previewGroupOrder(host, grp.share_token);
    expect(prev.total).toBe(2401);
    expect(prev.requires_second_confirmation).toBe(true);

    let hvToken = "";
    try {
      await placeGroupOrder(host, grp.share_token, { confirmation_id: prev.confirmation_id });
      throw new Error("Expected HIGH_VALUE_CONFIRMATION_REQUIRED");
    } catch (err) {
      expect((err as DomainError).code).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
      hvToken = String((err as DomainError).extra?.high_value_token ?? "");
    }

    const placed = await placeGroupOrder(host, grp.share_token, {
      confirmation_id: prev.confirmation_id,
      high_value_token: hvToken,
    });
    expect(placed.status).toBe("PLACED");
  });
});
