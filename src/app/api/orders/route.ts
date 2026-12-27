import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/server/auth";
import { listOrders, placeOrder } from "@/server/domain/service";
import { handleApiError } from "@/server/http";

const PlaceOrderSchema = z.object({
  confirmation_id: z.string().min(1),
  high_value_token: z.string().min(1).optional(),
});

export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    const sp = new URL(req.url).searchParams;
    const rawLimit = sp.get("limit");
    const limit = rawLimit ? Number(rawLimit) : 5;
    const orders = await listOrders(user, Number.isFinite(limit) ? limit : 5);
    return NextResponse.json({ orders });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const body = PlaceOrderSchema.parse(await req.json());
    const result = await placeOrder(user, body);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
