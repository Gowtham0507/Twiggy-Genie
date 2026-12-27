import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth";
import { getMenu } from "@/server/domain/service";
import { handleApiError } from "@/server/http";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser(req);
    const { id } = await context.params;
    const menu = await getMenu(user, id);
    return NextResponse.json(menu);
  } catch (err) {
    return handleApiError(err);
  }
}
