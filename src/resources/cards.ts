import type { Claim } from "./claims.js";
import type { CodeDiscount, CodeEffect, CodeRejection } from "./codes.js";
import type { ConsentChannel, ConsentKind } from "./consents.js";
import type { HttpClient } from "../http.js";
import type { CustomerInfo } from "../types/customer.js";
import type { Deposit, DepositMethod } from "./deposits.js";
import { analyticsIds, type AnalyticsIds } from "./attribution.js";
import { isApiError } from "../error.js";

/**
 * Cards resource — `client.cards.*`.
 *
 * The end-user "money OUT" surface: a user issues themselves a card backed by
 * their wallet balance via an issuer connector. Mirrors the Takeal API's
 * `/me/cards` routes:
 *
 *   GET    /card-products            → catalog (public, before sign-in)
 *   GET    /me/card-products         → listProducts (the catalog, personal price)
 *   GET    /me/card-products/{id}    → getProduct
 *   GET    /me/cards/{id}/topup      → topUpTerms
 *   POST   /me/cards/{id}/topup      → topUp
 *   POST   /me/cards                 → create
 *   GET    /me/cards                 → list (most recent first)
 *   GET    /me/cards/{id}            → get
 *   PATCH  /me/cards/{id}            → update (name, design)
 *   GET    /me/cards/{id}/balance    → balance (prepaid remaining)
 *   POST   /me/cards/{id}/freeze     → freeze
 *   POST   /me/cards/{id}/unfreeze   → unfreeze
 *   POST   /me/cards/{id}/report-lost → reportLost (lost or stolen: frozen at once)
 *   POST   /me/cards/{id}/transfer   → transfer (to another of their cards)
 *   POST   /me/cards/{id}/terminate  → terminate (one-way)
 *   POST   /me/cards/{id}/reveal     → reveal (the numbers, or a provider page)
 *   POST   /me/cards/{id}/pin        → setPin (physical cards)
 *   POST   /me/cards/{id}/wallet-link → walletLink (add to Apple Pay / Google Pay)
 *
 * The lifecycle actions are ownership-gated server-side: a caller can only
 * freeze / unfreeze / terminate a card that belongs to them (else 404).
 *
 * Today only PREPAID is wired end-to-end; CREDIT and GIFT return 400 from
 * the Takeal API until their issuer flows land.
 */

/**
 * A phone wallet a card can be added to. The list may grow: treat a value
 * you don't know as "no button".
 */
export type MobileWallet = "apple_pay" | "google_pay";

/** Card product. Only `prepaid` is fully implemented today. */
export type CardType = "credit" | "prepaid" | "gift";

/**
 * Card lifecycle state.
 *
 * - `pending_payment`: an order waiting for its payment, not a card yet.
 *   It has no digits and no expiry, and nothing can be done with it:
 *   revealing, freezing, closing or renaming it answers 409 `card_pending`.
 *   Show it as "waiting for payment", without a way into the card's page.
 * - `pending`: the issuer accepted the order and has not issued the card
 *   yet. The price is charged. Show the card as "being issued" with no
 *   numbers; it becomes `active` on its own, or `failed` with the price
 *   back on the wallet. Some issuers take minutes, some a day.
 * - `active`, `frozen`: the usual states. Read `status_source` before
 *   offering to unfreeze.
 * - `terminating`: the holder (or the issuer) closed the card and the
 *   issuer has not finished: the balance comes back to the wallet when it
 *   does. Show it as closing; no actions apply.
 * - `terminated`, `redeemed`, `failed`: final.
 */
export type CardStatus =
  | "pending_payment"
  | "pending"
  | "active"
  | "frozen"
  | "terminating"
  | "terminated"
  | "redeemed"
  | "failed";

/**
 * Who made the card's last status change. `provider` on a `frozen` card
 * means the issuer froze it (a risk check, a lost-card report): the holder
 * cannot unfreeze it, so do not offer the button; say the freeze is lifted
 * through the issuer's support. `organization` on a `frozen` card means the
 * organization that issued the card froze it: the holder cannot unfreeze it
 * either, only the organization can. A `holder` freeze is undone with
 * `unfreeze()` as usual.
 */
export type CardStatusSource = "holder" | "operator" | "provider" | "organization";

/** `virtual` cards show their numbers in the app; `physical` cards are plastic and have a PIN. */
export type CardForm = "virtual" | "physical";

/**
 * Why `terminate()` is refused right now: `first_purchase_required` (the
 * card closes after its first purchase) or `card_locked` (only support can
 * change it).
 */
export type CloseBlockedReason = "first_purchase_required" | "card_locked";

/**
 * A card design: the artwork a card is shown with. `image_url` is the front,
 * `image_url_back` the back; both are either absolute URLs or paths relative
 * to the API origin (the deployment's default design is
 * `/card-designs/default.svg`, its back `/card-designs/default.svg?side=back`)
 * — pass them through `client.assetUrl()` before rendering. `image_url_back`
 * is `null` or absent for a one-sided design: show the front on both sides.
 * The picture is in the proportions of a plastic card (1586×1000) and draws
 * no chip or card data; the client renders the number, name and expiry on
 * top. `id` is `null` for the deployment default, which is rendered from the
 * branding settings.
 */
export interface CardDesignRef {
  id: string | null;
  name?: string;
  image_url: string;
  image_url_back?: string | null;
}

/**
 * What issuing a card costs the caller. `amount` is the price after the
 * user's subscription discount; `base_amount` is the list price and
 * `discount_bps` the discount in basis points (1000 = 10 %). `label` is the
 * operator's wording for the fee line ("Card issuance").
 */
export interface CardProductPrice {
  /** What the user pays, decimal string, after their subscription discount. */
  amount: string;
  /**
   * ISO 4217 code: the currency the operator priced the card in, the same
   * before and after sign-in. A card order paid in this currency costs
   * exactly `amount`. It is not necessarily the currency the card is held
   * in (`CardProduct.currency`).
   */
  currency: string;
  /** Wording for the fee line, e.g. "Card issuance". */
  label: string;
  /** The list price before the discount, decimal string, in the same currency. */
  base_amount: string;
  /** Discount applied, in basis points (1000 = 10%). */
  discount_bps: number;
  /**
   * What issuing costs when paid from the wallet, converted the way that
   * purchase charges it. Only for a signed-in user whose wallet holds another
   * currency than the price; absent otherwise, and when there is no rate.
   */
  from_wallet?: { amount: string; currency: string } | null;
}

/**
 * A card the user can order, as listed by `GET /me/card-products`. The id is
 * opaque — it names a product, never a provider. The list comes in the
 * order the operator arranged the storefront; `is_default` marks the
 * product issued when none is chosen, wherever it sits. `designs` is the
 * set the user may pick from (may be empty when only the default applies);
 * `design` is what the card gets when no choice is made. `price` is `null`
 * for a free card. `features` is an operator-defined object (scheme, wallet
 * support, load limits, …) with no fixed keys.
 */
