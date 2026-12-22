import { isApiError } from "../error.js";
import type { HttpClient, Paged } from "../http.js";
import type { DepositMethod } from "./deposits.js";

/**
 * Payouts — `client.payouts.*`: the user pays someone from their balance, a
 * shop by its QR code or a person on an e-wallet or a bank account. Needs
 * platform 0.10.0.
 *
 *   GET  /me/payouts/options          → options
 *   POST /me/payouts/qr/quote         → quoteQr
 *   POST /me/payouts/recipient/quote  → quoteRecipient
 *   POST /me/payouts                  → create
 *   GET  /me/payouts                  → list
 *   GET  /me/payouts/{id}             → get
 *
 * Quote, show `total` with the fees and what comes off the balance, the card
 * or the linked payment method, confirm once with `create()`, then poll
 * `get()` until the status is `completed` or `failed`. All amounts are decimal
 * strings.
 */

/**
 * Whose money pays: `payment_method` is a bank account or a card the user
 * linked (`client.paymentMethods`). Skip one you have no wording for: more will
 * be added.
 */
export type PayoutSource = "balance" | "card" | "payment_method" | (string & {});

/**
 * What was paid: `qr` is a shop's QR code, `recipient` money sent to a wallet
 * or a bank account. More kinds will be added.
 */
export type PayoutKind = "qr" | "recipient" | (string & {});

/**
 * - `funding`: the money is being taken off the card, or the bank is being asked
 *   to charge the linked payment method, which may take a while;
 * - `processing`: the payment is on its way, the money is held;
 * - `completed`: the shop or the recipient has the money;
 * - `failed`: it doesn't; `failure_code` says why and `money` where the money is.
 */
export type PayoutStatus = "funding" | "processing" | "completed" | "failed";

/** Why a payment failed. Treat an unknown code as `other`. */
export type PayoutFailureCode =
  | "qr_expired"
  | "qr_already_paid"
  /** The price went up on the way: ask for a new quote. */
  | "cost_increased"
  /** The price stopped holding on the way: ask for a new quote. */
  | "quote_expired"
  /** There is no such wallet or account, or it can't take money. */
  | "recipient_not_found"
  /** The wallet or the bank didn't accept the recipient's details. */
  | "invalid_recipient"
  | "amount_out_of_range"
  | "insufficient_funds"
  /** No money came off the card. */
  | "card_refused"
  /** The linked payment method wasn't charged, or its money wasn't accepted; see `money`. */
  | "charge_refused"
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
  /**
   * With `card` and `payment_method`, the balance is spent first and only the
   * rest is taken from there. The quote says which cards and linked methods can pay.
   */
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

/** One detail to ask about the recipient. */
export interface PayoutRecipientField {
  /** Send the value under this key in `fields`. */
  key: string;
  /** In English. Use your own wording for the keys you know. */
  label: string;
  /**
   * `digits` is digits only, and leading zeros count, so don't turn it into a
   * number. `phone` comes with the country code: `+66812345678`.
   */
  type: "text" | "digits" | "phone" | "email" | (string & {});
  required: boolean;
  /** A regular expression the whole value has to match; null when there is none. */
  pattern: string | null;
  /** In characters; null without a limit. */
  min_length: number | null;
  max_length: number | null;
  /** Hide it while it is typed, and never store or log it. */
  secret: boolean;
}

/** A wallet or a bank money can be sent to. */
export interface PayoutDestination {
  /** Send it back as `destination_code`. */
  code: string;
  /** The wallet's or the bank's name. */
  name: string;
  kind: "ewallet" | "bank_account" | "other" | (string & {});
  /** ISO 3166-1 alpha-2. */
  country: string;
  /** What the recipient gets. A wallet that takes two currencies is listed twice. */
  currency: string;
  /** The provider's limits on one payment, in `limits_currency`; null when it names none. */
  min_amount: string | null;
  max_amount: string | null;
  /** It may be another currency than `currency`. */
  limits_currency: string | null;
  /** What to ask about the recipient, in this order. */
  fields: PayoutRecipientField[];
}

/** Sending money to somebody's wallet or bank account. */
export interface PayoutRecipientOptions {
  /** Whether to offer it at all. When false there are no destinations. */
  available: boolean;
  destinations: PayoutDestination[];
  /** Only `balance` for now. */
  sources: PayoutSource[];
  /** The most one payment may take, fees included, in `limits_currency`; null without a limit. */
  max_amount: string | null;
  /** The most a day (UTC), apart from payments by QR code. */
  daily_limit: string | null;
  /** The most a calendar month (UTC), apart from payments by QR code. */
  monthly_limit: string | null;
  limits_currency: string;
  /** The verification level it takes; null when none. */
  required_level: string | null;
  /** True when the user doesn't hold that level yet. */
  verification_needed: boolean;
}

export interface PayoutOptions {
  qr: PayoutQrOptions;
  recipient: PayoutRecipientOptions;
}

