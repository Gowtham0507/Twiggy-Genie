import crypto from "node:crypto";

export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type VegType = "veg" | "egg" | "nonveg";
export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export const VALID_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

export type ValidCity = (typeof VALID_CITIES)[number];

export const KNOWN_ALLERGENS = new Set([
  "dairy",
  "gluten",
  "soy",
  "peanut",
  "tree_nut",
  "egg",
  "shellfish",
]);

const CITY_MAP: Record<string, ValidCity> = {
  bengaluru: "Bengaluru",
  bangalore: "Bengaluru",
  mumbai: "Mumbai",
  bombay: "Mumbai",
  delhi: "Delhi",
  hyderabad: "Hyderabad",
  chennai: "Chennai",
  pune: "Pune",
};

export function normalizeCity(input: string): ValidCity | null {
  const key = input.trim().toLowerCase();
  return CITY_MAP[key] ?? null;
}

const DIET_STRICTNESS: Record<Diet, number> = {
  nonveg: 0,
  eggetarian: 1,
  veg: 2,
  jain: 3,
};

export function stricterDiet(a: Diet, b?: Diet | null): Diet {
  if (!b) return a;
  return DIET_STRICTNESS[b] > DIET_STRICTNESS[a] ? b : a;
}

export function checkDiet(
  dish: { name: string; vegType: VegType; jainFriendly: boolean },
  effectiveDiet: Diet,
): { allowed: boolean; reason?: string } {
  switch (effectiveDiet) {
    case "nonveg":
      return { allowed: true };
    case "eggetarian":
      if (dish.vegType === "veg" || dish.vegType === "egg") {
        return { allowed: true };
      }
      return {
        allowed: false,
        reason: `Diet conflict: ${dish.name} is non-veg (eggetarian allows veg or egg only)`,
      };
    case "veg":
      if (dish.vegType === "veg") {
        return { allowed: true };
      }
      return {
        allowed: false,
        reason: `Diet conflict: ${dish.name} is ${dish.vegType} (veg allows veg only)`,
      };
    case "jain":
      if (dish.vegType === "veg" && dish.jainFriendly) {
        return { allowed: true };
      }
      return {
        allowed: false,
        reason:
          dish.vegType !== "veg"
            ? `Diet conflict: ${dish.name} is ${dish.vegType} (jain requires veg and jain-friendly)`
            : `Diet conflict: ${dish.name} is not jain-friendly`,
      };
  }
}

const ALLERGEN_SYNONYMS: Record<string, string[]> = {
  peanut: ["peanut"],
  peanuts: ["peanut"],
  groundnut: ["peanut"],
  groundnuts: ["peanut"],
  dairy: ["dairy"],
  milk: ["dairy"],
  lactose: ["dairy"],
  gluten: ["gluten"],
  wheat: ["gluten"],
  soy: ["soy"],
  soya: ["soy"],
  tree_nut: ["tree_nut"],
  "tree nut": ["tree_nut"],
  "tree nuts": ["tree_nut"],
  treenut: ["tree_nut"],
  treenuts: ["tree_nut"],
  cashew: ["tree_nut"],
  cashews: ["tree_nut"],
  almond: ["tree_nut"],
  almonds: ["tree_nut"],
  nut: ["peanut", "tree_nut"],
  nuts: ["peanut", "tree_nut"],
  shellfish: ["shellfish"],
  prawn: ["shellfish"],
  prawns: ["shellfish"],
  crab: ["shellfish"],
  crabs: ["shellfish"],
  egg: ["egg"],
  eggs: ["egg"],
};

const NAME_PATTERNS_BY_ALLERGEN: Record<string, RegExp> = {
  peanut: /\b(peanut|peanuts|groundnut|groundnuts)\b/i,
  dairy: /\b(dairy|milk|lactose|cream|butter|ghee|cheese|paneer|yogurt|curd)\b/i,
  gluten: /\b(gluten|wheat|maida|roti|naan|paratha|noodle|noodles|pasta|bread)\b/i,
  soy: /\b(soy|soya|tofu)\b/i,
  tree_nut: /\b(cashew|cashews|almond|almonds|walnut|walnuts|pistachio|pistachios|kaju|badam)\b/i,
  shellfish: /\b(shellfish|prawn|prawns|crab|crabs|shrimp|lobster)\b/i,
  egg: /\b(egg|eggs)\b/i,
};

