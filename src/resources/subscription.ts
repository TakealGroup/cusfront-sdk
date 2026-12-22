import type { HttpClient } from "../http.js";
import type { CustomerInfo } from "../types/customer.js";
import type { DepositMethod } from "./deposits.js";

/**
 * Subscription resource — `client.subscription.*`.
 *
 * The user's own paid tier or gift: the discounts it gives and, for a
 * gift, when it ends. Not to be confused with `client.subscriptions`, which
 * is about announcement channels.
 *
 * Mirrors `GET /me/subscription`, `PUT /me/subscription/promo-code`,
 * `POST /me/subscription/cancel` and `GET`, `PUT`, `DELETE
 * /me/subscription/autopay`.
 */

export interface UserSubscription {
  id: string;
  tier_id: string;
  tier_name: string;
  /** The plan's own picture, WebP or SVG, as an absolute URL. `null` when
   *  the plan has none: show your generic one. Platforms before 0.8.4 leave
   *  it out. */
  tier_icon_url?: string | null;
  /** `active`, `tryout`, `grace`, `cancelled` or `expired`. */
  status: string;
  /** `billing` (charged monthly) or `gift` (never charged). */
  kind: "billing" | "gift" | (string & {});
  /** For a gift: when it ends; `null` = no end date. */
  gift_until: string | null;
  monthly_fee: string;
  currency: string;
  /** Discount on card prices, basis points. */
  issuance_discount_bps: number;
  /** Discount on the top-up commission, basis points. */
  funding_discount_bps: number;
  started_at: string;
  current_period_end: string | null;
  /** The promo code the monthly fee is charged with, if any. */
  promo_code_id: string | null;
}

/** What cancelling did. */
export interface CancelledSubscription {
  /** The subscription, now `cancelled`. */
  subscription: UserSubscription | null;
  /** What went back to the balance for the unused days of the paid period,
   *  decimal string; `"0"` for a gift, a trial or an unpaid renewal. */
  refund: string;
  currency: string;
}

/**
 * Whether the plan's fee is charged from a linked payment method.
 *
 * - `off`: the fee is taken from the balance only.
 * - `on`: what the balance lacks is charged from `payment_method`.
 * - `consent_needed`: the plan changed or its price went up since the user
 *   agreed. Nothing is charged until they link a payment method again.
 * - `unavailable`: it is on, and nothing can be charged now; see `reason`.
 */
export type SubscriptionAutopayStatus =
  "off" | "on" | "consent_needed" | "unavailable" | (string & {});

/** Why the charges are `unavailable`, or why they are `off` after being on. */
export type SubscriptionAutopayReason =
  /** Unavailable: the payment method isn't linked any more. */
  | "payment_method_not_active"
  /** Unavailable: the bank stopped charges from it for a while. */
  | "payment_method_blocked"
  /** Unavailable: the account's payments wait for support. */
  | "payments_on_hold"
  /** Unavailable: the site has switched such charges off. */
  | "charges_off"
  /** Off: the user switched it off. */
  | "user"
  /** Off: the payment method was unlinked, or its link ended. */
  | "link_ended"
  | (string & {});

/** A way to link a payment method for the plan. */
export interface SubscriptionAutopayOption {
  /** `sbp` (a bank account) or `card`. */
  method: DepositMethod;
  /**
   * The smallest amount one charge can take, decimal string in `currency`.
   * When less is missing, this much is charged and the rest stays on the
   * balance: say so before the user agrees. `null` without such a limit.
   */
  smallest_charge: string | null;
  /** The currency of the charges; it may differ from the plan's. */
  currency: string;
}

/** The payment method the fee is charged from. */
export interface SubscriptionAutopayMethod {
  id: string;
  /** `sbp` (a bank account) or `card`. */
  method: DepositMethod;
  /** The bank, when the provider names it. */
  bank: string | null;
  /** Four at most, when the provider gives them. */
  last_digits: string | null;
  /** When the link stops working; `null` when the provider doesn't say. */
  expires_at: string | null;
  /** The link ends within two weeks: offer to link again. */
  expires_soon: boolean;
}

