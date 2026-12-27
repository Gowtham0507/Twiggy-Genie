import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/server/auth";
import { placeGroupOrder } from "@/server/domain/group";
import { handleApiError } from "@/server/http";

const PlaceSchema = z.object({
  confirmation_id: z.string().min(1),
  high_value_token: z.string().min(1).optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ token: string }> },
) {
  try {
    const host = await requireUser(req);
    const { token } = await context.params;
    const body = PlaceSchema.parse(await req.json());
    const res = await placeGroupOrder(host, token, body);
    return NextResponse.json(res, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
