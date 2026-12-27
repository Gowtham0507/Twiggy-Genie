export type DomainErrorCode =
  | "DIET_CONFLICT"
  | "ALLERGEN_CONFLICT"
  | "RESTAURANT_CLOSED"
  | "OUT_OF_CITY"
  | "DIFFERENT_RESTAURANT"
  | "OVER_REQUEST_CAP"
  | "OVER_BUDGET"
  | "EMPTY_CART"
  | "CONFIRMATION_INVALID"
  | "CONFIRMATION_EXPIRED"
  | "CART_CHANGED"
  | "HIGH_VALUE_CONFIRMATION_REQUIRED"
  | "NOT_CANCELLABLE"
  | "NOT_FOUND"
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "CONFLICT"
  | "RATE_LIMITED";

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly nextStep: string;
  readonly status: number;
  readonly extra?: Record<string, unknown>;

  constructor(
    code: DomainErrorCode,
    message: string,
    nextStep: string,
    status = 400,
    extra?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.nextStep = nextStep;
    this.status = status;
    this.extra = extra;
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      next_step: this.nextStep,
      ...(this.extra ?? {}),
    };
  }
}

export function isDomainError(err: unknown): err is DomainError {
  return err instanceof DomainError;
}
