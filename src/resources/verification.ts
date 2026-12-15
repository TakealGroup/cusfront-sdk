import type { HttpClient } from "../http.js";

/**
 * Identity verification resource — `client.verification.*`.
 *
 * ```ts
 * const v = await client.verification.get();
 * const next = v.level_details.find((d) => d.level === v.next_level);
 * // show next?.opens and next?.needs, then:
 * const { url } = await client.verification.start(v.next_level ?? undefined);
 * window.location.assign(url!);
 * ```
 *
 * Some features need a verification level: a card product, plastic, a way
 * to top up. Lists say so (`required_level`, `verification_needed` on card
 * products and on each method of `fundingOptions.list()`), and a feature
 * used without its level throws `VerificationRequiredError`.
 *
 * After the check the provider sends the person back to the cabinet's
 * address and adds `verificationSessionId` and `status` to it. Don't trust
 * that `status`: anyone can type it. Call `get()` again and go by what it
 * says. The result may take a few seconds to arrive.
 *
 * Mirrors `GET /me/verification` and `POST /me/verification/sessions`.
 */

/** Where a check stands. */
export type VerificationState =
  | "not_started"
  | "in_progress"
  | "approved"
  | "declined"
  | "in_review"
  | "resubmitted"
  | "abandoned"
  | "expired"
  | "document_expired"
  // States added later still type-check.
  | (string & {});

/** One check. */
export interface VerificationAttempt {
  id: string;
  /** The level the check is for. */
  level: string;
  state: VerificationState;
  /** `provider` for a check at the provider, `operator` when the site's team checked the documents. */
  method: "provider" | "operator" | (string & {});
  /** The provider's page to go on with the check, while it can still be finished. */
  url: string | null;
  created_at: string;
  updated_at: string;
  /** When the check was decided, if it was. */
  decided_at: string | null;
}

/** What one level opens and what a check for it needs, in the site's words. */
export interface VerificationLevelDetails {
  level: string;
  /** What holding the level opens; `null` when the site wrote nothing. */
  opens: string | null;
  /** What the person needs for the check: documents, a selfie. */
  needs: string | null;
}

/** The user's level and their latest check. */
export interface Verification {
  /** Whether a check can be started here. When false, the level can still be given by the site's team. */
  available: boolean;
  /** The level held now; `null` for none. */
  level: string | null;
  /** Every level, lowest first. Holding one counts as holding those before it. */
  levels: string[];
  /** The level a new check would be for; `null` when the highest is held. */
  next_level: string | null;
  /** The latest check; `null` if there was none. */
  latest: VerificationAttempt | null;
  /** Every level, lowest first, with what it opens and needs. */
  level_details: VerificationLevelDetails[];
}

export class VerificationResource {
  constructor(private readonly http: HttpClient) {}

  /** The level held, the latest check and what each level opens. */
  async get(): Promise<Verification> {
    return this.http.get<Verification>("/me/verification");
  }

  /**
   * Start a check of `level` (the next level when left out) and get the
   * provider's page in `url`. A check already open for the same level
   * comes back instead of a new one. Throws `ApiError` with
   * `verification_unavailable`, `unknown_level`, `already_verified` or
   * `verification_provider_error`.
   */
  async start(level?: string): Promise<VerificationAttempt> {
    return this.http.post<VerificationAttempt>("/me/verification/sessions", {
      body: level === undefined ? {} : { level },
    });
  }
}
