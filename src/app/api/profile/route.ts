import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { loadUserProfile, requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { profiles } from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";
import { normalizeAllergens, normalizeCity } from "@/server/domain/rules";
import { handleApiError } from "@/server/http";

const UpdateProfileSchema = z.object({
  address: z.string().min(1).max(300).optional(),
  city: z.string().min(1).optional(),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  allergens: z.array(z.string()).optional(),
  default_budget: z.number().int().positive().nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
});

export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    return NextResponse.json({
      id: user.id,
      email: user.email,
      name: user.name,
      address: user.address,
      city: user.city,
      diet: user.diet,
      allergens: user.allergens,
      default_budget: user.defaultBudget,
      lat: user.lat,
      lng: user.lng,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const user = await requireUser(req);
    const body = UpdateProfileSchema.parse(await req.json());

    const updates: Partial<typeof profiles.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (body.address !== undefined) updates.address = body.address.trim();
    if (body.city !== undefined) {
      const normalized = normalizeCity(body.city);
      if (!normalized) {
        throw new DomainError(
          "BAD_REQUEST",
          `Unsupported city "${body.city}".`,
          "Use Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, or Pune.",
          400,
        );
      }
      updates.city = normalized;
    }
    if (body.diet !== undefined) updates.diet = body.diet;
    if (body.allergens !== undefined) updates.allergens = normalizeAllergens(body.allergens);
    if (body.default_budget !== undefined) updates.defaultBudget = body.default_budget;
    if (body.lat !== undefined) updates.lat = body.lat;
    if (body.lng !== undefined) updates.lng = body.lng;

    const db = getDb();
    await db.update(profiles).set(updates).where(eq(profiles.userId, user.id));

    const updated = await loadUserProfile(user.id, user.authMethod);
    return NextResponse.json({
      id: updated?.id ?? user.id,
      email: updated?.email ?? user.email,
      name: updated?.name ?? user.name,
      address: updated?.address ?? user.address,
      city: updated?.city ?? user.city,
      diet: updated?.diet ?? user.diet,
      allergens: updated?.allergens ?? user.allergens,
      default_budget: updated?.defaultBudget ?? user.defaultBudget,
      lat: updated?.lat ?? user.lat,
      lng: updated?.lng ?? user.lng,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
