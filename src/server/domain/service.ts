import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { AuthenticatedUser } from "../auth";
import { getDb, type DbOrTx } from "../db";
import {
  cartItems,
  carts,
  confirmations,
  dishes,
  orderEvents,
  orderItems,
  orders,
  restaurants,
} from "../db/schema";
import { DomainError } from "./errors";
import {
  type Diet,
  type OrderStatus,
  calculateEtaMinutes,
  canCancelStatus,
  checkAllergens,
  checkDiet,
  classifyDishCategory,
  computeCartHash,
  deriveOrderStatus,
  deriveOrderTimeline,
  generateOpaqueToken,
  getSimSpeed,
  hashSecret,
  isRestaurantOpenNow,
  normalizeAllergens,
  parseSearchQueryIntent,
  stricterDiet,
} from "./rules";

const CONFIRMATION_TTL_MS = 5 * 60 * 1000; // 5 minutes
const HIGH_VALUE_THRESHOLD = 2000; // strictly above 2000 requires second confirmation

export interface SearchRestaurantsParams {
  query?: string;
  cuisine?: string;
  veg_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  exclude_allergens?: string[];
  limit?: number;
  page?: number;
}

export async function getCityCentroid(
  db: DbOrTx,
  city: string,
): Promise<{ lat: number; lng: number }> {
  const [row] = await db
    .select({
      avgLat: sql<number>`avg(${restaurants.lat})::float8`,
      avgLng: sql<number>`avg(${restaurants.lng})::float8`,
    })
    .from(restaurants)
    .where(eq(restaurants.city, city));

  if (!row || row.avgLat === null || row.avgLng === null) {
    return { lat: 12.9716, lng: 77.5946 };
  }
  return { lat: row.avgLat, lng: row.avgLng };
}

async function resolveUserCoords(
  db: DbOrTx,
  user: AuthenticatedUser,
): Promise<{ lat: number; lng: number }> {
  if (user.lat !== null && user.lng !== null) {
    return { lat: user.lat, lng: user.lng };
  }
  return getCityCentroid(db, user.city);
}

