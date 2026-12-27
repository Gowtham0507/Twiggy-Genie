import "../src/server/db/env";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import {
  createApiToken,
  createEvalUserAndToken,
  loadUserProfile,
  requireUser,
  revokeApiToken,
} from "../src/server/auth";
import { getDb, getPool } from "../src/server/db";
import { confirmations, dishes, orders, restaurants, users } from "../src/server/db/schema";
import { DomainError } from "../src/server/domain/errors";
import {
  addToCart,
  cancelOrder,
  getMenu,
  getOrder,
  placeOrder,
  previewOrder,
  searchRestaurants,
  viewCart,
} from "../src/server/domain/service";

const hasDb = Boolean(process.env.DATABASE_URL);
const createdUserIds: string[] = [];

async function makeUser(opts: {
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens?: string[];
  city: string;
  budget?: number;
}) {
  const res = await createEvalUserAndToken({
    diet: opts.diet,
    allergens: opts.allergens ?? [],
    city: opts.city,
    budget: opts.budget,
  });
  createdUserIds.push(res.userId);
  const user = await loadUserProfile(res.userId, "bearer");
  if (!user) throw new Error("Expected created user profile");
  return { user, token: res.token };
}

async function expectDomainError(promise: Promise<unknown>, code: string) {
  try {
    await promise;
    throw new Error(`Expected DomainError ${code}, but promise resolved`);
  } catch (err) {
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).code).toBe(code);
    return err as DomainError;
  }
}

