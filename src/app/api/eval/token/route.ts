import { NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit, createEvalUserAndToken, getClientIp } from "@/server/auth";
import { handleApiError } from "@/server/http";

const EvalTokenSchema = z.object({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
  allergens: z.array(z.string()).default([]),
  city: z.string().min(1),
  budget: z.number().int().positive().optional(),
});

export async function POST(req: Request) {
  try {
    // Generous rate limit for automated evaluators
    await checkRateLimit(`eval:token:${getClientIp(req)}`, 300, 60);
    const body = EvalTokenSchema.parse(await req.json());
    const result = await createEvalUserAndToken({
      diet: body.diet,
      allergens: body.allergens,
      city: body.city,
      budget: body.budget,
    });
    return NextResponse.json({ token: result.token }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
