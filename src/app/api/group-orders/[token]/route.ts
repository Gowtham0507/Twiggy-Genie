import { NextResponse } from "next/server";
import { checkRateLimit, getClientIp } from "@/server/auth";
import { getGroupOrderByToken } from "@/server/domain/group";
import { handleApiError } from "@/server/http";

export async function GET(
  req: Request,
  context: { params: Promise<{ token: string }> },
) {
  try {
    await checkRateLimit(`group:get:${getClientIp(req)}`, 120, 60);
    const { token } = await context.params;
    const grp = await getGroupOrderByToken(token);
    // Strip host_user_id from public response
    const { host_user_id: _omit, ...pub } = grp;
    void _omit;
    return NextResponse.json(pub);
  } catch (err) {
    return handleApiError(err);
  }
}
