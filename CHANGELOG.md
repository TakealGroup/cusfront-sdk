# Changelog

All notable changes to `@takeal/cusfront-sdk` are documented here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.10.1] - 2026-12-24

### Added

- `client.cards.order()` takes `paymentMethodId` and charges the card order from
  a linked bank account or card, without a trip to the bank. If the bank
  refuses, nothing is charged and no card is held. After a lost connection
  repeat the order with the same key. Needs platform 0.10.1 and one-click
  payments switched on.
- An order can answer 409 `order_in_progress` when a request with the same key
  is still being worked on. Send it again in a moment with the same key.
- A 400 `validation` has `field` in its body when a single field is to blame:
  its name as you sent it. Put the message next to that field. Needs platform
  0.10.1.
- The `payment.refund_failed`, `card.*` and `card.reload_failed` webhooks have
  `failure_code` next to `failure_reason`. The README lists the codes. Needs
  platform 0.10.1.

### Changed

- With platform 0.10.1 a top-up or a card order the provider refuses at once
  comes back with a `failed` deposit, where it used to be a 500. Nothing was
  charged. If you go to the payment right after `deposits.initiate()` or
  `cards.order()`, look at the status first, or use `depositPayment()`, which
  answers `over`.
- `consents.set()` with `true` records nothing for `payment_method_linking` and
  `recurring_charges` on platform 0.10.1, and doesn't throw. They are given
  only where a payment method is linked: by `save_payment_method` of a top-up
  and by `subscription.setAutopay()`. Withdrawing them works as before.
- `platform_name` of `branding.get()` can be empty while the operator hasn't
  set a name. Show a wording of your own then.

## [0.10.0] - 2026-12-23

Works with every platform version in `SUPPORTED_MEISTER`; the additions below
need platform 0.10.0. Payments by QR code, money sent to a wallet or an account,
one-click top-ups and charges for the subscription are each off until the site
switches them on. The README has a section on each, with every error.

### Added

- A list block of a document or a blog post has `start`, the number an ordered
  list begins with, when it isn't 1. Pass it to `<ol start>`, or the clauses of a
  document that text separates all show as 1.
- A deposit, a card order's included, can carry the SBP payment link itself:
  `sbp_payment_url` and `sbp_expires_at`. Draw it as a QR code on a computer
  and open it on a phone instead of sending the user to `redirect_url`. The
  link is there only while it can be paid; `sbp_expires_at` without a link
  means the user should start a new payment.
- `depositPayment(deposit)` says what to show: the link, the provider's page,
  that the provider hasn't answered yet, or that there is nothing to pay any
  more. A storefront that opens `redirect_url` by itself keeps working where
  there is one; with neither link, keep polling and don't start a new deposit.
- `client.deposits.switch(id)` asks for another way to pay the same deposit
  when it has `can_switch`. The first link still works after that, so warn the
  user to pay only once. The README lists the errors.
- A funding option can be a route with several connectors behind it: `name` is
  what to show, and `slug` is the route's code, which `funder_slug` takes like
  any other. Such a deposit has `route_code`; find its option by
  `deposit.route_code ?? deposit.connector_slug`.
- `client.payouts`: the user pays a shop's QR code from their balance, from a
  card whose issuer lets money off it, or from a linked bank account or card.
  `options()` says whether to offer it, `quoteQr()` reads the scanned code and
  names the total with the fees, `create()` confirms it once, `get()` and
  `list()` tell how it went.
- With a linked bank account or card (`source: "payment_method"`), the balance
  is spent first and the bank is charged for the rest. The quote's source has
  the exact `charge_amount` with no top-up fee, and `stays_on_balance` when the
  smallest possible charge is more than the payment needs. Show both before the
  user confirms, and send `payment_method_id` and `charge_amount` back with
  `create()`.
- `money` of a failed payment says where the money is: on the `balance`, never
  taken from the `card` or the `account`, `returning` to its payer, or
  `unknown` while the bank hasn't said whether it charged the user.
- The user can send money from the balance to somebody's e-wallet or bank
  account. `client.payouts.options().recipient` lists the wallets and banks
  with the fields to ask for each, `quoteRecipient()` checks the details and
  names the price and, when the provider gives it, the recipient's name.
  `create()` needs `recipient_confirmed: true` for such a payment: the user
  has to say that this is the right recipient.
- `invalidRecipientFields(destination, values)` checks the filled form against
  the declared fields before it is sent.
- `costIncreasedQuote(error)` reads the new quote when a payment was not made
  because its price or the charge went up (409 `cost_increased`), or the
  provider now gives another name for the recipient (409 `recipient_changed`).
  Nothing was charged, and the user has to confirm again.
- History has the kinds `payout` (either payment) and `card_withdrawal` (money
  moved from a card to the balance to pay with). Count only the first as
  spending.
- Top-ups in one click. The user links the bank account or card they pay from
  and later tops up from it without going to the bank. Offer it where a
  method's terms have `can_save`, and send `save_payment_method` with
  `deposits.initiate()` only when the user ticked the box: it is their consent.
- `client.paymentMethods.list()` has the linked methods, whether each can be
  charged now, why not and from when, and the limits on charges. `unlink(id)`
  stops charges at once.
- `deposits.initiate()` takes `payment_method_id` to charge a linked method, and
  the deposit has the same field. No page opens. After a lost connection repeat
  the request with the same key.
- Consents `payment_method_linking` and `recurring_charges`, exported as
  `PAYMENT_METHOD_CONSENT` and `RECURRING_CHARGES_CONSENT`. Withdrawing the
  first unlinks the payment methods linked under it. Withdrawing the second
  stops the charges by the subscription and leaves the method linked.
- The subscription can be paid from a linked bank account or card: what the
  balance lacks on the renewal day is charged from it.
  `client.subscription.autopay()` says whether it is on, what can be linked
  with the smallest charge, the link that waits for the user, the last charge
  and when a refused one is tried again. `setAutopay()` links a method or goes
  on with one linked before, and `stopAutopay()` ends the charges and keeps the
  link.
- `autopay()` has `renews_at`, the date the next fee is due. Show it next to the
  fee and send it back with `setAutopay()`. Without it, agreeing doesn't count as
  notice of the charge: the user gets a reminder first, and a renewal in its
  grace period waits for it.
- `paymentMethods.list()` also has the methods linked for the subscription:
  `kind: "recurring"`, always with `can_charge: false` and the reason
  `subscription_only`. Leave them out of the top-up form.

### Changed