export interface CardProduct {
  id: string;
  name: string;
  /** One line under the name on the tile, or `null`. */
  tagline: string | null;
  description: string | null;
  /** Selling points to list on the product card, in order. May be empty. */
  benefits: string[];
  /**
   * Picture for the product tile, absolute URL, or `null`: show the card
   * design (`design.image_url`) then.
   */
  tile_image_url: string | null;
  card_type: CardType;
  currency: string | null;
  features: Record<string, unknown>;
  design: CardDesignRef;
  designs: CardDesignRef[];
  price: CardProductPrice | null;
  /**
   * The balance a new card comes with, already included in `price`; `null`
   * when the card starts empty and is funded with `topUp()` afterwards.
   */
  starting_balance: CardBalance | null;
  /** True for the product the deployment issues when none is chosen. */
  is_default: boolean;
  /**
   * Issuing this card sends the user's real personal details to the card
   * issuer. Show the consent screen before the order and send
   * `holder_data_transfer` in its `consents` (or give it once with
   * `client.consents.allowHolderData()`); without it the order fails with
   * 409 `holder_data_consent_required`. `false`: the issuer gets no real
   * details and no extra consent is asked.
   */
  holder_data_required: boolean;
  /**
   * The identity verification level this card needs; `null` when it needs
   * none. Ordering it without the level throws `VerificationRequiredError`.
   */
  required_level: string | null;
  /**
   * `required_level` is set and the user doesn't hold it yet (always true
   * on the public catalog): lead to `client.verification.start()` before
   * the order.
   */
  verification_needed: boolean;
  /**
   * Phone wallets a card of this product can be added to. It comes from the
   * card provider, unlike `features`. Empty when none; absent from platforms
   * before 0.9.10.
   */
  mobile_wallets?: MobileWallet[];
  /**
   * `true` when the money on a card of this product comes back only when
   * the card is closed: while it is open nothing can be moved off it to
   * another card. It comes from the card provider. Absent from platforms
   * before 0.9.12: treat it as `false`.
   */
  balance_on_close_only?: boolean;
  /**
   * What a card on this product costs to use, on top of the payments
   * themselves. A fee the card can't cover is owed and paid from the next
   * top-up (see `client.debt`). Every line is `"0"` when the product
   * charges nothing for it.
   */
  tariff: CardTariff;
}

/**
 * A card product's fees for using the card. Decimal strings: the fixed
 * amounts are in `currency` (the card's), the shares in percent of the
 * operation's amount.
 */
export interface CardTariff {
  /** `null` for a product held in several currencies: the card's own then. */
  currency: string | null;
  /** Per settled card payment, fixed. */
  operation_fixed: string;
  /** Per settled card payment, percent of its amount. */
  operation_percent: string;
  /**
   * Per payment declined through the user's own doing: not enough money,
   * wrong card details, a frozen card, a subscription not cancelled with the
   * merchant. A decline caused by the issuer or the platform costs nothing.
   */
  decline: string;
  /** Per cash withdrawal, fixed; charged instead of the payment fee. */
  cash_withdrawal_fixed: string;
  /** Per cash withdrawal, percent of its amount. */
  cash_withdrawal_percent: string;
}

/**
 * A card record as the Takeal API returns it. Mirrors the `cards` table. Note the
 * SDK never receives the full PAN or CVV here — only `last4` + expiry. The
 * gift-card `redemption_code` is returned exactly once (on create) and
 * scrubbed from subsequent list/get responses.
 */
export interface Card {
  id: string;
  user_id: string;
  card_type: CardType;
  status: CardStatus;
  /** Last four digits of the PAN — safe to display. Null until the card is paid for and issued. */
  last4: string | null;
  expiry_month: number | null;
  expiry_year: number | null;
  /** Gift cards only, present once on create then scrubbed. */
  redemption_code?: string;
  /** The balance the card was issued with, decimal string; `null` or `"0"` for a card issued empty. */
  initial_amount: string | null;
  currency: string;
  failure_reason: string | null;
  /** Who changed the status last; `null` when it never changed. See {@link CardStatusSource}. */
  status_source: CardStatusSource | null;
  /** Virtual or plastic. A `physical` card takes a PIN with {@link CardsResource.setPin}. */
  card_form: CardForm;
  /** Why the card cannot be closed right now, or `null` when it can. */
  close_blocked: CloseBlockedReason | null;
  /**
   * Top-ups the issuer has accepted and not loaded yet, summed, decimal
   * string in `currency`; `null` when there are none. It counts top-ups from
   * the wallet and top-ups paid straight to the card. Show it next to the
   * balance as money on its way to the card.
   */
  topups_pending: string | null;
  /**
   * `true` while the card's details are being prepared: the card can be
   * used and topped up, but its number can't be shown yet. Show "Details
   * are being prepared" instead of the reveal button and refresh the card
   * later; it turns `false` on its own, usually within minutes. Absent
   * from platforms before 0.7.6.
   */
  details_pending?: boolean;
  /**
   * Top-ups the issuer has held for too long, summed, decimal string in
   * `currency`; `null` when there are none. The money is safe and waits for
   * support to settle it; say so instead of offering a retry.
   */
  topups_held: string | null;
  /**
   * The card this one replaced: support reissued it for free because that
   * card stopped working before its term. `null` otherwise.
   */
  reissued_from_card_id?: string | null;
  /** The card support issued to replace this one, or `null`. */
  reissued_to_card_id?: string | null;
  /**
   * What was left on the card this one replaced, on its way here. Show it as
   * money in transit next to the balance, not as part of it. `null` when
   * nothing is on its way.
   */
  in_transit?: CardInTransit | null;
  /** The name the user gave the card, or `null`. */
  name: string | null;
  /** The artwork the card is shown with. Always present. */
  design: CardDesignRef;
  /** The product the card was issued from; `null` for cards issued without one. */
  product: { id: string; name: string } | null;
  /**
   * `true` when the user hid the card from their main list with
   * {@link CardsResource.update}. It only changes what your screens show: a
   * hidden card pays, tops up, freezes and closes like any other.
   * {@link CardsResource.list} still returns hidden cards, so show them in a
   * section of their own. Absent from platforms before 0.9.10: treat it as
   * `false`.
   */
  hidden?: boolean;
  /**
   * Phone wallets the card can be added to right now. Show an "Add to
   * wallet" button when it isn't empty and call
   * {@link CardsResource.walletLink} when it is pressed. Empty when the
   * card's product offers none or the card isn't active; absent from
   * platforms before 0.9.10.
   */
  mobile_wallets?: MobileWallet[];
  /**
   * `true` when the money on this card comes back only when the card is
   * closed. Leave such a card out of the sources of a top-up or a transfer:
   * {@link CardsResource.transfer} from it fails with 409
   * `balance_on_close_only`. To get the money back, the person closes the
   * card with a refund (`client.closeRequests.request(id)`). The card itself
   * can still be topped up. Absent from platforms before 0.9.12: treat it as
   * `false`.
   */
  balance_on_close_only?: boolean;
  /**
   * `true` when an organization gave the user this card: only the
   * organization puts money on it. Don't offer to top it up, and leave it
   * out of the cards a top-up or a transfer can go to:
   * {@link CardsResource.topUp}, {@link CardsResource.transfer} to it and a
   * deposit with its `card_id` fail with 409 `organization_tops_up` before
   * any money moves. The card itself pays as usual. Absent from platforms
   * before 0.9.12: treat it as `false`.
   */
  organization_tops_up?: boolean;
  created_at: string;
  updated_at: string;
  /** Only on the result of `create`, when bonuses paid part of the price. */
  bonus?: IssuanceBonus;
}

