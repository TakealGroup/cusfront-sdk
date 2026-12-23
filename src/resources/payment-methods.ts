import type { HttpClient } from "../http.js";
import type { DepositMethod } from "./deposits.js";

/**
 * Linked payment methods — `client.paymentMethods.*`: the bank accounts and
 * cards the user linked to top up from without going to the bank, and those
 * linked for the subscription. Needs platform 0.10.0.
 *
 *   GET    /me/payment-methods      → list
 *   DELETE /me/payment-methods/{id} → unlink
 *
 * A `one_click` one is linked with a top-up (`save_payment_method` of
 * `deposits.initiate`) and charged by another (`payment_method_id`), by a card
 * order (`paymentMethodId` of `cards.order`) or by a payment by QR code
 * (`payouts.create`). A `recurring` one is linked with
 * `subscription.setAutopay()`.
 */

/**
 * `one_click`: for payments the user makes themself. `recurring`: for charges
 * by a subscription; a top-up can't be charged from it, so it always has
 * `can_charge: false` and the reason `subscription_only`.
 */
export type PaymentMethodKind = "one_click" | "recurring" | (string & {});

/**
 * `pending`: not confirmed yet. `failed`: it was not linked; on the list for a
 * day. An unlinked one leaves the list.
 */
export type PaymentMethodStatus = "pending" | "active" | "failed";

/**
 * Why nothing can be charged from it now. `deposits.initiate` refuses with the
 * same codes. Treat an unknown one as `payment_method_unavailable`.
 */
export type PaymentMethodUnavailableReason =
  | "payment_method_pending"
  | "payment_method_not_active"
  /** The bank stopped charges for a while; see `available_from`. */
  | "payment_method_blocked"
  /** Too soon after linking or after a change of the password or sign-in; see `available_from`. */
  | "charge_paused"
  /** The account's payments wait for support. */
  | "payments_on_hold"
  /** Its payment provider takes no payments now. */
  | "payment_method_unavailable"
  /** One-click top-ups are switched off. */
  | "charges_off"
  /** Linked for the subscription; how it stands is in `subscription.autopay()`. */
  | "subscription_only"
  | (string & {});

/** A bank account or a card the user linked. */
export interface PaymentMethod {
  /** Send it as `payment_method_id` to `deposits.initiate` or as `paymentMethodId` to `cards.order`. A payout takes it from its quote. */
  id: string;
  kind: PaymentMethodKind;
  /** `sbp` is a bank account. Send the same `method` when topping up. */
  method: DepositMethod;
  status: PaymentMethodStatus;
  /** The bank, when the provider names it. */
  bank: string | null;
  /** The last digits of the account or card, four at most, when the provider gives them. */
  last_digits: string | null;
  /**
   * The way to pay it is priced as: `slug` in `fundingOptions.list()`. Pass it
   * as `connectorSlug` to `deposits.quote`.
   */
  funder_slug: string;
  /** Whether a top-up or a card order can be charged from it now. */
  can_charge: boolean;
  /** Why not; `null` when it can. */
  unavailable_reason: PaymentMethodUnavailableReason | null;
  /** When it can be charged again, for `payment_method_blocked` and `charge_paused`. */
  available_from: string | null;
  /** When the link stops working; `null` when the provider doesn't say. */
  expires_at: string | null;
  /** The link ends within two weeks: offer to link the method again. */
  expires_soon: boolean;
  /** The top-up it was linked with; `null` for a `recurring` one. */
  deposit_id: string | null;
  linked_at: string | null;
  created_at: string;
}

export interface PaymentMethodList {
  /**
   * Whether one-click top-ups are offered. When `false`, keep showing the
   * methods linked earlier: they can still be unlinked.
   */
  one_click: boolean;
  /**
   * The most one charge may take, decimal string in `limits_currency`; `null`
   * without a limit. The limits of the way to pay apply as well.
   */
  max_amount: string | null;
  /** The most over 24 hours, all the user's payment methods together, payments by QR code included. */
  daily_limit: string | null;
  /** It may be another currency than the user pays in. */
  limits_currency: string;
  /** Newest first. */
  payment_methods: PaymentMethod[];
}

export class PaymentMethodsResource {
  constructor(private readonly http: HttpClient) {}

  /** The user's linked payment methods, whether each can be charged now, and the limits on charges. */
  async list(opts: { signal?: AbortSignal } = {}): Promise<PaymentMethodList> {
    return this.http.get<PaymentMethodList>("/me/payment-methods", { signal: opts.signal });
  }

  /**
   * Unlink a payment method. Nothing can be charged from it from this moment;
   * a top-up already charged goes on as usual. Repeating the call is safe.
   * One linked for the subscription no longer pays for it. Unlinking the last
   * one of a kind also withdraws the consent it was linked under.
   *
   * Errors: 404 `payment_method_not_found`.
   */
  async unlink(id: string): Promise<void> {
    await this.http.delete<void>(`/me/payment-methods/${encodeURIComponent(id)}`);
  }
}
