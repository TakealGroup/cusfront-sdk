/**
 * Errors surfaced by the SDK. All HTTP failures map onto `ApiError`;
 * network-level / abort / serialisation failures get the generic
 * `NetworkError`. Consumers catch on the discriminator field
 * (`isApiError` / `isNetworkError`) rather than `instanceof` — works
 * across bundler boundaries where multiple copies of the class can
 * coexist.
 */
export class ApiError extends Error {
  readonly isApiError = true as const;

  constructor(
    /** HTTP status code returned by the Takeal API. */
    public readonly status: number,
    /** Stable machine-readable code (e.g. `"insufficient_funds"`,
     *  `"permission_required"`, `"validation"`). Same enum the
     *  TypeScript types pin via openapi-typescript. */
    public readonly code: string,
    /** Human-readable message. English; the consumer maps to its
     *  own i18n layer before showing to end-users. */
    message: string,
    /** Full parsed response body when available. With `code = "validation"`
     *  it has `field`, the name of the wrong field as it was sent (`amount`,
     *  `items[0].name`), when a single one is to blame; absent otherwise and
     *  on platforms before 0.10.1. */
    public readonly body?: unknown,
    /** Seconds the server asked to wait before trying again (its
     *  `Retry-After` header, or `retry_after` in the body when the header
     *  can't be read), when it sent one. The SDK never retries by itself. */
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * 403 `verification_required`: the feature needs an identity verification
 * level the user does not hold. Lead them to `client.verification` for
 * `requiredLevel` instead of showing a plain refusal. Nothing was charged.
 */
export class VerificationRequiredError extends ApiError {
  readonly isVerificationRequired = true as const;

  constructor(
    /** The level the feature needs. */
    public readonly requiredLevel: string,
    message: string,
    body?: unknown,
  ) {
    super(403, "verification_required", message, body);
    this.name = "VerificationRequiredError";
  }
}

export class NetworkError extends Error {
  readonly isNetworkError = true as const;

  constructor(
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = "NetworkError";
  }
}

/** Type guard — preferred over `instanceof` (bundler-safe). */
export function isApiError(e: unknown): e is ApiError {
  return typeof e === "object" && e !== null && (e as { isApiError?: boolean }).isApiError === true;
}

/** Type guard for {@link VerificationRequiredError} (bundler-safe). */
export function isVerificationRequired(e: unknown): e is VerificationRequiredError {
  return (
    typeof e === "object" &&
    e !== null &&
    (e as { isVerificationRequired?: boolean }).isVerificationRequired === true
  );
}

/**
 * 403 `address_blocked`: access from the user's network is closed for a while
 * because of suspicious activity from it. Any request can get it, sign-in and
 * sign-up most often; someone already signed in rarely does. `retryAfterSeconds`
 * says when it opens again; without it the block has no set end. Nothing was
 * done. Tell the user to try again later, in that many minutes or hours when
 * known.
 */
export function isAddressBlocked(e: unknown): e is ApiError & { code: "address_blocked" } {
  return isApiError(e) && e.status === 403 && e.code === "address_blocked";
}

export function isNetworkError(e: unknown): e is NetworkError {
  return (
    typeof e === "object" &&
    e !== null &&
    (e as { isNetworkError?: boolean }).isNetworkError === true
  );
}
