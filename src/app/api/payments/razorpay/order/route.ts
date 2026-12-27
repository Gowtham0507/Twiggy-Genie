import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/server/auth";
import { DomainError } from "@/server/domain/errors";
import { viewCart } from "@/server/domain/service";
import { handleApiError } from "@/server/http";

const CreateOrderSchema = z.object({
  receipt: z.string().max(40).optional(),
  notes: z.record(z.string(), z.string()).optional(),
});

/**
 * Simulated Razorpay Orders API (`POST /v1/orders` shape).
 * Reference: https://razorpay.com/docs/payments/payments/apis
 * Always computes `amount` (in paise) from the server-side DB cart total.
 */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const body = CreateOrderSchema.parse(await req.json().catch(() => ({})));
    const cart = await viewCart(user);

    if (cart.items.length === 0 || cart.total <= 0) {
      throw new DomainError(
        "EMPTY_CART",
        "Your cart is empty.",
        "Add items to your cart before starting UPI checkout.",
        400,
      );
    }

    const amountPaise = cart.total * 100;
    const id = `order_${crypto.randomBytes(7).toString("hex")}`;
    const receipt = body.receipt ?? `rcpt_${Date.now()}`;

    return NextResponse.json(
      {
        id,
        entity: "order",
        amount: amountPaise,
        amount_paid: 0,
        amount_due: amountPaise,
        currency: "INR",
        receipt,
        status: "created",
        notes: {
          simulated: "true",
          restaurant_id: cart.restaurant?.id ?? "",
          ...(body.notes ?? {}),
        },
        created_at: Math.floor(Date.now() / 1000),
        simulated: true,
      },
      { status: 201 },
    );
  } catch (err) {
    return handleApiError(err);
  }
}