/**
 * One card from {@link CardsResource.get}: the card, plus the name and
 * address it was issued to. They come from what the platform stored, so
 * reading them doesn't count against the reveal limit, and the card number
 * and CVV are never here.
 */
export interface CardDetail extends Card {
  /**
   * The name on the card, the same one a reveal shows. An issuer that
   * prints names its own way (in capitals, say) may differ in such details;
   * a reveal shows the name exactly as the issuer has it. Absent when there
   * is no name to show, and from platforms before 0.9.10.
   */
  holder_name?: string;
  /**
   * The billing address the card is registered at, the same one a reveal
   * shows: what a merchant's checkout asks for. Absent when there is none to
   * show, and from platforms before 0.9.10.
   */
  billing_address?: BillingAddress;
}

/**
 * The balance of a closed card on its way to the card that replaced it. It
 * waits for the old card's issuer to return the money (`stage: "issuer"`),
 * then it is loaded onto this card (`stage: "loading"`); once it is there,
 * `in_transit` is `null` and the card's balance has it. The move is in the
 * history as a `closed_card_balance` entry.
 */
export interface CardInTransit {
  /** Decimal string in `currency`. What the issuer returned once it did; before that, what the old card held. */
  amount: string;
  currency: string;
  /** The closed card the money comes from. */
  from_card_id: string;
  stage: "issuer" | "loading" | (string & {});
}

/** How bonuses changed a new card's price ("was / now"). Decimal strings in `currency`. */
export interface IssuanceBonus {
  /** Bonuses used. */
  units: string;
  /** The price before bonuses ("was"). */
  price: string;
  /** What the bonuses covered. */
  covered: string;
  /** What the wallet paid ("now"). */
  paid: string;
  currency: string;
}

export interface CreateCardInput {
  /**
   * A product id from {@link CardsResource.listProducts}. Sent as
   * `product_id`. When given, `type` and `issuer_slug` may be omitted; when
   * both are given they must agree with the product (400 `product_mismatch`).
   * Unknown, disabled or hidden product → 400 `unknown_product`.
   */
  productId?: string;
  /** A name for the card, 1–40 characters. Sent as `name`. */
  name?: string;
  /**
   * One of the product's `designs`. Sent as `design_id`. `null` or omitted
   * picks the product's default design; a design outside the product's set →
   * 400 `design_not_allowed`.
   */
  designId?: string | null;
  /**
   * `prepaid` (the only fully-wired type today), `credit`, or `gift`.
   * Optional when `productId` is given, required otherwise.
   */
  type?: CardType;
  /**
   * @deprecated Ignored since 0.3.21. A card is issued for its product price;
   * the balance it starts with, if the product includes one, is part of that
   * price (see `CardProduct.starting_balance`). Money is added afterwards
   * with {@link CardsResource.topUp}. The field is no longer sent.
   */
  initial_amount?: string;
  /** ISO 4217 code, e.g. `"USD"`. */
  currency: string;
  /**
   * Optional. Slug of a specific issuer to mint with. Omit to let
   * the Takeal API pick the first active issuer. Unknown slug → 400; empty issuer
   * list → 503.
   */
  issuer_slug?: string;
  metadata?: Record<string, string>;
  /** Structured billing details — real issuers require these for 3DS / KYC. */
  customer?: CustomerInfo;
  /**
   * Pay part of the price with bonuses. Sent as `use_bonus`. On by default
   * whenever the user has bonuses; `false` pays it all from the wallet.
   */
  useBonus?: boolean;
  /** The most bonuses to use, decimal string. Sent as `bonus_amount`. */
  bonusAmount?: string;
  /**
   * A promo code for the card's price. Sent as `promo_code`. Its discount
   * comes off before bonuses; `client.codes.validate` shows it first. A code
   * that can't be used fails the request with 400 `promo_code_*` and the
   * reason. Without one, the code the user signed up with applies when it
   * covers cards. Ignored inside `deposits.initiate({ issue_card })`: send
   * `promo_code` on the top-up there.
   */
  promoCode?: string;
  /**
   * Consents the user gave with the order (`terms`, `personal_data`,
   * `marketing`, `holder_data_transfer`). Recorded with the card, or with the
   * top-up inside `deposits.initiate({ issue_card })`, at the version of
   * their documents in force now. A product with `holder_data_required`
   * needs `holder_data_transfer` here unless it was given before.
   */
  consents?: ConsentKind[];
  /** Where they were given. Sent as `consent_channel`. */
  consentChannel?: ConsentChannel;
  /**
   * Required by the Takeal API on this write endpoint. Same key + body replays the
   * original card; same key + different body returns 409.
   */
  idempotencyKey: string;
}

/**
 * The wire body of a card request: the camelCase fields renamed to what
 * the API reads. Shared by {@link CardsResource.create} and the
 * `issue_card` block of `deposits.initiate`.
 */
export function cardRequestBody(
  input: Omit<CreateCardInput, "idempotencyKey" | "currency"> & { currency?: string },
): Record<string, unknown> {
  const {
    productId,
    name,
    designId,
    useBonus,
    bonusAmount,
    promoCode,
    consentChannel,
    initial_amount: _ignored,
    ...rest
  } = input;
  const body: Record<string, unknown> = { ...rest };
  if (productId !== undefined) body["product_id"] = productId;
  if (name !== undefined) body["name"] = name;
  if (designId !== undefined) body["design_id"] = designId;
  if (useBonus !== undefined) body["use_bonus"] = useBonus;
  if (bonusAmount !== undefined) body["bonus_amount"] = bonusAmount;
  if (promoCode !== undefined) body["promo_code"] = promoCode;
  if (consentChannel !== undefined) body["consent_channel"] = consentChannel;
  return body;
}

/**
 * A card bought in one step with {@link CardsResource.order}: the product and
 * how the user pays. The platform works out the amount to pay in the
 * payment's currency, locks the rate and opens the top-up that issues the
 * card.
 */