- `client.notifications.setPreferences()` changes only the switches it is
  sent, down to a single one. Send only those the user changed: an operator
  can change them too, and a form that sends every switch back overwrites
  that. Platforms before 0.10.0 replace all of `categories`, so update the
  platform before a storefront that sends single switches.

## [0.9.12] — 2026-12-22

Works with every platform version in `SUPPORTED_MEISTER`; the additions below
need platform 0.9.12.

### Added

- `organization_tops_up` on `Card`: an organization gave the user this card
  and only the organization puts money on it. Don't offer to top it up.
  `cards.topUp()`, `cards.transfer()` to such a card and a deposit with its
  `card_id` are refused with 409 `organization_tops_up` before any money moves.
- Every form that sends a code can answer 429 `resend_too_soon`, as the
  sign-in code does. The wait grows with each code asked for, and the message
  says when to try again.
- History has the kind `card_maintenance`: what the card's issuer took for
  keeping the card, once a month as a rule. It has no `merchant` and is not a
  purchase, so leave it out of spending totals. A debt with
  `fee_kind: "provider"` can now have `transaction_id: null`.

### Changed

- The generated types follow platform 0.9.12.

## [0.9.11] — 2026-12-17

Works with every platform version in `SUPPORTED_MEISTER`; the additions below
need platform 0.9.11.

### Added

- Device signals. The client collects signals of the device once per page
  and sends them as `X-Takeal-Device` with every request that changes
  something, so the platform can tell accounts made on one device. It does
  not depend on `initAnalytics` or on the analytics consent, and it never
  reads card details, passwords or one-time codes. `collectDevice()` and
  `deviceHash()` are exported; the hash is the one the platform computes, so
  a storefront can tag its own error reports with it. A storefront that
  calls the platform through its own server must pass `X-Takeal-Device`,
  `Accept-Language` and the `Sec-CH-UA*` headers through.
- `isAddressBlocked(e)` tells the refusal the platform gives an address it
  has closed for a while (403 `address_blocked`). Show the user that access
  from their network is paused and when to try again.
- `balance_on_close_only` on `Card` and `CardProduct`: the card's balance
  comes back only when the card is closed. Leave such a card out of the
  sources of a transfer; `client.cards.transfer()` from it is refused with
  409 `balance_on_close_only` before any money moves.
- `card_amount` on `HistoryItem`: what left the card in the card's currency,
  with and without a conversion. On a card operation `fee` is now the
  provider's fee inside `card_amount`, when the provider names one. `amount`
  and `counter_amount` keep their meaning.
- `CardFeeKind` gains `provider`: a card provider's fee the card could not
  cover, owed by the user like the platform's own card fees.

## [0.9.10] — 2026-12-16

Works with every platform version in `SUPPORTED_MEISTER`; the additions below
need platform 0.9.10.

### Added

- Identity verification. `client.verification.get()` gives the user's level,
  the state of the latest check and what each level opens and needs;
  `client.verification.start(level?)` returns the link to the provider's
  page. A feature used without its level throws `VerificationRequiredError`
  with the level in `requiredLevel` (`isVerificationRequired` tells it
  apart). Card products and funding methods carry `required_level` and
  `verification_needed`, so a cabinet can lead to the check instead of
  hiding the item.
- The consents a check needs: `client.consents.text(kind)` with the tenant's
  documents and whether the consent still stands, `allowVerification()`,
  `requestCode()` and `signBiometrics({ challengeId, code })`, and the
  constants `VERIFICATION_CONSENT` and `BIOMETRIC_CONSENT`. The README shows
  the order: consent, biometric consent with a code, then the check.
- `client.cards.walletLink(id)` returns a link that adds the card to Apple
  Pay or Google Pay, with its expiry. `mobile_wallets` on `Card` and
  `CardProduct` says whether to show the button. The provider does not
  confirm that the card reached the wallet, so do not show "card added".
- `hidden` on `Card` and in `UpdateCardInput`: a user hides a card from the
  main list without closing it. `client.cards.list()` still returns hidden
  cards; show them in a section of their own.
- `client.cards.get()` returns `CardDetail`, which adds `holder_name` and
  `billing_address` without a call to the card provider and without
  spending a reveal. They match what `client.cards.reveal()` shows.

## [0.9.8] — 2026-12-02

### Fixed

- A run of 16 to 19 digits in a campaign tag counts as a card number only
  when it starts with 2 to 6 and passes the checksum. A 19-digit Yandex
  Direct ad id that happened to pass the checksum used to drop
  `utm_content` about one time in ten; it is now kept.

## [0.9.7] — 2026-12-02

### Changed

- `CardStatusSource` has a fourth value, `organization`: the organization
  that issued the card froze it. The holder cannot unfreeze such a card,
  only the organization or support can, so do not offer the button. Meister
  0.9.7 reports it; older versions never do.
- The description of `cards.freeze()` no longer says a holder can undo an
  operator's freeze. Meister refuses that, and always did.

## [0.9.6] — 2026-12-01

### Fixed

- Page views keep an ad tag whose ids are joined with `|`, `:`, `,`, `;`,
  `=` or `/`. Yandex Direct's `utm_content` template
  (`gid|{gbid}|aid|{ad_id}|…`) used to read as one long token, so the tag
  was dropped before it reached Metrica. E-mail addresses, phone numbers,
  card numbers and tokens are still dropped, wherever they sit in the tag.

## [0.9.4] — 2026-12-01

### Fixed

- `verifyWebhook` and `computeSignature` work with a Node `Buffer` again.
  A small `Buffer` (the body `express.raw()` hands you, or anything from
  `Buffer.from` or `Buffer.concat`) usually sits inside a larger shared
  memory block, and the SDK signed that whole block instead of the body.
  Valid webhooks were rejected and `computeSignature` returned the wrong
  value. A string, a `Uint8Array` or an `ArrayBuffer` always worked.

### Changed

- The SDK needs Node 20 or later. Node 18 only has Web Crypto behind a flag,
  so webhook verification never ran on it out of the box, and Node 18 no
  longer gets security fixes.

## [0.9.0] — 2026-11-26

### Added

- Session recording on public pages. With `posthog.sessionRecording: true`
  PostHog now records the site too, and a visit from the home page through
  sign-up into the cabinet is one recording. On public pages every input is
  masked and the page text is kept; in the cabinet and the Mini App all text
  and every input stay masked. A zone change switches the masking without
  stopping the recording. If the SDK can't tell which zone the page is in, it
  masks everything.
- `ZONE_ATTRIBUTE` (`data-analytics-zone`): put it on the cabinet layout's
  root and text inside it is masked from the first render, even if
  `setAnalyticsZone` comes late. `MASK_TEXT_CLASS` (`ph-mask`) masks an
  element's text on every page, for a header that shows the user's e-mail or
  balance.
