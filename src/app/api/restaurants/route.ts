import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/server/auth";
import { searchRestaurants } from "@/server/domain/service";
import { handleApiError } from "@/server/http";

const numParam = z
  .string()
  .optional()
  .transform((v) => (v !== undefined && v !== "" ? Number(v) : undefined))
  .refine((v) => v === undefined || Number.isFinite(v), "Must be a valid number");

const QuerySchema = z.object({
  query: z.string().optional(),
  cuisine: z.string().optional(),
  veg: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  max_price: numParam,
  min_rating: numParam,
  max_eta: numParam,
  min_spice: numParam,
  max_spice: numParam,
  exclude_allergens: z
    .string()
    .optional()
    .transform((v) =>
      v
        ? v
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined,
    ),
  limit: numParam,
  page: numParam,
});

export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    const sp = new URL(req.url).searchParams;
    const params = QuerySchema.parse({
      query: sp.get("query") ?? undefined,
      cuisine: sp.get("cuisine") ?? undefined,
      veg: sp.get("veg") ?? sp.get("veg_only") ?? undefined,
      max_price: sp.get("max_price") ?? undefined,
      min_rating: sp.get("min_rating") ?? undefined,
      max_eta: sp.get("max_eta") ?? sp.get("max_eta_minutes") ?? undefined,
      min_spice: sp.get("min_spice") ?? undefined,
      max_spice: sp.get("max_spice") ?? undefined,
      exclude_allergens: sp.get("exclude_allergens") ?? undefined,
      limit: sp.get("limit") ?? undefined,
      page: sp.get("page") ?? undefined,
    });

    const result = await searchRestaurants(user, {
      query: params.query,
      cuisine: params.cuisine,
      veg_only: params.veg,
      max_price: params.max_price,
      min_rating: params.min_rating,
      max_eta_minutes: params.max_eta,
      min_spice: params.min_spice,
      max_spice: params.max_spice,
      exclude_allergens: params.exclude_allergens,
      limit: params.limit,
      page: params.page,
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
