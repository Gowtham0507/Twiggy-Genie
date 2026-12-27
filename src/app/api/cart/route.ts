import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/server/auth";
import { addToCart, viewCart } from "@/server/domain/service";
import { handleApiError } from "@/server/http";

const AddToCartSchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.number().int().min(0).max(50).optional(),
  mode: z.enum(["add", "set"]).optional(),
  replace_cart: z.boolean().optional(),
  exclude_allergens: z.array(z.string()).optional(),
  max_total: z.number().int().nonnegative().optional(),
  allow_over_budget: z.boolean().optional(),
});

export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    const cart = await viewCart(user);
    return NextResponse.json(cart);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const body = AddToCartSchema.parse(await req.json());
    const cart = await addToCart(user, body);
    return NextResponse.json(cart);
  } catch (err) {
    return handleApiError(err);
  }
}