export interface CardOrderInput {
  /** A product id from {@link CardsResource.listProducts}. Sent as `product_id`. */
  productId: string;
  /** One of the product's designs; omit for its default. Sent as `design_id`. */
  designId?: string;
  /** A name for the card, 1 to 40 characters; defaults to the product name. */
  name?: string;
  /** How the user pays, e.g. `"sbp"`. */
  method: DepositMethod;
  /** The way to pay, `slug` from `fundingOptions.list()`, a connector's or a route's; omit to let the API pick one that takes `method`. Sent as `funder_slug`. */
  funderSlug?: string;
  /** ISO 4217 code of the payment; defaults to the currency the method is priced in. */
  currency?: string;
  /** Money to put on the card on top of its price, decimal string in the card's currency. Sent as `extra_load`. */
  extraLoad?: string;
  /**
   * A promo code for the order. A code for cards lowers the card's price.
   * A code for top-ups lowers the fee on the payment: for a way of paying
   * with its fee in the exchange rate it lowers the rate, and the amount
   * with it (see `rate` of the order and of the quote). A minimum amount of
   * such a code is checked against the money that goes onto the card, not
   * against the card's price; below it the order is refused with
   * `promo_code_below_minimum` and a sentence to show. Sent as `promo_code`.
   */
  promoCode?: string;
  /** Pay part of the price with bonuses; on by default. Sent as `use_bonus`. */
  useBonus?: boolean;
  /**
   * Consents given with the order. A product with `holder_data_required`
   * needs `holder_data_transfer` here unless it was given before.
   */
  consents?: ConsentKind[];
  /** Where they were given. Sent as `consent_channel`. */
  consentChannel?: ConsentChannel;
  /** Passed to the payment provider; `return_url` is where the payment page sends the user back. */
  metadata?: Record<string, string>;
  /** The visitor's analytics ids for the order's server-side conversions.
   *  Leave out to send the ones this browser holds (see `analyticsIds`). */
  analyticsIds?: AnalyticsIds;
  /**
   * The amount the user was shown and agreed to pay: `amount` of the
   * quote. If the order comes to anything else, no payment is opened and
   * the API answers 409 `price_changed` with the new quote (see
   * {@link priceChangedQuote}). Leave it out and the payment opens for
   * whatever the order comes to. Sent as `expected_amount`.
   */
  expectedAmount?: string;
  /** `currency` of the same quote. Sent as `expected_currency`. */
  expectedCurrency?: string;
  /**
   * Charge a linked method, by its `id` from `paymentMethods.list()`: nobody
   * goes to the bank. `method` has to be that method's. Leave `funderSlug` out
   * or send the method's `funder_slug`; quote the order with it. Sent as
   * `payment_method_id`. Needs platform 0.10.1; an older one ignores it and
   * opens an ordinary payment.
   */
  paymentMethodId?: string;
}

/**
 * A card order to price with {@link CardsResource.quote} or
 * {@link CardsResource.quotePublic}: the same fields as the order.
 */
export interface CardOrderQuoteInput {
  /** Sent as `product_id`. */
  productId: string;
  /** Sent as `design_id`. */
  designId?: string;
  method: DepositMethod;
  /** Sent as `funder_slug`. */
  funderSlug?: string;
  currency?: string;
  /** Sent as `extra_load`. */
  extraLoad?: string;
  /** The code the user typed. Sent as `promo_code`. */
  promoCode?: string;
  /** Signed in only: pay part of the price with bonuses, on by default. Sent as `use_bonus`. */
  useBonus?: boolean;
}

/**
 * Where a promo code stands in a quote. `applied`: its discount is in the
 * amount. `conditional` (before sign-in only): it works for someone who
 * meets `conditions`, which are checked after sign-in, and the amount is
 * provisional. `rejected`: it can't be used, for `reason`; an order that
 * keeps the code is refused, so drop it from the order. `unavailable`: it
 * couldn't be checked right now; the amount is without it.
 */
export type PromoCodeStatus = "applied" | "conditional" | "rejected" | "unavailable";

/** What a promo code does to a card order. */
export interface PromoCodeQuote {
  /** The code as stored, or as typed when it wasn't found. */
  code: string;
  status: PromoCodeStatus;
  /** For `rejected`. */
  reason: CodeRejection | null;
  /**
   * For `conditional`: `not_first_operation` (first card only) or
   * `own_code` (not for the person it belongs to).
   */
  conditions: CodeRejection[];
  /** A sentence to show next to the code, in English. Null when the discount says it all. */
  message: string | null;
  /**
   * The discount and what it comes off: `card_issuance` (the card's price,
   * in `discount` of the quote) or `funding_commission` (the fee on the
   * payment). A fee in the exchange rate gets lower and the amount with it,
   * so it is in `discount` of the quote too; a separate commission gets
   * lower while the amount stays the same, and more goes onto the card.
   */
  discount: CodeDiscount | null;
  /** What else the code gives, once the card is issued. */
  effects: CodeEffect[];
  /** The code the user signed up with, applied without being typed. */
  from_sign_up: boolean;
}

/**
 * The exchange rate a card order was priced at, when the payment is in
 * another currency than the card's.
 */
export interface CardOrderRate {
  /**
   * The rate the user gets, the fee included: units of `card_currency` per
   * 1 unit of `currency`, decimal string. Show this one; `1 / effective_rate`
   * is the price of one unit of the card's currency.
   */
  effective_rate: string;
  /** The fee in basis points (1900 = 19 %), as the order was priced. */
  fee_bps: number;
  /** `markup` (the fee is in the rate), `spread` or `commission`. */
  fee_kind: string;
  /** When the user's plan or a promo code lowered the fee in the rate: the fee before that. */
  list_fee_bps?: number | null;
  /** The promo code the rate was priced with. */
  promo_code?: string | null;
}

/** What a card order would cost now, from {@link CardsResource.quote} or {@link CardsResource.quotePublic}. */
export interface CardOrderQuote {
  /** What the user pays, decimal string, in `currency`. Pass it to the order as `expectedAmount`. */
  amount: string;
  /** Pass it to the order as `expectedCurrency`. */
  currency: string;
  /** The same order without the promo code, decimal string, in `currency`. */
  price: string;
  /** `price` less `amount`: what the code takes off. `"0"` without one. */
  discount: string;
  /** What the payment brings, in `card_currency`, as in {@link CardOrder}. */
  card_amount: string;
  card_currency: string;
  /** Card fees owed, in `card_currency`, included in `card_amount`. Always `"0"` before sign-in. */
  debt_withheld: string;
  /** Bonuses that pay part of the price; null before sign-in. */
  bonus_units: string | null;
  /** The amount may still change after sign-in: show it as provisional. */
  preliminary: boolean;
  /** Null when no code was typed and none applies by itself. */
  promo_code: PromoCodeQuote | null;
  /**
   * The rate the amount was worked out at, with the promo code's share
   * taken off the fee. Null when the payment is in the card's currency;
   * older platforms leave it out.
   */
  rate?: CardOrderRate | null;
}

