import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth";
import { cancelOrder } from "@/server/domain/service";
import { handleApiError } from "@/server/http";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser(req);
    const { id } = await context.params;
    const result = await cancelOrder(user, id);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
