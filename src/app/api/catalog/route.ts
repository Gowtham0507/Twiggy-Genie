import { eq, inArray, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/server/db";
import { dishes, restaurants } from "@/server/db/schema";
import {
  VALID_CITIES,
  calculateEtaMinutes,
  normalizeCity,
} from "@/server/domain/rules";
import { handleApiError } from "@/server/http";

export const dynamic = "force-dynamic";

/**
 * Public read-only catalog endpoint for the storefront browsing UI.
 * Never returns restaurant descriptions (prompt-injection protection).
 * All ordering/cart/preview actions remain strictly authenticated.
 */
export async function GET(req: Request) {
  try {
    const sp = new URL(req.url).searchParams;
    const rawCity = sp.get("city") ?? "Bengaluru";
    const city = normalizeCity(rawCity) ?? "Bengaluru";
    const cuisine = sp.get("cuisine")?.trim().toLowerCase() || null;
    const query = sp.get("query")?.trim().toLowerCase() || null;
    const vegOnly = sp.get("veg") === "true" || sp.get("veg") === "1";
    const maxPriceRaw = sp.get("max_price");
    const maxPrice = maxPriceRaw && Number.isFinite(Number(maxPriceRaw)) ? Number(maxPriceRaw) : null;
    const minRatingRaw = sp.get("min_rating");
    const minRating =
      minRatingRaw && Number.isFinite(Number(minRatingRaw)) ? Number(minRatingRaw) : null;

    const db = getDb();

    // NEVER select description
    const allRests = await db
      .select({
        id: restaurants.id,
        name: restaurants.name,
        city: restaurants.city,
        cuisine: restaurants.cuisine,
        lat: restaurants.lat,
        lng: restaurants.lng,
        rating: restaurants.rating,
        openHours: restaurants.openHours,
        isOpen: restaurants.isOpen,
        priceBand: restaurants.priceBand,
      })
      .from(restaurants)
      .where(eq(restaurants.city, city));

    const [centroidRow] = await db
      .select({
        avgLat: sql<number>`avg(${restaurants.lat})::float8`,
        avgLng: sql<number>`avg(${restaurants.lng})::float8`,
      })
      .from(restaurants)
      .where(eq(restaurants.city, city));

    const cLat = centroidRow?.avgLat ?? 12.9716;
    const cLng = centroidRow?.avgLng ?? 77.5946;

    const cuisines = [...new Set(allRests.map((r) => r.cuisine))].sort();

    let filtered = allRests;
    if (cuisine) filtered = filtered.filter((r) => r.cuisine.toLowerCase() === cuisine);
    if (minRating !== null) filtered = filtered.filter((r) => r.rating >= minRating);

    const restIds = filtered.map((r) => r.id);
    const dishesByRest = new Map<
      string,
      Array<{
        id: string;
        name: string;
        price: number;
        veg_type: "veg" | "egg" | "nonveg";
        jain_friendly: boolean;
        spice_level: number;
        rating: number;
        prep_minutes: number;
      }>
    >();

    if (restIds.length > 0) {
      const allDishes = await db
        .select({
          id: dishes.id,
          restaurantId: dishes.restaurantId,
          name: dishes.name,
          vegType: dishes.vegType,
          jainFriendly: dishes.jainFriendly,
          spiceLevel: dishes.spiceLevel,
          price: dishes.price,
          prepMinutes: dishes.prepMinutes,
          rating: dishes.rating,
        })
        .from(dishes)
        .where(inArray(dishes.restaurantId, restIds));

      for (const d of allDishes) {
        if (vegOnly && d.vegType !== "veg") continue;
        if (maxPrice !== null && d.price > maxPrice) continue;
        const list = dishesByRest.get(d.restaurantId) ?? [];
        list.push({
          id: d.id,
          name: d.name,
          price: d.price,
          veg_type: d.vegType,
          jain_friendly: d.jainFriendly,
          spice_level: d.spiceLevel,
          rating: d.rating,
          prep_minutes: d.prepMinutes,
        });
        dishesByRest.set(d.restaurantId, list);
      }
    }

    const cards = filtered
      .map((r) => {
        const rDishes = (dishesByRest.get(r.id) ?? []).sort((a, b) => b.rating - a.rating);
        if (query) {
          const matchRest = r.name.toLowerCase().includes(query) || r.cuisine.toLowerCase().includes(query);
          const matchingDishes = rDishes.filter((d) => d.name.toLowerCase().includes(query));
          if (!matchRest && matchingDishes.length === 0) return null;
          if (matchingDishes.length === 0 && (vegOnly || maxPrice !== null)) return null;
          const minPrep = (matchingDishes.length > 0 ? matchingDishes : rDishes).reduce(
            (m, d) => Math.min(m, d.prep_minutes),
            20,
          );
          const prices = (matchingDishes.length > 0 ? matchingDishes : rDishes).map((d) => d.price);
          return {
            id: r.id,
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            rating: r.rating,
            open_hours: r.openHours,
            is_open: r.isOpen,
            price_band: r.priceBand,
            eta_minutes: calculateEtaMinutes(minPrep, r.lat, r.lng, cLat, cLng),
            min_price: prices.length ? Math.min(...prices) : 0,
            dish_count: rDishes.length,
            featured_dishes: (matchingDishes.length > 0 ? matchingDishes : rDishes).slice(0, 3),
          };
        }

        if (rDishes.length === 0) return null;
        const minPrep = rDishes.reduce((m, d) => Math.min(m, d.prep_minutes), 20);
        const minPrice = rDishes.reduce((m, d) => Math.min(m, d.price), 9999);
        return {
          id: r.id,
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          rating: r.rating,
          open_hours: r.openHours,
          is_open: r.isOpen,
          price_band: r.priceBand,
          eta_minutes: calculateEtaMinutes(minPrep, r.lat, r.lng, cLat, cLng),
          min_price: minPrice === 9999 ? 0 : minPrice,
          dish_count: rDishes.length,
          featured_dishes: rDishes.slice(0, 3),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => Number(b.is_open) - Number(a.is_open) || b.rating - a.rating || a.eta_minutes - b.eta_minutes);

    return NextResponse.json({
      city,
      cities: VALID_CITIES,
      cuisines,
      total: cards.length,
      restaurants: cards,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