/** What {@link CardsResource.order} returns: the top-up to pay and its price. */
export interface CardOrder {
  /** The payment: `depositPayment(deposit)` says whether to show an SBP link or send the user to the provider's page. The card is issued once the payment is confirmed. */
  deposit: Deposit;
  /** What the user pays, decimal string, in `currency`. */
  amount: string;
  currency: string;
  /** What the payment brings: the card's price, what goes onto the card and `debt_withheld`, in `card_currency`. A payment in the price's own currency pays the price as it is set; only the rest is converted. */
  card_amount: string;
  card_currency: string;
  /**
   * What the user owes in card fees, in `card_currency`: included in
   * `card_amount` and paid from it first. `"0"` when nothing is owed. Show
   * it before the payment. Older platforms leave it out.
   */
  debt_withheld?: string;
  /**
   * The rate the order was priced at. Null when the payment is in the
   * card's currency; older platforms leave it out.
   */
  rate?: CardOrderRate | null;
}

/** Why a card ordered with the sign-up was not placed. The account exists all the same. */
export interface CardOrderError {
  code: string;
  message: string;
  /** With `code: "price_changed"`: what the card costs now. */
  quote?: CardOrderQuote;
}

/**
 * The new quote of an order that opened no payment because its price
 * changed (`price_changed`), from either a thrown {@link ApiError} of
 * {@link CardsResource.order} or the `card_order_error` of a sign-in.
 * Show its amount; once the user agrees, send the order again with
 * `expectedAmount` set to it. `undefined` for any other error.
 */
export function priceChangedQuote(error: unknown): CardOrderQuote | undefined {
  const body = isApiError(error) ? error.body : error;
  if (typeof body !== "object" || body === null) return undefined;
  const { code, quote } = body as { code?: unknown; quote?: unknown };
  if (code !== "price_changed" || typeof quote !== "object" || quote === null) return undefined;
  return quote as CardOrderQuote;
}

/** Build the API body of a card order quote. */
export function cardOrderQuoteBody(input: CardOrderQuoteInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    product_id: input.productId,
    method: input.method,
  };
  if (input.designId !== undefined) body["design_id"] = input.designId;
  if (input.funderSlug !== undefined) body["funder_slug"] = input.funderSlug;
  if (input.currency !== undefined) body["currency"] = input.currency;
  if (input.extraLoad !== undefined) body["extra_load"] = input.extraLoad;
  if (input.promoCode !== undefined) body["promo_code"] = input.promoCode;
  if (input.useBonus !== undefined) body["use_bonus"] = input.useBonus;
  return body;
}

/** Build the API body of a card order. */
export function cardOrderBody(input: CardOrderInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    product_id: input.productId,
    method: input.method,
  };
  if (input.designId !== undefined) body["design_id"] = input.designId;
  if (input.name !== undefined) body["name"] = input.name;
  if (input.funderSlug !== undefined) body["funder_slug"] = input.funderSlug;
  if (input.currency !== undefined) body["currency"] = input.currency;
  if (input.extraLoad !== undefined) body["extra_load"] = input.extraLoad;
  if (input.promoCode !== undefined) body["promo_code"] = input.promoCode;
  if (input.useBonus !== undefined) body["use_bonus"] = input.useBonus;
  if (input.consents !== undefined) body["consents"] = input.consents;
  if (input.consentChannel !== undefined) body["consent_channel"] = input.consentChannel;
  if (input.metadata !== undefined) body["metadata"] = input.metadata;
  const ids = input.analyticsIds ?? analyticsIds();
  if (ids !== undefined) body["analytics_ids"] = ids;
  if (input.expectedAmount !== undefined) body["expected_amount"] = input.expectedAmount;
  if (input.expectedCurrency !== undefined) body["expected_currency"] = input.expectedCurrency;
  if (input.paymentMethodId !== undefined) body["payment_method_id"] = input.paymentMethodId;
  return body;
}

/** Remaining balance of a prepaid card. */
export interface CardBalance {
  amount: string;
  currency: string;
  /**
   * From `cards.balance()` only: top-ups the issuer has accepted and not
   * confirmed yet, summed, decimal string in `currency`; `null` when there
   * are none. Not part of `amount`, even when the issuer already shows the
   * money: show it next to the balance as on its way.
   */
  pending?: string | null;
}

/** What a top-up of a card can be right now, from `GET /me/cards/{id}/topup`. */
export interface TopUpTerms {
  /** Whether the card can be topped up at this moment. */
  available: boolean;
  /** Why not, in plain words, when `available` is false. */
  reason: string | null;
  /** Currency top-ups are made in: the card's. */
  currency: string;
  /** What the wallet holds right now, in the wallet's currency. */
  wallet_available: CardBalance;
  /** Smallest single top-up the product allows, or `null` for no floor. */
  min: CardBalance | null;
  /** Largest single top-up the product allows, or `null` for no cap. */
  max: CardBalance | null;
  /**
   * What the user owes in card fees, in the card's currency, or `null` when
   * nothing is. A top-up from a wallet in the same currency pays it first
   * and the card gets the rest: show it before the top-up. Older platforms
   * leave it out.
   */
  debt?: CardBalance | null;
}

export interface TopUpInput {
  /** Amount to add, decimal string, in the card's currency. */
  amount: string;
  /**
   * Required. Same key + same amount replays the first outcome; same key +
   * different amount is 409. Use a stable UUID per attempt so a retried
   * network call cannot move the money twice.
   */
  idempotencyKey: string;
}

/**
 * Where a top-up stands.
 *
 * - `pending`: the issuer accepted it and has not loaded the card yet. The
 *   wallet is debited, the card balance is unchanged, the amount shows in
 *   `Card.topups_pending`. Most issuers finish within minutes.
 * - `confirmed`: the money is on the card.
 * - `failed`: the issuer refused; the wallet is credited back.
 * - `stalled`: pending for longer than the deployment allows. The money is
 *   safe and waits for support; it shows in `Card.topups_held`.
 * - `returned`: support sent the money back to the wallet.
 * - `written_off`: support closed it without the money coming back (the
 *   issuer kept it); `failure_reason` says so.
 */
export type CardTopUpStatus =
  "pending" | "confirmed" | "failed" | "stalled" | "returned" | "written_off";

