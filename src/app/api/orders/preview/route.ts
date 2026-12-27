import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth";
import { previewOrder } from "@/server/domain/service";
import { handleApiError } from "@/server/http";

export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const preview = await previewOrder(user);
    return NextResponse.json(preview);
  } catch (err) {
    return handleApiError(err);
  }
}
