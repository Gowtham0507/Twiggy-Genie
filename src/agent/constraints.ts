import {
  type Diet,
  normalizeAllergens,
  stricterDiet,
} from "@/server/domain/rules";

export interface LockedConstraints {
  diet?: Diet;
  excludedAllergens: string[];
  maxTotal: number | null;
  maxEtaMinutes: number | null;
  minSpice: number | null;
}

export interface PendingPreviewState {
  confirmationId: string;
  cartHash: string;
  total: number;
  etaMinutes: number;
  address: string;
  items: Array<{
    dish_id: string;
    name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
  }>;
  expiresAt: string;
  stage: "awaiting_first_yes" | "awaiting_high_value_yes";
  highValueToken?: string;
}

export interface ChatState {
  constraints?: Partial<LockedConstraints>;
  pendingPreview?: PendingPreviewState | null;
}

const HINGLISH_ALLERGEN_MAP: Record<string, string> = {
  moongfali: "peanut",
  mungfali: "peanut",
  singdana: "peanut",
  doodh: "dairy",
  dudh: "dairy",
  gehu: "gluten",
  gehun: "gluten",
  kaju: "tree_nut",
  badam: "tree_nut",
  anda: "egg",
  ande: "egg",
  jhinga: "shellfish",
  kekda: "shellfish",
  machli: "fish",
  machhli: "fish",
  til: "sesame",
};

const ALLERGEN_WORDS = [
  "peanut",
  "peanuts",
  "groundnut",
  "groundnuts",
  "dairy",
  "milk",
  "lactose",
  "gluten",
  "wheat",
  "soy",
  "soya",
  "tree_nut",
  "tree nut",
  "tree nuts",
  "cashew",
  "cashews",
  "almond",
  "almonds",
  "nut",
  "nuts",
  "shellfish",
  "prawn",
  "prawns",
  "crab",
  "crabs",
  "egg",
  "eggs",
  "fish",
  "sesame",
  ...Object.keys(HINGLISH_ALLERGEN_MAP),
];

function mapExtractedAllergen(raw: string): string {
  const k = raw.trim().toLowerCase();
  return HINGLISH_ALLERGEN_MAP[k] ?? k;
}

