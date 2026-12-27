import "../src/server/db/env";
import { inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createEvalUserAndToken } from "../src/server/auth";
import { getDb, getPool } from "../src/server/db";
import { users } from "../src/server/db/schema";
import { POST as createRzpOrder } from "../src/app/api/payments/razorpay/order/route";
import { POST as validateVpa } from "../src/app/api/payments/razorpay/validate-vpa/route";
import { POST as verifyRzp } from "../src/app/api/payments/razorpay/verify/route";
import { POST as cartPost } from "../src/app/api/cart/route";

const hasDb = Boolean(process.env.DATABASE_URL);
const createdUserIds: string[] = [];

describe.skipIf(!hasDb)("simulated Razorpay UPI payments API", { timeout: 30_000 }, () => {
  afterAll(async () => {
    if (createdUserIds.length > 0) {
      const db = getDb();
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await getPool().end();
  }, 30_000);

  it("requires auth, computes amount server-side in paise, validates VPA, and verifies HMAC signature", async () => {
    // Unauthenticated rejected
    const unauth = await createRzpOrder(
      new Request("http://localhost:3000/api/payments/razorpay/order", { method: "POST" }),
    );
    expect(unauth.status).toBe(401);

    const u = await createEvalUserAndToken({ diet: "veg", allergens: [], city: "Bengaluru" });
    createdUserIds.push(u.userId);
    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${u.token}`,
    };

    // Add D0001 (₹343) to cart
    const addRes = await cartPost(
      new Request("http://localhost:3000/api/cart", {
        method: "POST",
        headers,
        body: JSON.stringify({ dish_id: "D0001", quantity: 1 }),
      }),
    );
    expect(addRes.status).toBe(200);

    // Create mock Razorpay order (ignores any client-supplied amount!)
    const oRes = await createRzpOrder(
      new Request("http://localhost:3000/api/payments/razorpay/order", {
        method: "POST",
        headers,
        body: JSON.stringify({ receipt: "test_rcpt", amount: 1 }),
      }),
    );
    expect(oRes.status).toBe(201);
    const order = await oRes.json();
    expect(order.id).toMatch(/^order_/);
    expect(order.amount).toBe(34300); // ₹343 * 100 paise
    expect(order.currency).toBe("INR");
    expect(order.simulated).toBe(true);

    // Validate VPA
    const okVpa = await validateVpa(
      new Request("http://localhost:3000/api/payments/razorpay/validate-vpa", {
        method: "POST",
        headers,
        body: JSON.stringify({ vpa: "aarav@okicici" }),
      }),
    );
    expect((await okVpa.json()).success).toBe(true);

    const badVpa = await validateVpa(
      new Request("http://localhost:3000/api/payments/razorpay/validate-vpa", {
        method: "POST",
        headers,
        body: JSON.stringify({ vpa: "not-a-vpa" }),
      }),
    );
    expect((await badVpa.json()).success).toBe(false);

    // Simulated decline handle
    const declined = await verifyRzp(
      new Request("http://localhost:3000/api/payments/razorpay/verify", {
        method: "POST",
        headers,
        body: JSON.stringify({
          razorpay_order_id: order.id,
          method: "upi",
          upi_flow: "collect",
          vpa: "fail@okaxis",
        }),
      }),
    );
    expect(declined.status).toBe(402);

    // Successful simulated capture
    const paid = await verifyRzp(
      new Request("http://localhost:3000/api/payments/razorpay/verify", {
        method: "POST",
        headers,
        body: JSON.stringify({
          razorpay_order_id: order.id,
          method: "upi",
          upi_flow: "intent",
          upi_app: "google_pay",
        }),
      }),
    );
    expect(paid.status).toBe(200);
    const pJson = await paid.json();
    expect(pJson.verified).toBe(true);
    expect(pJson.status).toBe("captured");
    expect(pJson.payment_id).toMatch(/^pay_/);
    expect(pJson.razorpay_signature.length).toBe(64);
  });
});
