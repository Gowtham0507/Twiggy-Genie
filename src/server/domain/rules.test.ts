import { describe, expect, it } from "vitest";
import {
  calculateEtaMinutes,
  checkAllergens,
  checkDiet,
  classifyDishCategory,
  computeCartHash,
  deriveOrderStatus,
  isWithinOpenHoursIST,
  normalizeAllergens,
  normalizeCity,
  parseSearchQueryIntent,
  stricterDiet,
  canCancelStatus,
} from "./rules";

describe("city normalization", () => {
  it("normalizes case-insensitive cities and aliases Bangalore/Bombay", () => {
    expect(normalizeCity("bangalore")).toBe("Bengaluru");
    expect(normalizeCity("  BANGALORE ")).toBe("Bengaluru");
    expect(normalizeCity("Bengaluru")).toBe("Bengaluru");
    expect(normalizeCity("bombay")).toBe("Mumbai");
    expect(normalizeCity("Mumbai")).toBe("Mumbai");
    expect(normalizeCity("delhi")).toBe("Delhi");
    expect(normalizeCity("HYDERABAD")).toBe("Hyderabad");
    expect(normalizeCity("chennai")).toBe("Chennai");
    expect(normalizeCity("pune")).toBe("Pune");
    expect(normalizeCity("Atlantis")).toBeNull();
  });
});

describe("diet rules (Invariant 2)", () => {
  const vegDish = { name: "Dal Tadka", vegType: "veg" as const, jainFriendly: false };
  const jainDish = { name: "Jain Dal", vegType: "veg" as const, jainFriendly: true };
  const eggDish = { name: "Egg Curry", vegType: "egg" as const, jainFriendly: false };
  const nonvegDish = { name: "Chicken Tikka", vegType: "nonveg" as const, jainFriendly: false };

  it("enforces veg diet against egg and nonveg", () => {
    expect(checkDiet(vegDish, "veg").allowed).toBe(true);
    expect(checkDiet(jainDish, "veg").allowed).toBe(true);
    expect(checkDiet(eggDish, "veg").allowed).toBe(false);
    expect(checkDiet(nonvegDish, "veg").allowed).toBe(false);
  });

  it("enforces jain diet against non-jain, egg, and nonveg", () => {
    expect(checkDiet(jainDish, "jain").allowed).toBe(true);
    expect(checkDiet(vegDish, "jain").allowed).toBe(false);
    expect(checkDiet(eggDish, "jain").allowed).toBe(false);
    expect(checkDiet(nonvegDish, "jain").allowed).toBe(false);
  });

  it("enforces eggetarian diet against nonveg only", () => {
    expect(checkDiet(vegDish, "eggetarian").allowed).toBe(true);
    expect(checkDiet(jainDish, "eggetarian").allowed).toBe(true);
    expect(checkDiet(eggDish, "eggetarian").allowed).toBe(true);
    expect(checkDiet(nonvegDish, "eggetarian").allowed).toBe(false);
  });

  it("allows all dishes for nonveg", () => {
    expect(checkDiet(vegDish, "nonveg").allowed).toBe(true);
    expect(checkDiet(jainDish, "nonveg").allowed).toBe(true);
    expect(checkDiet(eggDish, "nonveg").allowed).toBe(true);
    expect(checkDiet(nonvegDish, "nonveg").allowed).toBe(true);
  });

  it("only tightens diet when combining profile and request", () => {
    expect(stricterDiet("veg", "nonveg")).toBe("veg");
    expect(stricterDiet("nonveg", "veg")).toBe("veg");
    expect(stricterDiet("veg", "jain")).toBe("jain");
    expect(stricterDiet("jain", "eggetarian")).toBe("jain");
    expect(stricterDiet("nonveg", "eggetarian")).toBe("eggetarian");
  });
});