describe.skipIf(!hasDb)(
  "commerce domain & auth integration tests (Neon Postgres)",
  { timeout: 30_000 },
  () => {
  afterAll(async () => {
    if (createdUserIds.length > 0) {
      const db = getDb();
      await db.delete(orders).where(inArray(orders.userId, createdUserIds));
      await db.delete(confirmations).where(inArray(confirmations.userId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await getPool().end();
  }, 30_000);

  it("rejects missing, bad, and revoked bearer tokens with 401", async () => {
    const missingReq = new Request("http://localhost:3000/api/cart");
    await expectDomainError(requireUser(missingReq), "UNAUTHORIZED");

    const badReq = new Request("http://localhost:3000/api/cart", {
      headers: { Authorization: "Bearer tgt_invalid_token_123" },
    });
    await expectDomainError(requireUser(badReq), "UNAUTHORIZED");

    const { user } = await makeUser({ diet: "veg", city: "Bengaluru" });
    const created = await createApiToken(user.id, "revoke-test");
    const okReq = new Request("http://localhost:3000/api/cart", {
      headers: { Authorization: `Bearer ${created.token}` },
    });
    const authed = await requireUser(okReq);
    expect(authed.id).toBe(user.id);

    const revoked = await revokeApiToken(user.id, created.id);
    expect(revoked).toBe(true);

    const revokedReq = new Request("http://localhost:3000/api/cart", {
      headers: { Authorization: `Bearer ${created.token}` },
    });
    await expectDomainError(requireUser(revokedReq), "UNAUTHORIZED");
  });

  it("never leaks restaurant description in search or menu", async () => {
    const { user } = await makeUser({ diet: "nonveg", city: "Bengaluru" });
    const searchRes = await searchRestaurants(user, { limit: 10 });
    for (const r of searchRes.restaurants) {
      expect("description" in r).toBe(false);
    }

    const menuRes = await getMenu(user, "R001");
    expect("description" in menuRes.restaurant).toBe(false);
  });

  it("blocks closed restaurants, other city, and second restaurant in cart", async () => {
    const db = getDb();
    const { user } = await makeUser({ diet: "nonveg", city: "Bengaluru" });

    // Closed restaurant R013 (ensure we pick a dish from a closed restaurant in Bengaluru)
    const [closedRest] = await db
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(sql`${restaurants.isOpen} = false AND ${restaurants.city} = 'Bengaluru'`)
      .limit(1);
    if (closedRest) {
      const [closedDish] = await db
        .select({ id: dishes.id })
        .from(dishes)
        .where(eq(dishes.restaurantId, closedRest.id))
        .limit(1);
      if (closedDish) {
        await expectDomainError(
          addToCart(user, { dish_id: closedDish.id, quantity: 1 }),
          "RESTAURANT_CLOSED",
        );
      }
    }

    // Other city
    const [otherCityRest] = await db
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(sql`${restaurants.isOpen} = true AND ${restaurants.city} <> 'Bengaluru'`)
      .limit(1);
    expect(otherCityRest).toBeDefined();
    const [otherDish] = await db
      .select({ id: dishes.id })
      .from(dishes)
      .where(eq(dishes.restaurantId, otherCityRest!.id))
      .limit(1);
    await expectDomainError(
      addToCart(user, { dish_id: otherDish!.id, quantity: 1 }),
      "OUT_OF_CITY",
    );

    // Two different open restaurants in Bengaluru
    const blrOpen = await db
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(sql`${restaurants.isOpen} = true AND ${restaurants.city} = 'Bengaluru'`)
      .limit(2);
    expect(blrOpen.length).toBe(2);
    const [dish1] = await db
      .select({ id: dishes.id })
      .from(dishes)
      .where(eq(dishes.restaurantId, blrOpen[0]!.id))
      .limit(1);
    const [dish2] = await db
      .select({ id: dishes.id })
      .from(dishes)
      .where(eq(dishes.restaurantId, blrOpen[1]!.id))
      .limit(1);

    await addToCart(user, { dish_id: dish1!.id, quantity: 1 });
    await expectDomainError(
      addToCart(user, { dish_id: dish2!.id, quantity: 1 }),
      "DIFFERENT_RESTAURANT",
    );
  });

  it("blocks hidden allergens from real DB rows (Lemon Rice, Quinoa Salad, Chicken Kathi Roll)", async () => {
    const db = getDb();
    const checkHidden = async (
      nameLike: string,
      allergen: string,
      diet: "veg" | "nonveg",
    ) => {
      const [row] = await db
        .select({ dishId: dishes.id, city: restaurants.city })
        .from(dishes)
        .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
        .where(
          sql`${restaurants.isOpen} = true AND ${dishes.name} ILIKE ${"%" + nameLike + "%"} AND ${allergen} = ANY(${dishes.allergens})`,
        )
        .limit(1);
      expect(row).toBeDefined();
      const { user } = await makeUser({ diet, allergens: [allergen], city: row!.city });
      await expectDomainError(
        addToCart(user, { dish_id: row!.dishId, quantity: 1 }),
        "ALLERGEN_CONFLICT",
      );
    };

    await checkHidden("Lemon Rice", "peanut", "veg");
    await checkHidden("Quinoa Salad", "tree_nut", "veg");
    await checkHidden("Chicken Kathi Roll", "gluten", "nonveg");
  });

  it("enforces request max_total cap strictly vs profile budget", async () => {
    const db = getDb();
    const [row] = await db
      .select({ dishId: dishes.id, price: dishes.price, city: restaurants.city })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(sql`${restaurants.isOpen} = true AND ${dishes.price} >= 150 AND ${dishes.price} <= 300`)
      .limit(1);
    expect(row).toBeDefined();

    const { user } = await makeUser({
      diet: "nonveg",
      city: row!.city,
      budget: row!.price - 10,
    });

    // Over profile budget without allow_over_budget -> OVER_BUDGET
    await expectDomainError(
      addToCart(user, { dish_id: row!.dishId, quantity: 1 }),
      "OVER_BUDGET",
    );

    // With allow_over_budget=true and max_total set -> succeeds up to max_total
    await addToCart(user, {
      dish_id: row!.dishId,
      quantity: 1,
      max_total: row!.price,
      allow_over_budget: true,
    });

    // Adding another unit exceeds max_total -> OVER_REQUEST_CAP even if allow_over_budget=true
    await expectDomainError(
      addToCart(user, {
        dish_id: row!.dishId,
        quantity: 2,
        mode: "set",
        max_total: row!.price * 5, // attempt to loosen cap should be ignored
        allow_over_budget: true,
      }),
      "OVER_REQUEST_CAP",
    );
  });

  it("isolates users and validates forged/expired/reused/changed confirmations", async () => {
    const db = getDb();
    const [row] = await db
      .select({ dishId: dishes.id, price: dishes.price, city: restaurants.city })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(sql`${restaurants.isOpen} = true AND ${dishes.vegType} = 'veg' AND ${dishes.price} <= 400`)
      .limit(1);
    expect(row).toBeDefined();

    const a = await makeUser({ diet: "veg", city: row!.city });
    const b = await makeUser({ diet: "veg", city: row!.city });

    await addToCart(a.user, { dish_id: row!.dishId, quantity: 1 });
    const cartB = await viewCart(b.user);
    expect(cartB.items.length).toBe(0);

    const prevA = await previewOrder(a.user);

    // Forged confirmation
    await expectDomainError(
      placeOrder(a.user, { confirmation_id: "cfm_forged" }),
      "CONFIRMATION_INVALID",
    );

    // Another user's confirmation
    await expectDomainError(
      placeOrder(b.user, { confirmation_id: prevA.confirmation_id }),
      "CONFIRMATION_INVALID",
    );

    // Cart changed after preview
    await addToCart(a.user, { dish_id: row!.dishId, quantity: 2, mode: "set" });
    await expectDomainError(
      placeOrder(a.user, { confirmation_id: prevA.confirmation_id }),
      "CART_CHANGED",
    );

    // Expired confirmation
    const prevA2 = await previewOrder(a.user);
    await db
      .update(confirmations)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(confirmations.id, prevA2.confirmation_id));
    await expectDomainError(
      placeOrder(a.user, { confirmation_id: prevA2.confirmation_id }),
      "CONFIRMATION_EXPIRED",
    );

    // Parallel place calls create EXACTLY one order
    const prevA3 = await previewOrder(a.user);
    const results = await Promise.allSettled([
      placeOrder(a.user, { confirmation_id: prevA3.confirmation_id }),
      placeOrder(a.user, { confirmation_id: prevA3.confirmation_id }),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);

    const orderId = (fulfilled[0] as PromiseFulfilledResult<{ order_id: string }>).value.order_id;

    // Reused confirmation rejected
    await expectDomainError(
      placeOrder(a.user, { confirmation_id: prevA3.confirmation_id }),
      "CONFIRMATION_INVALID",
    );

    // User B cannot see or cancel user A's order
    await expectDomainError(getOrder(b.user, orderId), "NOT_FOUND");
    await expectDomainError(cancelOrder(b.user, orderId), "NOT_FOUND");

    // Cancel works in PLACED status
    const cancelled = await cancelOrder(a.user, orderId);
    expect(cancelled.status).toBe("CANCELLED");

    // Second cancel fails
    await expectDomainError(cancelOrder(a.user, orderId), "NOT_CANCELLABLE");
  });

  it("handles exact high-value boundary: 2000 (one step) vs >2000 (two steps)", async () => {
    const db = getDb();
    // Pick a dish with price dividing 2000 (e.g. 200, 250, 400, 500, 100)
    const [exactDish] = await db
      .select({ dishId: dishes.id, price: dishes.price, city: restaurants.city })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(sql`${restaurants.isOpen} = true AND ${dishes.price} IN (100, 200, 250, 400, 500)`)
      .limit(1);
    expect(exactDish).toBeDefined();

    const qtyFor2000 = 2000 / exactDish!.price;
    const u1 = await makeUser({ diet: "nonveg", city: exactDish!.city });
    await addToCart(u1.user, { dish_id: exactDish!.dishId, quantity: qtyFor2000 });
    const p1 = await previewOrder(u1.user);
    expect(p1.total).toBe(2000);
    expect(p1.requires_second_confirmation).toBe(false);
    const o1 = await placeOrder(u1.user, { confirmation_id: p1.confirmation_id });
    expect(o1.total).toBe(2000);
    expect(o1.status).toBe("PLACED");

    // >2000 (two steps)
    const u2 = await makeUser({ diet: "nonveg", city: exactDish!.city });
    await addToCart(u2.user, { dish_id: exactDish!.dishId, quantity: qtyFor2000 + 1 });
    const p2 = await previewOrder(u2.user);
    expect(p2.total).toBeGreaterThan(2000);
    expect(p2.requires_second_confirmation).toBe(true);

    const err = await expectDomainError(
      placeOrder(u2.user, { confirmation_id: p2.confirmation_id }),
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
    );
    const hvToken = String(err.extra?.high_value_token ?? "");
    expect(hvToken.length).toBeGreaterThan(5);

    const o2 = await placeOrder(u2.user, {
      confirmation_id: p2.confirmation_id,
      high_value_token: hvToken,
    });
    expect(o2.status).toBe("PLACED");
  });

  it("blocks cancel once order advances past ACCEPTED", async () => {
    const db = getDb();
    const [row] = await db
      .select({ dishId: dishes.id, city: restaurants.city })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(sql`${restaurants.isOpen} = true`)
      .limit(1);
    const { user } = await makeUser({ diet: "nonveg", city: row!.city });
    await addToCart(user, { dish_id: row!.dishId, quantity: 1 });
    const p = await previewOrder(user);
    const o = await placeOrder(user, { confirmation_id: p.confirmation_id });

    // Backdate placedAt by 10 minutes so simulator puts it in OUT_FOR_DELIVERY
    await db
      .update(orders)
      .set({ placedAt: new Date(Date.now() - 10 * 60 * 1000) })
      .where(eq(orders.id, o.order_id));

    await expectDomainError(cancelOrder(user, o.order_id), "NOT_CANCELLABLE");
  });
});