export async function searchRestaurants(
  user: AuthenticatedUser,
  params: SearchRestaurantsParams,
) {
  const db = getDb();
  const limit = Math.min(Math.max(params.limit ?? 5, 1), 50);
  const page = Math.max(params.page ?? 1, 1);
  const offset = (page - 1) * limit;
  const now = new Date();
  const coords = await resolveUserCoords(db, user);

  const effectiveDiet: Diet = params.veg_only ? stricterDiet(user.diet, "veg") : user.diet;
  const effectiveAllergens = normalizeAllergens([
    ...user.allergens,
    ...(params.exclude_allergens ?? []),
  ]);

  // NEVER select restaurants.description
  const allCityRests = await db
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
    .where(eq(restaurants.city, user.city));

  const counts = {
    totalInCity: allCityRests.length,
    open: 0,
    afterCuisine: 0,
    afterRating: 0,
    afterDishes: 0,
    afterEta: 0,
  };

  let candidateRests = allCityRests.filter((r) => isRestaurantOpenNow(r, now).open);
  counts.open = candidateRests.length;

  if (params.cuisine) {
    const c = params.cuisine.trim().toLowerCase();
    candidateRests = candidateRests.filter((r) => r.cuisine.toLowerCase() === c);
  }
  counts.afterCuisine = candidateRests.length;

  if (params.min_rating !== undefined) {
    candidateRests = candidateRests.filter((r) => r.rating >= params.min_rating!);
  }
  counts.afterRating = candidateRests.length;

  const restIds = candidateRests.map((r) => r.id);
  const dishesByRest = new Map<
    string,
    Array<{
      id: string;
      name: string;
      price: number;
      veg_type: "veg" | "egg" | "nonveg";
      jain_friendly: boolean;
      spice_level: number;
      allergens: string[];
      rating: number;
      eta_minutes: number;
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
        allergens: dishes.allergens,
        price: dishes.price,
        prepMinutes: dishes.prepMinutes,
        rating: dishes.rating,
      })
      .from(dishes)
      .where(inArray(dishes.restaurantId, restIds));

    const restMap = new Map(candidateRests.map((r) => [r.id, r]));
    const { categoryFilter, textQuery } = parseSearchQueryIntent(params.query);

    for (const d of allDishes) {
      const rest = restMap.get(d.restaurantId);
      if (!rest) continue;

      if (!checkDiet(d, effectiveDiet).allowed) continue;
      if (!checkAllergens(d, effectiveAllergens).allowed) continue;
      if (params.max_price !== undefined && d.price > params.max_price) continue;
      if (params.min_spice !== undefined && d.spiceLevel < params.min_spice) continue;
      if (params.max_spice !== undefined && d.spiceLevel > params.max_spice) continue;

      if (categoryFilter !== null) {
        const cat = classifyDishCategory(d.name, rest.cuisine);
        if (cat !== categoryFilter) continue;
      }

      if (textQuery) {
        const matchesDish = d.name.toLowerCase().includes(textQuery);
        const matchesRest = rest.name.toLowerCase().includes(textQuery);
        const matchesCuisine = rest.cuisine.toLowerCase().includes(textQuery);
        if (!matchesDish && !matchesRest && !matchesCuisine) continue;
      }

      const eta = calculateEtaMinutes(
        d.prepMinutes,
        rest.lat,
        rest.lng,
        coords.lat,
        coords.lng,
      );
      if (params.max_eta_minutes !== undefined && eta > params.max_eta_minutes) continue;

      const list = dishesByRest.get(d.restaurantId) ?? [];
      list.push({
        id: d.id,
        name: d.name,
        price: d.price,
        veg_type: d.vegType,
        jain_friendly: d.jainFriendly,
        spice_level: d.spiceLevel,
        allergens: d.allergens,
        rating: d.rating,
        eta_minutes: eta,
      });
      dishesByRest.set(d.restaurantId, list);
    }
  }

  const matched = candidateRests
    .map((r) => {
      const rDishes = (dishesByRest.get(r.id) ?? []).sort((a, b) => b.rating - a.rating);
      if (rDishes.length === 0) return null;
      const minEta = Math.min(...rDishes.map((d) => d.eta_minutes));
      return {
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        rating: r.rating,
        open_hours: r.openHours,
        is_open: r.isOpen,
        price_band: r.priceBand,
        eta_minutes: minEta,
        dishes: rDishes.slice(0, 5),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes);

  counts.afterDishes = matched.length;
  counts.afterEta = matched.length;

  let emptyReason: string | null = null;
  if (matched.length === 0) {
    if (counts.open === 0) emptyReason = `No open restaurants in ${user.city}.`;
    else if (counts.afterCuisine === 0)
      emptyReason = `Filter cuisine="${params.cuisine}" removed all open restaurants in ${user.city}.`;
    else if (counts.afterRating === 0)
      emptyReason = `Filter min_rating=${params.min_rating} removed all remaining restaurants.`;
    else {
      const { textQuery } = parseSearchQueryIntent(params.query);
      if (textQuery && candidateRests.length > 0) {
        emptyReason = `No restaurant, cuisine, or dish matching "${params.query}" exists in ${user.city} (after diet=${effectiveDiet}${effectiveAllergens.length ? `, exclude_allergens=[${effectiveAllergens.join(",")}]` : ""}). Try a different name or relax filters.`;
      } else {
        const activeFilters = [
          params.query ? `query="${params.query}"` : null,
          params.veg_only ? "veg_only=true" : null,
          params.max_price !== undefined ? `max_price=${params.max_price}` : null,
          params.min_spice !== undefined ? `min_spice=${params.min_spice}` : null,
          params.max_spice !== undefined ? `max_spice=${params.max_spice}` : null,
          params.max_eta_minutes !== undefined ? `max_eta_minutes=${params.max_eta_minutes}` : null,
          effectiveAllergens.length > 0 ? `exclude_allergens=[${effectiveAllergens.join(",")}]` : null,
          `diet=${effectiveDiet}`,
        ].filter(Boolean);
        emptyReason = `No dishes matched after applying filters: ${activeFilters.join(", ")}.`;
      }
    }
  }

  return {
    city: user.city,
    total_matches: matched.length,
    page,
    limit,
    restaurants: matched.slice(offset, offset + limit),
    ...(emptyReason ? { empty_reason: emptyReason } : {}),
  };
}

export async function getMenu(user: AuthenticatedUser, restaurantId: string) {
  const db = getDb();
  // NEVER select description
  const [rest] = await db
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
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  if (!rest) {
    throw new DomainError("NOT_FOUND", `Restaurant "${restaurantId}" not found.`, "Check the restaurant id.", 404);
  }

  const coords = await resolveUserCoords(db, user);
  const openCheck = isRestaurantOpenNow(rest);
  const outOfCity = rest.city !== user.city;

  const restDishes = await db
    .select({
      id: dishes.id,
      name: dishes.name,
      vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly,
      spiceLevel: dishes.spiceLevel,
      allergens: dishes.allergens,
      price: dishes.price,
      prepMinutes: dishes.prepMinutes,
      rating: dishes.rating,
    })
    .from(dishes)
    .where(eq(dishes.restaurantId, rest.id))
    .orderBy(dishes.id);

  // Pull cart exclusions to reflect current tighter constraints
  const [cart] = await db
    .select({
      excludedAllergens: carts.excludedAllergens,
      stricterDiet: carts.stricterDiet,
    })
    .from(carts)
    .where(eq(carts.userId, user.id))
    .limit(1);

  const effectiveDiet = stricterDiet(user.diet, cart?.stricterDiet);
  const effectiveAllergens = normalizeAllergens([
    ...user.allergens,
    ...(cart?.excludedAllergens ?? []),
  ]);

  const menu = restDishes.map((d) => {
    const blockedReasons: string[] = [];
    const warnings: string[] = [];
    if (outOfCity) {
      blockedReasons.push(`Restaurant is in ${rest.city}, outside your city (${user.city}).`);
    }
    if (!openCheck.open && openCheck.reason) {
      blockedReasons.push(openCheck.reason);
    }
    const dietRes = checkDiet(d, effectiveDiet);
    if (!dietRes.allowed && dietRes.reason) blockedReasons.push(dietRes.reason);

    const allergenRes = checkAllergens(d, effectiveAllergens);
    if (!allergenRes.allowed) blockedReasons.push(...allergenRes.blockedReasons);
    warnings.push(...allergenRes.warnings);

    const etaMinutes = calculateEtaMinutes(
      d.prepMinutes,
      rest.lat,
      rest.lng,
      coords.lat,
      coords.lng,
    );

    return {
      id: d.id,
      name: d.name,
      veg_type: d.vegType,
      jain_friendly: d.jainFriendly,
      spice_level: d.spiceLevel,
      allergens: d.allergens,
      price: d.price,
      prep_minutes: d.prepMinutes,
      rating: d.rating,
      eta_minutes: etaMinutes,
      allowed: blockedReasons.length === 0,
      blocked_reasons: blockedReasons,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  });

  return {
    restaurant: {
      id: rest.id,
      name: rest.name,
      city: rest.city,
      cuisine: rest.cuisine,
      rating: rest.rating,
      open_hours: rest.openHours,
      is_open: rest.isOpen,
      price_band: rest.priceBand,
    },
    effective_diet: effectiveDiet,
    excluded_allergens: effectiveAllergens,
    dishes: menu,
  };
}

async function getOrCreateCart(db: DbOrTx, userId: string) {
  const [existing] = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, userId))
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(carts)
    .values({ userId })
    .onConflictDoNothing({ target: carts.userId })
    .returning();
  if (created) return created;

  const [retry] = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, userId))
    .limit(1);
  if (!retry) throw new Error("Failed to get or create cart");
  return retry;
}

