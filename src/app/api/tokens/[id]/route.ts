import { NextResponse } from "next/server";
import { requireUser, revokeApiToken } from "@/server/auth";
import { DomainError } from "@/server/domain/errors";
import { handleApiError } from "@/server/http";

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser(req);
    const { id } = await context.params;
    const revoked = await revokeApiToken(user.id, id);
    if (!revoked) {
      throw new DomainError(
        "NOT_FOUND",
        `Token "${id}" not found or already revoked.`,
        "Check your token list.",
        404,
      );
    }
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return handleApiError(err);
  }
}
