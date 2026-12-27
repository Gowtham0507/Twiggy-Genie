import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  SESSION_COOKIE_NAME,
  assertCsrfSafe,
  clearSessionCookie,
  revokeSessionByToken,
} from "@/server/auth";
import { handleApiError } from "@/server/http";

export async function POST(req: Request) {
  try {
    assertCsrfSafe(req, "session");
    const store = await cookies();
    const raw = store.get(SESSION_COOKIE_NAME)?.value;
    if (raw) {
      await revokeSessionByToken(raw);
    }
    const res = NextResponse.json({ ok: true });
    clearSessionCookie(res);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
