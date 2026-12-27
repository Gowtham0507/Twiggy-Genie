import { NextResponse } from "next/server";
import { z } from "zod";
import { createApiToken, listApiTokens, requireUser } from "@/server/auth";
import { handleApiError } from "@/server/http";

const CreateTokenSchema = z.object({
  label: z.string().min(1).max(60).default("default"),
});

export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    const tokens = await listApiTokens(user.id);
    return NextResponse.json({ tokens });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const body = CreateTokenSchema.parse(await req.json().catch(() => ({})));
    const created = await createApiToken(user.id, body.label);
    return NextResponse.json(
      {
        id: created.id,
        label: created.label,
        token: created.token,
        created_at: created.createdAt.toISOString(),
        note: "Store this token securely; it will not be shown again.",
      },
      { status: 201 },
    );
  } catch (err) {
    return handleApiError(err);
  }
}