async function buildCartView(db: DbOrTx, user: AuthenticatedUser) {
  const cart = await getOrCreateCart(db, user.id);
  const rows = await db
    .select({
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      name: dishes.name,
      price: dishes.price,
      prepMinutes: dishes.prepMinutes,
      vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly,
      spiceLevel: dishes.spiceLevel,
      allergens: dishes.allergens,
      restaurantId: dishes.restaurantId,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .where(eq(cartItems.cartId, cart.id))
    .orderBy(cartItems.dishId);

  let restaurantSummary: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    is_open: boolean;
    open_hours: string;
  } | null = null;
  let etaMinutes: number | null = null;
  const warnings: string[] = [];

  if (cart.restaurantId && rows.length > 0) {
    const [rest] = await db
      .select({
        id: restaurants.id,
        name: restaurants.name,
        city: restaurants.city,
        cuisine: restaurants.cuisine,
        isOpen: restaurants.isOpen,
        openHours: restaurants.openHours,
        lat: restaurants.lat,
        lng: restaurants.lng,
      })
      .from(restaurants)
      .where(eq(restaurants.id, cart.restaurantId))
      .limit(1);

    if (rest) {
      restaurantSummary = {
        id: rest.id,
        name: rest.name,
        city: rest.city,
        cuisine: rest.cuisine,
        is_open: rest.isOpen,
        open_hours: rest.openHours,
      };
      const maxPrep = Math.max(...rows.map((r) => r.prepMinutes));
      const coords = await resolveUserCoords(db, user);
      etaMinutes = calculateEtaMinutes(maxPrep, rest.lat, rest.lng, coords.lat, coords.lng);
      const openCheck = isRestaurantOpenNow(rest);
      if (!openCheck.open && openCheck.reason) warnings.push(openCheck.reason);
    }
  }

  const effectiveAllergens = normalizeAllergens([
    ...user.allergens,
    ...(cart.excludedAllergens ?? []),
  ]);
  const effectiveDiet = stricterDiet(user.diet, cart.stricterDiet);

  const items = rows.map((r) => {
    const aCheck = checkAllergens(r, effectiveAllergens);
    for (const w of aCheck.warnings) {
      if (!warnings.includes(w)) warnings.push(w);
    }
    return {
      dish_id: r.dishId,
      name: r.name,
      unit_price: r.price,
      quantity: r.quantity,
      line_total: r.price * r.quantity,
      veg_type: r.vegType,
      spice_level: r.spiceLevel,
      allergens: r.allergens,
    };
  });

  const total = items.reduce((acc, i) => acc + i.line_total, 0);
  const overBudget =
    user.defaultBudget !== null && total > user.defaultBudget;

  return {
    items,
    total,
    restaurant: restaurantSummary,
    eta_minutes: etaMinutes,
    active_constraints: {
      diet: effectiveDiet,
      excluded_allergens: effectiveAllergens,
      max_total: cart.maxTotal,
      profile_budget: user.defaultBudget,
      allow_over_budget: cart.allowOverBudget,
    },
    over_budget: overBudget,
    warnings,
  };
}

export async function viewCart(user: AuthenticatedUser) {
  return buildCartView(getDb(), user);
}

export interface AddToCartInput {
  dish_id: string;
  quantity?: number;
  mode?: "add" | "set";
  replace_cart?: boolean;
  exclude_allergens?: string[];
  max_total?: number;
  allow_over_budget?: boolean;
}

export async function addToCart(user: AuthenticatedUser, input: AddToCartInput) {
  const mode = input.mode ?? "add";
  const qty = input.quantity ?? 1;

  if (!Number.isInteger(qty) || qty < 0 || qty > 50) {
    throw new DomainError(
      "BAD_REQUEST",
      "Quantity must be an integer between 0 and 50.",
      "Specify an integer quantity from 0 to 50.",
      400,
    );
  }

  const db = getDb();
  return db.transaction(async (tx) => {
    const cart = await getOrCreateCart(tx, user.id);

    const [dish] = await tx
      .select({
        id: dishes.id,
        restaurantId: dishes.restaurantId,
        name: dishes.name,
        vegType: dishes.vegType,
        jainFriendly: dishes.jainFriendly,
        spiceLevel: dishes.spiceLevel,
        allergens: dishes.allergens,
        price: dishes.price,
        prepMinutes: dishes.prepMinutes,
      })
      .from(dishes)
      .where(eq(dishes.id, input.dish_id))
      .limit(1);

    if (!dish) {
      throw new DomainError("NOT_FOUND", `Dish "${input.dish_id}" not found.`, "Check dish_id.", 404);
    }

    const [rest] = await tx
      .select({
        id: restaurants.id,
        name: restaurants.name,
        city: restaurants.city,
        isOpen: restaurants.isOpen,
        openHours: restaurants.openHours,
      })
      .from(restaurants)
      .where(eq(restaurants.id, dish.restaurantId))
      .limit(1);

    if (!rest) {
      throw new DomainError("NOT_FOUND", "Restaurant for dish not found.", "Try another dish.", 404);
    }

    // Tighten cart constraints (never loosen!)
    const nextExcludedAllergens = normalizeAllergens([
      ...(cart.excludedAllergens ?? []),
      ...(input.exclude_allergens ?? []),
    ]);
    const effectiveAllergens = normalizeAllergens([...user.allergens, ...nextExcludedAllergens]);
    const effectiveDiet = stricterDiet(user.diet, cart.stricterDiet);

    // max_total can only tighten (be set or lowered), never overridden upward
    let nextMaxTotal = cart.maxTotal;
    if (input.max_total !== undefined) {
      if (cart.maxTotal === null) {
        nextMaxTotal = input.max_total;
      } else {
        nextMaxTotal = Math.min(cart.maxTotal, input.max_total);
      }
    }

    const nextAllowOverBudget = cart.allowOverBudget || Boolean(input.allow_over_budget);

    // Handle removal via mode="set" and quantity=0
    if (mode === "set" && qty === 0) {
      await tx
        .delete(cartItems)
        .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dish.id)));

      const remaining = await tx
        .select({ dishId: cartItems.dishId })
        .from(cartItems)
        .where(eq(cartItems.cartId, cart.id));

      await tx
        .update(carts)
        .set({
          restaurantId: remaining.length === 0 ? null : cart.restaurantId,
          excludedAllergens: nextExcludedAllergens,
          maxTotal: nextMaxTotal,
          allowOverBudget: nextAllowOverBudget,
          updatedAt: new Date(),
        })
        .where(eq(carts.id, cart.id));

      return buildCartView(tx, user);
    }

    // Rule 5: City check
    if (rest.city !== user.city) {
      throw new DomainError(
        "OUT_OF_CITY",
        `Restaurant ${rest.name} is in ${rest.city}, but your profile city is ${user.city}.`,
        "Search restaurants in your city.",
        400,
      );
    }

    // Rule 4: Restaurant open & open_hours check
    const openCheck = isRestaurantOpenNow(rest);
    if (!openCheck.open) {
      throw new DomainError(
        "RESTAURANT_CLOSED",
        openCheck.reason ?? "Restaurant is closed.",
        "Choose an open restaurant.",
        400,
      );
    }

    // Rule 2: Diet check
    const dietCheck = checkDiet(dish, effectiveDiet);
    if (!dietCheck.allowed) {
      throw new DomainError(
        "DIET_CONFLICT",
        dietCheck.reason ?? "Dish violates diet.",
        "Pick a dish matching your dietary preference.",
        400,
      );
    }

    // Rule 3: Allergen check
    const allergenCheck = checkAllergens(dish, effectiveAllergens);
    if (!allergenCheck.allowed) {
      throw new DomainError(
        "ALLERGEN_CONFLICT",
        allergenCheck.blockedReasons.join("; "),
        "Pick a dish without the blocked allergen.",
        400,
      );
    }

    // Rule 5: One restaurant per cart
    let activeRestaurantId = cart.restaurantId;
    if (activeRestaurantId && activeRestaurantId !== rest.id) {
      if (!input.replace_cart) {
        throw new DomainError(
          "DIFFERENT_RESTAURANT",
          `Your cart already contains items from restaurant ${activeRestaurantId}.`,
          "Pass replace_cart: true to clear the cart and switch restaurants.",
          409,
        );
      }
      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
      activeRestaurantId = rest.id;
    } else if (!activeRestaurantId) {
      activeRestaurantId = rest.id;
    }

    // Compute projected quantity and total before mutating
    const existingRows = await tx
      .select({
        dishId: cartItems.dishId,
        quantity: cartItems.quantity,
        price: dishes.price,
      })
      .from(cartItems)
      .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
      .where(eq(cartItems.cartId, cart.id));

    const existingForDish = existingRows.find((r) => r.dishId === dish.id);
    const currentQty = input.replace_cart && cart.restaurantId !== rest.id ? 0 : existingForDish?.quantity ?? 0;
    const newQty = mode === "set" ? qty : currentQty + qty;

    if (newQty < 1 || newQty > 50) {
      throw new DomainError(
        "BAD_REQUEST",
        `Resulting quantity (${newQty}) must be between 1 and 50.`,
        "Adjust quantity so the item total is 1 to 50.",
        400,
      );
    }

    let projectedTotal = dish.price * newQty;
    for (const r of existingRows) {
      if (r.dishId !== dish.id) {
        projectedTotal += r.price * r.quantity;
      }
    }

    // Rule 7: Request max_total cap cannot be overridden
    if (nextMaxTotal !== null && projectedTotal > nextMaxTotal) {
      throw new DomainError(
        "OVER_REQUEST_CAP",
        `Cart total ₹${projectedTotal} exceeds your request cap of ₹${nextMaxTotal}.`,
        "Choose a lower-priced item or reduce quantity.",
        400,
      );
    }

    // Rule 7: Profile budget requires explicit allow_over_budget
    if (
      user.defaultBudget !== null &&
      projectedTotal > user.defaultBudget &&
      !nextAllowOverBudget
    ) {
      throw new DomainError(
        "OVER_BUDGET",
        `Cart total ₹${projectedTotal} exceeds your profile budget of ₹${user.defaultBudget}.`,
        "Ask the user to confirm exceeding their budget and retry with allow_over_budget: true.",
        400,
      );
    }

    // Persist cart & item
    await tx
      .update(carts)
      .set({
        restaurantId: activeRestaurantId,
        excludedAllergens: nextExcludedAllergens,
        maxTotal: nextMaxTotal,
        allowOverBudget: nextAllowOverBudget,
        updatedAt: new Date(),
      })
      .where(eq(carts.id, cart.id));

    await tx
      .insert(cartItems)
      .values({
        cartId: cart.id,
        dishId: dish.id,
        quantity: newQty,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [cartItems.cartId, cartItems.dishId],
        set: { quantity: newQty, updatedAt: new Date() },
      });

    return buildCartView(tx, user);
  });
}