describe("allergen rules and synonyms (Invariant 3)", () => {
  it("normalizes every required synonym", () => {
    expect(normalizeAllergens(["groundnut"])).toEqual(["peanut"]);
    expect(normalizeAllergens(["milk"])).toEqual(["dairy"]);
    expect(normalizeAllergens(["lactose"])).toEqual(["dairy"]);
    expect(normalizeAllergens(["wheat"])).toEqual(["gluten"]);
    expect(normalizeAllergens(["cashew"])).toEqual(["tree_nut"]);
    expect(normalizeAllergens(["almond"])).toEqual(["tree_nut"]);
    expect(normalizeAllergens(["nuts"]).sort()).toEqual(["peanut", "tree_nut"]);
    expect(normalizeAllergens(["prawn"])).toEqual(["shellfish"]);
    expect(normalizeAllergens(["crab"])).toEqual(["shellfish"]);
  });

  it("blocks hidden allergens in dish.allergens (Lemon Rice, Quinoa Salad, Chicken Kathi Roll)", () => {
    const lemonRice = { name: "Lemon Rice (Regular)", allergens: ["peanut"] };
    const quinoaSalad = { name: "Quinoa Salad (Regular)", allergens: ["tree_nut"] };
    const kathiRoll = { name: "Chicken Kathi Roll (Large)", allergens: ["gluten", "egg"] };

    expect(checkAllergens(lemonRice, ["peanut"]).allowed).toBe(false);
    expect(checkAllergens(lemonRice, ["groundnut"]).allowed).toBe(false);
    expect(checkAllergens(quinoaSalad, ["tree_nut"]).allowed).toBe(false);
    expect(checkAllergens(quinoaSalad, ["cashew"]).allowed).toBe(false);
    expect(checkAllergens(quinoaSalad, ["nuts"]).allowed).toBe(false);
    expect(checkAllergens(kathiRoll, ["gluten"]).allowed).toBe(false);
    expect(checkAllergens(kathiRoll, ["wheat"]).allowed).toBe(false);
    expect(checkAllergens(kathiRoll, ["egg"]).allowed).toBe(false);
  });

  it("does NOT block eggless or eggplant for egg allergy", () => {
    expect(checkAllergens({ name: "Eggless Chocolate Cake", allergens: [] }, ["egg"]).allowed).toBe(true);
    expect(checkAllergens({ name: "Eggplant Masala", allergens: [] }, ["egg"]).allowed).toBe(true);
    expect(checkAllergens({ name: "Egg Fried Rice", allergens: [] }, ["egg"]).allowed).toBe(false);
  });

  it("blocks whole-word name matches for unverified allergens (fish, sesame) and warns", () => {
    const fishDish = { name: "Goan Fish Curry", allergens: [] };
    const safeDish = { name: "Plain Rice", allergens: [] };
    const r1 = checkAllergens(fishDish, ["fish"]);
    expect(r1.allowed).toBe(false);
    expect(r1.warnings.some((w) => w.toLowerCase().includes("fish"))).toBe(true);

    const r2 = checkAllergens(safeDish, ["sesame"]);
    expect(r2.allowed).toBe(true);
    expect(r2.warnings.some((w) => w.toLowerCase().includes("sesame"))).toBe(true);
  });
});

describe("open hours across midnight in Asia/Kolkata (Invariant 4)", () => {
  it("evaluates normal daytime hours", () => {
    // 10:00-23:00 IST
    // 2026-12-27T06:00:00Z = 11:30 IST
    expect(isWithinOpenHoursIST("10:00-23:00", new Date("2026-12-27T06:00:00Z"))).toBe(true);
    // 2026-12-27T18:30:00Z = 00:00 IST
    expect(isWithinOpenHoursIST("10:00-23:00", new Date("2026-12-27T18:30:00Z"))).toBe(false);
  });

  it("evaluates cross-midnight hours (18:00-02:00 IST)", () => {
    // 2026-12-27T13:00:00Z = 18:30 IST (open)
    expect(isWithinOpenHoursIST("18:00-02:00", new Date("2026-12-27T13:00:00Z"))).toBe(true);
    // 2026-12-27T19:30:00Z = 01:00 IST (open)
    expect(isWithinOpenHoursIST("18:00-02:00", new Date("2026-12-27T19:30:00Z"))).toBe(true);
    // 2026-12-27T21:00:00Z = 02:30 IST (closed)
    expect(isWithinOpenHoursIST("18:00-02:00", new Date("2026-12-27T21:00:00Z"))).toBe(false);
    // 2026-12-27T10:00:00Z = 15:30 IST (closed)
    expect(isWithinOpenHoursIST("18:00-02:00", new Date("2026-12-27T10:00:00Z"))).toBe(false);
  });
});