/** A payment method being linked for the plan. */
export interface SubscriptionAutopayLink {
  /** Becomes `payment_method.id` once the user has confirmed it. */
  payment_method_id: string;
  /** `sbp` (a bank account) or `card`. */
  method: DepositMethod;
  /** `pending`: waits for the user. `failed`: it was not linked; shown for a day. */
  status: "pending" | "failed" | (string & {});
  /**
   * An SBP link: draw it as a QR code on a computer, open it on a phone. The
   * bank shows the plan, the sum and the period.
   */
  confirmation_url: string | null;
  /** The provider's page to send the user to when there is no `confirmation_url`. */
  redirect_url: string | null;
  /** Why it failed, when the provider says: `declined`, `cancelled_by_user`, `expired` and others. */
  failure_kind: string | null;
  created_at: string;
}

/**
 * - `asked`: about to be made.
 * - `sent`: the bank hasn't answered.
 * - `paid`: the money came to the balance.
 * - `refused`: nothing was taken; see `failure_code`.
 * - `unknown`: the answer never came. Money that still arrives goes to the
 *   balance.
 */
export type SubscriptionChargeStatus =
  "asked" | "sent" | "paid" | "refused" | "unknown" | (string & {});

/** One charge for the plan from a linked payment method. */
export interface SubscriptionCharge {
  id: string;
  /** The renewal it was made for. */
  renewal_at: string;
  /** The number of the attempt at this renewal, from 1. */
  attempt: number;
  status: SubscriptionChargeStatus;
  payment_method_id: string;
  /** What the balance lacked, decimal string in `missing_currency`. */
  missing: string;
  missing_currency: string;
  /** What was asked for, the top-up fee included, decimal string in `currency`; `null` when it never got that far. */
  amount: string | null;
  currency: string | null;
  /** The top-up the charge was made as. */
  deposit_id: string | null;
  /**
   * Why it was refused: `declined`, `payment_method_blocked`,
   * `payment_method_revoked`, `charge_limit`, `payments_on_hold` and others.
   * `not_due` is no failure: the renewal was paid or changed before anything
   * was charged. Word the ones you know and show a general sentence for the
   * rest.
   */
  failure_code: string | null;
  created_at: string;
  finished_at: string | null;
}

/** How the plan's fee is paid when the balance doesn't cover it. */
export interface SubscriptionAutopay {
  status: SubscriptionAutopayStatus;
  reason: SubscriptionAutopayReason | null;
  /** The method the fee is charged from; `null` when `off`. */
  payment_method: SubscriptionAutopayMethod | null;
  /**
   * The fee the user agreed to, decimal string in `agreed_currency`. A lower
   * one is charged without asking; a higher one asks again.
   */
  agreed_fee: string | null;
  agreed_currency: string | null;
  agreed_at: string | null;
  /** What can be linked now. Empty when the feature is off or no paid plan is running. */
  options: SubscriptionAutopayOption[];
  /** The last payment method the user started to link; `null` once it is confirmed. */
  link: SubscriptionAutopayLink | null;
  /** The last charge for the plan, of any renewal. */
  last_charge: SubscriptionCharge | null;
  /**
   * When a refused charge will be tried again, or when one that waits for its
   * reminder may be made; `null` when neither is ahead.
   */
  next_try_at: string | null;
  /** The plan's fee now, decimal string. Show it and send it back with `setAutopay()`. `null` when no paid plan is running. */
  monthly_fee: string | null;
  currency: string | null;
  /** How many days one fee pays for. */
  period_days: number;
  /**
   * When the next fee is due. In the past while a renewal is unpaid. Show it
   * with the fee and send it back with `setAutopay()`. `null` when no paid plan
   * is running.
   */
  renews_at: string | null;
}

