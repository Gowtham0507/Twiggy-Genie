import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/server/auth";
import { handleApiError } from "@/server/http";

const VpaSchema = z.object({
  vpa: z.string().min(3).max(256),
});

const VPA_REGEX = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z]{2,64}$/;

/**
 * Simulated Razorpay Validate VPA API (`POST /v1/payments/validate/vpa` shape).
 * Reference: https://razorpay.com/docs/payments/payments/apis
 */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const { vpa } = VpaSchema.parse(await req.json());
    const cleaned = vpa.trim().toLowerCase();
    const valid = VPA_REGEX.test(cleaned);

    return NextResponse.json({
      vpa: cleaned,
      success: valid,
      customer_name: valid ? user.name : null,
      simulated: true,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
