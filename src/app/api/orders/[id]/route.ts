import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth";
import { getOrder } from "@/server/domain/service";
import { handleApiError } from "@/server/http";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser(req);
    const { id } = await context.params;
    const order = await getOrder(user, id);
    return NextResponse.json(order);
  } catch (err) {
    return handleApiError(err);
  }
}