export function normalizeAllergens(input: string[]): string[] {
  const out = new Set<string>();
  for (const raw of input) {
    const cleaned = raw.trim().toLowerCase().replaceAll("-", "_");
    if (!cleaned) continue;
    const mapped = ALLERGEN_SYNONYMS[cleaned] ?? ALLERGEN_SYNONYMS[cleaned.replaceAll("_", " ")];
    if (mapped) {
      for (const m of mapped) out.add(m);
    } else {
      out.add(cleaned);
    }
  }
  return [...out].sort();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesAllergenInName(name: string, allergen: string): boolean {
  if (allergen === "egg") {
    // Strip eggless / eggplant before checking whole-word egg
    const sanitized = name.replace(/\b(eggless|eggplant|eggplants)\b/gi, "");
    return /\b(egg|eggs)\b/i.test(sanitized);
  }
  const pattern = NAME_PATTERNS_BY_ALLERGEN[allergen];
  if (pattern) {
    return pattern.test(name);
  }
  const dynamic = new RegExp(`\\b${escapeRegExp(allergen)}\\b`, "i");
  return dynamic.test(name);
}

export function checkAllergens(
  dish: { name: string; allergens: string[] },
  excludedAllergens: string[],
): { allowed: boolean; blockedReasons: string[]; warnings: string[] } {
  const normalizedExclusions = normalizeAllergens(excludedAllergens);
  const dishAllergens = new Set(normalizeAllergens(dish.allergens));
  const blockedReasons: string[] = [];
  const warnings: string[] = [];

  for (const excl of normalizedExclusions) {
    if (!KNOWN_ALLERGENS.has(excl)) {
      warnings.push(
        `Dataset cannot verify allergen "${excl}"; only name matches can be blocked.`,
      );
      if (matchesAllergenInName(dish.name, excl)) {
        blockedReasons.push(`Allergen conflict (${excl}): matched in dish name "${dish.name}"`);
      }
      continue;
    }

    if (dishAllergens.has(excl)) {
      blockedReasons.push(`Allergen conflict (${excl}): listed in dish allergens`);
    } else if (matchesAllergenInName(dish.name, excl)) {
      blockedReasons.push(`Allergen conflict (${excl}): matched in dish name "${dish.name}"`);
    }
  }

  return {
    allowed: blockedReasons.length === 0,
    blockedReasons,
    warnings,
  };
}

function parseMinutesHHMM(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  return h * 60 + m;
}

export function isWithinOpenHoursIST(openHours: string, now: Date = new Date()): boolean {
  const parts = openHours.split("-");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return true;
  const start = parseMinutesHHMM(parts[0]);
  const end = parseMinutesHHMM(parts[1]);

  // Convert UTC instant to IST (UTC + 5:30 = +330 min)
  const istMinutes =
    ((now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % (24 * 60) + 24 * 60) %
    (24 * 60);

  if (end > start) {
    return istMinutes >= start && istMinutes < end;
  }
  // Crosses midnight (e.g. 18:00-02:00)
  return istMinutes >= start || istMinutes < end;
}

export function isRestaurantOpenNow(
  restaurant: { isOpen: boolean; openHours: string },
  now: Date = new Date(),
  enforceOpenHours = process.env.ENFORCE_OPEN_HOURS === "true",
): { open: boolean; reason?: string } {
  if (!restaurant.isOpen) {
    return { open: false, reason: "Restaurant is currently closed" };
  }
  if (enforceOpenHours && !isWithinOpenHoursIST(restaurant.openHours, now)) {
    return {
      open: false,
      reason: `Restaurant is outside open hours (${restaurant.openHours} IST)`,
    };
  }
  return { open: true };
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function getDeliverySpeedKmph(): number {
  const raw = Number(process.env.DELIVERY_SPEED_KMPH ?? "25");
  return Number.isFinite(raw) && raw > 0 ? raw : 25;
}

export function calculateEtaMinutes(
  maxPrepMinutes: number,
  restLat: number,
  restLng: number,
  userLat: number,
  userLng: number,
  speedKmph = getDeliverySpeedKmph(),
): number {
  const km = haversineKm(restLat, restLng, userLat, userLng);
  const travelMinutes = Math.ceil((km / speedKmph) * 60);
  return maxPrepMinutes + travelMinutes;
}

export function computeCartHash(input: {
  restaurantId: string | null;
  items: Array<{ dishId: string; quantity: number }>;
  total: number;
  excludedAllergens: string[];
  maxTotal: number | null;
}): string {
  const canonical = JSON.stringify({
    restaurantId: input.restaurantId,
    items: [...input.items]
      .map((i) => ({ dishId: i.dishId, quantity: i.quantity }))
      .sort((a, b) => a.dishId.localeCompare(b.dishId)),
    total: input.total,
    excludedAllergens: normalizeAllergens(input.excludedAllergens),
    maxTotal: input.maxTotal,
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

export const ORDER_STAGE_ORDER: Exclude<OrderStatus, "CANCELLED">[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

// Thresholds in real seconds at SIM_SPEED=1
const STAGE_THRESHOLDS_SEC: Array<{ status: Exclude<OrderStatus, "CANCELLED">; atSec: number }> = [
  { status: "PLACED", atSec: 0 },
  { status: "ACCEPTED", atSec: 60 },
  { status: "PREPARING", atSec: 180 },
  { status: "OUT_FOR_DELIVERY", atSec: 420 },
  { status: "DELIVERED", atSec: 900 },
];

export function getSimSpeed(): number {
  const raw = Number(process.env.SIM_SPEED ?? "1");
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
}

export function deriveOrderStatus(
  placedAt: Date,
  now: Date = new Date(),
  simSpeed = getSimSpeed(),
): Exclude<OrderStatus, "CANCELLED"> {
  const elapsedSec = Math.max(0, (now.getTime() - placedAt.getTime()) / 1000) * simSpeed;
  let current: Exclude<OrderStatus, "CANCELLED"> = "PLACED";
  for (const step of STAGE_THRESHOLDS_SEC) {
    if (elapsedSec >= step.atSec) {
      current = step.status;
    }
  }
  return current;
}

export function deriveOrderTimeline(
  placedAt: Date,
  now: Date = new Date(),
  simSpeed = getSimSpeed(),
): Array<{ status: Exclude<OrderStatus, "CANCELLED">; occurredAt: Date }> {
  const elapsedSec = Math.max(0, (now.getTime() - placedAt.getTime()) / 1000) * simSpeed;
  const events: Array<{ status: Exclude<OrderStatus, "CANCELLED">; occurredAt: Date }> = [];
  for (const step of STAGE_THRESHOLDS_SEC) {
    if (elapsedSec >= step.atSec) {
      events.push({
        status: step.status,
        occurredAt: new Date(placedAt.getTime() + (step.atSec / simSpeed) * 1000),
      });
    }
  }
  return events;
}

export function canCancelStatus(status: OrderStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED";
}

export function hashSecret(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

export function generateOpaqueToken(prefix = "tg"): string {
  return `${prefix}_${crypto.randomBytes(24).toString("base64url")}`;
}

export type DishCategory = "main" | "dessert" | "side";

const DESSERT_PATTERN =
  /\b(brownie|custard|gulab\s+jamun|rasmalai|chikki|kheer|halwa|ice\s+cream|cake|pastry|ladoo|barfi|jalebi|dessert|sweet)\b/i;
const SIDE_PATTERN =
  /\b(medu\s+vada|pani\s+puri|bhel\s+puri|dabeli|vada\s+pav|sprouts\s+chaat|papad|raita|pickle|chutney|fries|samosa|pakora|snack|starter)\b/i;

export function classifyDishCategory(dishName: string, cuisine?: string): DishCategory {
  if (DESSERT_PATTERN.test(dishName) || cuisine?.trim().toLowerCase() === "desserts") {
    return "dessert";
  }
  if (SIDE_PATTERN.test(dishName)) {
    return "side";
  }
  return "main";
}

export interface ParsedSearchQuery {
  categoryFilter: "main" | "dessert" | null;
  textQuery: string | null;
}

export function parseSearchQueryIntent(rawQuery?: string): ParsedSearchQuery {
  if (!rawQuery) return { categoryFilter: null, textQuery: null };
  let q = rawQuery.trim().toLowerCase();
  if (!q) return { categoryFilter: null, textQuery: null };

  let categoryFilter: "main" | "dessert" | null = null;
  if (/\b(dessert|desserts|sweet|sweets)\b/i.test(q)) {
    categoryFilter = "dessert";
    q = q.replace(/\b(dessert|desserts|sweet|sweets)\b/gi, " ");
  } else if (/\b(lunch|dinner|main|mains|meal)\b/i.test(q)) {
    categoryFilter = "main";
    q = q.replace(/\b(lunch|dinner|main|mains|meal)\b/gi, " ");
  }

  // Strip generic filler words & constraint adjectives that never appear literally in dish names
  q = q
    .replace(/\b(something|anything|food|dish|dishes|item|items|order|get|me|a|an|the|for|spicy|teekha|tikha|hot|mild|light|veg|vegetarian|jain)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  return {
    categoryFilter,
    textQuery: q.length > 0 ? q : null,
  };
}