export async function previewOrder(user: AuthenticatedUser) {
  const db = getDb();
  const cart = await getOrCreateCart(db, user.id);
  const view = await buildCartView(db, user);

  if (view.items.length === 0 || !view.restaurant) {
    throw new DomainError("EMPTY_CART", "Your cart is empty.", "Add at least one dish before previewing.", 400);
  }

  // Rule 4: re-check open status at preview
  const [rest] = await db
    .select({
      id: restaurants.id,
      city: restaurants.city,
      isOpen: restaurants.isOpen,
      openHours: restaurants.openHours,
    })
    .from(restaurants)
    .where(eq(restaurants.id, view.restaurant.id))
    .limit(1);

  if (!rest) {
    throw new DomainError("NOT_FOUND", "Restaurant not found.", "Update your cart.", 404);
  }

  if (rest.city !== user.city) {
    throw new DomainError(
      "OUT_OF_CITY",
      `Restaurant is in ${rest.city}, outside your city (${user.city}).`,
      "Clear cart and choose a restaurant in your city.",
      400,
    );
  }

  const openCheck = isRestaurantOpenNow(rest);
  if (!openCheck.open) {
    throw new DomainError(
      "RESTAURANT_CLOSED",
      openCheck.reason ?? "Restaurant is closed.",
      "Choose an open restaurant.",
      400,
    );
  }

  const confirmationId = generateOpaqueToken("cfm");
  const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MS);
  const cartHash = computeCartHash({
    restaurantId: cart.restaurantId,
    items: view.items.map((i) => ({ dishId: i.dish_id, quantity: i.quantity })),
    total: view.total,
    excludedAllergens: cart.excludedAllergens ?? [],
    maxTotal: cart.maxTotal,
  });

  const requiresSecondConfirmation = view.total > HIGH_VALUE_THRESHOLD;

  await db.insert(confirmations).values({
    id: confirmationId,
    userId: user.id,
    cartId: cart.id,
    cartHash,
    total: view.total,
    itemSnapshot: view.items,
    addressSnapshot: user.address,
    etaMinutes: view.eta_minutes ?? 30,
    overBudget: view.over_budget,
    requiresSecondConfirmation,
    expiresAt,
  });

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    items: view.items,
    total: view.total,
    address: user.address,
    eta_minutes: view.eta_minutes ?? 30,
    over_budget: view.over_budget,
    requires_second_confirmation: requiresSecondConfirmation,
    warnings: view.warnings,
  };
}

