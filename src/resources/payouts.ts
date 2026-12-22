import { isApiError } from "../error.js";
import type { HttpClient, Paged } from "../http.js";

/**
 * Payouts — `client.payouts.*`: the user pays someone from their balance, a
 * shop by its QR code for now. Needs platform 0.10.0.
 *
 *   GET  /me/payouts/options   → options
 *   POST /me/payouts/qr/quote  → quoteQr
 *   POST /me/payouts           → create
 *   GET  /me/payouts           → list
 *   GET  /me/payouts/{id}      → get
 *
 * Quote, show `total` with the fees and what comes off the balance and the
 * card, confirm once with `create()`, then poll `get()` until the status is
 * `completed` or `failed`. All amounts are decimal strings.
 */

/** Whose money pays. Skip one you have no wording for: more will be added. */
export type PayoutSource = "balance" | "card" | (string & {});

/** What was paid; `qr` is a shop's QR code. More kinds will be added. */
export type PayoutKind = "qr" | (string & {});

/**
 * - `funding`: the money is being taken off the card;
 * - `processing`: the payment is on its way, the money is held;
 * - `completed`: the shop has the money;
 * - `failed`: it doesn't; `failure_code` says why and `money` where the money is.
 */
export type PayoutStatus = "funding" | "processing" | "completed" | "failed";

/** Why a payment failed. Treat an unknown code as `other`. */
export type PayoutFailureCode =
  | "qr_expired"
  | "qr_already_paid"
  /** The price went up on the way: ask for a new quote. */
  | "cost_increased"
  | "amount_out_of_range"
  | "insufficient_funds"
  /** No money came off the card. */
  | "card_refused"
  | "declined"
  /** Nothing the user can fix; they may try later. */
  | "unavailable"
  | "other"
  | (string & {});

/** A country QR codes can be paid in. */
export interface PayoutCountry {
  /** ISO 3166-1 alpha-2. */
  country: string;
  /** The provider's limits on one payment, in `limits_currency`; null when it names none. */
  min_amount: string | null;
  max_amount: string | null;
  /** It may be another currency than the shops'. */
  limits_currency: string | null;
}

/** Paying shops' QR codes. */
export interface PayoutQrOptions {
  /** Whether to offer it at all. When false the other fields are empty. */
  available: boolean;
  /**
   * Where codes can be paid. Empty with `available` true: the provider
   * publishes no list, and only reading a code tells.
   */
  countries: PayoutCountry[];
  /** With `card`, the balance is spent first and only the rest is taken off the card. */
  sources: PayoutSource[];
  /** The most one payment may take, fees included, in `limits_currency`; null without a limit. */
  max_amount: string | null;
  /** The most a day (UTC). */
  daily_limit: string | null;
  /** The most a calendar month (UTC). */
  monthly_limit: string | null;
  limits_currency: string;
  /** The verification level it takes; null when none. */
  required_level: string | null;
  /** True when the user doesn't hold that level yet. */
  verification_needed: boolean;
}

export interface PayoutOptions {
  qr: PayoutQrOptions;
}

/** The shop as its code names it. Whoever made the code wrote this: show it as plain text. */
export interface PayoutMerchant {
  name: string | null;
  city: string | null;
  /** ISO 3166-1 alpha-2. */
  country: string | null;
}

/** One way to pay a quote. */
export interface PayoutQuoteSource {
  /** Send it back as `source`. */
  source: PayoutSource;
  /** The card, for `card`; send it back as `card_id`. */
  card_id: string | null;
  /** The name the holder gave the card. */
  card_name: string | null;
  card_last4: string | null;
  /** What comes off the balance, in `total_currency`. */
  from_balance: string;
  /**
   * What is taken off the card onto the balance first. If the payment then
   * fails, this money stays on the balance.
   */
  from_card: string;
  /** False when there isn't enough money this way. */
  enough: boolean;
}

/** What a code says and what paying it costs. Nothing is charged by a quote. */
export interface PayoutQuote {
  /** Confirm the payment with it. Null while `amount_required` is true. */
  quote_id: string | null;
  merchant: PayoutMerchant;
  /** The code names no amount: ask the user for one and quote the same code with it. */
  amount_required: boolean;
  /** What the shop gets, in `currency`. */
  amount: string | null;
  /**
   * The shop's currency. Null when the code names no amount and the provider
   * didn't say; go by `merchant.country` then.
   */
  currency: string | null;
  /** The provider's limits on `amount`, when it names them. */
  min_amount: string | null;
  max_amount: string | null;
  /** What the user pays, all fees included. Final once confirmed. */
  total: string | null;
  /** The wallet's currency. */
  total_currency: string;
  /** The fees inside `total`: `provider_fee` and `service_fee` together. */
  fee: string | null;
  /** The payment provider's fee; null when it doesn't name it. */
  provider_fee: string | null;
  /** This service's fee. */
  service_fee: string | null;
  /** When the code can't be paid any more; null when the provider didn't say. */
  expires_at: string | null;
  /** The ways to pay it. */
  sources: PayoutQuoteSource[];
}

