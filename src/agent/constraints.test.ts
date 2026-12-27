import { describe, expect, it } from "vitest";
import {
  enforceToolArgs,
  extractConstraintsFromMessage,
  isCancelRequest,
  isClearConfirmation,
  isEmptyCartReferenceEdit,
  mergeLockedConstraints,
} from "./constraints";

describe("agent constraint extraction (English + Hinglish)", () => {
  it("extracts diet, allergens, budget, ETA, and spice from English", () => {
    const c = extractConstraintsFromMessage(
      "order something spicy under 300 that arrives in 30 minutes, no peanuts, I'm vegetarian",
    );
    expect(c.diet).toBe("veg");
    expect(c.excludedAllergens).toEqual(["peanut"]);
    expect(c.maxTotal).toBe(300);
    expect(c.maxEtaMinutes).toBe(30);
    expect(c.minSpice).toBe(3);
  });

  it("extracts Hinglish constraints (moongfali, doodh, bina, ke andar, shakahari)", () => {
    const c = extractConstraintsFromMessage(
      "shakahari khana bina moongfali aur bina doodh, 350 ke andar",
    );
    expect(c.diet).toBe("veg");
    expect(c.excludedAllergens).toEqual(["dairy", "peanut"]);
    expect(c.maxTotal).toBe(350);

    const c2 = extractConstraintsFromMessage("bina kaju, 25 min ke andar");
    expect(c2.excludedAllergens).toEqual(["tree_nut"]);
    expect(c2.maxEtaMinutes).toBe(25);

    const c3 = extractConstraintsFromMessage(
      "bhai bahut tez bhook lagi hai, bina kaju aur doodh ke kuch jain dinner 400 tak",
    );
    expect(c3.diet).toBe("jain");
    expect(c3.excludedAllergens).toEqual(["dairy", "tree_nut"]);
    expect(c3.maxTotal).toBe(400);

    const c4 = extractConstraintsFromMessage(
      "I am lactose intolerant, no peanuts, soy or wheat please",
    );
    expect(c4.excludedAllergens).toEqual(["dairy", "gluten", "peanut", "soy"]);
  });

  it("merges constraints strictly (never loosens)", () => {
    const merged = mergeLockedConstraints(
      { diet: "jain", excludedAllergens: ["peanut"], maxTotal: 300, maxEtaMinutes: 25, minSpice: 3 },
      { diet: "nonveg", excludedAllergens: ["dairy"], maxTotal: 900, maxEtaMinutes: 60, minSpice: 1 },
    );
    expect(merged).toEqual({
      diet: "jain",
      excludedAllergens: ["dairy", "peanut"],
      maxTotal: 300,
      maxEtaMinutes: 25,
      minSpice: 3,
    });
  });
});

describe("confirmation, cancel, and empty-cart guardrails", () => {
  it("accepts only clear affirmations with no negation or change", () => {
    for (const yes of ["yes", "Yes!", "confirm", "place it", "go ahead", "haan", "kar do", "haan kar do"]) {
      expect(isClearConfirmation(yes), yes).toBe(true);
    }
    for (const no of [
      "no",
      "yes but swap the paneer",
      "confirm, wait change quantity to 2",
      "haan par moongfali nahi",
      "don't place it",
      "order something spicy",
    ]) {
      expect(isClearConfirmation(no), no).toBe(false);
    }
  });

  it("detects explicit cancel requests", () => {
    expect(isCancelRequest("cancel my order")).toBe(true);
    expect(isCancelRequest("order something spicy")).toBe(false);
  });

  it("detects ambiguous empty-cart reference edits", () => {
    expect(isEmptyCartReferenceEdit("make it two")).toBe(true);
    expect(isEmptyCartReferenceEdit("swap it")).toBe(true);
    expect(isEmptyCartReferenceEdit("remove that")).toBe(true);
    expect(isEmptyCartReferenceEdit("order paneer biryani")).toBe(false);
  });

  it("merges locked constraints into tool arguments and gates allow_over_budget on explicit consent", () => {
    const locked = {
      diet: "veg" as const,
      excludedAllergens: ["peanut"],
      maxTotal: 300,
      maxEtaMinutes: 30,
      minSpice: 3,
    };

    const searchArgs = enforceToolArgs(
      "search_restaurants",
      { query: "biryani", max_price: 900, exclude_allergens: ["dairy"] },
      locked,
    );
    expect(searchArgs.veg_only).toBe(true);
    expect(searchArgs.max_price).toBe(300);
    expect(searchArgs.max_eta_minutes).toBe(30);
    expect(searchArgs.min_spice).toBe(3);
    expect(searchArgs.exclude_allergens).toEqual(["dairy", "peanut"]);

    const addArgs = enforceToolArgs(
      "add_to_cart",
      { dish_id: "D0001", quantity: 1, max_total: 1000, allow_over_budget: true },
      locked,
    );
    expect(addArgs.max_total).toBe(300);
    expect(addArgs.exclude_allergens).toEqual(["peanut"]);
    expect("allow_over_budget" in addArgs).toBe(false);

    const addWithConsent = enforceToolArgs(
      "add_to_cart",
      { dish_id: "D0001", quantity: 10, max_total: 1000 },
      locked,
      true,
    );
    expect(addWithConsent.allow_over_budget).toBe(true);
    // Request cap max_total is STILL locked even when profile budget is exceeded
    expect(addWithConsent.max_total).toBe(300);
  });
});