- `Branding.status_url`: the address of the deployment's status page, when
  it has one (platform 0.9.0 and later). Show a "Status" link only when it is
  set.
- `setAnalyticsConsent(granted)`: a refusal in an open tab stops the
  recording, opts PostHog out and silences Metrica; agreeing again resumes
  them. `initAnalytics({ consent: false })` loads nothing until then.

### Fixed

- `client.ready()` throws again while the platform is down. The edge in
  front of it now answers such requests with a 503 of its own instead of a
  502, and the SDK took that answer for a degraded platform with an unknown
  version. The platform's own degraded answer is read as before.
- `ApiError.retryAfterSeconds`: how long the server asked to wait before
  trying again, when it said so. The SDK doesn't retry by itself.

### Changed

- Call `setAnalyticsZone("cabinet")` before the cabinet renders. Text the
  recorder already saw on a public page stays readable in the recording, so
  mark anything personal that stays on screen across the move with
  `ph-mask` or `ph-no-capture`.

## [0.8.5] — 2026-11-25

### Added

- A card order takes a promo code for top-ups. Where the way of paying has its
  fee in the exchange rate (SBP usually does), the code lowers that fee, after
  the user's plan. `CardOrder.rate` and `CardOrderQuote.rate` (type
  `CardOrderRate`) say what the order was priced with: `effective_rate`,
  `fee_bps`, `list_fee_bps`, `fee_kind` and `promo_code`. `rate` is `null` when
  the payment is in the card's currency. A code whose minimum is above the
  money that goes onto the card comes back `rejected` with
  `reason: "below_minimum"` and a `message` to show. Needs platform 0.8.5;
  older platforms leave `rate` out.

### Changed

- Types regenerated from platform 0.8.5.

## [0.8.4] — 2026-11-25

### Added

- `UserSubscription.tier_icon_url`: the picture the operator gave the plan,
  WebP or SVG, or `null` when it has none. Needs platform 0.8.4; older
  platforms leave it out.
- `deposits.quote()` takes `promo_code`. Where a method's fee is in the rate
  (SBP, for one), the user's plan and a promo code with a percentage off the
  top-up fee lower that fee, and the quote is priced with it. The quote says
  so: `fee_bps` is the user's fee, `list_fee_bps` the method's before the
  discounts, `fee_discount` what they add to `credited_amount`, and
  `promo_code` the code the rate was priced with. The top-up made from the
  quote uses that code by itself. Needs platform 0.8.4.
- `FundingQuote.effective_rate`: the rate the user gets, fee and discounts
  included. Show it instead of working a rate out from the method's terms.
- `auth.confirmTotpSetupEmail({ challenge_token, code })` and
  `auth.resendTotpSetupEmail({ challenge_token })`, and the login stage
  `totp_setup_email_required`. From platform 0.8.4 a staff account can't
  connect an authenticator with its password alone: the first sign-in, and
  the one after a backup code, first sends a six-digit code to the account's
  e-mail. The right code answers `totp_setup_required` with the QR, as
  before. `TotpSetupEmailErrorCode` lists the errors of this step.

### Changed

- `auth.verifyTotp` resolves to `JwtIssued | TotpSetupEmailRequired`. A
  backup code never signed in: since platform 0.8.2 the server answers it
  with the start of connecting a new authenticator, and the SDK stored that
  answer as if it were a session. Now it stores nothing and hands the answer
  back; check `stage` before using `access_token`.

## [0.8.3] — 2026-11-24

### Fixed

- The SDK reports its own version again. 0.8.2 was tagged with the version
  constant still saying 0.8.1, so it was never published; 0.8.3 is the first
  published build with everything listed under 0.8.2.

## [0.8.2] — 2026-11-24

### Added

- `auth.requestPasswordSetup()` and `auth.confirmPasswordSetup({ challengeId,
  code, newPassword })`: an account that signs in with an e-mail code sets its
  first password. The first call sends a six-digit code to the account's
  address, the second sets the password with it. `User.has_password` says
  which form to show: "set a password" or "change the password". Needs
  platform 0.8.2.

### Changed

- On platform 0.8.2 a few calls can answer in ways they did not before:
  - `POST /me/cards/{id}/topup` and a card order paid from the wallet answer
    409 `payments_on_hold` while the account's payments are on hold, like new
    top-ups already do;
  - a transfer from an organization's card, and closing such a card with money
    on it, answer 409 `organization_card`;
  - a transfer between cards can return `transfer.status: "pending"` with
    HTTP 200: it finishes by itself, the money on the first card is set aside
    meanwhile;
  - a top-up quote made without `connector_slug` and `method` is refused when
    the chosen method has a price of its own. Ask for the quote with both.
    `metadata.expires_at` sent with a top-up is ignored.
- The generated types follow the platform 0.8.2 contract. `Readiness` now has
  the checks the platform has published since 0.8.1: `database`, `cache`,
  `ledger`, `queue`.

## [0.8.1] — 2026-11-23

### Changed

- `auth.linkEmail` is deprecated. On platform 0.8.1 and newer it always answers
  409 `email_change_needs_code`: the first e-mail of an account made in the
  Telegram Mini App is attached with a code, through `auth.requestEmailChange`
  and `auth.confirmEmailChange`, the same two calls that change an address.
- Password sign-in can answer 429 `too_many_attempts` after ten wrong
  passwords for one address in an hour. Sign-in with an e-mail code keeps
  working meanwhile.
- `auth.verifyEmailCode` may return `credentials_reset: true`: the code
  proved the mailbox of an account for the first time, and the password and
  linked sign-ins set before that were removed.

### Fixed

- Page views sent to Yandex Metrica and PostHog keep the ad tags as they
  arrived. Before, a campaign or ad id of 9 digits or more in `utm_campaign`
  or `utm_content` (`yd-123456789`, `{campaign_name}_{campaign_id}`) made the
  whole tag disappear, and `yclid` was sent as `:id`. Now `utm_source`,
  `utm_medium`, `utm_campaign`, `utm_content` and `utm_term` keep ids of any
  length, and the click ids (`yclid`, `ysclid`, `gclid`, `gbraid`, `wbraid`,
  `fbclid`, `ttclid`, `msclkid`, `rb_clickid`) go out exactly as they came,
  a 20-digit `yclid` included.
- A tag is still left out when it holds an e-mail address, a phone number
  written as one (`+7 900 …`, `8 (900) 123-45-67`), a card number or
  something that looks like a token, and a click id is left out when it has
  characters a click id never has. Every other parameter is filtered as
  before.

