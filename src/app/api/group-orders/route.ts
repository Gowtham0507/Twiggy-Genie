import { NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit, requireUser } from "@/server/auth";
import { createGroupOrder } from "@/server/domain/group";
import { handleApiError } from "@/server/http";

const CreateSchema = z.object({
  restaurant_id: z.string().min(1),
  title: z.string().max(100).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    await checkRateLimit(`group:create:${user.id}`, 10, 60);
    const body = CreateSchema.parse(await req.json());
    const grp = await createGroupOrder(user, body);
    const origin = new URL(req.url).origin;
    return NextResponse.json(
      {
        ...grp,
        share_url: `${origin}/group/${grp.share_token}`,
      },
      { status: 201 },
    );
  } catch (err) {
    return handleApiError(err);
  }
}
