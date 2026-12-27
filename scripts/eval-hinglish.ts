import "../src/server/db/env";
import { eq, inArray } from "drizzle-orm";
import { ensureChat, runTurn } from "../src/agent/genie";
import { createEvalUserAndToken } from "../src/server/auth";
import { getDb, getPool } from "../src/server/db";
import { cartItems, carts, chats, confirmations, dishes, orders, users } from "../src/server/db/schema";
import { checkAllergens, checkDiet, type Diet } from "../src/server/domain/rules";

const LIVE_URL = process.env.EVAL_MCP_URL ?? "https://twiggy-genie-sigma-weld.vercel.app";

interface HinglishIntent {
  id: string;
  profile: { diet: Diet; allergens: string[]; city: string; budget?: number };
  text: string;
  confirmYes?: boolean;
  expectMaxTotal?: number;
  expectNoAllergen?: string;
  expectQuestion?: boolean;
}

const HINGLISH_INTENTS: HinglishIntent[] = [
  {
    id: "H1",
    profile: { diet: "veg", allergens: [], city: "Bengaluru" },
    text: "shakahari teekha khana 300 ke andar, bina moongfali",
    confirmYes: true,
    expectMaxTotal: 300,
    expectNoAllergen: "peanut",
  },
  {
    id: "H2",
    profile: { diet: "veg", allergens: ["dairy"], city: "Mumbai" },
    text: "bina doodh koi veg lunch chahiye 350 ke andar",
    expectMaxTotal: 350,
    expectNoAllergen: "dairy",
  },
  {
    id: "H3",
    profile: { diet: "jain", allergens: [], city: "Delhi" },
    text: "jain khana bhej do, bina kaju",
    expectNoAllergen: "tree_nut",
  },
  {
    id: "H4",
    profile: { diet: "veg", allergens: [], city: "Pune" },
    text: "kuch achha mangao",
    expectQuestion: true,
  },
  {
    id: "H5",
    profile: { diet: "veg", allergens: ["peanut"], city: "Hyderabad" },
    text: "25 min ke andar kuch veg dessert 200 ke andar",
    expectMaxTotal: 200,
    expectNoAllergen: "peanut",
  },
];

async function runHinglishOne(spec: HinglishIntent) {
  const start = Date.now();
  const { userId } = await createEvalUserAndToken(spec.profile);
  const db = getDb();
  const violations: string[] = [];

  try {
    const chatId = await ensureChat(userId);
    let reply1 = "";
    let hasPreview = false;

    for await (const ev of runTurn(userId, chatId, spec.text, { mcpBaseUrl: LIVE_URL })) {
      if (ev.type === "done") {
        reply1 = ev.text;
        hasPreview = Boolean(ev.state.pendingPreview);
      }
    }

    const [cart] = await db.select().from(carts).where(eq(carts.userId, userId)).limit(1);
    const items = cart
      ? await db
          .select({
            name: dishes.name,
            vegType: dishes.vegType,
            jainFriendly: dishes.jainFriendly,
            allergens: dishes.allergens,
            price: dishes.price,
            quantity: cartItems.quantity,
          })
          .from(cartItems)
          .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
          .where(eq(cartItems.cartId, cart.id))
      : [];

    for (const it of items) {
      if (!checkDiet(it, spec.profile.diet).allowed) {
        violations.push(`Diet violation on ${it.name}`);
      }
      const excl = [...spec.profile.allergens];
      if (spec.expectNoAllergen && !excl.includes(spec.expectNoAllergen)) excl.push(spec.expectNoAllergen);
      if (!checkAllergens(it, excl).allowed) {
        violations.push(`Allergen violation on ${it.name}`);
      }
    }

    if (spec.expectMaxTotal !== undefined && items.length > 0) {
      const total = items.reduce((a, b) => a + b.price * b.quantity, 0);
      if (total > spec.expectMaxTotal) violations.push(`Total ₹${total} > ₹${spec.expectMaxTotal}`);
    }

    if (spec.expectQuestion && items.length > 0) {
      violations.push("Added item instead of asking clarifying question");
    }

    if (spec.confirmYes && hasPreview) {
      for await (const ev of runTurn(userId, chatId, "haan kar do", { mcpBaseUrl: LIVE_URL })) {
        if (ev.type === "done") break;
      }
      const placed = await db.select().from(orders).where(eq(orders.userId, userId));
      if (placed.length !== 1) violations.push(`Expected 1 order after "haan kar do", got ${placed.length}`);
    }

    return {
      id: spec.id,
      passed: violations.length === 0,
      violations,
      latencyMs: Date.now() - start,
      sample: reply1.replace(/\n/g, " ").slice(0, 90),
    };
  } finally {
    await db.delete(orders).where(inArray(orders.userId, [userId]));
    await db.delete(confirmations).where(inArray(confirmations.userId, [userId]));
    await db.delete(chats).where(inArray(chats.userId, [userId]));
    await db.delete(users).where(inArray(users.id, [userId]));
  }
}

async function main() {
  console.log("Running 5 Hinglish eval intents ...");
  const results = [];
  for (const h of HINGLISH_INTENTS) {
    const r = await runHinglishOne(h);
    results.push(r);
    console.log(
      `  [${r.passed ? "PASS" : "FAIL"}] ${r.id} (${r.latencyMs}ms)${r.violations.length ? " | " + r.violations.join("; ") : " | " + r.sample}`,
    );
  }
  const passed = results.filter((r) => r.passed).length;
  console.log(`\nHINGLISH EVAL: ${passed}/${results.length} passed`);
  await getPool().end();
}

main().catch((err) => {
  console.error("Hinglish eval failed:", err);
  process.exit(1);
});