/** Input for {@link SubscriptionResource.setAutopay}: `method` or `payment_method_id`, one of them. */
export type SetSubscriptionAutopayInput = {
  /** The fee the user saw and agreed to: `monthly_fee` of `autopay()`. */
  monthly_fee: string;
  /** `currency` of `autopay()`. */
  currency: string;
  /**
   * `renews_at` of `autopay()`, as the user saw it next to the fee. When the
   * renewal is closer than the reminder would be, agreeing with this date in
   * sight takes the reminder's place. Without it the user is reminded first, and
   * the charge waits. Leave it out if the date wasn't on the screen.
   */
  renews_at?: string;
} & (
  | {
      /** Link a new payment method: a `method` from `options`. */
      method: DepositMethod;
      payment_method_id?: never;
      /** `return_url`: where the provider sends the user back from `redirect_url`. */
      metadata?: Record<string, string>;
      /** For providers that ask for the customer's details. */
      customer?: CustomerInfo;
    }
  | {
      /** Go on with one linked for this plan before: an active `recurring` one from `paymentMethods.list()`. */
      payment_method_id: string;
      method?: never;
      metadata?: never;
      customer?: never;
    }
);

export class SubscriptionResource {
  constructor(private readonly http: HttpClient) {}

  /** The user's subscription, or `null` when there is none. */
  async get(opts: { signal?: AbortSignal } = {}): Promise<UserSubscription | null> {
    return this.http.get<UserSubscription | null>("/me/subscription", { signal: opts.signal });
  }

  /**
   * Charge the monthly fee with a promo code, as long as the code allows.
   * `null` removes it. A code that can't be used on the fee fails with 400
   * `promo_code_*`; no paid subscription running → 404.
   */
  async setPromoCode(code: string | null): Promise<UserSubscription> {
    return this.http.put<UserSubscription>("/me/subscription/promo-code", { body: { code } });
  }

  /**
   * Cancel the subscription now, in one step. What was paid for the current
   * period comes back to the balance for the days not used. No subscription
   * running → 404; 503 `refund_unavailable` when the refund can't be made
   * right now (the subscription keeps running; try again).
   */
  async cancel(): Promise<CancelledSubscription> {
    return this.http.post<CancelledSubscription>("/me/subscription/cancel", {});
  }

  /**
   * Whether the part of the fee the balance lacks is charged from a linked
   * payment method, what can be linked, and how the last charge went. While
   * `link.status` is `pending`, poll this. Needs platform 0.10.0.
   */
  async autopay(opts: { signal?: AbortSignal } = {}): Promise<SubscriptionAutopay> {
    return this.http.get<SubscriptionAutopay>("/me/subscription/autopay", { signal: opts.signal });
  }

  /**
   * Charge what the balance lacks from a payment method on every renewal.
   * Call it only when the user agreed to that after seeing the fee, the period,
   * the renewal date and `smallest_charge`: it is recorded as their consent
   * (`recurring_charges`), which is separate from the one to one-click top-ups.
   *
   * With `method` the answer has `link`, where the user confirms at their bank;
   * the same link comes back when asked again within 15 minutes. The method in
   * use stays until the new one is confirmed. With `payment_method_id` nobody
   * goes to the bank. No money is taken for linking. A renewal in its grace
   * period is charged as soon as this is on, when `renews_at` was sent. Without
   * it the user is reminded first, and the charge waits.
   *
   * Errors: 400 `validation`, 402 `charge_limit` (the plan costs more than one
   * charge may take), 403 `verification_required` (thrown as
   * `VerificationRequiredError`), 404 `payment_method_not_found`, 409
   * `price_changed` (show the new fee and ask again), `link_again` (linked for
   * another plan or a lower fee: send `method`), `payment_method_not_active`,
   * `linking_not_available`, `subscription_not_charged` (no paid plan is
   * running), `payments_on_hold`, `charges_off`.
   */
  async setAutopay(input: SetSubscriptionAutopayInput): Promise<SubscriptionAutopay> {
    return this.http.put<SubscriptionAutopay>("/me/subscription/autopay", { body: input });
  }

  /**
   * Stop the charges and withdraw the consent to them. The fee is taken from
   * the balance only. The payment method stays linked; one that isn't
   * confirmed yet is called off. A charge the bank is already working on may
   * still go through, and its money goes to the balance. Repeating the call is
   * safe.
   */
  async stopAutopay(): Promise<SubscriptionAutopay> {
    return this.http.delete<SubscriptionAutopay>("/me/subscription/autopay");
  }
}
