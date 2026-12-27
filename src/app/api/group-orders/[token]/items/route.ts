import { NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit, getClientIp } from "@/server/auth";
import { addGuestGroupItem } from "@/server/domain/group";
import { handleApiError } from "@/server/http";

const GuestItemSchema = z.object({
  guest_name: z.string().min(1).max(60),
  guest_diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
  guest_allergens: z.array(z.string()).default([]),
  dish_id: z.string().min(1),
  quantity: z.number().int().min(1).max(50).default(1),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ token: string }> },
) {
  try {
    await checkRateLimit(`group:add:${getClientIp(req)}`, 60, 60);
    const { token } = await context.params;
    const body = GuestItemSchema.parse(await req.json());
    const grp = await addGuestGroupItem(token, body);
    const { host_user_id: _omit, ...pub } = grp;
    void _omit;
    return NextResponse.json(pub, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