/** A payment from the balance. */
export interface Payout {
  id: string;
  kind: PayoutKind;
  status: PayoutStatus;
  merchant: PayoutMerchant;
  /** What the shop gets, in `currency`. */
  amount: string;
  currency: string;
  /** What the user pays, fees included. Held meanwhile and given back in full when the payment fails. */
  total: string;
  /** The wallet's currency. */
  total_currency: string;
  /** The fees inside `total`. */
  fee: string;
  source: PayoutSource;
  card_id: string | null;
  /** What was to come off the card for this payment; null when the balance covered it. */
  from_card: string | null;
  /** Set on a failed payment. */
  failure_code: PayoutFailureCode | null;
  /**
   * Set on a failed payment: where the money is. `balance` with a
   * `from_card` means the card's money is on the balance now, so say so;
   * `card` means nothing ever left the card.
   */
  money: "balance" | "card" | (string & {}) | null;
  /** When the code can't be paid any more. */
  expires_at: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface QuoteQrInput {
  /** The text of the scanned QR code, unchanged. */
  payload: string;
  /** Only for a code with `amount_required`: what the user typed, in the shop's currency. */
  amount?: string;
  /** The shop's currency, `currency` of the first quote. Required with `amount`. */
  currency?: string;
}

export interface CreatePayoutInput {
  quote_id: string;
  /** `total` of the quote, as the user saw it. Send the string as it came. */
  total: string;
  /** `source` of one of the quote's `sources`. */
  source: PayoutSource;
  /** The card, with `source: "card"`. */
  card_id?: string;
  /** One per confirmation. Keep it with the rest of the input and repeat both after a lost connection. */
  idempotencyKey: string;
}

export interface ListPayoutsParams {
  /** `next_cursor` of the previous page. */
  cursor?: string;
  /** 1 to 200, default 50. */
  limit?: number;
  signal?: AbortSignal;
}

export type PayoutPage = Paged<Payout>;

/**
 * The new quote of a payment that was not made because its price went up
 * (409 `cost_increased` of {@link PayoutsResource.create}). Nothing was
 * charged: show its `total`, and once the user agrees confirm it by its own
 * `quote_id` with a new idempotency key. `undefined` for any other error.
 */
export function costIncreasedQuote(error: unknown): PayoutQuote | undefined {
  if (!isApiError(error) || error.code !== "cost_increased") return undefined;
  return (error.body as { quote?: PayoutQuote }).quote;
}

export class PayoutsResource {
  constructor(private readonly http: HttpClient) {}

  /** What can be paid from the balance, in which countries and within which limits. Ask before showing the scanner. */
  async options(opts: { signal?: AbortSignal } = {}): Promise<PayoutOptions> {
    return this.http.get<PayoutOptions>("/me/payouts/options", { signal: opts.signal });
  }

  /**
   * Read a shop's QR code and price it, without charging anything. With
   * `amount_required` in the answer, ask the user for the amount and call it
   * again with the same `payload`, `amount` and `currency`.
   *
   * Errors: 400 `validation` · 403 `verification_required` (thrown as
   * `VerificationRequiredError`) · 409 `not_available`, `qr_unreadable`,
   * `qr_unsupported`, `qr_expired`, `qr_already_paid`, `amount_out_of_range`,
   * `qr_refused`, `country_not_allowed` · 429 `too_many_quotes` · 503
   * `provider_unavailable`, `rate_unavailable`.
   */
  async quoteQr(input: QuoteQrInput): Promise<PayoutQuote> {
    return this.http.post<PayoutQuote>("/me/payouts/qr/quote", { body: input });
  }

  /**
   * Confirm a quote and pay it. The answer can take up to half a minute and
   * often comes with the outcome; while `status` is `funding` or
   * `processing`, poll {@link get}.
   *
   * No answer (a network error or a 5xx) doesn't mean there is no payment:
   * repeat the same input with the same `idempotencyKey`. One quote makes one
   * payment, and a repeat returns the one already made.
   *
   * Errors, all before anything is charged: 400 `missing_idempotency_key`,
   * `validation` · 402 `insufficient_funds`, `payment_limit`, `daily_limit`,
   * `monthly_limit`, `risk_*` · 403 `email_not_verified`,
   * `verification_required` · 404 `quote_not_found` (scan again) · 409
   * `cost_increased` (see {@link costIncreasedQuote}), `total_mismatch`,
   * `payout_in_progress`, `source_not_available`, `card_not_usable`,
   * `debt_outstanding`, `payments_on_hold`, `idempotency_conflict`, and the
   * 409s of {@link quoteQr} · 503 `provider_unavailable`, `rate_unavailable`,
   * `temporarily_unavailable`.
   */
  async create(input: CreatePayoutInput): Promise<Payout> {
    const { idempotencyKey, ...body } = input;
    return this.http.post<Payout>("/me/payouts", { body, idempotencyKey });
  }

  /** The user's payments, newest first, a page at a time. */
  async list(params: ListPayoutsParams = {}): Promise<PayoutPage> {
    const q = new URLSearchParams();
    if (params.cursor) q.set("cursor", params.cursor);
    if (params.limit !== undefined) q.set("limit", String(params.limit));
    const qs = q.toString();
    return this.http.getPage<Payout>(`/me/payouts${qs ? `?${qs}` : ""}`, {
      signal: params.signal,
    });
  }

  /** One payment; poll it until `status` is `completed` or `failed`. 404 when it isn't the user's. */
  async get(id: string, opts: { signal?: AbortSignal } = {}): Promise<Payout> {
    return this.http.get<Payout>(`/me/payouts/${encodeURIComponent(id)}`, { signal: opts.signal });
  }
}