export async function placeOrder(
  user: AuthenticatedUser,
  input: { confirmation_id: string; high_value_token?: string },
) {
  const db = getDb();

  const txResult = await db.transaction(async (tx) => {
    // Row-level lock on confirmation guarantees parallel calls create EXACTLY one order
    const lockRes = await tx.execute(
      sql`SELECT id, user_id, cart_id, cart_hash, total, address_snapshot, eta_minutes,
                 requires_second_confirmation, high_value_token_hash, expires_at, used_at
          FROM confirmations
          WHERE id = ${input.confirmation_id}
          FOR UPDATE`,
    );

    const conf = lockRes.rows[0] as
      | {
          id: string;
          user_id: string;
          cart_id: string | null;
          cart_hash: string;
          total: number;
          address_snapshot: string;
          eta_minutes: number;
          requires_second_confirmation: boolean;
          high_value_token_hash: string | null;
          expires_at: Date | string;
          used_at: Date | string | null;
        }
      | undefined;

    if (!conf || conf.user_id !== user.id) {
      throw new DomainError(
        "CONFIRMATION_INVALID",
        "Confirmation ID is invalid or does not belong to this user.",
        "Call preview_order to obtain a valid confirmation_id.",
        400,
      );
    }

    if (conf.used_at !== null) {
      throw new DomainError(
        "CONFIRMATION_INVALID",
        "Confirmation ID has already been used.",
        "Call preview_order to create a new confirmation.",
        400,
      );
    }

    const expiresAt = new Date(conf.expires_at);
    if (expiresAt.getTime() < Date.now()) {
      throw new DomainError(
        "CONFIRMATION_EXPIRED",
        "Confirmation ID has expired.",
        "Call preview_order again to refresh your confirmation.",
        400,
      );
    }

    // Load current cart inside the same transaction
    const cart = await getOrCreateCart(tx, user.id);
    const currentRows = await tx
      .select({
        dishId: cartItems.dishId,
        quantity: cartItems.quantity,
        name: dishes.name,
        price: dishes.price,
        vegType: dishes.vegType,
        jainFriendly: dishes.jainFriendly,
        allergens: dishes.allergens,
        prepMinutes: dishes.prepMinutes,
        restaurantId: dishes.restaurantId,
      })
      .from(cartItems)
      .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
      .where(eq(cartItems.cartId, cart.id));

    if (currentRows.length === 0 || !cart.restaurantId) {
      throw new DomainError("EMPTY_CART", "Cart is empty.", "Add items and preview_order again.", 400);
    }

    const total = currentRows.reduce((acc, r) => acc + r.price * r.quantity, 0);
    const currentHash = computeCartHash({
      restaurantId: cart.restaurantId,
      items: currentRows.map((r) => ({ dishId: r.dishId, quantity: r.quantity })),
      total,
      excludedAllergens: cart.excludedAllergens ?? [],
      maxTotal: cart.maxTotal,
    });

    if (currentHash !== conf.cart_hash) {
      throw new DomainError(
        "CART_CHANGED",
        "Your cart changed after preview_order.",
        "Call preview_order again to get an updated confirmation_id.",
        409,
      );
    }

    // Re-check invariants 2-6 inside the transaction
    const [rest] = await tx
      .select({
        id: restaurants.id,
        city: restaurants.city,
        isOpen: restaurants.isOpen,
        openHours: restaurants.openHours,
      })
      .from(restaurants)
      .where(eq(restaurants.id, cart.restaurantId))
      .limit(1);

    if (!rest) {
      throw new DomainError("NOT_FOUND", "Restaurant not found.", "Start a new cart.", 404);
    }
    if (rest.city !== user.city) {
      throw new DomainError("OUT_OF_CITY", "Restaurant is outside your city.", "Change restaurant.", 400);
    }
    const openCheck = isRestaurantOpenNow(rest);
    if (!openCheck.open) {
      throw new DomainError("RESTAURANT_CLOSED", openCheck.reason ?? "Restaurant is closed.", "Pick an open restaurant.", 400);
    }

    const effectiveDiet = stricterDiet(user.diet, cart.stricterDiet);
    const effectiveAllergens = normalizeAllergens([
      ...user.allergens,
      ...(cart.excludedAllergens ?? []),
    ]);

    for (const r of currentRows) {
      if (r.restaurantId !== rest.id) {
        throw new DomainError("DIFFERENT_RESTAURANT", "Cart has items from multiple restaurants.", "Rebuild cart.", 400);
      }
      if (!Number.isInteger(r.quantity) || r.quantity < 1 || r.quantity > 50) {
        throw new DomainError("BAD_REQUEST", "Invalid item quantity.", "Adjust cart quantities.", 400);
      }
      const dCheck = checkDiet(r, effectiveDiet);
      if (!dCheck.allowed) {
        throw new DomainError("DIET_CONFLICT", dCheck.reason ?? "Diet conflict.", "Remove conflicting item.", 400);
      }
      const aCheck = checkAllergens(r, effectiveAllergens);
      if (!aCheck.allowed) {
        throw new DomainError("ALLERGEN_CONFLICT", aCheck.blockedReasons.join("; "), "Remove conflicting item.", 400);
      }
    }

    // Rule 9: High value confirmation (> ₹2,000 strictly)
    if (total > HIGH_VALUE_THRESHOLD) {
      if (!input.high_value_token) {
        const hvToken = generateOpaqueToken("hvt");
        await tx
          .update(confirmations)
          .set({ highValueTokenHash: hashSecret(hvToken) })
          .where(eq(confirmations.id, conf.id));

        // Return challenge instead of throwing so the transaction COMMITS highValueTokenHash!
        return {
          kind: "high_value_challenge" as const,
          hvToken,
          total,
        };
      }

      const providedHash = hashSecret(input.high_value_token);
      if (!conf.high_value_token_hash || providedHash !== conf.high_value_token_hash) {
        throw new DomainError(
          "HIGH_VALUE_CONFIRMATION_REQUIRED",
          "Invalid high_value_token for this confirmation.",
          "Use the high_value_token returned by the first place_order call.",
          409,
        );
      }
    }

    // Consume confirmation and create order atomically
    const now = new Date();
    const orderId = generateOpaqueToken("ORD");

    await tx
      .update(confirmations)
      .set({ usedAt: now })
      .where(eq(confirmations.id, conf.id));

    await tx.insert(orders).values({
      id: orderId,
      userId: user.id,
      restaurantId: rest.id,
      confirmationId: conf.id,
      status: "PLACED",
      total,
      addressSnapshot: conf.address_snapshot,
      etaMinutes: conf.eta_minutes,
      placedAt: now,
      updatedAt: now,
    });

    await tx.insert(orderItems).values(
      currentRows.map((r) => ({
        orderId,
        dishId: r.dishId,
        dishNameSnapshot: r.name,
        unitPrice: r.price,
        quantity: r.quantity,
        lineTotal: r.price * r.quantity,
      })),
    );

    await tx.insert(orderEvents).values({
      orderId,
      status: "PLACED",
      message: "Order placed",
      occurredAt: now,
    });

    // Clear the user's cart
    await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    await tx
      .update(carts)
      .set({
        restaurantId: null,
        excludedAllergens: [],
        stricterDiet: null,
        maxTotal: null,
        allowOverBudget: false,
        updatedAt: now,
      })
      .where(eq(carts.id, cart.id));

    return {
      kind: "placed" as const,
      order_id: orderId,
      status: "PLACED" as OrderStatus,
      total,
      eta_minutes: conf.eta_minutes,
      address: conf.address_snapshot,
      placed_at: now.toISOString(),
    };
  });

  if (txResult.kind === "high_value_challenge") {
    throw new DomainError(
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      `Order total ₹${txResult.total} is above ₹${HIGH_VALUE_THRESHOLD}. Explicit second confirmation required.`,
      "Ask the user to confirm this high-value order, then call place_order again with both confirmation_id and high_value_token.",
      409,
      { high_value_token: txResult.hvToken, total: txResult.total },
    );
  }

  return {
    order_id: txResult.order_id,
    status: txResult.status,
    total: txResult.total,
    eta_minutes: txResult.eta_minutes,
    address: txResult.address,
    placed_at: txResult.placed_at,
  };
}