/** One top-up attempt as the API records it. */
export interface CardTopUp {
  id: string;
  card_id: string;
  status: CardTopUpStatus;
  /** What landed on the card, decimal string, in `currency`. */
  amount: string;
  currency: string;
  /** What the wallet paid, decimal string, in `wallet_currency`. */
  wallet_amount: string;
  wallet_currency: string;
  failure_reason: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * The outcome of a top-up with the state to redraw: card, its balance, the
 * wallet. When `topup.status` is `pending`, the wallet has paid and
 * `card_balance` has not moved yet: show the amount as on its way
 * (`card.topups_pending`) and refresh the card later or on the
 * `card_topup` notification.
 */
export interface TopUpResult {
  topup: CardTopUp;
  card: Card;
  card_balance: CardBalance;
  wallet: CardBalance;
}

/** Fields a user can change on their own card. Omitted fields are left as they are. */
export interface UpdateCardInput {
  /** New name, 1–40 characters. Sent as `name`. */
  name?: string;
  /**
   * New design (one of the product's `designs`), or `null` for the product's
   * default. Sent as `design_id`.
   */
  designId?: string | null;
  /**
   * `true` hides the card from the user's main list, `false` brings it
   * back. Works in any card status, even before the card is paid for.
   */
  hidden?: boolean;
}

/**
 * Kept for callers written against 0.3.x: the API no longer asks for a
 * password or a code on reveal, the session is enough. Both fields are
 * ignored and will be dropped in the next major.
 * @deprecated
 */
export interface RevealCardInput {
  password?: string;
  totpCode?: string;
}

/**
 * What a reveal gave, so a client can switch on one field:
 *
 * - `numbers`: `pan`, `cvv` and the expiry are filled in;
 * - `page`: the issuer shows the numbers on a page of its own, `reveal_url`
 *   is set and `pan` and `cvv` are empty;
 * - `pending`: the card's details are still being prepared, nothing else
 *   is filled in. Show "Details are being prepared" and try again in a
 *   minute or two; the attempt didn't count against the reveal limit.
 */
export type RevealState = "numbers" | "page" | "pending";

/**
 * Full card data from a successful reveal. **Security**: never persist this,
 * keep it in volatile memory only, clear it within `expires_in_seconds`, and
 * never write it to localStorage / logs (the API marks the response no-store).
 *
 * `state` says which of three answers this is (see {@link RevealState}).
 * Some issuers hand out a page that shows the numbers instead of the
 * numbers themselves; for some cards the details are still being prepared
 * right after issuance.
 */
export interface RevealedCard {
  /** Which answer this is; set by the SDK from the fields below. */
  state: RevealState;
  /** The card number; empty when `reveal_url` is set. */
  pan: string;
  /** The security code; empty when `reveal_url` is set. */
  cvv: string;
  expiry_month: number;
  expiry_year: number;
  holder_name: string;
  /**
   * A page at the card issuer that shows the details to the holder. Present
   * only for issuers that give a page instead of the numbers. Short-lived,
   * often single use: open it at once in an `<iframe>` and never store it.
   */
  reveal_url?: string;
  /**
   * The person the card is registered to at its issuer: what a checkout
   * asks for. Absent for cards issued before holders were kept.
   */
  cardholder?: Cardholder;
  /**
   * The address the card is registered at — what a merchant's checkout asks
   * for, and the postal code some of them decline a payment over. Absent
   * when the deployment has not set one.
   */
  billing_address?: BillingAddress;
  /** Display window before the client should auto-clear the data. */
  expires_in_seconds: number;
  /**
   * `true` when the details are still being prepared (`state: "pending"`).
   * Absent from platforms before 0.7.6.
   */
  details_pending?: boolean;
}

/** The three answers of a reveal told apart; see {@link RevealState}. */
export function revealState(r: Omit<RevealedCard, "state">): RevealState {
  if (r.details_pending) return "pending";
  if (r.reveal_url) return "page";
  return "numbers";
}

/** Postal address a card is registered at. Which parts exist depends on the country. */
export interface BillingAddress {
  line1?: string;
  line2?: string;
  city?: string;
  state?: string;
  postal_code?: string;
  country?: string;
}

/**
 * The cardholder the issuer knows: the details to type into a checkout
 * that asks for the name, phone or address on the card. `source` says
 * whether the platform made them up (`generated`), the user supplied them
 * (`provided`) or both (`mixed`).
 */
export interface Cardholder {
  id: string;
  first_name: string;
  last_name: string;
  /** `YYYY-MM-DD`. */
  birth_date: string;
  /** E.164. */
  phone: string;
  /** A mailbox the platform owns; mail the issuer sends there reaches the user. */
  email: string;
  address: BillingAddress;
  source: "generated" | "provided" | "mixed";
}

/** The new PIN for a physical card. */
/**
 * A link that adds a card to a phone wallet. **Security**: whoever has the
 * link can add the card to their own wallet. Don't log it, store it, send it
 * to analytics or put it in a URL of your own.
 */
export interface WalletLink {
  /** The card provider's page. Open it on the phone itself. */
  url: string;
  /** When the link stops working (ISO 8601), or `null` when the provider doesn't say. */
  expires_at: string | null;
  /** The wallets the link adds the card to. */
  wallets: MobileWallet[];
}

export interface SetPinInput {
  /**
   * Four to six digits, as the user typed them. Sent once to the issuer and
   * kept nowhere: not by the SDK, not by the API. Never log it.
   */
  pin: string;
}

/** What to move, and the key that makes a retry safe. */
export interface TransferInput {
  /** The card the money lands on. Must be the caller's, and of the same kind and currency. */
  toCardId: string;
  /** Amount to move, decimal string, in the cards' currency. */
  amount: string;
  /**
   * Required. The same key with the same body replays the first outcome; a
   * different body on the same key is 409.
   */
  idempotencyKey: string;
}

/** One transfer attempt as the API records it. */
export interface CardTransfer {
  id: string;
  from_card_id: string;
  to_card_id: string;
  /**
   * `confirmed` — the money is on the other card. `on_wallet` — it came off
   * the first card but the second did not take it, so it is on the wallet
   * and `failure_reason` says so in words. `pending` / `failed` otherwise.
   */
  status: "pending" | "confirmed" | "on_wallet" | "failed";
  amount: string;
  currency: string;
  failure_reason: string | null;
  created_at: string;
  updated_at: string;
}

/** A finished transfer with the balances to redraw both cards and the wallet. */
export interface TransferResult {
  transfer: CardTransfer;
  from_balance: CardBalance;
  to_balance: CardBalance;
  /** Holds the money when `transfer.status` is `on_wallet`. */
  wallet: CardBalance;
}

export class CardsResource {
  constructor(private readonly http: HttpClient) {}

  /**
   * Issue a card backed by the user's wallet balance. Resolves to the new
   * `Card`. On a ledger failure after provider creation, the Takeal API rolls the row
   * to `failed` (never an orphaned active card); inspect `status` /
   * `failure_reason` on the result.
   * Errors: 409 `holder_data_consent_required` when the product has
   * `holder_data_required` and the user has not agreed to it.
   */
  async create(input: CreateCardInput): Promise<Card> {
    const { idempotencyKey, ...card } = input;
    return this.http.post<Card>("/me/cards", {
      body: cardRequestBody(card),
      idempotencyKey,
    });
  }