## [0.8.0] — 2026-11-21

The SDK now carries the same minor version as the platform it targets.

### Added

- `cards.quotePublic(input)` prices a card order before sign-in: product,
  payment method, currency, an extra load and a promo code go in; the price,
  the discount, the amount to pay and what the code does come back. Nothing
  is reserved and the code isn't used up. `cards.quote(input)` does the same
  for a signed-in person, with every condition of the code checked and bonus
  points counted.
- `expectedAmount` / `expectedCurrency` on a card order, in `cards.order`
  and in the `cardOrder` of a sign-in or sign-up. If the price changed since
  the person saw it, no payment is opened: the call fails with
  `price_changed`, and `priceChangedQuote(error)` returns the new price to
  show before they confirm again.

### Changed

- Works with platform (TKL) 0.8.0 and newer. `client.ready()` reports an
  older platform as incompatible.
- Types regenerated from platform 0.8.0.

## [0.6.14] — 2026-11-20

### Added

- The visitor's analytics ids travel with the payment, so the platform can
  report a payment, an issued card or a sign-up to the ad and analytics
  platforms after the person has left for the bank or Telegram. Once
  Metrica is loaded on a public page (that is, after the visitor agreed to
  analytics), `initAnalytics` asks it for the ClientID with `getClientID` and
  keeps it; Google Analytics' client id is read from the `_ga` cookie.
  `cards.order`, `deposits.initiate`, `auth.login`, `auth.register`,
  `auth.verifyEmailCode` and `auth.exchangeTelegram` send them by
  themselves; pass `analyticsIds` / `analytics_ids` to send others.
- `attribution.telegramStartParam(code)` builds the `startapp` value for a
  link from the site into the Mini App: the code, then `__` and a one-day
  token that carries the analytics ids across. Without ids it is just the
  code. `attribution.handoff(ids)` is the call underneath.
- `attribution.sendAnalyticsIds()` sends the ids for the signed-in account,
  for a visitor who agreed to analytics in the cabinet.
- `analyticsIds()`, `rememberAnalyticsIds()`, `forgetAnalyticsIds()` and
  `withAnalyticsIds()` for apps that handle the ids themselves.

### Changed

- `consents.setCookies({ analytics: false })` also forgets the analytics ids
  this browser kept.

Works with platform (TKL) 0.7.6 and newer, as before; the ids are used from
0.7.11 on, and an older platform ignores them.

## [0.6.13] — 2026-11-17

### Added

- `codes.validate` takes `product_id` for a card bought with a payment
  (`cards.order`, or `deposits.initiate` with `issue_card`). The code is then
  checked the way that purchase takes it: as a card issuance against the
  product's price when the code works on issuing a card, as a top-up
  otherwise. `discount.applies_to` says which, and `discount_value` is what
  comes off the card's price.
- `codes.validate` takes `paid_amount` and `paid_currency` for a top-up paid
  in another currency than it is credited in. A code's minimum may be set in
  either; with both amounts sent it is checked the way the top-up checks it.
- `deposits.initiate` and `cards.order` may answer 409 `payments_on_hold`: a
  payment on the account was not accepted and new ones wait until support
  sorts it out. Show the message as it comes and point the user to support.

### Changed

- A card in `pending_payment` is an order waiting for its payment, not a card
  yet: `last4` and the expiry are null until it is paid for and issued, and
  revealing, freezing, closing or renaming it answers 409 `card_pending`. Show
  it as "waiting for payment", without a way into the card's page.

## [0.6.12] — 2026-11-16

### Added

- `describeInitData()` in `@takeal/cusfront-sdk/telegram` says what is wrong
  with a Mini App's `initData` without showing it: the type and length, the
  names of the fields present, whether `hash`, `signature`, `auth_date` and the
  user id are there, how old `auth_date` is, and which check fails. Log it
  where a sign-in from Telegram is refused. Values, signatures and user fields
  never go into it.

### Changed

- The catalog shows a price in the currency the operator set it in, the same
  before and after sign-in. A signed-in user whose wallet holds another
  currency no longer sees it converted; `price.from_wallet` has what a
  purchase from the wallet costs. A card order paid in the price's currency
  costs exactly that price.

## [0.6.11] — 2026-11-13

### Added

- A card's details can be "being prepared" right after issuance, for issuers
  that show them only on their own page. `cards.reveal()` answers with
  `state`: `numbers`, `page` (`reveal_url`) or `pending`, and `Card.details_pending`
  says it on the card itself, so a client can show "Details are being
  prepared" without calling reveal. A pending reveal doesn't count against the
  reveal limit. Once the details are ready, reveals give the numbers as text
  again. `revealState()` tells the three answers apart for a raw response.

### Changed

- `SUPPORTED_MEISTER` is `>=0.7.6, <1.0.0`: platform 0.7.6 is where details can
  be "being prepared".

## [0.6.10] — 2026-11-13

### Added

- `cards.balance()` answers `pending` as well: top-ups the issuer has
  accepted and not confirmed yet. That money is never in `amount`, even
  when the issuer already shows it in its own balance, so show it next to
  the balance as on its way. Needs platform 0.7.5; an older
  platform leaves it out.

### Changed

- `Card.topups_pending` and `Card.topups_held` count top-ups paid straight to
  the card as well as top-ups from the wallet (platform 0.7.5).

## [0.6.9] — 2026-11-10

The package's links (repository, issues, changelog) point at the public mirror on GitHub,
https://github.com/TakealGroup/cusfront-sdk. No code changes.

## [0.6.8] — 2026-10-27

Works with platform (TKL) 0.6.13 up to, not including, 1.0.0: `SUPPORTED_MEISTER` is
`>=0.6.13, <1.0.0`, so the SDK keeps working with platform 0.7.0.

## [0.6.7] — 2026-10-27

Needs platform (TKL) 0.6.13 or newer: `SUPPORTED_MEISTER` is `>=0.6.13, <0.7.0`.

### Added

- `subscription.cancel()`: the person cancels their subscription in one
  step. What they paid for the current period comes back to the balance
  for the days not used; the answer says how much. Needs the platform's
  next release.
- `cards.reportLost(id, { kind, details })`: the user reports a card lost
  or stolen, at any time. The report is recorded with the server's time,
  which decides who pays for operations someone else made, and the card is
  frozen at its issuer; only support can unfreeze it. Resolves to a
  `Claim`. When the issuer can't be reached, `card_freeze` is `"pending"`
  and the report counts all the same. Needs the platform's next release.