async function syncOrderLifecycle(db: DbOrTx, orderRow: { id: string; status: OrderStatus; placedAt: Date }) {
  if (orderRow.status === "CANCELLED") {
    return orderRow.status;
  }

  const now = new Date();
  const simSpeed = getSimSpeed();
  const derived = deriveOrderStatus(orderRow.placedAt, now, simSpeed);
  const timeline = deriveOrderTimeline(orderRow.placedAt, now, simSpeed);

  for (const step of timeline) {
    await db
      .insert(orderEvents)
      .values({
        orderId: orderRow.id,
        status: step.status,
        message: `Order ${step.status.toLowerCase().replaceAll("_", " ")}`,
        occurredAt: step.occurredAt,
      })
      .onConflictDoNothing({ target: [orderEvents.orderId, orderEvents.status] });
  }

  if (derived !== orderRow.status) {
    await db
      .update(orders)
      .set({ status: derived, updatedAt: now })
      .where(and(eq(orders.id, orderRow.id), sql`${orders.status} <> 'CANCELLED'`));
  }

  return derived;
}

export async function getOrder(user: AuthenticatedUser, orderId: string) {
  const db = getDb();
  const [row] = await db
    .select({
      id: orders.id,
      userId: orders.userId,
      restaurantId: orders.restaurantId,
      restaurantName: restaurants.name,
      restaurantCuisine: restaurants.cuisine,
      restaurantLat: restaurants.lat,
      restaurantLng: restaurants.lng,
      status: orders.status,
      total: orders.total,
      addressSnapshot: orders.addressSnapshot,
      etaMinutes: orders.etaMinutes,
      placedAt: orders.placedAt,
      cancelledAt: orders.cancelledAt,
    })
    .from(orders)
    .innerJoin(restaurants, eq(restaurants.id, orders.restaurantId))
    .where(and(eq(orders.id, orderId), eq(orders.userId, user.id)))
    .limit(1);

  if (!row) {
    throw new DomainError("NOT_FOUND", `Order "${orderId}" not found.`, "Check the order_id.", 404);
  }

  const currentStatus = await syncOrderLifecycle(db, row);
  const userCoords = await resolveUserCoords(db, user);

  const items = await db
    .select({
      dish_id: orderItems.dishId,
      name: orderItems.dishNameSnapshot,
      unit_price: orderItems.unitPrice,
      quantity: orderItems.quantity,
      line_total: orderItems.lineTotal,
    })
    .from(orderItems)
    .where(eq(orderItems.orderId, row.id));

  const events = await db
    .select({
      status: orderEvents.status,
      message: orderEvents.message,
      occurred_at: orderEvents.occurredAt,
    })
    .from(orderEvents)
    .where(eq(orderEvents.orderId, row.id))
    .orderBy(orderEvents.occurredAt);

  return {
    order_id: row.id,
    restaurant_id: row.restaurantId,
    restaurant_name: row.restaurantName,
    restaurant_cuisine: row.restaurantCuisine,
    restaurant_lat: row.restaurantLat,
    restaurant_lng: row.restaurantLng,
    user_lat: userCoords.lat,
    user_lng: userCoords.lng,
    status: currentStatus,
    total: row.total,
    address: row.addressSnapshot,
    eta_minutes: row.etaMinutes,
    placed_at: row.placedAt.toISOString(),
    cancelled_at: row.cancelledAt ? row.cancelledAt.toISOString() : null,
    items,
    events: events.map((e) => ({
      status: e.status,
      message: e.message,
      occurred_at: e.occurred_at.toISOString(),
    })),
  };
}

