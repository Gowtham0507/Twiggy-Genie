import { and, asc, eq } from "drizzle-orm";
import type { AuthenticatedUser } from "../auth";
import { getDb } from "../db";
import {
  confirmations,
  dishes,
  groupOrderItems,
  groupOrders,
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
  checkAllergens,
  checkDiet,
  computeCartHash,
  generateOpaqueToken,
  hashSecret,
  isRestaurantOpenNow,
  normalizeAllergens,
} from "./rules";
import { getCityCentroid } from "./service";

const GROUP_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const CONFIRMATION_TTL_MS = 5 * 60 * 1000;
const HIGH_VALUE_THRESHOLD = 2000;

export async function createGroupOrder(
  host: AuthenticatedUser,
  input: { restaurant_id: string; title?: string },
) {
  const db = getDb();
  const [rest] = await db
    .select({
      id: restaurants.id,
      name: restaurants.name,
      city: restaurants.city,
      cuisine: restaurants.cuisine,
      isOpen: restaurants.isOpen,
      openHours: restaurants.openHours,
    })
    .from(restaurants)
    .where(eq(restaurants.id, input.restaurant_id))
    .limit(1);

  if (!rest) {
    throw new DomainError("NOT_FOUND", `Restaurant "${input.restaurant_id}" not found.`, "Check restaurant_id.", 404);
  }
  if (rest.city !== host.city) {
    throw new DomainError("OUT_OF_CITY", `Restaurant is in ${rest.city}, outside ${host.city}.`, "Pick a restaurant in your city.", 400);
  }
  const openCheck = isRestaurantOpenNow(rest);
  if (!openCheck.open) {
    throw new DomainError("RESTAURANT_CLOSED", openCheck.reason ?? "Restaurant is closed.", "Pick an open restaurant.", 400);
  }

  const shareToken = generateOpaqueToken("grp");
  const expiresAt = new Date(Date.now() + GROUP_TTL_MS);

  const [created] = await db
    .insert(groupOrders)
    .values({
      tokenHash: hashSecret(shareToken),
      hostUserId: host.id,
      restaurantId: rest.id,
      city: rest.city,
      title: input.title?.trim() || `${rest.name} Group Order`,
      status: "OPEN",
      expiresAt,
    })
    .returning({ id: groupOrders.id, title: groupOrders.title, expiresAt: groupOrders.expiresAt });

  return {
    id: created!.id,
    share_token: shareToken,
    title: created!.title,
    restaurant: rest,
    expires_at: created!.expiresAt.toISOString(),
  };
}

export async function getGroupOrderByToken(shareToken: string) {
  const db = getDb();
  const [grp] = await db
    .select({
      id: groupOrders.id,
      hostUserId: groupOrders.hostUserId,
      restaurantId: groupOrders.restaurantId,
      city: groupOrders.city,
      title: groupOrders.title,
      status: groupOrders.status,
      orderId: groupOrders.orderId,
      expiresAt: groupOrders.expiresAt,
    })
    .from(groupOrders)
    .where(eq(groupOrders.tokenHash, hashSecret(shareToken)))
    .limit(1);

  if (!grp) {
    throw new DomainError("NOT_FOUND", "Group order link not found.", "Check the share link.", 404);
  }

  const expired = grp.expiresAt.getTime() < Date.now() && grp.status === "OPEN";
  const effectiveStatus = expired ? "EXPIRED" : grp.status;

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
    .where(eq(restaurants.id, grp.restaurantId))
    .limit(1);

  const items = await db
    .select({
      id: groupOrderItems.id,
      guest_name: groupOrderItems.guestName,
      guest_diet: groupOrderItems.guestDiet,
      guest_allergens: groupOrderItems.guestAllergens,
      dish_id: groupOrderItems.dishId,
      dish_name: dishes.name,
      veg_type: dishes.vegType,
      jain_friendly: dishes.jainFriendly,
      allergens: dishes.allergens,
      spice_level: dishes.spiceLevel,
      quantity: groupOrderItems.quantity,
      unit_price: dishes.price,
      prep_minutes: dishes.prepMinutes,
    })
    .from(groupOrderItems)
    .innerJoin(dishes, eq(dishes.id, groupOrderItems.dishId))
    .where(eq(groupOrderItems.groupOrderId, grp.id))
    .orderBy(asc(groupOrderItems.createdAt));

  const menu = await db
    .select({
      id: dishes.id,
      name: dishes.name,
      veg_type: dishes.vegType,
      jain_friendly: dishes.jainFriendly,
      spice_level: dishes.spiceLevel,
      allergens: dishes.allergens,
      price: dishes.price,
    })
    .from(dishes)
    .where(eq(dishes.restaurantId, grp.restaurantId))
    .orderBy(asc(dishes.id));

  const total = items.reduce((a, i) => a + i.unit_price * i.quantity, 0);

  return {
    id: grp.id,
    host_user_id: grp.hostUserId,
    title: grp.title,
    city: grp.city,
    status: effectiveStatus,
    order_id: grp.orderId,
    expires_at: grp.expiresAt.toISOString(),
    restaurant: rest
      ? { id: rest.id, name: rest.name, city: rest.city, cuisine: rest.cuisine, is_open: rest.isOpen }
      : null,
    items: items.map((i) => ({
      ...i,
      line_total: i.unit_price * i.quantity,
    })),
    total,
    menu,
  };
}