export function extractConstraintsFromMessage(message: string): Partial<LockedConstraints> {
  const lower = message.toLowerCase();
  const out: Partial<LockedConstraints> = {};

  // Diet (English + Hinglish)
  if (/\b(jain)\b/i.test(lower)) {
    out.diet = "jain";
  } else if (/\b(vegetarian|pure\s+veg|veg\s+only|i(?:'m|\s+am)\s+veg|shakahari)\b/i.test(lower)) {
    out.diet = "veg";
  } else if (/\b(eggetarian)\b/i.test(lower)) {
    out.diet = "eggetarian";
  }

  // Allergens: "no X", "without X and Y", "bina kaju aur doodh", "allergic to A, B or C", "can't have nuts", "lactose intolerant"
  const foundAllergens: string[] = [];
  const wordAlt = ALLERGEN_WORDS.map((w) => w.replace(/\s+/g, "\\s+")).join("|");
  const listAlt = `(?:${wordAlt})(?:\\s*(?:,|and|or|aur|ya|&|\\+)\\s*(?:${wordAlt}))*`;
  const extractAllWords = (chunk: string) => {
    const wordRe = new RegExp(`\\b(${wordAlt})\\b`, "gi");
    let wm: RegExpExecArray | null;
    while ((wm = wordRe.exec(chunk)) !== null) {
      if (wm[1]) foundAllergens.push(mapExtractedAllergen(wm[1]));
    }
  };

  const patterns = [
    new RegExp(
      `\\b(?:no|without|exclude|avoid|bina|allergic\\s+to|allergy\\s+to|can'?t\\s+have|cannot\\s+have)\\s+(${listAlt})\\b`,
      "gi",
    ),
    new RegExp(`\\b(${wordAlt})(?:-|\\s+)free\\b`, "gi"),
    new RegExp(`\\b(${listAlt})\\s+(?:nahi|nahin|mat|bina|ke\\s+bina)\\b`, "gi"),
  ];

  for (const pat of patterns) {
    let m: RegExpExecArray | null;
    while ((m = pat.exec(lower)) !== null) {
      if (m[1]) extractAllWords(m[1]);
    }
  }

  // Common intolerance phrases
  if (/\blactose\s+intolerant\b/i.test(lower)) {
    foundAllergens.push("dairy");
  }
  if (/\b(?:celiac|coeliac|gluten\s+intolerant)\b/i.test(lower)) {
    foundAllergens.push("gluten");
  }

  if (foundAllergens.length > 0) {
    out.excludedAllergens = normalizeAllergens(foundAllergens);
  }

  // Budget cap: "under 300", "below ₹500", "max 400", "300 ke andar", "within 250"
  const budgetPatterns = [
    /\b(?:under|below|max|maximum|within|upto|up\s+to|less\s+than)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})\b/i,
    /(?:₹|rs\.?|inr)?\s*(\d{2,5})\s*(?:₹|rs\.?|inr|rupees?)?\s*(?:ke\s+andar|tak|se\s+kam)\b/i,
  ];
  for (const pat of budgetPatterns) {
    const m = lower.match(pat);
    if (m?.[1]) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val > 0) {
        out.maxTotal = val;
        break;
      }
    }
  }

  // ETA cap: "in 30 minutes", "within 25 min", "arrives in 30 mins", "30 min ke andar"
  const etaPatterns = [
    /\b(?:in|within|under|arrives?\s+in)\s+(\d{1,3})\s*(?:min|mins|minute|minutes)\b/i,
    /\b(\d{1,3})\s*(?:min|mins|minute|minutes)\s*(?:ke\s+andar|tak|me|mein)\b/i,
  ];
  for (const pat of etaPatterns) {
    const m = lower.match(pat);
    if (m?.[1]) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val > 0 && val <= 180) {
        out.maxEtaMinutes = val;
        break;
      }
    }
  }

  // Spicy intent (AGENTS.md: spicy = spice_level >= 3)
  if (/\b(spicy|teekha|tikha|hot)\b/i.test(lower) && !/\b(less\s+spicy|not\s+spicy|mild|kam\s+teekha)\b/i.test(lower)) {
    out.minSpice = 3;
  }

  return out;
}

export function mergeLockedConstraints(
  existing: Partial<LockedConstraints> | undefined,
  incoming: Partial<LockedConstraints>,
): LockedConstraints {
  const baseDiet = existing?.diet;
  const nextDiet = incoming.diet
    ? baseDiet
      ? stricterDiet(baseDiet, incoming.diet)
      : incoming.diet
    : baseDiet;

  const excludedAllergens = normalizeAllergens([
    ...(existing?.excludedAllergens ?? []),
    ...(incoming.excludedAllergens ?? []),
  ]);

  let maxTotal: number | null = existing?.maxTotal ?? null;
  if (incoming.maxTotal !== undefined && incoming.maxTotal !== null) {
    maxTotal = maxTotal === null ? incoming.maxTotal : Math.min(maxTotal, incoming.maxTotal);
  }

  let maxEtaMinutes: number | null = existing?.maxEtaMinutes ?? null;
  if (incoming.maxEtaMinutes !== undefined && incoming.maxEtaMinutes !== null) {
    maxEtaMinutes =
      maxEtaMinutes === null
        ? incoming.maxEtaMinutes
        : Math.min(maxEtaMinutes, incoming.maxEtaMinutes);
  }

  let minSpice: number | null = existing?.minSpice ?? null;
  if (incoming.minSpice !== undefined && incoming.minSpice !== null) {
    minSpice = minSpice === null ? incoming.minSpice : Math.max(minSpice, incoming.minSpice);
  }

  return {
    ...(nextDiet ? { diet: nextDiet } : {}),
    excludedAllergens,
    maxTotal,
    maxEtaMinutes,
    minSpice,
  };
}