  /**
   * Buy a card in one step: the API prices the product in the payment's
   * currency, locks the rate and opens the top-up that issues the card.
   * Show the payment `depositPayment(order.deposit)` gives; the card shows as
   * `pending_payment` until the payment is confirmed. The same
   * `idempotencyKey` returns the same order. When the provider refuses the
   * payment at once, the order still comes back, with a `failed` deposit:
   * nothing was charged and no card is held. Offer to pay again with a new
   * key.
   * Errors: 400 `unknown_product` / `method_not_available` / a limit of the
   * way of paying, 409 `holder_data_consent_required` (the product has
   * `holder_data_required` and the user has not agreed to it), 409
   * `payments_on_hold` (a payment on this account was not accepted and new
   * ones wait until support sorts it out: show the message and point the
   * user to support), 409 `price_changed` (the order came to another amount
   * than `expectedAmount`; no payment was opened, and
   * {@link priceChangedQuote} gives the new quote), 409 `order_in_progress`
   * (a request with the same key is placing this order: send it again in a
   * moment with the same key), 503 no funding connector or no exchange rate.
   *
   * With `paymentMethodId` there is nothing to show: the deposit comes back
   * `confirmed`, `failed` (nothing was charged and no card is held), or
   * `pending` until the bank answers. No answer (a network error or a 5xx)
   * doesn't mean nothing was charged: repeat the same input with the same
   * `idempotencyKey`, never with a new one. The refusals of a charge are
   * those of `deposits.initiate` with `payment_method_id`.
   */
  async order(input: CardOrderInput & { idempotencyKey: string }): Promise<CardOrder> {
    const { idempotencyKey, ...order } = input;
    return this.http.post<CardOrder>("/me/card-orders", {
      body: cardOrderBody(order),
      idempotencyKey,
    });
  }

  /**
   * What an order of this card would cost the signed-in user now, with the
   * promo code: the same calculation {@link order} makes, with every
   * condition of the code checked. Nothing is reserved or used up. Pass
   * `amount` and `currency` to the order as `expectedAmount` and
   * `expectedCurrency`.
   */
  async quote(input: CardOrderQuoteInput): Promise<CardOrderQuote> {
    return this.http.post<CardOrderQuote>("/me/card-orders/quote", {
      body: cardOrderQuoteBody(input),
    });
  }

  /**
   * The same quote before sign-in, for a landing page or the purchase form
   * before the e-mail code. Prices are list prices, and a code whose
   * conditions depend on the person (first card only, say) comes back
   * `conditional`, with `preliminary` set. Send `expectedAmount` with the
   * order placed at sign-in: if the price turns out different, no payment
   * is opened and `card_order_error` carries the new quote. The API limits
   * how often one address can ask (429 `too_many_requests`).
   */
  async quotePublic(input: Omit<CardOrderQuoteInput, "useBonus">): Promise<CardOrderQuote> {
    return this.http.post<CardOrderQuote>("/card-orders/quote", {
      body: cardOrderQuoteBody(input),
      skipAuth: true,
    });
  }

  /**
   * The cards the caller can order, in the order the storefront shows them
   * (`is_default` marks the one issued when none is chosen). Each item
   * carries its product card (name, tagline, benefits, tile picture),
   * artwork, and the issuance price after the caller's subscription
   * discount, in the currency the operator set it in (`price.from_wallet`
   * is the same price from the wallet, when that holds another currency).
   * Pass an item's `id` as
   * `productId` to {@link create}.
   */
  async listProducts(): Promise<CardProduct[]> {
    return this.http.get<CardProduct[]>("/me/card-products");
  }

  /** One product from the catalog. 404 when unknown, disabled or hidden. */
  async getProduct(id: string): Promise<CardProduct> {
    return this.http.get<CardProduct>(`/me/card-products/${encodeURIComponent(id)}`);
  }

  /**
   * The public catalog: the same products, order and default as
   * {@link listProducts}, but readable before sign-in, for a landing page or
   * the cabinet's first screen. Prices are list prices (`discount_bps` is
   * always 0); once the user is signed in, {@link listProducts} shows what
   * they pay. The API lets caches keep this response for a minute.
   */
  async catalog(): Promise<CardProduct[]> {
    return this.http.get<CardProduct[]>("/card-products");
  }

  /**
   * Rename the caller's own card, change its design, or hide it from the
   * main list and bring it back. Resolves to the updated card. 404 if the
   * card isn't the caller's; 400 `invalid_name` / `design_not_allowed` on a
   * bad value.
   */
  async update(id: string, input: UpdateCardInput): Promise<Card> {
    const body: Record<string, unknown> = {};
    if (input.name !== undefined) body["name"] = input.name;
    if (input.designId !== undefined) body["design_id"] = input.designId;
    if (input.hidden !== undefined) body["hidden"] = input.hidden;
    return this.http.patch<Card>(`/me/cards/${encodeURIComponent(id)}`, {
      body,
    });
  }

  /**
   * Fetch one card by id, with the name and billing address it was issued
   * to (see {@link CardDetail}). 403 or 404 for someone else's card.
   */
  async get(id: string): Promise<CardDetail> {
    return this.http.get<CardDetail>(`/me/cards/${encodeURIComponent(id)}`);
  }

  /** List the caller's cards, most recent first, hidden ones included. */
  async list(): Promise<Card[]> {
    return this.http.get<Card[]>("/me/cards");
  }

  /**
   * Remaining balance of a prepaid card. `currency` is required by the Takeal API and
   * forwarded as a query param.
   */
  async balance(id: string, currency: string): Promise<CardBalance> {
    const q = new URLSearchParams({ currency }).toString();
    return this.http.get<CardBalance>(`/me/cards/${encodeURIComponent(id)}/balance?${q}`);
  }

  /**
   * What a top-up of this card can be right now: whether it is possible, the
   * currency, the wallet balance, and the product's floor and cap for one
   * top-up. Read it before drawing the form. 404 if the card isn't the caller's.
   */
  async topUpTerms(id: string): Promise<TopUpTerms> {
    return this.http.get<TopUpTerms>(`/me/cards/${encodeURIComponent(id)}/topup`);
  }