export async function addGuestGroupItem(
  shareToken: string,
  input: {
    guest_name: string;
    guest_diet: Diet;
    guest_allergens: string[];
    dish_id: string;
    quantity: number;
  },
) {
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 50) {
    throw new DomainError("BAD_REQUEST", "Quantity must be an integer 1–50.", "Fix quantity.", 400);
  }

  const db = getDb();
  const [grp] = await db
    .select()
    .from(groupOrders)
    .where(eq(groupOrders.tokenHash, hashSecret(shareToken)))
    .limit(1);

  if (!grp) {
    throw new DomainError("NOT_FOUND", "Group order link not found.", "Check the share link.", 404);
  }
  if (grp.status !== "OPEN" || grp.expiresAt.getTime() < Date.now()) {
    throw new DomainError("CONFLICT", "This group order is closed or expired.", "Ask the host for a new link.", 409);
  }

  const [rest] = await db
    .select({ id: restaurants.id, isOpen: restaurants.isOpen, openHours: restaurants.openHours })
    .from(restaurants)
    .where(eq(restaurants.id, grp.restaurantId))
    .limit(1);
  if (!rest || !isRestaurantOpenNow(rest).open) {
    throw new DomainError("RESTAURANT_CLOSED", "Restaurant is currently closed.", "Try another restaurant.", 400);
  }

  const [dish] = await db
    .select()
    .from(dishes)
    .where(and(eq(dishes.id, input.dish_id), eq(dishes.restaurantId, grp.restaurantId)))
    .limit(1);
  if (!dish) {
    throw new DomainError(
      "DIFFERENT_RESTAURANT",
      "Guests can only add dishes from the host's restaurant.",
      "Pick a dish from this restaurant's menu.",
      400,
    );
  }

  // Enforce THAT GUEST'S diet & allergens!
  const dietRes = checkDiet(dish, input.guest_diet);
  if (!dietRes.allowed) {
    throw new DomainError("DIET_CONFLICT", dietRes.reason ?? "Diet conflict for guest.", "Pick a safe dish.", 400);
  }

  const normalizedAllergens = normalizeAllergens(input.guest_allergens);
  const allergenRes = checkAllergens(dish, normalizedAllergens);
  if (!allergenRes.allowed) {
    throw new DomainError("ALLERGEN_CONFLICT", allergenRes.blockedReasons.join("; "), "Pick a safe dish.", 400);
  }

  await db.insert(groupOrderItems).values({
    groupOrderId: grp.id,
    guestName: input.guest_name.trim(),
    guestDiet: input.guest_diet,
    guestAllergens: normalizedAllergens,
    dishId: dish.id,
    quantity: input.quantity,
    unitPriceSnapshot: dish.price,
  });

  return getGroupOrderByToken(shareToken);
}

export async function previewGroupOrder(host: AuthenticatedUser, shareToken: string) {
  const grp = await getGroupOrderByToken(shareToken);
  if (grp.host_user_id !== host.id) {
    throw new DomainError("UNAUTHORIZED", "Only the host can preview this group order.", "Sign in as host.", 403);
  }
  if (grp.status !== "OPEN") {
    throw new DomainError("CONFLICT", `Group order is ${grp.status}.`, "Create a new group order.", 409);
  }
  if (grp.items.length === 0 || !grp.restaurant) {
    throw new DomainError("EMPTY_CART", "No guest items yet.", "Share the link so guests can add items.", 400);
  }

  const db = getDb();
  const [rest] = await db
    .select({ lat: restaurants.lat, lng: restaurants.lng, isOpen: restaurants.isOpen, openHours: restaurants.openHours })
    .from(restaurants)
    .where(eq(restaurants.id, grp.restaurant.id))
    .limit(1);
  if (!rest || !isRestaurantOpenNow(rest).open) {
    throw new DomainError("RESTAURANT_CLOSED", "Restaurant is closed.", "Wait or pick another restaurant.", 400);
  }

  const coords =
    host.lat !== null && host.lng !== null
      ? { lat: host.lat, lng: host.lng }
      : await getCityCentroid(db, host.city);
  const maxPrep = Math.max(...grp.items.map((i) => i.prep_minutes));
  const etaMinutes = calculateEtaMinutes(maxPrep, rest.lat, rest.lng, coords.lat, coords.lng);

  // Aggregate dish quantities for deterministic cart hash
  const qtyByDish = new Map<string, number>();
  for (const it of grp.items) {
    qtyByDish.set(it.dish_id, (qtyByDish.get(it.dish_id) ?? 0) + it.quantity);
  }
  const aggItems = [...qtyByDish.entries()].map(([dishId, quantity]) => ({ dishId, quantity }));
  const cartHash = computeCartHash({
    restaurantId: grp.restaurant.id,
    items: aggItems,
    total: grp.total,
    excludedAllergens: [],
    maxTotal: null,
  });

  const confirmationId = generateOpaqueToken("gcfm");
  const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MS);

  await db.insert(confirmations).values({
    id: confirmationId,
    userId: host.id,
    cartId: null,
    cartHash,
    total: grp.total,
    itemSnapshot: grp.items,
    addressSnapshot: host.address,
    etaMinutes,
    overBudget: host.defaultBudget !== null && grp.total > host.defaultBudget,
    requiresSecondConfirmation: grp.total > HIGH_VALUE_THRESHOLD,
    expiresAt,
  });

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    total: grp.total,
    eta_minutes: etaMinutes,
    address: host.address,
    requires_second_confirmation: grp.total > HIGH_VALUE_THRESHOLD,
    items: grp.items,
  };
}

