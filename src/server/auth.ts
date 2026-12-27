import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getDb } from "./db";
import { apiTokens, profiles, rateLimits, sessions, users } from "./db/schema";
import { DomainError } from "./domain/errors";
import {
  type Diet,
  type ValidCity,
  generateOpaqueToken,
  hashSecret,
  normalizeAllergens,
  normalizeCity,
} from "./domain/rules";

export const SESSION_COOKIE_NAME = "twiggy_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  isEval: boolean;
  address: string;
  city: string;
  diet: Diet;
  allergens: string[];
  defaultBudget: number | null;
  lat: number | null;
  lng: number | null;
  authMethod: "session" | "bearer";
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function checkRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<void> {
  const db = getDb();
  const windowMs = windowSeconds * 1000;
  const nowMs = Date.now();
  const windowStart = new Date(Math.floor(nowMs / windowMs) * windowMs);

  const [row] = await db
    .insert(rateLimits)
    .values({ key, windowStart, count: 1 })
    .onConflictDoUpdate({
      target: [rateLimits.key, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + 1` },
    })
    .returning({ count: rateLimits.count });

  if ((row?.count ?? 0) > limit) {
    throw new DomainError(
      "RATE_LIMITED",
      "Too many requests. Please try again later.",
      "Wait a moment and retry.",
      429,
    );
  }
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip") ?? "unknown";
}

export function assertCsrfSafe(req: Request, authMethod: "session" | "bearer"): void {
  // Bearer token auth is not sent automatically by browsers
  if (authMethod === "bearer") return;

  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;

  const host = req.headers.get("host");
  const origin = req.headers.get("origin");
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost !== host) {
        throw new DomainError(
          "UNAUTHORIZED",
          "Cross-site request blocked (Origin mismatch).",
          "Send the request from the same origin or use Authorization: Bearer.",
          403,
        );
      }
    } catch (err) {
      if (err instanceof DomainError) throw err;
      throw new DomainError("UNAUTHORIZED", "Invalid Origin header.", "Retry from app.", 403);
    }
  }
}

export async function createSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const db = getDb();
  const token = generateOpaqueToken("tgs");
  const tokenHash = hashSecret(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.insert(sessions).values({
    userId,
    tokenHash,
    expiresAt,
  });

  return { token, expiresAt };
}

export function setSessionCookie(res: NextResponse, token: string, expiresAt: Date): void {
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function revokeSessionByToken(rawToken: string): Promise<void> {
  const db = getDb();
  await db.delete(sessions).where(eq(sessions.tokenHash, hashSecret(rawToken)));
}

export async function loadUserProfile(
  userId: string,
  authMethod: "session" | "bearer",
): Promise<AuthenticatedUser | null> {
  const db = getDb();
  const [row] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      isEval: users.isEval,
      address: profiles.address,
      city: profiles.city,
      diet: profiles.diet,
      allergens: profiles.allergens,
      defaultBudget: profiles.defaultBudget,
      lat: profiles.lat,
      lng: profiles.lng,
    })
    .from(users)
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1);

  if (!row) return null;

  return {
    ...row,
    allergens: row.allergens ?? [],
    authMethod,
  };
}

function parseBearerToken(req: Request): string | null {
  const auth = req.headers.get("authorization");
  if (!auth) return null;
  const match = auth.match(/^Bearer\s+(\S+)$/i);
  return match?.[1] ?? null;
}

function parseSessionCookieFromHeader(req: Request): string | null {
  const cookieHeader = req.headers.get("cookie");
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === SESSION_COOKIE_NAME) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export async function requireUser(req: Request): Promise<AuthenticatedUser> {
  const db = getDb();

  // 1. Check Authorization: Bearer <token>
  const bearer = parseBearerToken(req);
  if (bearer) {
    const tokenHash = hashSecret(bearer);
    const now = new Date();
    const [tokenRow] = await db
      .select({
        id: apiTokens.id,
        userId: apiTokens.userId,
      })
      .from(apiTokens)
      .where(
        and(
          eq(apiTokens.tokenHash, tokenHash),
          isNull(apiTokens.revokedAt),
          or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, now)),
        ),
      )
      .limit(1);

    if (!tokenRow) {
      throw new DomainError(
        "UNAUTHORIZED",
        "Invalid or revoked bearer token.",
        "Provide a valid API token in Authorization: Bearer <token>.",
        401,
      );
    }

    await db
      .update(apiTokens)
      .set({ lastUsedAt: now })
      .where(eq(apiTokens.id, tokenRow.id));

    const user = await loadUserProfile(tokenRow.userId, "bearer");
    if (!user) {
      throw new DomainError("UNAUTHORIZED", "User not found for token.", "Re-authenticate.", 401);
    }
    return user;
  }

  // 2. Fallback to session cookie
  let sessionToken = parseSessionCookieFromHeader(req);
  if (!sessionToken) {
    try {
      const store = await cookies();
      sessionToken = store.get(SESSION_COOKIE_NAME)?.value ?? null;
    } catch {
      sessionToken = null;
    }
  }

  if (!sessionToken) {
    throw new DomainError(
      "UNAUTHORIZED",
      "Authentication required.",
      "Sign in or pass Authorization: Bearer <token>.",
      401,
    );
  }

  const now = new Date();
  const [sessionRow] = await db
    .select({ userId: sessions.userId })
    .from(sessions)
    .where(and(eq(sessions.tokenHash, hashSecret(sessionToken)), gt(sessions.expiresAt, now)))
    .limit(1);

  if (!sessionRow) {
    throw new DomainError(
      "UNAUTHORIZED",
      "Session expired or invalid.",
      "Please sign in again.",
      401,
    );
  }

  const user = await loadUserProfile(sessionRow.userId, "session");
  if (!user) {
    throw new DomainError("UNAUTHORIZED", "User not found for session.", "Sign in again.", 401);
  }

  assertCsrfSafe(req, "session");
  return user;
}

export async function createApiToken(
  userId: string,
  label = "default",
): Promise<{ id: string; token: string; label: string; createdAt: Date }> {
  const db = getDb();
  const token = generateOpaqueToken("tgt");
  const tokenHash = hashSecret(token);

  const [row] = await db
    .insert(apiTokens)
    .values({
      userId,
      tokenHash,
      label,
    })
    .returning({
      id: apiTokens.id,
      label: apiTokens.label,
      createdAt: apiTokens.createdAt,
    });

  if (!row) {
    throw new Error("Failed to create API token");
  }

  return {
    id: row.id,
    token,
    label: row.label,
    createdAt: row.createdAt,
  };
}

export async function listApiTokens(userId: string) {
  const db = getDb();
  return db
    .select({
      id: apiTokens.id,
      label: apiTokens.label,
      lastUsedAt: apiTokens.lastUsedAt,
      revokedAt: apiTokens.revokedAt,
      expiresAt: apiTokens.expiresAt,
      createdAt: apiTokens.createdAt,
    })
    .from(apiTokens)
    .where(eq(apiTokens.userId, userId));
}

export async function revokeApiToken(userId: string, tokenId: string): Promise<boolean> {
  const db = getDb();
  const [row] = await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
    .returning({ id: apiTokens.id });

  return Boolean(row);
}

const CITY_CENTRE_ADDRESS: Record<ValidCity, string> = {
  Bengaluru: "MG Road, Bengaluru",
  Mumbai: "Fort, Mumbai",
  Delhi: "Connaught Place, Delhi",
  Hyderabad: "Banjara Hills, Hyderabad",
  Chennai: "T. Nagar, Chennai",
  Pune: "Shivajinagar, Pune",
};

export async function createEvalUserAndToken(input: {
  diet: Diet;
  allergens: string[];
  city: string;
  budget?: number;
}): Promise<{ userId: string; token: string; city: ValidCity; allergens: string[] }> {
  const city = normalizeCity(input.city);
  if (!city) {
    throw new DomainError(
      "BAD_REQUEST",
      `Unsupported city "${input.city}". Valid cities: Bengaluru (Bangalore), Mumbai (Bombay), Delhi, Hyderabad, Chennai, Pune.`,
      "Provide a supported city.",
      400,
    );
  }

  const allergens = normalizeAllergens(input.allergens);
  const db = getDb();
  const suffix = crypto.randomBytes(6).toString("hex");
  const email = `eval-${suffix}@twiggy.local`;
  const token = generateOpaqueToken("tge");
  const tokenHash = hashSecret(token);

  const userId = await db.transaction(async (tx) => {
    const [u] = await tx
      .insert(users)
      .values({
        email,
        passwordHash: null,
        name: `Eval User ${suffix}`,
        isEval: true,
      })
      .returning({ id: users.id });

    if (!u) throw new Error("Failed to create eval user");

    await tx.insert(profiles).values({
      userId: u.id,
      address: CITY_CENTRE_ADDRESS[city],
      city,
      diet: input.diet,
      allergens,
      defaultBudget: input.budget ?? null,
    });

    await tx.insert(apiTokens).values({
      userId: u.id,
      tokenHash,
      label: "eval",
    });

    return u.id;
  });

  return { userId, token, city, allergens };
}
