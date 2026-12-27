import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth";
import { previewGroupOrder } from "@/server/domain/group";
import { handleApiError } from "@/server/http";

export async function POST(
  req: Request,
  context: { params: Promise<{ token: string }> },
) {
  try {
    const host = await requireUser(req);
    const { token } = await context.params;
    const preview = await previewGroupOrder(host, token);
    return NextResponse.json(preview);
  } catch (err) {
    return handleApiError(err);
  }
}
