import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/server/auth";
import { DomainError } from "@/server/domain/errors";
import { viewCart } from "@/server/domain/service";
import { handleApiError } from "@/server/http";

const VerifySchema = z.object({
  razorpay_order_id: z.string().regex(/^order_[a-f0-9]+$/i, "Invalid Razorpay order ID"),
  method: z.literal("upi").default("upi"),
  upi_flow: z.enum(["intent", "collect"]),
  vpa: z.string().optional(),
  upi_app: z.enum(["google_pay", "phonepe", "paytm", "bhim"]).optional(),
});

const VPA_REGEX = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z]{2,64}$/;

/**
 * Simulated Razorpay UPI Payment Capture & HMAC Signature Verification.
 * Test/Demo mode only — no real money is debited.
 */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const body = VerifySchema.parse(await req.json());

    if (body.upi_flow === "collect") {
      const cleanedVpa = (body.vpa ?? "").trim().toLowerCase();
      if (!VPA_REGEX.test(cleanedVpa)) {
        throw new DomainError(
          "BAD_REQUEST",
          "Please enter a valid UPI ID (for example: name@okaxis).",
          "Use a valid UPI handle like name@okicici or switch to UPI Intent.",
          400,
        );
      }
      if (cleanedVpa.startsWith("fail@")) {
        throw new DomainError(
          "BAD_REQUEST",
          "Simulated UPI payment declined by issuer bank (fail@ handle).",
          "Retry with another UPI ID or app.",
          402,
        );
      }
    }

    const cart = await viewCart(user);
    if (cart.items.length === 0 || cart.total <= 0) {
      throw new DomainError("EMPTY_CART", "Cart is empty.", "Add items before paying.", 400);
    }

    const paymentId = `pay_${crypto.randomBytes(7).toString("hex")}`;
    const secret = process.env.RAZORPAY_MOCK_SECRET ?? process.env.SESSION_SECRET ?? "twiggy_mock_rzp_secret";
    const signature = crypto
      .createHmac("sha256", secret)
      .update(`${body.razorpay_order_id}|${paymentId}`)
      .digest("hex");

    return NextResponse.json({
      verified: true,
      entity: "payment",
      id: paymentId,
      payment_id: paymentId,
      order_id: body.razorpay_order_id,
      amount: cart.total * 100,
      currency: "INR",
      status: "captured",
      method: "upi",
      upi: {
        flow: body.upi_flow,
        vpa: body.upi_flow === "collect" ? body.vpa?.trim().toLowerCase() : `${body.upi_app ?? "upi"}@twiggy`,
        app: body.upi_app ?? null,
      },
      razorpay_signature: signature,
      simulated: true,
      created_at: Math.floor(Date.now() / 1000),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
