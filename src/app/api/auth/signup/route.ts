import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  checkRateLimit,
  createSession,
  getClientIp,
  hashPassword,
  setSessionCookie,
} from "@/server/auth";
import { getDb } from "@/server/db";
import { profiles, users } from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";
import { normalizeAllergens, normalizeCity } from "@/server/domain/rules";
import { handleApiError } from "@/server/http";

const SignupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  name: z.string().min(1).max(120),
  address: z.string().min(1).max(300).default(""),
  city: z.string().min(1),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).default("veg"),
  allergens: z.array(z.string()).default([]),
  default_budget: z.number().int().positive().nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
});

export async function POST(req: Request) {
  try {
    await checkRateLimit(`auth:signup:${getClientIp(req)}`, 20, 60);
    const body = SignupSchema.parse(await req.json());

    const city = normalizeCity(body.city);
    if (!city) {
      throw new DomainError(
        "BAD_REQUEST",
        `Unsupported city "${body.city}".`,
        "Use Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, or Pune.",
        400,
      );
    }

    const email = body.email.trim().toLowerCase();
    const db = getDb();
    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existing) {
      throw new DomainError(
        "CONFLICT",
        "An account with this email already exists.",
        "Log in instead or use a different email.",
        409,
      );
    }

    const passwordHash = await hashPassword(body.password);
    const allergens = normalizeAllergens(body.allergens);

    const userId = await db.transaction(async (tx) => {
      const [u] = await tx
        .insert(users)
        .values({ email, passwordHash, name: body.name.trim(), isEval: false })
        .returning({ id: users.id });
      if (!u) throw new Error("Failed to create user");

      await tx.insert(profiles).values({
        userId: u.id,
        address: body.address.trim(),
        city,
        diet: body.diet,
        allergens,
        defaultBudget: body.default_budget ?? null,
        lat: body.lat ?? null,
        lng: body.lng ?? null,
      });

      return u.id;
    });

    const { token, expiresAt } = await createSession(userId);
    const res = NextResponse.json(
      {
        user: {
          id: userId,
          email,
          name: body.name.trim(),
          city,
          diet: body.diet,
          allergens,
          default_budget: body.default_budget ?? null,
        },
      },
      { status: 201 },
    );
    setSessionCookie(res, token, expiresAt);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