/** Who a payment to a wallet or a bank account goes to. Show all of it as plain text. */
export interface PayoutRecipient {
  /** `code` of the destination. */
  code: string;
  /** The wallet's or the bank's name, not the person's. */
  name: string;
  kind: PayoutDestination["kind"];
  /**
   * The person's name as the payment provider gave it: in full in a quote,
   * for the user to check, and masked in a payment. Null when the provider
   * gave none, which says nothing about the recipient.
   */
  recipient_name: string | null;
  /** What the user filled in, masked. */
  details: {
    /** `key` of the field. */
    key: string;
    /** In English. */
    label: string;
    value: string;
    secret: boolean;
  }[];
}

/**
 * The shop as its code names it. Whoever made the code wrote this: show it as
 * plain text. For a payment to a wallet or an account only `country` is set.
 */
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
  /** The linked bank account or card, for `payment_method`; send it back as `payment_method_id`. */
  payment_method_id: string | null;
  /** `sbp` is a bank account. For `payment_method`. */
  method: DepositMethod | null;
  /** Its bank, when the provider names it. */
  bank: string | null;
  /** Its last digits, four at most, when the provider gives them. */
  last_digits: string | null;
  /**
   * What the bank takes from the linked method, in `charge_currency`, with no
   * top-up fee. Show it, and send the string back as `charge_amount`. Null when
   * the balance covers the payment, and for the other sources.
   */
  charge_amount: string | null;
  charge_currency: string | null;
  /**
   * How much of the charge stays on the balance, in `total_currency`: more than
   * zero when the method can't take a sum as small as the payment needs. Say
   * so before the user confirms.
   */
  stays_on_balance: string;
  /** False when there isn't enough money this way. Always true for `payment_method`: only the bank knows. */
  enough: boolean;
}

/** What a payment gives and what it costs. Nothing is charged by a quote. */
export interface PayoutQuote {
  /** Confirm the payment with it. Null while `amount_required` is true. */
  quote_id: string | null;
  merchant: PayoutMerchant;
  /**
   * Who the money goes to, for a payment to a wallet or an account: the user
   * has to check it before confirming. Null for a QR code.
   */
  recipient: PayoutRecipient | null;
  /** The code names no amount: ask the user for one and quote the same code with it. */
  amount_required: boolean;
  /** What the shop or the recipient gets, in `currency`. */
  amount: string | null;
  /**
   * The currency of `amount`. Null when the code names no amount and the provider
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
  /** When the code can't be paid any more, or the price stops holding; null when the provider didn't say. */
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
  /** Who the money goes to, masked, for a payment to a wallet or an account. Null for a QR code. */
  recipient: PayoutRecipient | null;
  /** When the user confirmed that recipient. */
  recipient_confirmed_at: string | null;
  /** What the shop or the recipient gets, in `currency`. */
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
  /** The linked bank account or card, for `payment_method`. */
  payment_method_id: string | null;
  /** What was to be charged from it, in `charge_currency`; null when the balance covered the payment. */
  charge_amount: string | null;
  charge_currency: string | null;
  /** Set on a failed payment. */
  failure_code: PayoutFailureCode | null;
  /**
   * Set on a failed payment: where the money is.
   *
   * - `balance`: on the balance. With a `from_card` or a `charge_amount` that
   *   includes what was taken from there, so say so;
   * - `card`, `account`: nothing ever left the card or the linked method;
   * - `unknown`: the bank hasn't said whether it charged the linked method. If
   *   it did, the money will be on the balance. Never say that it is lost or
   *   that nothing was taken. A later {@link PayoutsResource.get} has the answer;
   * - `returning`: the charge wasn't accepted and goes back to its payer.
   */
  money: "balance" | "card" | "account" | "unknown" | "returning" | (string & {}) | null;
  /** When the code can't be paid any more, or the price stops holding. */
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

export interface QuoteRecipientInput {
  /** `code` of one of `recipient.destinations` in the options. */
  destination_code: string;
  /** What the user filled in, by `key` of that destination's `fields` and no other keys. */
  fields: Record<string, string>;
  /** What the recipient gets, a decimal string in the destination's `currency`. */
  amount: string;
}

export interface CreatePayoutInput {
  quote_id: string;
  /** `total` of the quote, as the user saw it. Send the string as it came. */
  total: string;
  /** `source` of one of the quote's `sources`. */
  source: PayoutSource;
  /** The card, with `source: "card"`. */
  card_id?: string;
  /** The linked bank account or card, with `source: "payment_method"`. */
  payment_method_id?: string;
  /**
   * `charge_amount` of that source, as the user saw it. Send the string as it
   * came, and leave it out when it was null. The bank never takes more.
   */
  charge_amount?: string;
  /**
   * Required for a payment to a wallet or an account, which is refused
   * without it: the user has seen the quote's `recipient` and says it is the
   * right one. Send what the user did, never a constant `true`.
   */
  recipient_confirmed?: boolean;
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

const FIELD_TYPES: Record<string, RegExp> = {
  digits: /^\d+$/,
  phone: /^\+[1-9]\d{6,14}$/,
  email: /^[^\s@]+@[^\s@.]+\.[^\s@]+$/,
};

function matchesPattern(pattern: string, value: string): boolean {
  try {
    new RegExp(pattern, "u"); // by itself first: `a)|(b` compiles only inside the group below
    return new RegExp(`^(?:${pattern})$`, "u").test(value);
  } catch {
    return true; // not a pattern this browser reads: the platform checks it
  }
}

/**
 * The keys of the details that are missing or don't fit what the destination
 * declares, in the order of its `fields`; empty when the form can be sent.
 * The platform checks again, and the provider may still refuse a detail.
 */
export function invalidRecipientFields(
  destination: Pick<PayoutDestination, "fields">,
  values: Record<string, string | undefined>,
): string[] {
  const fits = (f: PayoutRecipientField) => {
    const value = (values[f.key] ?? "").trim();
    if (!value) return !f.required;
    const length = [...value].length;
    return (
      length >= (f.min_length ?? 0) &&
      length <= (f.max_length ?? Infinity) &&
      (FIELD_TYPES[f.type]?.test(value) ?? true) &&
      (!f.pattern || matchesPattern(f.pattern, value))
    );
  };
  return destination.fields.filter((f) => !fits(f)).map((f) => f.key);
}

/**
 * The new quote of a payment that was not made because its price went up, more
 * would have to be charged from the linked payment method, or the provider now
 * gives another name for the recipient (409 `cost_increased` for the first two
 * and `recipient_changed` of {@link PayoutsResource.create}; `error.code`
 * tells which). Nothing was charged: show the quote, its `sources` and
 * `recipient` too, and once the user agrees confirm it by its own `quote_id`
 * with a new idempotency key. `undefined` for any other error.
 */
export function costIncreasedQuote(error: unknown): PayoutQuote | undefined {
  if (!isApiError(error)) return undefined;
  if (error.code !== "cost_increased" && error.code !== "recipient_changed") return undefined;
  return (error.body as { quote?: PayoutQuote }).quote;
}

export class PayoutsResource {
  constructor(private readonly http: HttpClient) {}