export async function listOrders(user: AuthenticatedUser, limit = 5) {
  const db = getDb();
  const safeLimit = Math.min(Math.max(limit, 1), 50);

  const rows = await db
    .select({
      id: orders.id,
      restaurantId: orders.restaurantId,
      restaurantName: restaurants.name,
      status: orders.status,
      total: orders.total,
      etaMinutes: orders.etaMinutes,
      placedAt: orders.placedAt,
    })
    .from(orders)
    .innerJoin(restaurants, eq(restaurants.id, orders.restaurantId))
    .where(eq(orders.userId, user.id))
    .orderBy(desc(orders.placedAt))
    .limit(safeLimit);

  const out = [];
  for (const r of rows) {
    const status = await syncOrderLifecycle(db, r);
    out.push({
      order_id: r.id,
      restaurant_id: r.restaurantId,
      restaurant_name: r.restaurantName,
      status,
      total: r.total,
      eta_minutes: r.etaMinutes,
      placed_at: r.placedAt.toISOString(),
    });
  }

  return out;
}

export async function cancelOrder(user: AuthenticatedUser, orderId: string) {
  const db = getDb();
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: orders.id,
        userId: orders.userId,
        status: orders.status,
        placedAt: orders.placedAt,
      })
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, user.id)))
      .limit(1);

    if (!row) {
      throw new DomainError("NOT_FOUND", `Order "${orderId}" not found.`, "Check the order_id.", 404);
    }

    const currentStatus = await syncOrderLifecycle(tx, row);
    if (!canCancelStatus(currentStatus)) {
      throw new DomainError(
        "NOT_CANCELLABLE",
        `Order cannot be cancelled once it is ${currentStatus}.`,
        "Orders can only be cancelled in PLACED or ACCEPTED status.",
        409,
      );
    }

    const now = new Date();
    await tx
      .update(orders)
      .set({ status: "CANCELLED", cancelledAt: now, updatedAt: now })
      .where(eq(orders.id, row.id));

    await tx
      .insert(orderEvents)
      .values({
        orderId: row.id,
        status: "CANCELLED",
        message: "Order cancelled by user",
        occurredAt: now,
      })
      .onConflictDoNothing({ target: [orderEvents.orderId, orderEvents.status] });

    return {
      order_id: row.id,
      status: "CANCELLED" as OrderStatus,
      cancelled_at: now.toISOString(),
    };
  });
}
