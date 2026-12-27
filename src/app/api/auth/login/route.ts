import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  checkRateLimit,
  createSession,
  getClientIp,
  loadUserProfile,
  setSessionCookie,
  verifyPassword,
} from "@/server/auth";
import { getDb } from "@/server/db";
import { users } from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";
import { handleApiError } from "@/server/http";

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(req: Request) {
  try {
    await checkRateLimit(`auth:login:${getClientIp(req)}`, 30, 60);
    const body = LoginSchema.parse(await req.json());
    const email = body.email.trim().toLowerCase();

    const db = getDb();
    const [u] = await db
      .select({ id: users.id, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!u || !u.passwordHash) {
      throw new DomainError(
        "UNAUTHORIZED",
        "Invalid email or password.",
        "Check your credentials and try again.",
        401,
      );
    }

    const ok = await verifyPassword(body.password, u.passwordHash);
    if (!ok) {
      throw new DomainError(
        "UNAUTHORIZED",
        "Invalid email or password.",
        "Check your credentials and try again.",
        401,
      );
    }

    const { token, expiresAt } = await createSession(u.id);
    const profile = await loadUserProfile(u.id, "session");
    const res = NextResponse.json({
      user: profile
        ? {
            id: profile.id,
            email: profile.email,
            name: profile.name,
            address: profile.address,
            city: profile.city,
            diet: profile.diet,
            allergens: profile.allergens,
            default_budget: profile.defaultBudget,
          }
        : null,
    });
    setSessionCookie(res, token, expiresAt);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
