import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { isDomainError } from "./domain/errors";

export function handleApiError(err: unknown): NextResponse {
  if (isDomainError(err)) {
    return NextResponse.json(err.toJSON(), { status: err.status });
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        code: "BAD_REQUEST",
        message: "Validation failed",
        next_step: "Fix the request fields and retry.",
        issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
      { status: 400 },
    );
  }
  console.error("Unhandled API error:", err);
  return NextResponse.json(
    {
      code: "INTERNAL_ERROR",
      message: "Unexpected server error.",
      next_step: "Please try again.",
    },
    { status: 500 },
  );
}