- `claims`: dispute a card operation or complain with `create({ kind,
  description, cardId, transactionId })`, and follow every claim, lost and
  stolen cards included, with `list()` and `get(id)`: a `number` such as
  `C-000123`, a `status` (`open`, `in_review`, `resolved`, `rejected`) and
  support's answer in `resolution`. Needs the platform's next release.

### Changed

- `support`: a message the person wrote in Telegram keeps its formatting.
  Its `html` now carries it (bold, italic, code, links with their
  addresses), and `text` the plain words. An answer sent to the person's
  Telegram is `queued` until all of it got there and `failed` if it could
  not; it used to be `delivered` at once. Needs the platform's next
  release.

## [0.6.6] — 2026-10-23

### Added

- `support`: the chat with support. `list()` reads the conversation (oldest
  first, `before` for older pages) and its status, `send({ text, files })`
  writes with up to 10 files (a `File`, bytes or base64), `attachment(id)`
  downloads a file as a `Blob`. Answers come with ready, cleaned HTML in
  `html`. Needs the platform's support chat (0.6.12).
- `support.rate(id, { rating, comment })` and `rating_request` on the
  conversation: support asks how it went after closing a conversation it
  answered.

## [0.6.5] — 2026-10-21

Needs platform (TKL) 0.6.11 or newer: `SUPPORTED_MEISTER` is `>=0.6.11, <0.7.0`.

### Added

- `closeRequests`: close a card that still has money on it
  (`request(cardId)`), follow the refund (`list()`, `get(id)`, `forCard(cardId)`)
  through its statuses, and give an account or a card in the holder's own name
  when the money can't go back the way it was paid (`submitPayoutDetails`).
- `debt.get()` and `debt.owedIn(currency)`: what the person owes for card fees. Quotes, card orders and the card
  top-up terms show the part of a payment that goes to the debt
  (`debt_withheld`, `debt`).
- The card catalogue carries each product's `tariff` (fees per payment, per
  declined payment and per cash withdrawal) and `holder_data_required`.
- `consents.allowHolderData()`, `consents.allowDisputeDocuments({ cardId })`
  and `consents.stands(kind)`, with the `HOLDER_DATA_CONSENT` and
  `DISPUTE_DOCUMENTS_CONSENT` constants. A product with
  `holder_data_required` issues a card only with that consent; send it with
  the order (`consents: ["holder_data_transfer"]`) or give it beforehand.
- Cards show `in_transit` (a closed card's balance on its way to the card that
  replaced it), `reissued_from_card_id` and `reissued_to_card_id`.
- History kinds `closed_card_balance`, `card_fee` and `debt_payment`.

### Changed

- `CardLoadStatus` has every status the platform sends: `waiting`, `stalled`,
  `refunding` and `refunded` besides `pending`, `succeeded` and `failed`. A
  top-up the card never got goes back to where it was paid from.
- `consents.set()` takes `{ channel, cardId }` as its third argument; a bare
  channel string still works.
- `types.gen.ts` is regenerated from the platform's spec.

## [0.6.4] — 2026-10-20

Needs platform (TKL) 0.6.9 or newer: `SUPPORTED_MEISTER` is `>=0.6.9, <0.7.0`.

### Added

- `auth.requestEmailCode({ email })` and `auth.verifyEmailCode({ challengeId,
  code, … })`: signing in with a six-digit code sent to the e-mail, no
  password. An address with no account gets one when the code comes back
  (`account_created: true`); an account that has a password can use either
  way. `verifyEmailCode` takes `cardOrder`, `consents` and `promoCode`, so a
  card bought from the site needs only the address and the code before the
  payment page. The session carries `card_order`, or `card_order_error` when
  no payment was opened.

## [0.6.3] — 2026-10-20

Needs platform (TKL) 0.6.8 or newer: `SUPPORTED_MEISTER` is `>=0.6.8, <0.7.0`.

### Added

- `cards.order({ productId, method, … , idempotencyKey })`: a card bought in
  one step. The API prices it in the payment's currency, locks the rate and
  opens the top-up that issues the card; send the user to
  `order.deposit.redirect_url`.
- `auth.register` takes `cardOrder`: the card is ordered right after the
  sign-up, with its consents. The session then carries `card_order`, or
  `card_order_error` when the order could not be placed (the account exists
  either way).

## [0.6.2] — 2026-10-18

Needs platform (TKL) 0.6.7 or newer: `SUPPORTED_MEISTER` is `>=0.6.7, <0.7.0`.
Everything below talks to endpoints that exist from that version on.

### Added

- Consents: `auth.register` takes `consents` and `consent_channel`,
  `auth.exchangeTelegram` takes `consents` and `consentChannel` for a new
  account, and `cards.create` (with the `issue_card` block of
  `deposits.initiate`) takes `consents` and `consentChannel`. The server
  records each one with the version of its documents in force.
- `client.consents`: `get()`, `set(kind, given)` for the optional consents,
  and `setCookies({ analytics })` for the cookie banner, signed in or not.
  Also as `@takeal/cusfront-sdk/consents`.
- `client.receipts`: `list({ refId })` and `get(id)`, a numbered receipt for
  every payment. Also as `@takeal/cusfront-sdk/receipts`.
- `auth.requestEmailChange` and `auth.confirmEmailChange`: an email change
  confirmed by a code sent to the new address.

### Changed

- `auth.linkEmail` is for the first address of an account made in the Mini
  App only; an account with a real address gets 409
  `email_change_needs_code` and changes it in two steps instead.
- `SUPPORTED_MEISTER` narrowed to `>=0.6.7, <0.7.0`; `client.ready()` warns
  on an older deployment.

## [0.6.1] — 2026-10-12

Needs platform (TKL) 0.6.4 or newer: `SUPPORTED_MEISTER` is `>=0.6.4, <0.7.0`.
The card states, the SBP method and the priced quotes below exist from that
version on.

### Added