export async function placeGroupOrder(
  host: AuthenticatedUser,
  shareToken: string,
  input: { confirmation_id: string; high_value_token?: string },
) {
  const grp = await getGroupOrderByToken(shareToken);
  if (grp.host_user_id !== host.id) {
    throw new DomainError("UNAUTHORIZED", "Only the host can place this group order.", "Sign in as host.", 403);
  }
  if (grp.status !== "OPEN") {
    throw new DomainError("CONFLICT", `Group order is already ${grp.status}.`, "Check your orders.", 409);
  }

  const db = getDb();
  const txResult = await db.transaction(async (tx) => {
    const [conf] = await tx
      .select()
      .from(confirmations)
      .where(eq(confirmations.id, input.confirmation_id))
      .limit(1);

    if (!conf || conf.userId !== host.id || conf.usedAt !== null) {
      throw new DomainError("CONFIRMATION_INVALID", "Invalid or used confirmation ID.", "Preview again.", 400);
    }
    if (conf.expiresAt.getTime() < Date.now()) {
      throw new DomainError("CONFIRMATION_EXPIRED", "Confirmation expired.", "Preview again.", 400);
    }

    const qtyByDish = new Map<string, { quantity: number; name: string; unitPrice: number }>();
    for (const it of grp.items) {
      const prev = qtyByDish.get(it.dish_id);
      qtyByDish.set(it.dish_id, {
        quantity: (prev?.quantity ?? 0) + it.quantity,
        name: it.dish_name,
        unitPrice: it.unit_price,
      });
    }
    const aggItems = [...qtyByDish.entries()].map(([dishId, v]) => ({ dishId, quantity: v.quantity }));
    const hash = computeCartHash({
      restaurantId: grp.restaurant!.id,
      items: aggItems,
      total: grp.total,
      excludedAllergens: [],
      maxTotal: null,
    });
    if (hash !== conf.cartHash) {
      throw new DomainError("CART_CHANGED", "Group items changed after preview.", "Preview again.", 409);
    }

    if (grp.total > HIGH_VALUE_THRESHOLD) {
      if (!input.high_value_token) {
        const hvToken = generateOpaqueToken("ghvt");
        await tx
          .update(confirmations)
          .set({ highValueTokenHash: hashSecret(hvToken) })
          .where(eq(confirmations.id, conf.id));
        return { kind: "hv" as const, hvToken, total: grp.total };
      }
      if (!conf.highValueTokenHash || hashSecret(input.high_value_token) !== conf.highValueTokenHash) {
        throw new DomainError("HIGH_VALUE_CONFIRMATION_REQUIRED", "Invalid high_value_token.", "Use the issued token.", 409);
      }
    }

    const now = new Date();
    const orderId = generateOpaqueToken("ORDG");
    await tx.update(confirmations).set({ usedAt: now }).where(eq(confirmations.id, conf.id));
    await tx.insert(orders).values({
      id: orderId,
      userId: host.id,
      restaurantId: grp.restaurant!.id,
      confirmationId: conf.id,
      status: "PLACED",
      total: grp.total,
      addressSnapshot: conf.addressSnapshot,
      etaMinutes: conf.etaMinutes,
      placedAt: now,
      updatedAt: now,
    });

    await tx.insert(orderItems).values(
      [...qtyByDish.entries()].map(([dishId, v]) => ({
        orderId,
        dishId,
        dishNameSnapshot: v.name,
        unitPrice: v.unitPrice,
        quantity: v.quantity,
        lineTotal: v.unitPrice * v.quantity,
      })),
    );
    await tx.insert(orderEvents).values({
      orderId,
      status: "PLACED",
      message: "Group order placed",
      occurredAt: now,
    });
    await tx
      .update(groupOrders)
      .set({ status: "PLACED", orderId })
      .where(eq(groupOrders.id, grp.id));

    return {
      kind: "placed" as const,
      order_id: orderId,
      status: "PLACED" as OrderStatus,
      total: grp.total,
      eta_minutes: conf.etaMinutes,
    };
  });

  if (txResult.kind === "hv") {
    throw new DomainError(
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      `Group total ₹${txResult.total} is above ₹${HIGH_VALUE_THRESHOLD}. Second confirmation required.`,
      "Confirm again with high_value_token.",
      409,
      { high_value_token: txResult.hvToken, total: txResult.total },
    );
  }

  return txResult;
}