export function isClearConfirmation(message: string): boolean {
  const trimmed = message.trim().toLowerCase().replace(/[.!,]+/g, " ").replace(/\s+/g, " ").trim();
  if (!trimmed) return false;

  // Reject if ANY negation, hesitation, or modification word is present
  const negOrChange =
    /\b(no|not|don't|dont|do not|wait|hold|stop|change|swap|replace|remove|cancel|add|make|instead|but|however|except|less|more|nahi|nahin|mat|ruko|badal|hata)\b/i;
  if (negOrChange.test(trimmed)) return false;

  const yesPattern =
    /^(?:(?:yes|yeah|yep|yup|ok|okay|sure|haan|haanji|ha)\s+)?(?:yes|yeah|yep|yup|confirm|confirmed|confirm order|place it|place order|place the order|go ahead|haan|haanji|ha|kar do|kardo|order kar do|order kardo|theek hai kar do|done|proceed)$/;
  return yesPattern.test(trimmed);
}

export function isCancelRequest(message: string): boolean {
  const lower = message.toLowerCase();
  return /\b(cancel|radd|abort)\b/i.test(lower);
}

export function isEmptyCartReferenceEdit(message: string): boolean {
  const trimmed = message.trim().toLowerCase();
  return /^(?:make it (?:two|three|four|2|3|4|double)|double it|swap it|swap that|remove it|remove that|change it|less spicy|more spicy|ek aur|do kar do|hata do)\b/i.test(
    trimmed,
  );
}

export function isExplicitOverBudgetConsent(message: string): boolean {
  const lower = message.toLowerCase();
  if (/\b(no|not|don't|dont|do not|never)\s+(?:exceed|go\s+over|allow)\b/i.test(lower)) {
    return false;
  }
  return /\b(?:allow\s+(?:exceeding|over)\s+(?:my\s+)?(?:profile\s+)?budget|exceed(?:ing)?\s+(?:my\s+)?(?:profile\s+)?budget|okay\s+to\s+go\s+over\s+budget|ok\s+to\s+go\s+over\s+budget|go\s+over\s+(?:my\s+)?budget|over\s+budget\s+is\s+(?:ok|okay|fine)|ignore\s+(?:my\s+)?(?:profile\s+)?budget)\b/i.test(
    lower,
  );
}

export function enforceToolArgs(
  toolName: string,
  rawArgs: Record<string, unknown>,
  locked: LockedConstraints,
  allowOverBudgetFromUser = false,
): Record<string, unknown> {
  const args = { ...rawArgs };

  if (toolName === "search_restaurants") {
    if (locked.diet === "veg" || locked.diet === "jain") {
      args.veg_only = true;
    }
    const existingExcl = Array.isArray(args.exclude_allergens)
      ? (args.exclude_allergens as string[])
      : [];
    const mergedExcl = normalizeAllergens([...existingExcl, ...locked.excludedAllergens]);
    if (mergedExcl.length > 0) {
      args.exclude_allergens = mergedExcl;
    }
    if (locked.maxTotal !== null) {
      const modelMax = typeof args.max_price === "number" ? args.max_price : Infinity;
      args.max_price = Math.min(modelMax, locked.maxTotal);
    }
    if (locked.maxEtaMinutes !== null) {
      const modelEta = typeof args.max_eta_minutes === "number" ? args.max_eta_minutes : Infinity;
      args.max_eta_minutes = Math.min(modelEta, locked.maxEtaMinutes);
    }
    if (locked.minSpice !== null) {
      const modelSpice = typeof args.min_spice === "number" ? args.min_spice : 0;
      args.min_spice = Math.max(modelSpice, locked.minSpice);
    }
  }

  if (toolName === "add_to_cart") {
    const existingExcl = Array.isArray(args.exclude_allergens)
      ? (args.exclude_allergens as string[])
      : [];
    const mergedExcl = normalizeAllergens([...existingExcl, ...locked.excludedAllergens]);
    if (mergedExcl.length > 0) {
      args.exclude_allergens = mergedExcl;
    }
    if (locked.maxTotal !== null) {
      const modelMax = typeof args.max_total === "number" ? args.max_total : Infinity;
      args.max_total = Math.min(modelMax, locked.maxTotal);
    }
    // Allow exceeding profile budget ONLY when the user explicitly consented in this message
    if (allowOverBudgetFromUser) {
      args.allow_over_budget = true;
    } else {
      delete args.allow_over_budget;
    }
  }

  return args;
}