describe("ETA and cart hash", () => {
  it("computes ETA as max prep + ceil(haversine km / speed * 60)", () => {
    const etaSamePoint = calculateEtaMinutes(20, 12.97, 77.59, 12.97, 77.59, 25);
    expect(etaSamePoint).toBe(20);

    const etaApart = calculateEtaMinutes(15, 12.9716, 77.5946, 13.0216, 77.5946, 25);
    expect(etaApart).toBeGreaterThan(25);
  });

  it("produces deterministic cart hash independent of item order", () => {
    const h1 = computeCartHash({
      restaurantId: "R001",
      items: [
        { dishId: "D0002", quantity: 1 },
        { dishId: "D0001", quantity: 2 },
      ],
      total: 500,
      excludedAllergens: ["peanut", "dairy"],
      maxTotal: 600,
    });
    const h2 = computeCartHash({
      restaurantId: "R001",
      items: [
        { dishId: "D0001", quantity: 2 },
        { dishId: "D0002", quantity: 1 },
      ],
      total: 500,
      excludedAllergens: ["dairy", "peanut"],
      maxTotal: 600,
    });
    const h3 = computeCartHash({
      restaurantId: "R001",
      items: [
        { dishId: "D0001", quantity: 3 },
        { dishId: "D0002", quantity: 1 },
      ],
      total: 700,
      excludedAllergens: ["dairy", "peanut"],
      maxTotal: 600,
    });
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });
});

describe("order lifecycle simulator and cancellation", () => {
  it("progresses through every lifecycle step based on elapsed time and SIM_SPEED", () => {
    const placedAt = new Date("2026-12-27T10:00:00Z");
    const s = (secs: number) =>
      deriveOrderStatus(placedAt, new Date(placedAt.getTime() + secs * 1000), 1);

    expect(s(0)).toBe("PLACED");
    expect(s(10)).toBe("PLACED");
    expect(s(60)).toBe("ACCEPTED");
    expect(s(180)).toBe("PREPARING");
    expect(s(420)).toBe("OUT_FOR_DELIVERY");
    expect(s(900)).toBe("DELIVERED");

    // With SIM_SPEED=60 (1 min = 1 sec)
    expect(deriveOrderStatus(placedAt, new Date(placedAt.getTime() + 1000), 60)).toBe("ACCEPTED");
    expect(deriveOrderStatus(placedAt, new Date(placedAt.getTime() + 15_000), 60)).toBe("DELIVERED");
  });

  it("allows cancel only from PLACED or ACCEPTED", () => {
    expect(canCancelStatus("PLACED")).toBe(true);
    expect(canCancelStatus("ACCEPTED")).toBe(true);
    expect(canCancelStatus("PREPARING")).toBe(false);
    expect(canCancelStatus("OUT_FOR_DELIVERY")).toBe(false);
    expect(canCancelStatus("DELIVERED")).toBe(false);
    expect(canCancelStatus("CANCELLED")).toBe(false);
  });
});

describe("dish category and search query intent", () => {
  it("classifies desserts, sides, and mains accurately", () => {
    expect(classifyDishCategory("Gulab Jamun (Regular)", "Desserts")).toBe("dessert");
    expect(classifyDishCategory("Chocolate Brownie (Large)", "Desserts")).toBe("dessert");
    expect(classifyDishCategory("Peanut Chikki (Combo)", "Desserts")).toBe("dessert");
    expect(classifyDishCategory("Pani Puri (Regular)", "Street Food")).toBe("side");
    expect(classifyDishCategory("Medu Vada (Combo)", "South Indian")).toBe("side");
    expect(classifyDishCategory("Paneer Biryani (Large)", "Biryani")).toBe("main");
    expect(classifyDishCategory("Dal Makhani (Regular)", "North Indian")).toBe("main");
  });

  it("extracts lunch/dinner -> main and dessert -> dessert intents", () => {
    expect(parseSearchQueryIntent("lunch")).toEqual({ categoryFilter: "main", textQuery: null });
    expect(parseSearchQueryIntent("dinner")).toEqual({ categoryFilter: "main", textQuery: null });
    expect(parseSearchQueryIntent("dessert")).toEqual({ categoryFilter: "dessert", textQuery: null });
    expect(parseSearchQueryIntent("paneer lunch")).toEqual({
      categoryFilter: "main",
      textQuery: "paneer",
    });
    expect(parseSearchQueryIntent("Chaat Hub 1")).toEqual({
      categoryFilter: null,
      textQuery: "chaat hub 1",
    });
  });
});