  /** What can be paid from the balance, where to and within which limits. Ask before showing the scanner or the form. */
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
   * Check the recipient's details and price money sent to their wallet or
   * bank account, without charging anything. The answer's `recipient` says who
   * gets it, by name when the provider gives one: show it and have the user
   * confirm it. The answer can carry a stranger's name, so quotes are limited
   * to a few dozen an hour: ask when the form is sent, not as it is typed.
   *
   * Errors: 400 `invalid_recipient` (`body.field` is the `key` to correct, or
   * null), `validation` (the amount) · 403 `verification_required` (thrown as
   * `VerificationRequiredError`) · 409 `not_available`,
   * `destination_not_available` (ask for the options again),
   * `recipient_not_found`, `recipient_refused`, `amount_out_of_range`,
   * `country_not_allowed` · 429 `too_many_quotes` · 503
   * `provider_unavailable`, `rate_unavailable`, `temporarily_unavailable`.
   */
  async quoteRecipient(input: QuoteRecipientInput): Promise<PayoutQuote> {
    return this.http.post<PayoutQuote>("/me/payouts/recipient/quote", { body: input });
  }

  /**
   * Confirm a quote and pay it. The answer can take up to half a minute and
   * often comes with the outcome; while `status` is `funding` or
   * `processing`, poll {@link get}.
   *
   * No answer (a network error or a 5xx) doesn't mean there is no payment:
   * repeat the same input with the same `idempotencyKey`. One quote makes one
   * payment and at most one charge from a linked method, and a repeat returns
   * the payment already made.
   *
   * Errors, all before anything is charged: 400 `missing_idempotency_key`,
   * `validation`, `recipient_not_confirmed`, `invalid_recipient` · 402
   * `insufficient_funds`, `payment_limit`, `daily_limit`, `monthly_limit`,
   * `risk_*` · 403 `email_not_verified`, `verification_required` · 404
   * `quote_not_found` (ask for a new quote) · 409 `cost_increased`,
   * `recipient_changed` (see {@link costIncreasedQuote} for both),
   * `total_mismatch`, `payout_in_progress`, `source_not_available`,
   * `card_not_usable`, `debt_outstanding`, `payments_on_hold`,
   * `idempotency_conflict`, and the 409s of {@link quoteQr} or {@link
   * quoteRecipient} · 503 `provider_unavailable`, `rate_unavailable`,
   * `temporarily_unavailable`.
   *
   * With `source: "payment_method"` also: 400 `deposit_limit` · 402
   * `charge_limit`, `charge_daily_limit` · 403 `funding_access_required` · 404
   * `payment_method_not_found` · 409 `payment_method_not_active`,
   * `payment_method_blocked`, `payment_method_unavailable`, `charge_paused`,
   * `charge_in_progress` · 429 `charge_repeated`. `total_mismatch` covers
   * `charge_amount` too.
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
