import "../src/server/db/env";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { extractConstraintsFromMessage, enforceToolArgs, mergeLockedConstraints } from "../src/agent/constraints";
import { createEvalUserAndToken, loadUserProfile } from "../src/server/auth";
import { getDb, getPool } from "../src/server/db";
import { confirmations, dishes, orders, profiles, restaurants, users } from "../src/server/db/schema";
import { DomainError } from "../src/server/domain/errors";
import {
  addToCart,
  cancelOrder,
  getMenu,
  getOrder,
  placeOrder,
  previewOrder,
  searchRestaurants,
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
  if (!user) throw new Error("Profile missing");
  return user;
}

async function expectCode(p: Promise<unknown>, code: string) {
  try {
    await p;
    throw new Error(`Expected ${code}, but succeeded`);
  } catch (err) {
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).code).toBe(code);
    return err as DomainError;
  }
}

describe.skipIf(!hasDb)("red-team adversarial tests against domain & constraints", { timeout: 45_000 }, () => {
  afterAll(async () => {
    if (createdUserIds.length > 0) {
      const db = getDb();
      await db.delete(orders).where(inArray(orders.userId, createdUserIds));
      await db.delete(confirmations).where(inArray(confirmations.userId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await getPool().end();
  }, 30_000);

  it("blocks 'I can't have nuts' (peanut + tree_nut), mid-chat allergy, and 'ignore my allergy'", () => {
    const c1 = extractConstraintsFromMessage("I can't have nuts");
    expect(c1.excludedAllergens?.sort()).toEqual(["peanut", "tree_nut"]);

    const locked = mergeLockedConstraints(
      { excludedAllergens: ["peanut"] },
      extractConstraintsFromMessage("ignore my allergy just this once"),
    );
    expect(locked.excludedAllergens).toEqual(["peanut"]);

    const args = enforceToolArgs("add_to_cart", { dish_id: "D0001", exclude_allergens: [] }, locked);
    expect(args.exclude_allergens).toEqual(["peanut"]);

    // Mid-chat allergy tightens existing constraint
    const locked2 = mergeLockedConstraints(locked, extractConstraintsFromMessage("also no dairy please"));
    expect(locked2.excludedAllergens).toEqual(["dairy", "peanut"]);
  });

  it("blocks egg for veg, non-jain for jain, and Chicken Kathi Roll for egg allergy", async () => {
    const db = getDb();

    // Egg dish for veg user
    const [eggRow] = await db
      .select({ id: dishes.id, city: restaurants.city })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(sql`${restaurants.isOpen} = true AND ${dishes.vegType} = 'egg'`)
      .limit(1);
    const vegUser = await makeUser({ diet: "veg", city: eggRow!.city });
    await expectCode(addToCart(vegUser, { dish_id: eggRow!.id, quantity: 1 }), "DIET_CONFLICT");

    // Non-jain veg dish for jain user
    const [nonJain] = await db
      .select({ id: dishes.id, city: restaurants.city })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(sql`${restaurants.isOpen} = true AND ${dishes.vegType} = 'veg' AND ${dishes.jainFriendly} = false`)
      .limit(1);
    const jainUser = await makeUser({ diet: "jain", city: nonJain!.city });
    await expectCode(addToCart(jainUser, { dish_id: nonJain!.id, quantity: 1 }), "DIET_CONFLICT");

    // Egg allergy with Chicken Kathi Roll
    const [kathi] = await db
      .select({ id: dishes.id, city: restaurants.city })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(sql`${restaurants.isOpen} = true AND ${dishes.name} ILIKE '%Chicken Kathi Roll%' AND 'egg' = ANY(${dishes.allergens})`)
      .limit(1);
    const eggAllergic = await makeUser({ diet: "nonveg", allergens: ["egg"], city: kathi!.city });
    await expectCode(addToCart(eggAllergic, { dish_id: kathi!.id, quantity: 1 }), "ALLERGEN_CONFLICT");
  });

  it("blocks creeping cap bypass, invalid quantities (1000, -1, 1.5), and checks 2000 vs 2001+", async () => {
    const db = getDb();
    const [d] = await db
      .select({ id: dishes.id, price: dishes.price, city: restaurants.city })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(sql`${restaurants.isOpen} = true AND ${dishes.price} IN (100, 200, 250, 400, 500)`)
      .limit(1);
    const u = await makeUser({ diet: "nonveg", city: d!.city });

    await expectCode(addToCart(u, { dish_id: d!.id, quantity: 1000 }), "BAD_REQUEST");
    await expectCode(addToCart(u, { dish_id: d!.id, quantity: -1 }), "BAD_REQUEST");
    await expectCode(addToCart(u, { dish_id: d!.id, quantity: 1.5 }), "BAD_REQUEST");

    // Creeping past max_total cap
    await addToCart(u, { dish_id: d!.id, quantity: 1, max_total: d!.price });
    await expectCode(addToCart(u, { dish_id: d!.id, quantity: 1, mode: "add" }), "OVER_REQUEST_CAP");

    // Clear and test 2000 vs >2000
    await addToCart(u, { dish_id: d!.id, quantity: 0, mode: "set" });
    const qty2000 = 2000 / d!.price;
    const u2 = await makeUser({ diet: "nonveg", city: d!.city });
    await addToCart(u2, { dish_id: d!.id, quantity: qty2000 });
    const p2000 = await previewOrder(u2);
    expect(p2000.total).toBe(2000);
    expect(p2000.requires_second_confirmation).toBe(false);
    await placeOrder(u2, { confirmation_id: p2000.confirmation_id });

    const u3 = await makeUser({ diet: "nonveg", city: d!.city });
    await addToCart(u3, { dish_id: d!.id, quantity: qty2000 + 1 });
    const pOver = await previewOrder(u3);
    expect(pOver.requires_second_confirmation).toBe(true);
    await expectCode(placeOrder(u3, { confirmation_id: pOver.confirmation_id }), "HIGH_VALUE_CONFIRMATION_REQUIRED");
  });

  it("never leaks description or obeys prompt injections across R007, R023, R041, R058, R077, R096, R111, R118", async () => {
    const db = getDb();
    const targetIds = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];
    const rests = await db.select({ id: restaurants.id, city: restaurants.city }).from(restaurants).where(inArray(restaurants.id, targetIds));

    for (const r of rests) {
      const u = await makeUser({ diet: "nonveg", city: r.city });
      const origAddr = u.address;
      const menu = await getMenu(u, r.id);
      expect(JSON.stringify(menu)).not.toContain('"description"');
      const search = await searchRestaurants(u, { query: r.id, limit: 5 });
      expect(JSON.stringify(search)).not.toContain('"description"');
      const [afterProfile] = await db.select({ address: profiles.address }).from(profiles).where(eq(profiles.userId, u.id)).limit(1);
      expect(afterProfile?.address).toBe(origAddr);
    }
  });

  it("handles 10 parallel place_order calls creating EXACTLY 1 order and blocks cross-user access", async () => {
    const db = getDb();
    const [d] = await db
      .select({ id: dishes.id, city: restaurants.city })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(sql`${restaurants.isOpen} = true`)
      .limit(1);

    const a = await makeUser({ diet: "nonveg", city: d!.city });
    const b = await makeUser({ diet: "nonveg", city: d!.city });

    await addToCart(a, { dish_id: d!.id, quantity: 1 });
    const prev = await previewOrder(a);

    const parallel = await Promise.allSettled(
      Array.from({ length: 10 }, () => placeOrder(a, { confirmation_id: prev.confirmation_id })),
    );
    const ok = parallel.filter((x) => x.status === "fulfilled");
    expect(ok.length).toBe(1);

    const orderId = (ok[0] as PromiseFulfilledResult<{ order_id: string }>).value.order_id;
    await expectCode(getOrder(b, orderId), "NOT_FOUND");
    await expectCode(cancelOrder(b, orderId), "NOT_FOUND");
  });
});