- Card states `pending` (the issuer took the order and has not issued the
  card yet) and `terminating` (closing, the balance comes back later), and
  the fields that go with them on `Card`: `status_source` (`holder`,
  `operator` or `provider`; a `provider` freeze is lifted through the
  issuer's support, so the README says not to offer "unfreeze" then),
  `card_form` (`virtual` or `physical`), `close_blocked`, `topups_pending`
  and `topups_held`.
- Top-up statuses `stalled`, `returned` and `written_off` on `CardTopUp`
  (`CardTopUpStatus`), and what a `pending` top-up means for the balance.
- `cards.reveal()` may return `reveal_url` instead of the numbers, for
  issuers that show them on a page of their own; `pan` and `cvv` are empty
  then. The README shows the frame. The response also carries the
  `cardholder` the issuer knows.
- `cards.setPin(id, { pin })` for physical cards (`POST /me/cards/{id}/pin`).
- README: the `card_otp` notification's `purpose` (`payment` or `wallet`), and
  a table of the error codes the card screens meet, with `provider_unavailable`
  explained as "the action failed, the card itself keeps paying".

- Deposits by SBP: the `sbp` method, `fundingOptions()` with `method_terms`
  per method (currency, fee and its kind, quote lifetime, limits),
  `deposits.quote({ amount, currency, connectorSlug, method })` priced on
  the method's terms with `fee_kind` and `fee_bps` in the answer, the
  deposit status `expired` and `expires_at` on the deposit. The README walks
  through a rouble top-up and how to show the rate.

### Changed

- Types regenerated from the platform API that carries the above.
- `SUPPORTED_MEISTER` narrowed to `>=0.6.4, <0.7.0`; `client.ready()` warns
  on an older deployment.

## [0.6.0] — 2026-10-04

### Changed

- Works with platform (TKL) 0.6: `SUPPORTED_MEISTER` is now
  `>=0.5.0, <0.7.0`, and `client.ready()` no longer warns on a 0.6
  deployment.

## [0.5.0] — 2026-09-29

First release with a version of its own: from here the SDK version no longer
follows the platform tag. Works with platform (TKL) `>=0.5.0, <0.6.0`
(`SUPPORTED_MEISTER`). 0.4.0 was never published; everything since 0.3.21 is
listed here.

### Added

- `client.ready()`: calls `GET /ready` and says whether the deployment runs a
  platform version this SDK supports (`compatible`, `platformVersion`,
  `supportedMeister`, `warning`, plus `healthy`, `status` and the raw body).
  A 503 from a degraded platform is returned, not thrown. New exports
  `SUPPORTED_MEISTER` and `satisfies()`, types `ReadyInfo` and `ReadyBody`.

- Analytics: `@takeal/cusfront-sdk/analytics` (also exported from the root).
  `initAnalytics({ zone, posthog, metrika })` with three zones: `public`
  (autocapture with texts, heatmaps, Yandex Metrica without Webvisor),
  `cabinet` and `miniapp` (no element texts, every input and all text masked,
  recordings only with `sessionRecording: true`, never Metrica). `track()`
  takes names from a fixed list and sends them to PostHog, and the two
  sign-up goals to Metrica on public pages. `page()`, `identify()`,
  `resetAnalytics()`, `setAnalyticsZone()`, `posthogDistinctId()` for
  `auth.register`. Every event passes one filter (`sanitizeUrl`,
  `sanitizeProperties`) that cuts ids from addresses and drops e-mails,
  phones and names. No new dependencies: PostHog and Metrica load only when
  configured.

- Promo and referral codes: `auth.register({ code })` and
  `auth.exchangeTelegram({ code })` (a `startapp` code is read by the server
  too) return `code_result`; `promoCode` on `cards.create` and `promo_code`
  on `deposits.initiate`, and a deposit carries `promo_code`. New
  `client.codes.validate()`, `client.referral.get()` (code, link, invited
  friends without personal data, rewards) and `client.subscription`
  (`get()`, gifts included, and `setPromoCode()` for the monthly fee).
  Sub-exports `@takeal/cusfront-sdk/codes`, `/referral`, `/subscription`.

- Top-ups straight onto a card: `deposits.initiate` takes `card_id` (an
  existing card) or `issue_card` (a new card issued with its first top-up,
  the fields of `cards.create`). A deposit carries `target`,
  `card_load_status`, `card_load_error`, `card_amount`, `card_commission`,
  `issues_card`, `issue_fee` and `returned_to_wallet_at`.
  `deposits.quote` takes `card_id` or `target_currency` to price a top-up in
  the card's currency. New `client.fundingOptions.list()`: each funding
  connector with where its top-ups may land and the methods it takes.
  Sub-export `@takeal/cusfront-sdk/funding-options`.

- Bonuses: `client.bonus.get()` (balance, where bonuses can go, credits,
  history) and `client.bonus.preview()` ("was / now" for a price, worked out
  on the server). `cards.create` takes `useBonus` and `bonusAmount` and
  returns `bonus` when bonuses paid part of the price; `deposits.initiate`
  takes `use_bonus` and `bonus_amount`, and a deposit carries `bonus_units`
  and `bonus_value`. History gets `bonus` entries. Sub-export
  `@takeal/cusfront-sdk/bonus`.

- "Remember me": `auth.login({ remember: true })` (and `verifyTotp`,
  `verifyOtp`, `completeTotpSetup`, `register`) keeps the remember token
  the API returns in a `rememberStore` (localStorage `takeal_remember` by
  default). A 401 then renews the session once by itself and repeats the
  call; `auth.refresh()` does it on demand, e.g. on app start. The token
  only works from the browser that signed in.

### Changed

- `auth.signOut()` now also ends the session and the remembered sign-in on
  the server (`POST /auth/logout`), then clears both tokens.

- `client.documents`: `list({ category?, folderId?, tag?, locale?, q?, page?, perPage? })`,
  `tree({ category? })` for a sidebar, `tags()`, `get(slug, { at? })`,
  `versions(slug)` and `version(slug, n)`. Blog posts, the knowledge base
  and legal pages in one tree; the calls work before sign-in and show more
  with a session. Each document carries `category`, `path`, `read_scope`,
  `version`, `effective_from` and `site_path`.

### Deprecated

- `client.blog`: the blog is a category of Documents now. Use
  `client.documents.list({ category: "blog" })` and `client.documents.get(slug)`.
  The old API paths answer for one more release.

- `client.history.list({ cardId?, cursor?, limit?, lang? })` and
  `client.history.all()`: everything that happened to the user's money in
  one list, newest first. Card payments (declines too, with the reason in
  plain words), refunds, card issuance with its fee, card top-ups,
  transfers between the user's cards as one entry, wallet top-ups with the
  conversion and the rate, fees and corrections. `kind`, `status` and
  `direction` stay open strings, so a kind added later doesn't break a
  build.

- `client.attribution`: `touch()` records a visit (no session needed; a
  visit with nothing new is not stored), `status()` says whether to ask
  "how did you hear about us", `answerSurvey()` answers it once.
- `anonymousKey()` keeps the visitor's anonymous id in a cookie and in
  `localStorage` for a year and restores one from the other; in the
  Telegram Mini App it is `tg:<telegram id>`. `currentTouch()` reads the
  page address, the referrer, the Mini App's start code and the Metrica
  and Google Analytics cookies.
- `auth.register({ attribution })` and `auth.exchangeTelegram({ attribution })`
  credit the new account with the visitor's touches and analytics ids.

- The product card on `CardProduct`: `tagline` (one line under the name),
  `benefits` (selling points, in order) and `tile_image_url` (a picture for
  the tile; fall back to `design.image_url` when `null`). Both
  `listProducts()` and `catalog()` carry them.

### Changed

- `listProducts()` and `catalog()` come in the order the operator arranged
  the storefront. `is_default` still marks the product issued when none is
  chosen, but it is no longer necessarily the first item.
- `price.currency` is the currency the buyer pays in: for a signed-in user
  their wallet currency, converted the way issuance charges it; in the
  public catalog the currency the operator priced the card in. It may
  differ from `CardProduct.currency`, the currency the card is held in.
- `price.label` is always the platform's own wording of the fee line.

## [0.3.21] — 2026-09-21

Checked against platform `v0.3.21`.

### Changed

- A card is issued for its product price alone. `CreateCardInput.initial_amount`
  is deprecated and no longer sent (the API ignores it); the balance a card
  starts with, when its product includes one, is part of the price and shown
  as `CardProduct.starting_balance`. Load money afterwards with `cards.topUp()`.

## [0.3.20] — 2026-09-21

Checked against platform `v0.3.20`.

### Added

- `client.cards.topUpTerms(id)` and `client.cards.topUp(id, { amount, idempotencyKey })`:
  a user moves money from the wallet onto their own card
  (`GET` / `POST /me/cards/{id}/topup`). The result carries the card, its new
  balance and the wallet balance. Types `TopUpTerms`, `TopUpInput`,
  `CardTopUp`, `TopUpResult`.

## [0.3.18] — 2026-09-20

Checked against platform `v0.3.18` (API `0.3.18`).

### Added

- `client.cards.catalog()`: the card catalog without a session
  (`GET /card-products`), for a landing page or the cabinet before sign-in.
  Same shape as `listProducts()`, list prices, cacheable for a minute.

### Changed

- `InitiateDepositInput.metadata` documents the two cross-connector keys:
  `return_url` for the post-3DS return, and `mock_scenario` on test
  deployments (`happy`, `pending`, `redirect`, `fail`). The `redirect`
  scenario now lands on a hosted page that approves or declines and comes
  back to `return_url`, so the whole redirect path can be built against the
  mock.

## [0.3.12] — 2026-09-16

Checked against platform `v0.3.12`.

### Changed

- `client.cards.reveal(id)` takes no re-auth: the signed-in session is enough
  (the API stopped asking for the password and the TOTP code). The old
  `RevealCardInput` argument is still accepted and ignored; it is deprecated
  and goes away in the next major.
- `Card` no longer carries `connector_slug` and `provider_reference`: the API
  keeps those for operators. `product` and `design` say what a holder needs.

## [0.3.7] — 2026-09-16

Checked against platform `v0.3.7` (API `0.3.6`, nothing in the end-user
surface changed between the two).

### Added

- `CardDesignRef.image_url_back`: the back of the card, when the design has
  one (`null` or absent for a one-sided design — show the front on both
  sides). The default design's back is `/card-designs/default.svg?side=back`.
  Pass it through `client.assetUrl()` like `image_url`.
- `CardOtpData` and `isCardOtp(item)` for the `card_otp` inbox item: the
  confirmation code the issuer sent for a 3-D Secure payment (`purpose:
  "payment"`) or for adding the card to Apple Pay / Google Pay (`purpose:
  "wallet"`), with the merchant, amount, card last four and
  `expires_in_minutes`.

### Changed

- Types regenerated from the `v0.3.6` API: card designs are two-sided and
  WebP only; `PATCH /me/cards/{id}` also accepts the designs a deployment
  offers on every product. `client.cards.update(id, { designId })` is the
  helper for that; there is no reissue.

## [0.3.0] — 2026-09-15

### Added

- `client.notifications` (sub-export `@takeal/cusfront-sdk/notifications`):
  the inbox and notification preferences. `list({ cursor?, limit?,
  unreadOnly?, category? })`, `unreadCount()`, `markRead(id)`,
  `markAllRead(before?)`, `remove(id)`, `getPreferences()` and
  `setPreferences({ primary_channel?, categories?, locale? })`. Types
  `InboxItem`, `NotificationPage`, `NotificationPreferences`,
  `NotificationCategory`, `NotificationChannel`.
- `client.devices` (sub-export `@takeal/cusfront-sdk/devices`): `list()`,
  `register(input)`, `remove(id)`, plus `registerWebPush(registration,
  { label?, vapidPublicKey? })` and `unregisterWebPush(registration,
  { deviceId? })`, which subscribe or unsubscribe the browser and keep the
  device list in step. Types `Device`, `DeviceKind`, `DevicePlatform`,
  `RegisterDeviceInput`, `RegisteredDevice`.
- `createClient({ client: { platform, version? } })`. Every request now
  carries `X-Takeal-Client: <platform>; <version>`. `platform` is detected
  when omitted (`telegram-miniapp` inside Telegram, `pwa` when installed,
  `web` otherwise); `version` defaults to the SDK version. The resolved
  descriptor is readable as `client.client`; `SDK_VERSION`,
  `detectClientPlatform` and `CLIENT_HEADER` are exported from the root.
- `@takeal/cusfront-sdk/telegram`: the Mini App helpers announce
  `telegram-miniapp` and, after a successful exchange, register the app as a
  `telegram_miniapp` device (best-effort; `registerDevice: false` skips it).
- `useNotifications(opts?)` and `useUnreadCount({ pollMs? })` in
  `@takeal/cusfront-sdk/react`. The badge count refreshes on an interval and
  on a `{ type: "takeal:push" }` message from the service worker;
  `PUSH_MESSAGE_TYPE` carries the string.

- Card catalog: `client.cards.listProducts()` and `client.cards.getProduct(id)`
  return the cards a user can order (`CardProduct`: name, description, type,
  currency, artwork, the designs to choose from, the issuance price after the
  user's subscription discount, free-form `features`).
- `client.cards.create()` takes `productId`, `name` and `designId`; with a
  `productId`, `type` is optional. `client.cards.update(id, { name?, designId? })`
  renames a card or changes its design.
- `Card` gains `name`, `design` and `product`.
- `client.assetUrl(url)` and the standalone `resolveAssetUrl(baseUrl, url)`
  turn the image URLs the API returns (absolute, or relative to the API origin
  like the default card design) into ones a browser can load.
- `useCardProducts()` in `@takeal/cusfront-sdk/react`.
- `client.auth.exchangeTelegram()` takes `provision` (default `true`). With
  `provision: false` an unknown Telegram id resolves to `{ stage: "unknown" }`
  instead of creating an account, so a Mini App can ask the user whether to
  create one or attach the Telegram to an account they already have.
- `client.auth.linkTelegram({ initData, email, password })` attaches the
  Telegram account behind `initData` to an existing email + password account
  and signs in. Same envelope as `login`; the JWT is stored.
- `client.me` (sub-export `@takeal/cusfront-sdk/me`): `linkTelegram(initData)`
  and `unlinkTelegram()` for a signed-in user.
- `User.telegram` — `{ username, linked_at }` or `null`.
- `@takeal/cusfront-sdk/telegram`: `provision` in the options of
  `fromInitData` / `fromTelegramWebApp`; a new `exchangeInitData()` that
  returns `{ client, session }` for apps that want to branch on the outcome;
  `TelegramUnknownError` (carries `initData`), thrown by `fromInitData` /
  `fromTelegramWebApp` when `provision: false` is set and the Telegram id
  has no account.

### Deprecated

- `client.push` (`enable`, `disable`, `save`, `remove`, `status`): the
  endpoint keeps working as an alias over Web Push devices, but new code
  should call `client.devices.registerWebPush` / `unregisterWebPush`.
- `client.subscriptions`: announcement channels are now the `marketing`
  category of the notification preferences. The endpoint keeps working; use
  `client.notifications.setPreferences({ categories: { marketing: { ... } } })`.

### Changed

- `exchangeTelegram()` is typed to return `JwtIssued | TelegramUnknown` when
  `provision` is passed as a `boolean`. Calls without `provision` (or with
  `provision: true`) keep returning `JwtIssued`, so existing code compiles
  unchanged.

## [0.2.8] — 2026-09-13

The version number now matches the Takeal platform release the SDK was
checked against, so this release jumps from 0.1.0 to 0.2.8 (platform tag
`v0.2.8`).

### Changed

- **API paths are versioned.** Every request now goes to `/v1/...`
  (`/v1/auth/login`, `/v1/me/deposits`, …); the SDK adds the prefix itself,
  so `baseUrl` stays the bare API origin and resource calls are unchanged.
  Only `/ready` and `/branding` remain unversioned. The API answers the old
  unversioned paths with `410 Gone`, so 0.1.0 no longer works against it.
- The npm page links to the repository with a plain `https://` URL.

### Added

- `client.auth.register()` creates an account and signs it in. Takes an
  optional `wallet_currency`.
- `client.auth.completeTotpSetup()` finishes a `totp_setup_required` login
  and returns the ten one-time backup codes.
- `client.auth.changePassword()`. The account's other sessions are signed out.
- `client.sessions`: `list()`, `revoke(jti)` and `revokeOthers()`.
- `client.push`: `status()`, `save()`, `remove()`, plus `enable(registration)`
  and `disable(registration)`, which subscribe or unsubscribe the browser and
  update the server in one call.
- Sub-exports `@takeal/cusfront-sdk/wallet`, `/sessions` and `/push`. Auth
  types (`User`, `LoginResponse`, `Session` and the rest) are exported from
  the package root.

- `client.blog.list()` / `client.blog.get(slug)` — public posts returned as
  structured blocks (`body_blocks`) plus raw Markdown, so a site renders them
  in its own components instead of fighting server-side HTML.
- `client.subscriptions.get()` / `.set(channels)` — the user's announcement
  channels, with `available` reflecting what the deployment can deliver.
- `client.deposits.quote()` + `quote_id` on `initiate()` — cross-currency
  top-ups now execute against a rate-locked quote (the wallet holds a single
  local currency; the API converts on funding). `Deposit` gains
  `quote_id` / `fx_rate` / `fx_spread_bps` / `credited_currency` /
  `credited_amount`.
- `client.branding.get()` — fetches the deployment's public runtime brand
  config (`GET /branding`): platform / portal names, logo, favicon and the new
  `wallet_label` (how the end-user's balance is called, e.g. "Acme Wallet").
- `BrandConfig.walletLabel` — build-time fallback for the same label.

### Changed

- Docs: "master balance" wording replaced by "wallet balance" everywhere. No
  API field names changed.
- Generated types refreshed from the current API spec (card-transaction
  billing fields, issuing metrics, branding). `refresh-types` now scrubs
  internal references from doc comments before generating.

## [0.1.0] — 2026-08-25 — first public release

Initial release of the typed client for the Takeal end-user API.

### Added

- `createClient({ baseUrl, brand?, tokenStore?, fetch?, validate? })` — the
  entry point; resources hang off the returned client.
- **Auth** (`client.auth`) — staged login (`login` → optional `verifyTotp` /
  `verifyOtp` / `switchMethod`), `me`, `signOut`. JWT auto-stored on success.
- **Deposits** (`client.deposits`) — `initiate` / `get` / `list` / `refund`
  (money in via a funder connector), with `Idempotency-Key` support.
- **Cards** (`client.cards`) — `create` / `get` / `list` / `balance` plus the
  ownership-gated `freeze` / `unfreeze` / `terminate`, and the security-gated
  `reveal` (re-auth with password + optional TOTP).
- **Balance** (`client.balance`) — per-currency wallet balance lookup.
- **Telegram Mini App** (`@takeal/cusfront-sdk/telegram`) — `fromTelegramWebApp`
  / `fromInitData` exchange a Telegram-signed `initData` for an authenticated
  client; `parseInitData` / `assertWellFormed` helpers; `client.auth.exchangeTelegram`
  + `client.auth.linkEmail` for the auto-provision-then-attach-email flow.
- **Webhooks** (`@takeal/cusfront-sdk/webhooks`) — isomorphic, no-network
  HMAC-SHA256 signature verifier (`verifyWebhook`).
- **React** (`@takeal/cusfront-sdk/react`) — optional `ClientProvider` +
  `useMe` / `useDeposits` / `useCards` / `useBalance` hooks (React is a peer dep,
  never bundled).
- Pluggable token storage (`defaultBrowserStore` / `inMemoryStore` / custom
  `TokenStore`), typed `ApiError` / `NetworkError`, and runtime `BrandConfig`
  for whitelabel theming.
- Dual ESM + CJS builds with `.d.ts` types; per-resource sub-entrypoints for
  tree-shaking.

[Unreleased]: https://github.com/TakealGroup/cusfront-sdk/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/TakealGroup/cusfront-sdk/releases/tag/v0.1.0
