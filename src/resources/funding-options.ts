import type { HttpClient } from "../http.js";
import type { DepositMethod, FeeKind } from "./deposits.js";

/**
 * Funding options resource — `client.fundingOptions.*`.
 *
 * The ways the user can top up on this deployment: a funding connector, or a
 * funding route with several connectors behind it, where its top-ups may land
 * and which payment methods it takes. Build the
 * top-up screen from this list instead of fixed connector names: a
 * deployment may top up the wallet only, cards only (no wallet at all), or
 * let the user choose.
 *
 * Mirrors `GET /me/funding-options`.
 */

/**
 * Where a funding connector's top-ups may land: `wallet` (the wallet
 * only), `spool` (straight onto cards only) or `mixed` (either).
 */
export type FunderMode = "wallet" | "spool" | "mixed";

/** Where one top-up goes: the wallet, or one of the user's cards. */
export type DepositTarget = "wallet" | "card";

/**
 * What one way of paying through a funding connector costs and allows.
 * Draw the top-up form from it: the currency to ask for, the fee to show
 * (or not, for a markup), the floor, the cap and the day's limit.
 */
export interface MethodTerms {
  method: DepositMethod;
  /** ISO 4217 code the user pays in this way; `null` when any the quote accepts. */
  source_currency: string | null;
  fee_kind: FeeKind;
  /** The fee in basis points (2000 = 20 %). */
  fee_bps: number;
  /** How long a quote through this method stays executable, and the deposit waits for its payment. */
  quote_ttl_seconds: number;
  /** Smallest single top-up in the source currency; `null` for no floor. */
  min_amount: string | null;
  /** Largest single top-up in the source currency; `null` for no cap. */
  max_amount: string | null;
  /** What one user may top up this way over 24 hours; `null` for no limit. */
  daily_limit_per_user: string | null;
  /**
   * The identity verification level this way of paying needs; `null` when
   * it needs none. A top-up without it throws `VerificationRequiredError`.
   */
  required_level: string | null;
  /** `required_level` is set and the user doesn't hold it yet. */
  verification_needed: boolean;
  /**
   * Whether the account or card can be remembered with a top-up this way:
   * offer the choice and send `save_payment_method` with `deposits.initiate`.
   * Platforms before 0.10.0 leave it out.
   */
  can_save?: boolean;
}

/** One way to top up. */
export interface FundingOption {
  /**
   * Pass it as `funder_slug` to `deposits.initiate`. For a funding route it is
   * the route's code; a deposit's option is the one whose `slug` equals
   * `deposit.route_code ?? deposit.connector_slug`.
   */
  slug: string;
  /**
   * The name to show for a funding route, which has one entry in `methods`.
   * `null` for a connector of its own: name it by its methods. Platforms
   * before 0.10.0 leave it out.
   */
  name?: string | null;
  mode: FunderMode;
  /** Where a top-up through it may land. */
  targets: DepositTarget[];
  /** Payment methods it takes. */
  methods: DepositMethod[];
  /**
   * Whether a new card can be issued with a top-up through it
   * (`issue_card` on `deposits.initiate`).
   */
  issue_card: boolean;
  /** The terms of each method in `methods`. */
  method_terms: MethodTerms[];
}

export class FundingOptionsResource {
  constructor(private readonly http: HttpClient) {}

  /** The ways to top up, preferred first. Empty when none is configured. */
  async list(): Promise<FundingOption[]> {
    return this.http.get<FundingOption[]>("/me/funding-options");
  }
}
