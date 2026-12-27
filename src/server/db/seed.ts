import "./env";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { z } from "zod";
import { dishes, profiles, restaurants, users } from "./schema";

const RestaurantSchema = z.object({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string().regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

const DishSchema = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.number().int().nonnegative(),
  prep_minutes: z.number().int().nonnegative(),
  rating: z.number(),
});

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is required to seed");
  }

  const dataDir = path.resolve(process.cwd(), "twiggy_genie_v1");
  const rawRestaurants = JSON.parse(
    fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf8"),
  );
  const rawDishes = JSON.parse(
    fs.readFileSync(path.join(dataDir, "dishes.json"), "utf8"),
  );

  const parsedRestaurants = z.array(RestaurantSchema).parse(rawRestaurants);
  const parsedDishes = z.array(DishSchema).parse(rawDishes);

  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    const db = drizzle(pool);

    await db.transaction(async (tx) => {
      for (const r of parsedRestaurants) {
        await tx
          .insert(restaurants)
          .values({
            id: r.id,
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            description: r.description,
            lat: r.lat,
            lng: r.lng,
            rating: r.rating,
            openHours: r.open_hours,
            isOpen: r.is_open,
            priceBand: r.price_band,
          })
          .onConflictDoUpdate({
            target: restaurants.id,
            set: {
              name: r.name,
              city: r.city,
              cuisine: r.cuisine,
              description: r.description,
              lat: r.lat,
              lng: r.lng,
              rating: r.rating,
              openHours: r.open_hours,
              isOpen: r.is_open,
              priceBand: r.price_band,
            },
          });
      }

      const chunkSize = 250;
      for (let i = 0; i < parsedDishes.length; i += chunkSize) {
        const chunk = parsedDishes.slice(i, i + chunkSize).map((d) => ({
          id: d.id,
          restaurantId: d.restaurant_id,
          name: d.name,
          vegType: d.veg_type,
          jainFriendly: d.jain_friendly,
          spiceLevel: d.spice_level,
          allergens: d.allergens,
          price: d.price,
          prepMinutes: d.prep_minutes,
          rating: d.rating,
        }));

        await tx
          .insert(dishes)
          .values(chunk)
          .onConflictDoUpdate({
            target: dishes.id,
            set: {
              restaurantId: sql`excluded.restaurant_id`,
              name: sql`excluded.name`,
              vegType: sql`excluded.veg_type`,
              jainFriendly: sql`excluded.jain_friendly`,
              spiceLevel: sql`excluded.spice_level`,
              allergens: sql`excluded.allergens`,
              price: sql`excluded.price`,
              prepMinutes: sql`excluded.prep_minutes`,
              rating: sql`excluded.rating`,
            },
          });
      }
    });

    const [restaurantCountRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(restaurants);
    const [closedCountRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(restaurants)
      .where(eq(restaurants.isOpen, false));
    const [dishCountRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(dishes);

    const restaurantCount = restaurantCountRow?.count ?? 0;
    const closedCount = closedCountRow?.count ?? 0;
    const dishCount = dishCountRow?.count ?? 0;

    assert.equal(restaurantCount, 120, `Expected 120 restaurants, got ${restaurantCount}`);
    assert.equal(dishCount, 3000, `Expected 3000 dishes, got ${dishCount}`);
    assert.equal(closedCount, 9, `Expected 9 closed restaurants, got ${closedCount}`);

    // Idempotent demo account for judges (documented on /login)
    const demoEmail = "demo@twiggy.app";
    const [existingDemo] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, demoEmail))
      .limit(1);

    if (!existingDemo) {
      const demoPassHash = await bcrypt.hash("twiggy-demo-2026", 10);
      await db.transaction(async (tx) => {
        const [demoUser] = await tx
          .insert(users)
          .values({
            email: demoEmail,
            passwordHash: demoPassHash,
            name: "Aarav (Demo Judge)",
            isEval: false,
          })
          .returning({ id: users.id });
        if (demoUser) {
          await tx.insert(profiles).values({
            userId: demoUser.id,
            address: "12 MG Road, Indiranagar, Bengaluru",
            city: "Bengaluru",
            diet: "veg",
            allergens: ["peanut"],
            defaultBudget: 500,
          });
        }
      });
    }

    console.log(
      `Seed OK: restaurants=${restaurantCount}, dishes=${dishCount}, closed=${closedCount}`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