  /**
   * Move money from the wallet onto the caller's own card. The wallet is
   * debited first, then the card's provider loads the card; if the provider
   * refuses, the money is back on the wallet and the error says so. Resolves
   * to the card, its new balance and the wallet balance, so no second call
   * is needed. Errors carry a sentence the user can read: 400 outside the
   * floor or cap · 402 not enough in the wallet · 404 not the caller's card ·
   * 409 card frozen, closed or still being issued · 409
   * `organization_tops_up` only the organization that gave the card tops it
   * up (see `card.organization_tops_up`) · 501 provider can't top up ·
   * 502/503 provider declined or unreachable (wallet untouched).
   */
  async topUp(id: string, input: TopUpInput): Promise<TopUpResult> {
    const { idempotencyKey, amount } = input;
    return this.http.post<TopUpResult>(`/me/cards/${encodeURIComponent(id)}/topup`, {
      body: { amount },
      idempotencyKey,
    });
  }

  /**
   * Move money from one of the caller's cards to another. Both must be
   * theirs, active, in the same currency and of the same kind. The money
   * travels through the wallet one leg at a time: when the second leg does
   * not go through, the call still resolves, `transfer.status` is
   * `on_wallet` and the money is on the wallet — never between two cards.
   * Errors carry a sentence the user can read: 400 the same card twice,
   * different currencies or different kinds · 402 the card holds less than
   * that · 404 one of the cards isn't theirs · 409 a card is frozen, closed
   * or still being issued, or the key was reused with a different body ·
   * 409 `balance_on_close_only` the source card gives its money back only
   * when it is closed (see `card.balance_on_close_only`) ·
   * 409 `organization_tops_up` the destination is a card only the
   * organization that gave it tops up ·
   * 501/502/503 the provider cannot or will not move it.
   */
  async transfer(fromCardId: string, input: TransferInput): Promise<TransferResult> {
    const { toCardId, amount, idempotencyKey } = input;
    return this.http.post<TransferResult>(`/me/cards/${encodeURIComponent(fromCardId)}/transfer`, {
      body: { to_card_id: toCardId, amount },
      idempotencyKey,
    });
  }

  /**
   * Freeze the caller's own card. Reversible via {@link unfreeze} while
   * `status_source` is `holder`. The optional `reason` is
   * recorded on the audit trail. Resolves to the updated card. 404 if the
   * card isn't the caller's; 409 `card_locked` when support holds it; 501 if
   * the issuer can't freeze.
   */
  async freeze(id: string, reason?: string): Promise<Card> {
    return this.http.post<Card>(`/me/cards/${encodeURIComponent(id)}/freeze`, { body: { reason } });
  }

  /**
   * Reveal the FULL PAN + CVV for the caller's own card. The signed-in
   * session is all the API asks for; the call is rate-limited and audited
   * server-side. The Takeal API never persists this data and marks the
   * response no-store; the SDK returns it verbatim and holds nothing.
   *
   * **Consumer security duties** (the SDK can't enforce these for you):
   * keep the result in volatile memory only, never write it to
   * localStorage / logs, and clear it within `expires_in_seconds`.
   *
   * `state` tells the three answers apart: `numbers`; `page`, with
   * `reveal_url` and empty `pan` and `cvv` when the issuer shows them on a
   * page of its own (open that page in a frame right away, it is
   * short-lived); or `pending` while the card's details are still being
   * prepared, which doesn't count against the limit. A card says the same
   * in {@link Card.details_pending}, so there is no need to call this just
   * to find out.
   *
   * 403 not your card · 409 `card_locked` · 429 rate-limited · 501 connector
   * has no sensitive-data endpoint · 503 `provider_unavailable`.
   */
  async reveal(id: string, _input?: RevealCardInput): Promise<RevealedCard> {
    const r = await this.http.post<Omit<RevealedCard, "state">>(
      `/me/cards/${encodeURIComponent(id)}/reveal`,
    );
    return { ...r, state: revealState(r) };
  }

  /**
   * Unfreeze a previously-frozen card. Idempotent on an already-active card.
   * A card the issuer froze (`status_source: "provider"`) is not the
   * holder's to unfreeze: the API answers 409 `card_locked`, so hide the
   * button and say the freeze is lifted through the issuer's support.
   */
  async unfreeze(id: string): Promise<Card> {
    return this.http.post<Card>(`/me/cards/${encodeURIComponent(id)}/unfreeze`, { body: {} });
  }

  /**
   * Report the card lost or stolen. Works at any time, on an active or a
   * frozen card. The report is recorded first with the server's time, which
   * decides who pays for operations someone else made; then the card is
   * frozen at its issuer and only support can unfreeze it. Resolves to the
   * claim (`client.claims`): show its `number` and `reported_at`. When the
   * issuer can't be reached, `card_freeze` is `"pending"`: the report still
   * counts and support freezes the card by hand. Reporting again while the
   * report is open returns the same claim. 404 / 403 not the user's card ·
   * 409 `card_not_open`: the card is closed or was never issued.
   */
  async reportLost(
    id: string,
    input: { kind: "lost" | "stolen"; details?: string },
  ): Promise<Claim> {
    return this.http.post<Claim>(`/me/cards/${encodeURIComponent(id)}/report-lost`, {
      body: { kind: input.kind, details: input.details },
    });
  }

  /**
   * A fresh link that adds the card to Apple Pay or Google Pay. Ask for it
   * when the person presses the button, not ahead of time: it expires (see
   * `expires_at`), and an expired link is replaced by asking again. Only for
   * a card whose `mobile_wallets` isn't empty. The answer says the link was
   * made, not that the card is in the wallet: after the provider's page,
   * ask the person to check their wallet. 404 / 403 not the user's card ·
   * 409 `card_not_active` · 409 `wallet_not_supported` (hide the button) ·
   * 409 `card_locked` · 429 `too_many_wallet_links`.
   */
  async walletLink(id: string): Promise<WalletLink> {
    return this.http.post<WalletLink>(`/me/cards/${encodeURIComponent(id)}/wallet-link`);
  }

  /**
   * Set the PIN of the caller's own physical card. The session is enough; the
   * call is rate-limited like {@link reveal} and the PIN is kept nowhere.
   * Resolves to the card; the user also gets a notification that the PIN
   * was set. 400 not four to six digits or the card is not active · 403 not
   * your card · 409 `card_locked`, or `provider_refused` when the issuer did
   * not take it · 429 too many attempts · 501 a virtual card has no PIN.
   */
  async setPin(id: string, input: SetPinInput): Promise<Card> {
    return this.http.post<Card>(`/me/cards/${encodeURIComponent(id)}/pin`, {
      body: { pin: input.pin },
    });
  }

  /**
   * Terminate the caller's own card. **One-way** — a terminated card cannot be
   * reactivated. The optional `reason` is audited. Idempotent on an
   * already-terminated card. A card that still holds money is refused (409
   * `move_balance_first` or `contact_support_to_close`): close it with
   * `client.closeRequests.request(id)` instead, and the money goes back the
   * way it was paid.
   */
  async terminate(id: string, reason?: string): Promise<Card> {
    return this.http.post<Card>(`/me/cards/${encodeURIComponent(id)}/terminate`, {
      body: { reason },
    });
  }
}
