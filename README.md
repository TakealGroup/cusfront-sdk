# @takeal/cusfront-sdk

Typed TypeScript client for the **Takeal end-user API**: sign-up and login, wallet, deposits, cards, sessions, the notification inbox, devices and webhook signature verification.

The SDK powers any end-user client app on top of a Takeal deployment: a PWA, a Capacitor-wrapped mobile app, a Telegram Mini App, or anything else that talks to the `/auth/*` + `/me/*` surface. One client, runtime brand swap, zero runtime deps in the core.

> **Versioning:** the SDK version matches the Takeal platform release it was checked against (SDK 0.2.8 goes with API release v0.2.8). Until 1.0, a minor version can break things; read the [changelog](./CHANGELOG.md) before upgrading.

## Install

```sh
pnpm add @takeal/cusfront-sdk
# optional peer dep for runtime validation
pnpm add zod
```

Native `fetch` is required. Node ≥ 20, modern browsers, Bun, Deno, and React Native ≥ 0.74 (Hermes) all ship it out of the box. For older runtimes inject a polyfill via `createClient({ fetch })`.

## Quick start

```ts
import { createClient } from "@takeal/cusfront-sdk";

const client = createClient({
  baseUrl: "https://api.your-deployment.example.com",
  brand: {
    name: "Your Brand",
    logoUrl: "/logo.svg",
    primaryColor: "#0047AB",
  },
});

const result = await client.auth.login({
  email: "user@example.com",
  password: "secret",
});

if (result.stage === "jwt") {
  // Authenticated — JWT auto-stored.
  const me = await client.auth.me();
  console.log("hello", me.email);
} else if (result.stage === "totp_required") {
  // Step-up required. Prompt the user for their TOTP code,
  // then call client.auth.verifyTotp({ challenge_token, code }).
} else if (result.stage === "totp_setup_email_required") {
  // A staff account has to connect an authenticator first, and the password
  // alone is not enough: a code went to result.destination_hint. Ask for it
  // and call client.auth.confirmTotpSetupEmail({ challenge_token, code });
  // client.auth.resendTotpSetupEmail({ challenge_token }) sends a new one.
  // The answer is the totp_setup_required stage below.
} else if (result.stage === "totp_setup_required") {
  // Show result.otpauth_url as a QR code, then call
  // client.auth.completeTotpSetup({ challenge_token, code }) and show the
  // backup_codes it returns. They are never sent again.
}
```

New users sign up with `register`, which also signs them in (or with no
password at all, by a code from the e-mail; see below):

```ts
await client.auth.register({
  email: "user@example.com",
  password: "a-long-Passw0rd",
  wallet_currency: "EUR", // optional; must be offered by the deployment
});
```

## Choosing a card

The API publishes a catalog of the cards a user can order, and the client
walks it from the list to the issued card:

```ts
// 1. The catalog: what the user can order, in the order the operator
//    arranged the storefront. `is_default` marks the product issued when
//    the user does not choose; it can sit anywhere in the list.
const products = await client.cards.listProducts();
// Before sign-in (a landing page), the same list at list prices:
// const products = await client.cards.catalog();

for (const p of products) {
  // The tile: the operator's picture when there is one, the card design
  // otherwise. `image_url` is absolute for uploaded designs and a path
  // relative to the API for the deployment default; `assetUrl` handles both.
  const img = client.assetUrl(p.tile_image_url ?? p.design.image_url);

  // Price after the user's subscription discount; `null` means free.
  // `price.currency` is the currency the operator set the price in, the same
  // before and after sign-in; it need not be the currency the card is held
  // in. `price.from_wallet` is the price from the wallet, when that differs.
  const price = p.price
    ? p.price.discount_bps > 0
      ? `${p.price.amount} ${p.price.currency} (was ${p.price.base_amount}, ${p.price.discount_bps / 100}% off)`
      : `${p.price.amount} ${p.price.currency}`
    : "free";

  // The product card: name, one-line tagline, selling points, description.
  console.log(p.name, p.tagline, p.benefits, p.description, p.card_type, p.currency, price, img);
}

// 2. Issue from a product. `type` and `issuer_slug` are no longer needed:
//    the product settles both. The user picks a name and, when the product
//    offers a choice, one of `p.designs`.
const product = products.find((p) => p.is_default) ?? products[0];
const card = await client.cards.create({
  productId: product.id,
  name: "Groceries",
  designId: product.designs[0]?.id ?? null, // null = the product's default design
  initial_amount: "50.00",
  currency: product.currency ?? "USD",
  idempotencyKey: crypto.randomUUID(),
  customer: { email: "user@example.com", first_name: "Alice", last_name: "Tester" },
});

// The card carries what was chosen.
card.name;                              // "Groceries"
client.assetUrl(card.design.image_url); // ready for <img src>
card.product;                           // { id, name } or null for older cards

// 3. Rename or change the design later.
await client.cards.update(card.id, { name: "Coffee" });
await client.cards.update(card.id, { designId: null });
```

`cards.getProduct(id)` fetches one entry. `product.features` is a free-form
object the operator fills in (payment scheme, wallet support, load limits and
so on), so read the keys you need and ignore the rest. Names are 1 to 40
characters; a design outside the product's `designs` and an unknown or hidden
product are rejected with a 400 whose `code` says which check failed
(`invalid_name`, `design_not_allowed`, `unknown_product`, `product_mismatch`).

Calls without `productId` keep working as before: `type` is then required and
the deployment picks the product.

### Hidden cards

A user with many cards can hide the ones they don't need on screen. Hiding
only changes what your screens show: a hidden card pays, tops up, freezes,
closes and sends notifications like any other, and it can be hidden or
brought back in any status. The flag lives on the platform, so it is the same
on every device. `cards.list()` returns every card, hidden ones included;
split the list yourself:

```ts
const cards = await client.cards.list();
const shown = cards.filter((c) => !c.hidden);  // the main list
const hidden = cards.filter((c) => c.hidden);  // a "Hidden cards" section

await client.cards.update(card.id, { hidden: true });  // hide
await client.cards.update(card.id, { hidden: false }); // bring back
```

`hidden` is absent on platforms before 0.9.10; `!c.hidden` treats such cards
as shown.

### Card states

A card is not always ready the moment it comes back from `create()`:

```ts
switch (card.status) {
  case "pending":
    // The issuer took the order and has not issued the card yet. The price is
    // paid. Show "being issued", no numbers, no actions; the card turns
    // `active` by itself, or `failed` with the price back on the wallet.
    break;
  case "frozen":
    // Who froze it decides what the user can do. The issuer's own freeze
    // (a risk check, a lost-card report) is not the holder's to undo.
    if (card.status_source === "provider") {
      hideUnfreezeButton();
      say("The card was frozen by the issuer. The freeze is lifted through the issuer's support.");
    } else {
      showUnfreezeButton(); // cards.unfreeze(card.id)
    }
    break;
  case "terminating":
    // Closing. The balance comes back when the issuer is done: to the wallet,
    // or to the new card when the card was reissued (`reissued_to_card_id`).
    break;
}

if (card.close_blocked === "first_purchase_required") {
  // Hide "close": this card closes after its first purchase.
}
if (card.topups_pending) {
  // Money on its way to the card, in the card's currency. Show it next to the
  // balance; the balance itself has not moved yet.
}
if (card.topups_held) {
  // A top-up waited too long. The money is safe and support settles it; say
  // so instead of offering a retry.
}
if (card.card_form === "physical") {
  // Plastic: the numbers are on the card, and it takes a PIN (see below).
}
if (card.in_transit) {
  // A reissued card: what was left on the old one is on its way here.
  // stage "issuer": the old card's issuer hasn't returned it yet;
  // stage "loading": it has, and the money is being put on this card.
  // Show it next to the balance, not in it.
}
if (card.reissued_to_card_id) {
  // This card was replaced; link to the new one.
}
```

A card that stopped working before its term (the issuer closed its BIN, froze
or closed the card, the card broke) is reissued for free by support. The user
gets a new card on the same product with `reissued_from_card_id` pointing at the
old one, and the old card gets `reissued_to_card_id`. The old card's balance
follows once its issuer returns it: until then the new card carries it in
`in_transit`, and the history has a `closed_card_balance` entry, `pending` until
the money is on the new card. The user is told at each step (`card_reissued`,
`card_reissue_delivered`; `card_reissue_on_wallet` when the new card could not
take the money and it went to the wallet instead).

`status_source` is `holder`, `operator` or `provider`, or `null` for a card
whose status never changed. Trying to unfreeze a card the issuer froze answers
409 `card_locked`.

`resolveAssetUrl(baseUrl, url)` is the same helper as a standalone function,
exported from the package root, for code that has no client at hand.


## What a card costs

A card is issued for its product's `price`, nothing else is taken from the
wallet. Some providers insist on a starting balance; when the product has one
it is shown as `starting_balance` and is already part of the price. Everything
beyond that goes onto the card with `topUp()`.

## Topping up a card

Money moves from the wallet onto the user's own card in one call. Read the
terms first: they say whether the card can be topped up now, what the wallet
holds and the product's floor and cap for one top-up.

```ts
const terms = await client.cards.topUpTerms(card.id);
if (!terms.available) showError(terms.reason);

const { card: updated, card_balance, wallet } = await client.cards.topUp(card.id, {
  amount: "15.00",                 // in terms.currency
  idempotencyKey: crypto.randomUUID(),
});
```

Every error is a sentence the user can read (`error.message`): not enough in
the wallet (402), amount outside the floor or cap (400), card frozen or still
being issued (409), provider declined or unreachable (502/503, the wallet is
untouched).

Some issuers load a card a little later than they take the order. Then
`topup.status` comes back as `pending`: the wallet has paid, `card_balance`
has not moved, and the amount shows in `card.topups_pending`. It turns
`confirmed` on its own (the user gets a `card_topup` notification), or
`failed` with the money back on the wallet. A top-up that waits longer than
the deployment allows is `stalled` and shows in `card.topups_held`: support
finishes it, either back to the wallet (`returned`) or, when the issuer kept
the money, closed with a reason (`written_off`).

## Topping up a card directly

Some deployments let a top-up go straight onto a card, past the wallet, and
some have no wallet at all. Ask the API instead of hard-coding it:

```ts
const options = await client.fundingOptions.list();
// [{ slug, mode: "wallet" | "spool" | "mixed", targets: ["wallet", "card"],
//    methods: ["card", "crypto"], issue_card: true, method_terms: [...] }]
const direct = options.find((o) => o.targets.includes("card"));
```

An option is a funding connector or a route, a way to top up with several
connectors behind it. A route has a `name` to show, one method in `methods`
and one price; for a connector of its own `name` is `null`, so name it by its
methods. Either way its `slug` is what `funder_slug` takes. Which connector of
a route takes the payment is decided when the deposit is made, so
`deposit.connector_slug` is not on this list for such a deposit. Find a
deposit's option by the route first:

```ts
const option = options.find((o) => o.slug === (deposit.route_code ?? deposit.connector_slug));
```

Top up an existing card with `card_id`, or issue a new card with its first
top-up with `issue_card` (the fields of `cards.create`). The card's price
comes out of the top-up and the rest is its starting balance.

```ts
const deposit = await client.deposits.initiate({
  amount: "25.00",
  currency: "USD",
  method: "card",
  funder_slug: direct.slug,
  card_id: card.id,                 // or: issue_card: { productId, name }
  idempotencyKey: crypto.randomUUID(),
});
```

Paying in another currency than the card's needs a quote in the card's
currency first: `deposits.quote({ amount, currency, card_id })`, or
`target_currency` for a card that doesn't exist yet.

## Signing in with a code from the e-mail

A user can sign in, or sign up, with nothing but their address: a six-digit
code goes there, and the code signs them in. An address with no account gets
one at that moment, with no password. The first call answers the same for
both, so the form doesn't tell anyone whose addresses the platform has.

```ts
const { challenge_id, resend_at } = await client.auth.requestEmailCode({ email });
// show the code field; keep "send again" off until resend_at

const session = await client.auth.verifyEmailCode({
  challengeId: challenge_id,
  code,          // the six digits the user typed
  remember: true,
  consents: ["terms", "personal_data"],
});
session.account_created; // true when the address was new
```

The code works for 10 minutes and takes five tries; a new code replaces the
old one. One address gets a code at most once a minute and five an hour, so
handle 429 `resend_too_soon` and `too_many_requests` (the message says when
to try again). A wrong code is 401 `invalid_code`. An account that already
has a password signs in either way. Operator accounts can't use codes: they
get 403 `second_factor_required` and sign in with the password and the
authenticator.

## Buying a card in one step

When the user picks a card before they have an account (a "Get the card"
button on the site), let the sign-in order it too. They see the payment page
right after the code, with nothing to pick twice and no password to make up:

```ts
const { challenge_id } = await client.auth.requestEmailCode({ email });
// … the user types the code from the e-mail …
const session = await client.auth.verifyEmailCode({
  challengeId: challenge_id,
  code,
  promoCode,                         // the form's promo code, if any
  consents: ["terms", "personal_data"],
  cardOrder: {
    productId,                       // the card they clicked
    method: "sbp",
    metadata: { return_url: `${location.origin}/cabinet` },
  },
});
if (session.card_order) {
  showPayment(session.card_order.deposit); // see "Showing the payment"
} else {
  // session.card_order_error says why no payment was opened (the product
  // is off sale, SBP is down, there's no rate). The user is signed in, so
  // show the reason and open the ordinary card screen.
}
```

The same works for an address that already has an account: the card goes to
that account. `auth.register({ email, password, cardOrder })` does it with a
password instead.

`showPayment` is yours: it draws the SBP code or sends the user to the
provider's page, as in [Showing the payment](#showing-the-payment).

The API prices the card in the payment's currency (`card_order.amount`, in
roubles for SBP) with the rate locked, and opens the top-up that issues it.
The consents ticked on the form go with the order. A user who is already
signed in gets the same with `client.cards.order({ productId, method,
idempotencyKey })`. The card shows as `pending_payment` until the payment is
confirmed and is issued after that.

## The price before the payment

The form can show what the card costs with the promo code before the user
signs in. `cards.quotePublic` takes the same fields as the order and no
e-mail, and answers with the price, the discount and the amount to pay:

```ts
const q = await client.cards.quotePublic({ productId, method: "sbp", promoCode });
// q.price "1949", q.discount "500", q.amount "1449", q.currency "RUB"
// q.promo_code.status: "applied" | "conditional" | "rejected" | "unavailable"
if (q.preliminary) {
  // A code with a condition only checked after sign-in, such as first card
  // only: show q.amount as provisional, next to q.promo_code.message.
}
```

A quote reserves nothing. Drop a `rejected` code from the order: an order
that keeps it is refused.

A promo code for top-ups works on an order too. Where the way of paying has
its fee in the exchange rate (SBP usually does), the code lowers that fee,
after the user's plan, and the amount to pay gets smaller:

```ts
// q.rate.fee_bps 1900, q.rate.list_fee_bps 2000, q.rate.promo_code "FRIENDS"
const perUnit = 1 / Number(q.rate!.effective_rate); // roubles per unit of the card's currency
```

`rate` is null when the payment is in the card's currency. Show the rate from
`rate.effective_rate` and don't work it out from the method's fee. The order
answers with the same `rate`. If such a code has a minimum amount, it is
compared with the money that goes onto the card, not with the card's price:
below it the quote comes back with the code `rejected`
(`reason: "below_minimum"`) and a `message` with both figures to show.

Send the amount the user saw with the order. If the order comes to something
else (the code was for first cards only and this user has one, or the rate
moved), no payment is opened and the new quote comes back:

```ts
import { priceChangedQuote } from "@takeal/cusfront-sdk";

const session = await client.auth.verifyEmailCode({
  challengeId: challenge_id,
  code,
  consents: ["terms", "personal_data"],
  cardOrder: { productId, method: "sbp", promoCode, expectedAmount: q.amount, expectedCurrency: q.currency },
});
const changed = priceChangedQuote(session.card_order_error);
if (changed) {
  // Show changed.amount. Once the user agrees:
  await client.cards.order({
    productId,
    method: "sbp",
    promoCode: changed.promo_code?.status === "rejected" ? undefined : promoCode,
    expectedAmount: changed.amount,
    expectedCurrency: changed.currency,
    idempotencyKey,
  });
}
```

A signed-in user gets the confirmed amount from `cards.quote`, with their
bonuses and anything they owe. `cards.order` with an `expectedAmount` that no
longer holds throws 409 `price_changed`, and `priceChangedQuote(error)` reads
the new quote from it. Without `expectedAmount` an order works as before.

## Topping up by SBP

A rouble top-up through Russia's instant payments goes like this: the user
picks SBP, sees the rate, pays in the bank's app or on the provider's page,
and the wallet is bigger. The API prices each way of paying on its own terms, so read them
before drawing the form.

```ts
// 1. The way to top up that takes SBP, and what it costs. `method_terms` has
//    one entry per method: the currency to ask for, the fee and its kind,
//    how long a quote lives, the floor, the cap and the day's limit.
const options = await client.fundingOptions.list();
const funder = options.find((o) => o.methods.includes("sbp"))!;
const sbp = funder.method_terms.find((m) => m.method === "sbp")!;
// sbp.source_currency → "RUB"; sbp.fee_kind → "markup"; sbp.fee_bps → 2000;
// sbp.quote_ttl_seconds → 300; sbp.min_amount, sbp.max_amount, sbp.daily_limit_per_user

// 2. The user types roubles (and a promo code, if they have one). The quote
//    locks the rate for quote_ttl_seconds.
const quote = await client.deposits.quote({
  amount: "1000",
  currency: "RUB",
  connectorSlug: funder.slug,
  method: "sbp",
  promo_code: promoCode, // optional
});
// quote.credited_amount → "10.41" USD at a bank rate of 80 ₽ and a 20 % markup.
// The user's plan and a promo code with a percentage off the top-up fee lower
// the markup: with 5 % off it is 19 %, quote.fee_bps → 1900,
// quote.list_fee_bps → 2000, quote.credited_amount → "10.50", and
// quote.promo_code names the code the rate was priced with. Don't take the fee
// from `sbp.fee_bps`: the quote has the user's own.

// 3. What to show. With `fee_kind === "markup"` the fee sits in the rate: show
//    the rate and the amount credited, no fee line. The rate in the form
//    people know, roubles per unit of the wallet currency:
const perUnit = 1 / Number(quote.effective_rate); // 96.00 ₽ per $
show(`${quote.credited_amount} ${quote.credited_currency} at ${perUnit.toFixed(2)} ₽/$, until ${quote.expires_at}`);
// If the user types the wallet amount instead, work the roubles out on the
// client from the same rate and quote that: roubles = wanted × perUnit,
// rounded up to the kopeck, then `quote()` again with that amount.
// With `fee_kind === "commission"` the rate is the bank's and the fee is a
// line of its own, taken off what is credited when the top-up settles; a
// plan's or a promo code's discount comes off that line.

// 4. Pay.
const deposit = await client.deposits.initiate({
  amount: quote.source_amount,
  currency: "RUB",
  method: "sbp",
  funder_slug: funder.slug,
  quote_id: quote.id,
  metadata: { return_url: `${location.origin}/wallet?deposit=` },
  idempotencyKey: crypto.randomUUID(),
});
showPayment(deposit); // the next section; a refused deposit is "failed" already

// 5. Poll until the deposit settles, then redraw the balance. `expires_at` is
//    when the deposit stops waiting for the payment.
const final = await client.deposits.get(deposit.id);
// final.status: "confirmed" → balance updated; "expired" → nobody paid in
// time, offer a new quote; "failed" → the bank refused, final.failure_reason says why.
```

When the provider refuses the payment at once, `initiate()` doesn't throw: the
deposit comes back `failed`, with the reason in `failure_reason`. Nothing was
charged. Offer to try again, with a new `idempotencyKey`: the same key returns
the same failed deposit. A card order works the same way, `order.deposit` is
`failed` and no card is held.

A deposit that expired and is paid after all is still credited, at the rate
of its quote, and turns `confirmed`. The amount outside the method's floor or
cap, or over the day's limit, is refused by `quote()` and `initiate()` with
400 `deposit_limit` and a sentence for the user.

### Showing the payment

A deposit is paid by an SBP link your own page shows, or on the provider's
page. `depositPayment` says which:

```ts
import { depositPayment, type Deposit } from "@takeal/cusfront-sdk";

function showPayment(deposit: Deposit) {
  const payment = depositPayment(deposit);
  switch (payment.kind) {
    case "link":    // payment.url, payment.expiresAt (null: no end is known)
      return isPhone ? showBankButton(payment.url) : showQr(payment.url);
    case "page":
      location.href = payment.url;
      return;
    case "waiting": // the provider hasn't answered yet
      return showSpinner();
    case "over":    // paid, refused or expired
      return deposit.status === "confirmed" ? showDone() : offerNewPayment();
  }
}
```

After `initiate()`, poll `client.deposits.get(id)` every few seconds and call
`depositPayment` on each answer. Redraw when the kind or the link changes;
the page needs opening only once.

- `link`: on a computer draw `payment.url` as a QR code, on a phone open it
  from a button. Count down to `payment.expiresAt` when there is one.
- `waiting`: keep polling and don't start a new deposit. The deposit gets its
  link or its final state within minutes, and a payment that arrives late is
  still credited.
- `over` with the deposit still `pending` or `redirect_required`: the link ran
  out. Offer a new payment, and keep polling the old deposit while the screen
  is open: a payment made in the last seconds can still turn it `confirmed`.

The SDK doesn't draw QR codes. Any library that runs in the browser will do,
for example `qrcode`:

```ts
import QRCode from "qrcode";

// Exactly the link, nothing added. Dark on white with a margin, in a dark
// theme too: many bank apps can't read an inverted code.
await QRCode.toCanvas(canvas, payment.url, { width: 280, margin: 4 });
```

Don't send the link to a website that makes QR pictures: whoever has the link
sees the payment.

On a phone the user can't scan their own screen, so give them a button, a
plain link to the same address:

```tsx
<a href={payment.url}>Open the bank app</a>
```

Let the user tap it: browsers often block an app opened by a script. The
address is `https://` or a bank app's own (`bank100000000111://…`). Nothing
happens on a phone without that app, so keep the QR code one tap away for
paying from another device. In the Telegram Mini App open an `https://` link
with `Telegram.WebApp.openLink(url)`. The bank may not bring the user back to
your page; polling shows the result when they return.

### Another way to pay

With `deposit.can_switch` the user may ask for another way to pay the same
deposit, for example when their bank doesn't open the code. The amount and
the rate stay:

```ts
if (deposit.can_switch) {
  // Say it next to the button: "Pay only once. If you have already paid, wait."
  const next = await client.deposits.switch(deposit.id);
  showPayment(next); // a new link, or "waiting" for a moment
}
```

The first link still works after that. Warn the user to pay only once: a
second payment isn't credited by itself, and support has to sort it out.
`can_switch` disappears when there is nothing more to offer or a payment has
arrived.

| `e.code` | What happened | What to do |
|---|---|---|
| `deposit_over` (409) | The deposit is paid, failed or expired. | Read it again with `get()` and show how it ended. |
| `no_other_terminal` (409) | There is nothing else to offer right now. | Keep the link the user has, it still works. |
| `switch_not_allowed` (409) | This deposit can't be paid another way. | Hide the button. |
| `too_soon` (429) | Another way was asked for less than 30 seconds ago. | Keep the button off for half a minute. |

Without an answer (a network error), read the deposit again before asking
once more: the link may have changed already.

### A top-up that goes onto a card

The deposit comes back with `target: "card"` and a `card_load_status`. It is
`pending` until the card provider has loaded the card, then `succeeded`. If
the card can't take it, the deployment either puts the money on the wallet
(`returned_to_wallet_at` is set and the user gets a notification) or keeps
it for support to finish (`card_load_status: "failed"`). Errors:
`target_not_allowed` (this connector doesn't top up that target),
`card_not_eligible` (the card isn't active or isn't prepaid),
`amount_too_small` (a new card's price plus a starting balance don't fit in
the amount). 503 `connector_incompatible` means this way to top up takes no
new payments right now and nothing was charged: read
`fundingOptions.list()` again and offer what is there.

## Topping up in one click

The user can link the bank account or card they pay from, and later top up
from it without going to the bank. It needs platform 0.10.0 and is off until
the site switches it on. A method linked this way can also
[pay a shop's QR code](#paying-a-shops-qr-code), where the site allows that.

### Linking with a top-up

A method is linked together with an ordinary top-up. Offer it where the
method's terms have `can_save`:

```ts
const options = await client.fundingOptions.list();
const funder = options.find((o) => o.methods.includes("sbp"))!;
const sbp = funder.method_terms.find((m) => m.method === "sbp")!;
if (sbp.can_save) showSaveCheckbox({ checked: false });

const deposit = await client.deposits.initiate({
  amount: quote.source_amount,
  currency: "RUB",
  method: "sbp",
  funder_slug: funder.slug,
  quote_id: quote.id,
  save_payment_method: saveCheckbox.checked, // what the user did, never a constant
  idempotencyKey: crypto.randomUUID(),
});
showPayment(deposit);
```

The tick is the user's consent to linking (`payment_method_linking`) and is
recorded as such. Never tick the box in advance, and don't remember it from
the last time. Put the text of the consent next to it:
`client.consents.text(PAYMENT_METHOD_CONSENT)` has the documents, when the site
has published them. The constant comes from `@takeal/cusfront-sdk`.

The user pays as usual, at the bank or on the provider's page. The payment and
the link end separately, so look the link up by its deposit:

```ts
const { payment_methods } = await client.paymentMethods.list();
const linked = payment_methods.find((m) => m.deposit_id === deposit.id);
// linked?.status: "pending" (not confirmed yet), "active" or "failed"
```

A confirmed payment with a `failed` link is still a good top-up. Say that the
method was not saved and that the user can try again with the next one. A
failed link stays on the list for a day. If the user asks for
[another way to pay](#another-way-to-pay), the method may end up not linked.

409 `linking_not_available` means the method can't be saved right now and no
payment was opened. Offer to pay without saving it, with a new key.

### Topping up from a linked method

```ts
const { one_click, max_amount, daily_limit, limits_currency, payment_methods } =
  await client.paymentMethods.list();
const usable = one_click ? payment_methods.filter((m) => m.kind === "one_click" && m.can_charge) : [];
```

Name a method by its `bank` and `last_digits`; either may be `null`. Show the
limits: `max_amount` is for one charge and `daily_limit` for 24 hours over all
the methods together, payments by QR code included. They are in `limits_currency`, which may not be the
currency the user pays in, so let the API do the comparison. The limits of the
way to pay apply too.

The price is that of an ordinary top-up. Quote it with the method's
`funder_slug`, show the amount and the method, and charge when the user presses
the button:

```ts
import { isApiError, type Deposit, type InitiateDepositInput } from "@takeal/cusfront-sdk";

// `picked` is the one of `usable` the user chose.
const quote = await client.deposits.quote({
  amount: "1000",
  currency: "RUB",
  connectorSlug: picked.funder_slug,
  method: picked.method,
});

// When the user presses "Top up". Turn the button off until there is an answer.
const input: InitiateDepositInput = {
  amount: quote.source_amount,
  currency: quote.source_currency,
  method: picked.method,
  quote_id: quote.id,
  payment_method_id: picked.id,
  idempotencyKey: crypto.randomUUID(),
};
watchCharge(await charge(input));

async function charge(input: InitiateDepositInput) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await client.deposits.initiate(input);
    } catch (e) {
      // Below 500 the platform has answered: see the table below.
      if ((isApiError(e) && e.status < 500) || attempt === 5) throw e;
      await new Promise((done) => setTimeout(done, 2000));
    }
  }
}
```

A top-up in the currency it credits needs no quote: leave `quote_id` out.

If the connection is lost, the money may have been charged all the same.
Repeat the request with the same input and the same key, as `charge` does: a
charge already made comes back as it is, and a second one isn't made. Never
make a new key for a repeat. If the retries run out, say that you don't know
yet how it ended, keep `input` (in `sessionStorage`, so a reload doesn't lose
it) and let the user try again with it. Do the same if a repeat finds the user
signed out (401): sign them in and send the same `input`.

No page opens and there is no code to scan. The deposit comes back `confirmed`,
`failed`, or `pending` while the provider hasn't answered. Show that the
payment is going through and poll:

```ts
async function watchCharge(deposit: Deposit) {
  while (deposit.status === "pending") {
    showProgress(deposit); // "Waiting for the bank"
    await new Promise((done) => setTimeout(done, 2000));
    deposit = await client.deposits.get(deposit.id).catch((e) => {
      if (isApiError(e) && e.status < 500) throw e; // signed out, for example
      return deposit; // no answer this time, ask again
    });
  }
  if (deposit.status === "confirmed") return showDone(deposit);
  showFailed(deposit); // deposit.failure_reason, and offer an ordinary top-up
}
```

A charge can stay `pending` for a while. Let the user leave the screen, they
get a notification of every charge that went through. Don't offer another
charge from the same method meanwhile: it is refused with `charge_in_progress`.
After a failed charge the method stays linked unless the bank has called the
link off, so read the list again.

Nothing was charged when a new charge is refused with one of these:

| `e.code` | What happened | What to do |
|---|---|---|
| `charge_limit`, `charge_daily_limit` (402) | More than one charge may take, or than is left for 24 hours. | Show `e.message`, it has the figure, and offer an ordinary top-up. |
| `charge_paused` (409) | Too soon after linking or after a change of the password or sign-in. | See [the pause](#the-pause). |
| `charge_in_progress` (409) | The previous charge, for a top-up or a payment by QR code, has no outcome yet. | Find that deposit in `deposits.list()` by `payment_method_id` and show it. |
| `charge_repeated` (429) | The same amount was charged from this method less than half a minute ago. | Ask whether the user wants to top up again. If so, wait half a minute. |
| `payment_method_pending` (409) | The link isn't confirmed yet. | Try again in a few minutes. |
| `payment_method_blocked` (409) | The bank stopped charges from it for a while. | Say until when (`available_from`) and offer an ordinary top-up. |
| `payment_method_unavailable` (409) | It can't be charged right now. | Offer an ordinary top-up. |
| `payment_method_not_active` (409), `payment_method_not_found` (404) | It isn't linked any more. | Read the list again and offer to link it with the next top-up. |
| `charges_off` (409) | One-click top-ups are switched off. | Hide them. Keep the list, so the user can unlink. |
| `payments_on_hold` (409) | The account's payments wait for support. | Show `e.message` and point to support. |
| `rate_unavailable` (503) | The amount can't be checked against the limits now. | Try again in a few minutes. |

The refusals of an ordinary top-up apply as well, `deposit_limit` and an
expired quote among them.

### The pause

For the user's safety nothing is charged for a while after a method was linked,
and after the password, the e-mail address, a linked sign-in or the second
factor changed. The site sets how long, a day by default. The method is on the
list with `can_charge: false`, `unavailable_reason: "charge_paused"` and the
end of the pause in `available_from`:

```ts
if (method.unavailable_reason === "charge_paused") {
  showNote(`You can top up from it after ${formatTime(method.available_from!)}`);
}
```

Say it right after linking, and offer an ordinary top-up meanwhile. After a
password change the pause covers every linked method.

### Unlinking, and linking again

Give each method an "Unlink" button, also when `one_click` is `false`:

```ts
await client.paymentMethods.unlink(method.id);
```

Nothing is charged from it from that moment. A top-up already charged goes on
as usual. Unlinking the last `one_click` method withdraws the consent to linking
too, and the next linking asks for it again. It works the other way round as well:
`client.consents.set(PAYMENT_METHOD_CONSENT, false)` unlinks all of them.

The list also has methods with `kind: "recurring"`, linked
[for the subscription](#paying-for-the-subscription-from-a-linked-method). They
always have `can_charge: false` and the reason `subscription_only`, so keep them
out of the top-up form. "Unlink" works for them too, and the subscription is then
paid from the balance only.

A link can have a term, `expires_at`. With `expires_soon` it ends within two
weeks: offer to link the method again with the next top-up, with the box
unticked as before. That makes a new entry with a pause of its own. The old one
works until its term ends, so unlink it once the new one has `can_charge`.

### Ordering a card

A signed-in user can pay for a new card from a linked method too. It needs
platform 0.10.1; an older one opens an ordinary payment instead. Quote the
order with the method's `funder_slug`, show the amount and the method, and
charge when the user presses the button:

```ts
// `picked` is the one of `usable` the user chose, as for a top-up.
const quote = await client.cards.quote({
  productId,
  method: picked.method,
  funderSlug: picked.funder_slug,
});

// When the user presses "Get the card". Turn the button off until there is an answer.
const order = await client.cards.order({
  productId,
  method: picked.method,
  paymentMethodId: picked.id,
  expectedAmount: quote.amount,
  expectedCurrency: quote.currency,
  idempotencyKey, // made once for this order and kept until it has an answer
});
watchCharge(order.deposit);
```

No page opens. `order.deposit` is `confirmed` (the card is being issued),
`failed` or `pending`, and `watchCharge` from
[above](#topping-up-from-a-linked-method) follows it. After a failed charge
nothing was taken and no card is held, and the promo code and bonuses are free
again: show `deposit.failure_reason` and offer to pay the usual way, with a new
key. While the deposit is `pending` the card shows as `pending_payment`. Don't
offer to order it again: the bank may still take the money.

If the connection is lost, repeat the order with the same input and the same
key, as `charge` does for a top-up. 409 `order_in_progress` means that the
first request is still being worked on: wait a second or two and repeat it the
same way. The refusals in the table above apply here as well, with nothing
charged and nothing held.

A card order doesn't link a method, so don't show the box on its form. On the
form where the user orders a card while signing in there are no linked methods
to show yet.

## Paying for the subscription from a linked method

The plan's fee is taken from the balance. The user can link a bank account or a
card for the plan, and on the renewal day what the balance lacks is charged
from it, with the top-up fee on top. It needs platform 0.10.0 and is off until
the site switches it on.

A method linked for [one-click top-ups](#topping-up-in-one-click) can't pay for
the subscription, and the other way round. Each is linked separately, under a
consent of its own.

### Before the user agrees

```ts
const autopay = await client.subscription.autopay();
if (autopay.status === "off" && autopay.options.length > 0) showOffer(autopay);
```

`options` is empty when the site doesn't offer this or no paid plan is running.
On the consent screen show, before the button:

- the fee and the period: `monthly_fee`, `currency` and `period_days`, for
  example "9.99 USD every 30 days";
- when the next fee is due: `renews_at`. When it is in the past, that renewal
  isn't paid yet: show the date all the same, and say that the charge comes as
  soon as they agree;
- that the balance is used first, and only the missing part is charged, with
  the top-up fee on top and without asking each time;
- `smallest_charge` of the chosen option, when it isn't `null`: "The smallest
  charge is 100 RUB. If less is missing, we charge 100 RUB and the rest stays
  on your balance." It is in the option's own `currency`;
- that it can be switched off at any time;
- the text of the consent: `client.consents.text(RECURRING_CHARGES_CONSENT)`
  has the documents, when the site has published them.

This is a separate consent (`recurring_charges`). Give it a checkbox or a button
of its own, never ticked in advance, and don't join it with the box that saves a
method for one-click top-ups.

### Linking

```ts
import { isApiError, type SubscriptionAutopay } from "@takeal/cusfront-sdk";

// `option` is the one of `autopay.options` the user chose, on a screen that
// showed this very `autopay`.
const started = await client.subscription.setAutopay({
  method: option.method,
  monthly_fee: autopay.monthly_fee!, // what the user saw
  currency: autopay.currency!,
  renews_at: autopay.renews_at!, // the date they saw next to it
  metadata: { return_url: `${location.origin}/subscription` },
});
showLink(started);

function showLink({ link }: SubscriptionAutopay) {
  if (link?.status !== "pending") return;
  if (link.confirmation_url) {
    // An SBP link, as with a top-up.
    return isPhone ? showBankButton(link.confirmation_url) : showQr(link.confirmation_url);
  }
  if (link.redirect_url) location.href = link.redirect_url;
}
```

Draw `confirmation_url` yourself, by the same rules as
[an SBP payment link](#showing-the-payment). `redirect_url` is the provider's
page, for when there is no `confirmation_url`. The bank shows the user the plan,
the sum and the period, and no money is taken for linking.

Poll while `link.status` is `pending`, also after the user comes back from the
provider's page:

```ts
async function watchLink(started: SubscriptionAutopay) {
  const id = started.link?.payment_method_id;
  let now = started;
  while (now.link?.status === "pending" && screenIsOpen()) {
    await new Promise((done) => setTimeout(done, 3000));
    now = await client.subscription.autopay().catch((e) => {
      if (isApiError(e) && e.status < 500) throw e; // signed out, for example
      return now; // no answer this time, ask again
    });
  }
  if (now.link?.status === "failed") return showNotLinked(now.link.failure_kind);
  if (now.link) return; // the user left the screen
  if (now.payment_method?.id !== id) {
    // Just confirmed and not in use yet, or the plan changed meanwhile.
    await new Promise((done) => setTimeout(done, 3000));
    now = await client.subscription.autopay();
  }
  showAutopay(now); // the table below
}
```

Look at `link`, not at `status` alone: when the user replaces a method, `status`
stays `on` with the old one until the new one is confirmed. If `link` is gone and
`payment_method` still isn't the new one, the link was called off or the plan
changed while the user was at the bank: offer to link again.

A link can wait for days, so let the user leave. They get a notification when
the charges are on. Next time show the same link from `autopay().link`, with a
button to get a new one: `setAutopay()` gives back the same link within 15
minutes and a new one after that. After a lost connection just send the same
request again. To call off a link that isn't confirmed yet, unlink its
`payment_method_id`.

### What to show afterwards

| `status` | What it means | What to show |
|---|---|---|
| `on` | What the balance lacks is charged from `payment_method`. | Its `bank` and `last_digits` (either may be `null`), and "Switch off". With `expires_soon` offer to link again. |
| `consent_needed` | The plan changed or its price went up. Nothing is charged. | The new fee next to `agreed_fee`, and the consent screen again. |
| `unavailable` | It is on, but nothing can be charged now. | A sentence for `reason`, and advice to keep enough on the balance. |
| `off` | The fee comes from the balance only. | The offer, when there are `options`. `reason: "link_ended"`: say that the link ended. |

`reason` for `unavailable`: `payment_method_blocked` (the bank stopped charges
for a while), `payment_method_not_active` (it isn't linked any more, offer to
link again), `payments_on_hold` (point to support) or `charges_off` (the site has
switched such charges off).

After a price rise or a change of the plan the user has to agree again and
confirm at the bank, because the bank showed them the old sum. Show the whole
consent screen and call `setAutopay()` with `method`; the old
`payment_method_id` is refused with `link_again`. Until then the fee comes from
the balance only. A lower price is charged without asking.

A few days before a renewal the platform reminds the user of the sum and where
it will be taken from. Nothing is charged without that notice: if the reminder
goes out late, the charge waits as many days after it, and isn't made at all if
the grace period ends first.

When the renewal is closer than the reminder would be, agreeing with the date in
sight takes the reminder's place. That is what `renews_at` in `setAutopay()` is
for: send back the value the user saw. Without it, or with another date,
agreeing doesn't count as notice. The user is reminded first, and a renewal
already in its grace period waits too. If your screen doesn't show the date,
leave `renews_at` out.

### Switching off, and on again

```ts
await client.subscription.stopAutopay();
```

Nothing new is charged from that moment, and the consent is withdrawn. A charge
the bank is already working on may still go through; its money goes to the
balance. The method stays linked, so say so and put "Unlink" next to it
(`client.paymentMethods.unlink(id)`). Unlinking it ends the charges too.

To switch on again without the bank, find the method among the linked ones and
show the consent screen as before, since this is a new consent:

```ts
const { payment_methods } = await client.paymentMethods.list();
const linked = payment_methods.filter((m) => m.kind === "recurring" && m.status === "active");

await client.subscription.setAutopay({
  payment_method_id: picked.id, // one of `linked`
  monthly_fee: autopay.monthly_fee!,
  currency: autopay.currency!,
  renews_at: autopay.renews_at!,
});
```

On that list such methods always have `can_charge: false` and
`unavailable_reason: "subscription_only"`: a top-up can't be charged from them.
It isn't an error, so label them "For the subscription".

### When the bank refuses

Nothing is taken, and the plan stays with the user through its grace period.
They get a notification. The charge is tried again as many times and as often as
the site has set, never after the grace period.

```ts
const [sub, autopay] = await Promise.all([
  client.subscription.get(),
  client.subscription.autopay(),
]);
const charge = autopay.last_charge;
if (sub?.status === "grace" && charge?.status === "refused" && charge.failure_code !== "not_due") {
  // "We couldn't charge your account. The plan stays until 14 January."
  showRefused({ until: sub.current_period_end, nextTry: autopay.next_try_at });
}
```

`next_try_at` is `null` when there won't be another attempt at this renewal.
Either way offer two ways out: top up the balance, or link another method. With
a new method on, a renewal in its grace period is charged at once, if the user
saw the date and you sent `renews_at`. Otherwise they are reminded first.

Check `sub.status` as above: `last_charge` stays after the renewal has been paid
another way. Word the `failure_code` values you know (`declined`,
`payment_method_blocked`, `payment_method_revoked`, `charge_limit`,
`payments_on_hold`) and show a general sentence for the rest.

While `last_charge.status` is `asked` or `sent`, or if it ends as `unknown`, the
bank hasn't said whether it took the money. Say that you are waiting for the bank
and that nobody will charge a second time for this renewal meanwhile. If the user
would rather not wait, they can top up; money that arrives later stays on the
balance.

### Refusals

`setAutopay()` takes no money. It is refused with one of these:

| `e.code` | What happened | What to do |
|---|---|---|
| `price_changed` (409) | The fee is not the one you sent. | Read `autopay()` again, show the new fee and ask again. Never resend it by yourself. |
| `link_again` (409) | This method was linked for another plan or a lower fee. | Link again with `method`. |
| `payment_method_not_active` (409), `payment_method_not_found` (404) | It isn't linked any more, or isn't for the subscription. | Offer to link one with `method`. |
| `linking_not_available` (409) | This way of paying can't be linked right now. | Offer another one of `options`, or paying from the balance. |
| `subscription_not_charged` (409) | No paid plan is running. | Read the subscription again and hide the offer. |
| `charge_limit` (402) | The plan costs more than one charge may take. | Say that this plan is paid from the balance. |
| `charges_off` (409) | The site has switched such charges off. | Hide the offer. |
| `payments_on_hold` (409) | The account's payments wait for support. | Show `e.message` and point to support. |
| `verification_required` (403) | This way of paying needs an identity check. Thrown as `VerificationRequiredError`. | Lead them to the check for `e.requiredLevel`. |
| `validation` (400) | Neither `method` nor `payment_method_id` was sent, or both. | Fix the request. |

## Paying a shop's QR code

The user scans a shop's payment code, sees what it costs with all the fees,
and pays from the balance. If the balance is short, the rest can come off one
of their cards or be charged from a bank account or a card they
[linked](#topping-up-in-one-click), where the site allows it. Needs platform
0.10.0, and the site has to switch it on.

### 1. Whether to offer it

```ts
const { qr } = await client.payouts.options();
if (!qr.available) hideScanner();
else if (qr.verification_needed) goToVerification(qr.required_level!);
```

`qr.countries` says where codes can be paid. An empty list with `available`
true means the provider doesn't publish one, so scan and see. `max_amount`,
`daily_limit` and `monthly_limit` are the site's own limits in
`limits_currency`, fees included; null is no limit. A platform before 0.10.0
answers 404 here: hide the scanner then too.

### 2. Scan and quote

The SDK draws no scanner. Use any library that reads QR codes from the camera,
or `Telegram.WebApp.showScanQrPopup` in the Telegram Mini App. Pass on the
text exactly as it was read, and keep it out of logs and analytics: it may
name a person.

```ts
let quote = await client.payouts.quoteQr({ payload });

if (quote.amount_required) {
  // The code has no amount. Ask for it in the shop's currency, within
  // quote.min_amount and quote.max_amount when they are set. A null currency
  // means the provider didn't say: go by quote.merchant.country.
  const currency = quote.currency ?? currencyOf(quote.merchant.country);
  const amount = await askAmount(currency); // "250000"
  quote = await client.payouts.quoteQr({ payload, amount, currency });
}
```

The shop's name and city come from the code, and anyone can print a code. Show
them as plain text, never as HTML.

### 3. Show the price

Put these on the screen before the Pay button:

- the shop and what it gets: `quote.merchant.name`, `quote.amount`,
  `quote.currency`;
- what the user pays: `quote.total` in `quote.total_currency`. It includes
  `quote.fee`, which is `provider_fee` and `service_fee` together;
  `provider_fee` is null when the provider doesn't name it;
- where the money comes from, for the source the user picked.

```ts
for (const s of quote.sources) {
  if (s.source === "balance") {
    addChoice(`Balance: ${s.from_balance} ${quote.total_currency}`, s);
  } else if (s.source === "card") {
    addChoice(
      `Balance: ${s.from_balance}, card •${s.card_last4}: ${s.from_card} ${quote.total_currency}`,
      s,
    );
  } else if (s.source === "payment_method") {
    const name = [s.bank, s.last_digits && `•${s.last_digits}`].filter(Boolean).join(" ");
    const charge = s.charge_amount
      ? `, ${name || "linked account"}: ${s.charge_amount} ${s.charge_currency}`
      : ""; // the balance covers it, the bank takes nothing
    const rest =
      Number(s.stays_on_balance) > 0
        ? `. ${s.stays_on_balance} ${quote.total_currency} of it will stay on your balance`
        : "";
    addChoice(`Balance: ${s.from_balance} ${quote.total_currency}${charge}${rest}`, s);
  } // skip a source you don't know
}
```

Disable a choice with `enough: false`. With a card or a linked method, the
balance is always spent first. Tell the user before they pay that the rest
moves to the balance first and stays there if the payment fails.

With a linked method the bank is asked for `charge_amount` as soon as the user
confirms, and no bank page opens. So show the whole split on the screen with
the Pay button: what comes off the balance, and the exact sum and currency of
the charge. There is no top-up fee in it. `stays_on_balance` is more than zero
when the method can't take a sum as small as the payment needs: the smallest
one is charged, and the difference stays on the balance. Say that there too.

The quote lists only the linked methods that can be charged this sum now. If
one is missing, `unavailable_reason` in `client.paymentMethods.list()` may say
why, [the pause](#the-pause) after linking for example. If it is `null` there,
the sum is probably over a limit. A user with nothing linked can link a method with
[their next top-up](#linking-with-a-top-up).

### 4. Confirm once

Make the input, with its key, when the user presses Pay. Turn the button off
until there is an answer, which can take up to half a minute.

```ts
import { costIncreasedQuote, isApiError, type CreatePayoutInput } from "@takeal/cusfront-sdk";

const input: CreatePayoutInput = {
  quote_id: quote.quote_id!,
  total: quote.total!, // the string as it came, not rounded or worked out again
  source: picked.source,
  card_id: picked.card_id ?? undefined,
  payment_method_id: picked.payment_method_id ?? undefined,
  charge_amount: picked.charge_amount ?? undefined, // as it came too; left out when null
  idempotencyKey: crypto.randomUUID(),
};

try {
  watch(await confirm(input)); // step 5
} catch (e) {
  const next = costIncreasedQuote(e);
  if (next) return showPrice(next); // back to step 3 with the new quote
  showError(e);
}

async function confirm(input: CreatePayoutInput) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await client.payouts.create(input);
    } catch (e) {
      // Below 500 the platform has answered: see the table below.
      if ((isApiError(e) && e.status < 500) || attempt === 5) throw e;
      await new Promise((done) => setTimeout(done, 2000));
    }
  }
}
```

If the connection is lost, the payment may have been made all the same. Repeat
the request with the same input and the same key, as `confirm` does: a payment
already made comes back as it is. One confirmation makes at most one payment
and at most one charge from a linked method, however many times it is repeated.
Never make a new key for a repeat, and don't scan the code again until there is
an answer. If the retries run out, say that you don't know yet how it ended,
keep `input` (in `sessionStorage`, so a reload doesn't lose it) and let the user
try again with it. Do the same if a repeat finds the user signed out (401): sign
them in and send the same `input`.

With `cost_increased` the price went up between the quote and the
confirmation, or the bank would have to take more than `charge_amount`: the
exchange rate has moved, or there is less on the balance. In the second case
`total` may be the same as before. Nothing was charged. The answer carries a
new quote: show its total and its `sources`, and ask the user again. Never
confirm it for them. It has a `quote_id` of its own and needs a new key.

Nothing was charged when the confirmation is refused with one of these:

| `e.code` | What happened | What to do |
|---|---|---|
| `cost_increased` (409) | The price or the charge went up. | Show the quote from `costIncreasedQuote(e)` and ask again. |
| `total_mismatch` (409) | The `total` or the `charge_amount` sent isn't the quote's. | Show the quote's own sums and have the user confirm them. Send the strings unchanged. |
| `quote_not_found` (404) | The quote is gone. | Scan the code again. |
| `payout_in_progress` (409) | The user is already paying this code. | Find that payment in `list()` and show it. |
| `qr_expired`, `qr_already_paid` (409) | The code can't be paid any more. | The shop has to show a new one. |
| `qr_unreadable`, `qr_unsupported`, `qr_refused`, `country_not_allowed` (409) | This code can't be paid here. | Say so and offer to scan another one. |
| `amount_out_of_range` (409) | The amount is outside the provider's limits. | If the user typed it, ask for another one. |
| `insufficient_funds` (402) | There isn't enough money this way. | Offer another source or a top-up. |
| `payment_limit`, `daily_limit`, `monthly_limit` (402) | Over the site's limit. | Show `e.message`, it has the figure. |
| `risk_…` (402) | The site's risk rules refused the payment. | Show `e.message` and point to support. |
| `source_not_available`, `card_not_usable` (409) | This money can't be used now. | Offer another source. |
| `debt_outstanding` (409) | The user owes card fees. | Lead to a top-up: it pays them. |
| `payments_on_hold` (409) | The account's payments wait for support. | Show `e.message` and point to support. |
| `email_not_verified`, `verification_required` (403) | The user has to confirm the e-mail or their identity first. | Lead them there; the level is in `e.requiredLevel`. |
| `not_available` (409) | Payments by QR code are off. | Hide the scanner. |
| `too_many_quotes` (429) | Too many codes in an hour. | Try again later. |
| `provider_unavailable`, `rate_unavailable`, `temporarily_unavailable` (503) | The payment can't be priced or made now. Nothing was charged. | Try again in a few minutes. |
| `idempotency_conflict` (409) | The key already made another payment. | A bug in the page: every confirmation needs a key of its own. |

With a linked method there are more. `payment_method_…` and `charge_…` codes
mean the same as in [the table for top-ups](#topping-up-from-a-linked-method),
and two have to do with the method's own rules: `deposit_limit` (400, the sum is
outside its limits) and `funding_access_required` (403, it isn't open to this
user). Show `e.message` for these two, and offer another source for any of them.

### 5. Wait for the outcome

`create()` often answers with the outcome already. If it doesn't, poll:

```ts
async function watch(payout: Payout) {
  while (payout.status === "funding" || payout.status === "processing") {
    showProgress(payout); // funding: taking the money from the card or the bank; processing: paying the shop
    await new Promise((done) => setTimeout(done, 2000));
    payout = await client.payouts.get(payout.id).catch((e) => {
      if (isApiError(e) && e.status < 500) throw e; // signed out, for example
      return payout; // no answer this time, ask again
    });
  }
  if (payout.status === "completed") return showPaid(payout);
  showFailed(payout);
}
```

It usually takes seconds, but a provider that doesn't answer can keep a
payment in `processing` for much longer. The money is held meanwhile. With a
linked method `funding` may take a while too, until the bank says whether it
charged the money: show "Waiting for your bank". The payment is made once the
money comes. If the code expires first, the payment fails without waiting for
the bank.

Let the user leave the screen: a notification tells them how it ended. Don't
offer to pay the same code again while the payment is open.
`client.payouts.list()` has all payments, newest first, a page at a time
(`{ items, next_cursor }`).

`completed` is the only status that means the shop has the money. When a
payment has `failed`, tell the user two things. The reason is in
`failure_code`:

| `failure_code` | What to say |
|---|---|
| `qr_expired` | The code ran out before it was paid. Ask the shop for a new one. |
| `qr_already_paid` | This code has already been paid. |
| `cost_increased` | The price went up during the payment. Scan again to see the new one. |
| `amount_out_of_range` | The provider doesn't take this amount. |
| `insufficient_funds` | There wasn't enough money left on the balance. |
| `card_refused` | The money couldn't be taken off the card. Pick another way to pay. |
| `charge_refused` | The charge from the linked account or card didn't go through. Pick another way to pay. |
| `declined` | The provider refused the payment. |
| `unavailable` | The payment can't be made right now. Try later. |
| `other`, or a code you don't know | The payment didn't go through. |

A payment to a wallet or a bank account has [three more](#what-became-of-it).

And where the money is now, in `money`:

```ts
function whereTheMoneyIs(p: Payout): string {
  switch (p.money) {
    case "card":
      return "Nothing was taken off your card.";
    case "account":
      return "Nothing was charged from your linked account or card.";
    case "unknown":
      return "Your bank hasn't told us yet whether it charged you. If it did, the money will be on your balance.";
    case "returning":
      return "We couldn't accept the charge. The money is going back to the account it came from.";
    case "balance":
      if (p.from_card) {
        return `${p.from_card} ${p.total_currency} from your card is on your balance now. You can pay with it again.`;
      }
      if (p.charge_amount) {
        return `The ${p.charge_amount} ${p.charge_currency} we charged is on your balance now. Your next payment will use it first.`;
      }
      return "Your money is on your balance.";
    default: // a value added later
      return "Contact support to find out where the money is.";
  }
}
```

Users ask support most about `balance` with a `from_card` or a
`charge_amount`: the money came off the card or was charged by the bank, then
the code expired or the shop's provider refused. It doesn't go back there by
itself, so say where it is, and redraw the balance and the card. To try again,
the user scans the code, or a new one if it has expired, and the new quote
spends that money first.

With `unknown` the payment ended, usually because the code ran out, while the
bank was still silent. Never tell the
user that the money is lost or that nothing was taken: say that the bank hasn't
answered. Read the payment again with `get()` later, for example when the user
opens it: `money` turns into `balance` or `account` once the bank has answered.

## Sending money to a wallet or a bank account

The user picks a wallet or a bank, fills in the recipient's details and the
amount, sees the full price and who gets the money, confirms the recipient and
pays from the balance. Needs platform 0.10.0, and the site has to switch it on,
apart from payments by QR code.

Paying, repeating after a lost connection and waiting for the outcome work as
for a QR code, so this section covers only what differs. See
[Confirm once](#4-confirm-once) and [Wait for the outcome](#5-wait-for-the-outcome).

### Build the form from the declared fields

```ts
const { recipient } = await client.payouts.options();
if (!recipient.available) hideTransfers();
else if (recipient.verification_needed) goToVerification(recipient.required_level!);
else showDestinations(recipient.destinations); // name, country, currency
```

Every destination declares its own `fields`, and they change with the provider,
so don't hard-code a form. Draw them in the order they come:

```ts
import type { PayoutRecipientField } from "@takeal/cusfront-sdk";

function inputFor(f: PayoutRecipientField): HTMLInputElement {
  const input = document.createElement("input");
  input.name = f.key;
  input.required = f.required;
  input.autocomplete = "off";
  // Not type="number": an account number may start with zeros.
  input.type = f.secret ? "password" : f.type === "phone" ? "tel" : "text";
  if (f.type === "digits") input.inputMode = "numeric";
  if (f.type === "email") input.inputMode = "email";
  return input;
}
```

`label` is in English. Keep your own wording for the keys you know and fall
back to `label` for the rest. A `phone` is sent with its country code and
nothing but digits after the plus: `+66812345678`.

`invalidRecipientFields` checks the form before it is sent and returns the
keys to correct:

```ts
import { invalidRecipientFields } from "@takeal/cusfront-sdk";

const wrong = invalidRecipientFields(destination, values);
if (wrong.length > 0) return markWrong(wrong);

const quote = await client.payouts.quoteRecipient({
  destination_code: destination.code,
  fields: values, // only the keys of this destination
  amount, // what the recipient gets, in destination.currency: "1500"
});
```

It looks at required fields, lengths, types and `pattern`, which has to match
the whole value. A pattern the browser can't read is left to the platform. The
platform checks everything again and the provider may still refuse a detail:
400 `invalid_recipient` names it in `(e.body as { field: string | null }).field`,
null when it isn't known which. When the user switches to another destination,
start with empty `values`, because a key it doesn't declare is refused too.

Ask for a quote when the user sends the form, not as they type. The answer may
carry a stranger's name, so the platform allows only a few dozen an hour.

The details are somebody's personal data. Keep them in the memory of the open
form only: not in `localStorage` or `sessionStorage`, not in the address, not in
logs, error reports or analytics. A field with `secret: true` is stricter still.
Hide it while it is typed, clear it once there is a quote, and never fill it in
again for the user. The confirmation doesn't need any of the details, the
platform keeps them with the quote. With `initAnalytics`, put the form and the
confirmation inside `NO_CAPTURE_CLASS`.

### Show who gets the money

Before the Pay button, show the price as for a QR code (`total` with `fee`
inside it, and `amount` in `currency`, what the recipient gets) and
`quote.recipient`:

- `name` is the wallet or the bank;
- `recipient_name` is the person's name as the provider knows it, in full. Show
  it large: it is how the user notices a mistyped number. It is somebody else's
  text, so never put it in as HTML;
- `details` is what the user filled in, masked. Show what they typed next to
  it, except the secret fields, so they can read the number once more.

`recipient_name` is null when the provider gives no name. Say that the name
couldn't be checked and ask the user to look at the details again. Don't show
the name they typed themselves as if it had been checked.

### The confirmation

The user has to say that this is the right recipient, in an action of its own
such as an unticked checkbox. The platform refuses to pay without it (400
`recipient_not_confirmed`) and keeps the time with the payment. The wording is
yours, for example «I confirm this is my wallet» where people send money to
themselves, or «I have checked the recipient». Ask your lawyers what it has to
say.

```ts
const input: CreatePayoutInput = {
  quote_id: quote.quote_id!,
  total: quote.total!,
  source: "balance",
  recipient_confirmed: checkbox.checked, // what the user did, never a constant true
  idempotencyKey: crypto.randomUUID(),
};

try {
  watch(await confirm(input));
} catch (e) {
  const next = costIncreasedQuote(e); // reads recipient_changed too
  if (next) {
    checkbox.checked = false;
    return showQuote(next, isApiError(e) && e.code === "recipient_changed");
  }
  showError(e);
}
```

### When the recipient has changed

409 `recipient_changed` means that the provider, asked again at the moment of
payment, gave another name than the one in the quote, or gave a name where the
quote had none. The number may have passed to somebody else, or the account's
owner has renamed it. Nothing was charged. The new quote from
`costIncreasedQuote(e)` has the new name in `recipient`, and its `total` may
differ as well. Say that the name is different now, show it, untick the
checkbox and let the user decide. Never confirm it for them. The new quote has
its own `quote_id` and needs a new key.

These codes are the ones a QR code doesn't have, or that mean something else
here. The rest are in the table under [Confirm once](#4-confirm-once).

| `e.code` | What happened | What to do |
|---|---|---|
| `invalid_recipient` (400) | A detail is missing or wrong. | Mark the field named in the body, or the whole form. |
| `validation` (400) | The amount isn't a positive number, or has more digits after the point than the currency. | Ask for another amount. |
| `recipient_not_confirmed` (400) | `recipient_confirmed` wasn't true. | Ask the user to confirm the recipient. |
| `recipient_changed` (409) | The provider gives another name now. | Show the quote from `costIncreasedQuote(e)` and ask again. |
| `recipient_not_found` (409) | There is no such wallet or account, or it can't take money. | Have the user check the details. |
| `recipient_refused` (409) | The provider won't send money to this recipient. | Say so. Trying again won't help. |
| `destination_not_available` (409) | This wallet or bank isn't served now. | Read `options()` again and offer what is there. |
| `country_not_allowed` (409) | The site doesn't send money to this country. | Read `options()` again. |
| `not_available` (409) | Payments to wallets and accounts are off. | Hide the form. |
| `payout_in_progress` (409) | A payment to this recipient is still under way. | Find it in `list()` and show it. |
| `quote_not_found` (404) | The quote is gone. | Ask for a new one from the form. |
| `too_many_quotes` (429) | Too many recipients in an hour. | Try again later. |

### What became of it

The payment has `kind: "recipient"`, the recipient with everything masked, the
name too, and `recipient_confirmed_at`. `merchant` has only the country. The
money of a failed payment is back on the balance. Besides the codes of a QR
payment, `failure_code` can be:

| `failure_code` | What to say |
|---|---|
| `recipient_not_found` | There is no such wallet or account, or it can't take money. |
| `invalid_recipient` | The wallet or the bank didn't accept the details. Check them and try again. |
| `quote_expired` | The price stopped holding before the payment was made. Ask for a new one. |

With `cost_increased` there is no code to scan again: send the user back to the
form for a new price.

## Card details and PIN

`cards.get(id)` returns the card with the name and billing address it was
issued to, for a checkout that asks for them. They come from what the
platform stored, so the call doesn't count against the reveal limit and never
carries the card number or CVV. Either field is absent when there is nothing
to show: a card issued before the name was kept has no `holder_name`.

```ts
const c = await client.cards.get(card.id);
c.holder_name;                  // "Alice Tester", or undefined
c.billing_address?.postal_code; // "NW1 5LA", or undefined
```

`cards.get()` and `cards.reveal()` show the same name and address. The one
exception is an issuer that prints names its own way, in capitals for
example: `cards.reveal()` gives the name exactly as the issuer has it.

`cards.reveal(id)` returns the full card number and CVV to the signed-in user,
with the billing address the card is registered at and, when the platform
keeps one, the `cardholder` (name, phone, address) a checkout asks for. No
password or code is asked again; the API rate-limits and logs every call.
Keep the result in memory only and clear it after `expires_in_seconds`.

A reveal gives one of three answers, and `r.state` says which:

- `numbers`: `pan`, `cvv` and the expiry are filled in.
- `page`: the issuer shows the numbers on a page of its own. `reveal_url` is
  set and `pan` and `cvv` are empty.
- `pending`: the card's details are still being prepared. Some issuers show
  the details only on their own page, and the platform reads them from there
  shortly after the card is issued. Nothing else is filled in, and the
  attempt doesn't count against the reveal limit.

```tsx
const r = await client.cards.reveal(card.id);
switch (r.state) {
  case "pending":
    return <p>Details are being prepared. Check back in a minute.</p>;
  case "page":
    // The issuer's page. Open it at once: the address is short-lived and
    // often good for one opening. Never store or log it.
    return <iframe src={r.reveal_url} sandbox="allow-scripts allow-same-origin" title="Card details" />;
  case "numbers":
    return showNumbers(r.pan, r.cvv, r.expiry_month, r.expiry_year);
}
```

The card says it before you ask: `card.details_pending` is `true` while its
details are being prepared. Show "Details are being prepared" instead of the
reveal button, and refresh the card later; no reveal call is needed for that.
Once the details are ready, reveals return the numbers again, as text.

A physical card takes a PIN from the user. Send it once; neither the SDK nor
the API keeps it, and the user gets a notification that it was set:

```ts
await client.cards.setPin(card.id, { pin: "4321" }); // four to six digits
```

400 when the PIN is not four to six digits or the card is not active, 409
`provider_refused` when the issuer did not take it, 501 for a virtual card.

## Adding a card to Apple Pay or Google Pay

Some issuers can put a card into the phone's wallet. The card says so:
`card.mobile_wallets` lists the wallets it can go to (`apple_pay`,
`google_pay`) and is empty when it can't, or while the card isn't active.
Show the button only when the list isn't empty.

When the person presses it, ask for a link and open it on the same phone.
The issuer's page does the rest:

```ts
if (card.mobile_wallets?.length) {
  // on the button press, not ahead of time
  const link = await client.cards.walletLink(card.id);
  window.location.href = link.url; // or window.open(link.url, "_blank")
}
```

The link works until `link.expires_at`. Don't keep it: when it has expired,
or the person comes back later, ask for a new one. Whoever has the link can
add the card to their own wallet, so it never goes into logs, analytics,
error reports or a URL of yours.

On a desktop the phone is elsewhere. Whether to show the link there as a QR
code for the phone to scan is your call: the API hands out the same link
either way, and anyone who sees the code can use it, so show it only on the
person's own screen and only until it expires.

The answer only says the link was made. Issuers don't report when the card
lands in the wallet, so the API has nothing to confirm it with. Don't show
"Card added"; when the person comes back from the issuer's page, ask them to
check their wallet. While the card is being added, the issuer may send a
one-time code; it reaches the person as a notification, like a 3-D Secure
code.

409 `wallet_not_supported` means this card can't go to a wallet after all:
hide the button. 409 `card_not_active` comes for a frozen or closed card, and
429 `too_many_wallet_links` when links were asked for too often.

## Telegram Mini App

Run inside a Telegram Mini App? Exchange the Telegram-signed `initData` for a
session in one call — no password:

```ts
import { fromTelegramWebApp } from "@takeal/cusfront-sdk/telegram";

// Reads window.Telegram.WebApp.initData, exchanges it, returns a ready client.
const client = await fromTelegramWebApp({
  baseUrl: "https://api.your-deployment.example.com",
});

const me = await client.auth.me();
if (me.email_pending) {
  // First-time Telegram users are auto-provisioned without an email.
  // Collect a real address and attach it:
  await client.auth.linkEmail({ email: "user@example.com" });
}
```

Already hold the raw string (e.g. from a custom launch)? Use `fromInitData`:

```ts
import { fromInitData, parseInitData } from "@takeal/cusfront-sdk/telegram";

const client = await fromInitData(initData, {
  baseUrl: "https://api.your-deployment.example.com",
});
```

How it works end-to-end:

1. **Telegram** signs `initData` with the bot token when it launches your Mini App.
2. The SDK does a fast **structural** check (`hash` + `auth_date` present, not
   stale) and POSTs the raw string to the API's exchange endpoint. The SDK
   **cannot** verify the cryptographic signature — only the server holds the bot
   token, so the API performs the authoritative HMAC check. A forged or stale
   payload is rejected there with a `401 ApiError`.
3. On success the JWT is stored in the configured token store; the returned
   client is authenticated for all `client.*` calls.
4. First-time Telegram users are **auto-provisioned**. They have no email yet, so
   `me.email_pending === true` — prompt for an address and call
   `client.auth.linkEmail` to clear it.
5. Once signed in, the Mini App registers itself as a `telegram_miniapp`
   device, so the user's notifications arrive as messages from the bot. A
   failure here is logged as a warning and never blocks the sign-in; pass
   `{ registerDevice: false }` to skip it. The client also announces itself as
   `telegram-miniapp` in `X-Takeal-Client` (see [Client platform](#client-platform-x-takeal-client)).

For the lower-level call returning the raw session envelope (including
`email_pending`), use `client.auth.exchangeTelegram({ initData })` on a client
you built yourself.

### "I already have an account"

By default an unknown Telegram id gets a fresh account. That's wrong for a user
who signed up on the website with an email and a password and then opens the
Mini App: they'd end up with a second, empty account. Pass `provision: false`
to find out first, then let the user choose:

```ts
import {
  fromTelegramWebApp,
  TelegramUnknownError,
} from "@takeal/cusfront-sdk/telegram";
import { createClient } from "@takeal/cusfront-sdk";

const config = { baseUrl: "https://api.your-deployment.example.com" };

try {
  // Known Telegram → signed-in client, as before.
  const client = await fromTelegramWebApp(config, { provision: false });
} catch (e) {
  if (!(e instanceof TelegramUnknownError)) throw e;

  // Nobody has signed in with this Telegram yet. Nothing was created.
  const client = createClient(config);
  const choice = await askUser(); // "create" | "link"

  if (choice === "create") {
    // Same as the default flow: a new account, email_pending === true.
    await client.auth.exchangeTelegram({ initData: e.initData, provision: true });
  } else {
    // Attach this Telegram to the existing email + password account.
    const { email, password } = await askCredentials();
    await client.auth.linkTelegram({ initData: e.initData, email, password });
  }
  // client is signed in either way.
}
```

If you'd rather branch on a value than catch an error, `exchangeInitData`
returns both the client and the outcome:

```ts
import { exchangeInitData, readWebAppInitData } from "@takeal/cusfront-sdk/telegram";

const initData = readWebAppInitData()!;
const { client, session } = await exchangeInitData(initData, config, { provision: false });
if (session.stage === "unknown") {
  // client has no session yet; call client.auth.linkTelegram or
  // client.auth.exchangeTelegram({ initData, provision: true }).
}
```

`linkTelegram` checks the password the same way `login` does and returns the
same `stage: "jwt"` envelope. On the next launch the plain exchange finds the
link and signs the user straight in. Errors to expect:

- `401 unauthenticated` — wrong email or password.
- `403 second_factor_required` — the account signs in with a second factor;
  such accounts can't be linked from a Mini App.
- `409 telegram_already_linked_other` — the account already has a different
  Telegram. Unlink it first.
- `409 telegram_in_use` — this Telegram already belongs to another account
  that has been used. A Telegram can be attached to one account only, and the
  API does not merge accounts.

Two more calls for a signed-in user:

```ts
// Attach Telegram to the current session (e.g. the Mini App was opened
// through a deep link that already carried a session):
await client.me.linkTelegram(window.Telegram.WebApp.initData);

// Detach it. Refused with 409 `last_credential` when the account has no
// password, because Telegram would be its only way to sign in.
await client.me.unlinkTelegram();
```

The user object (`client.auth.me()` and the `user` in every `stage: "jwt"`
envelope) carries the state, so a settings screen needs no extra request:

```ts
type User = {
  // ...
  telegram: { username: string | null; linked_at: string } | null;
};
```

## Money history

One list of everything that happened to the user's money, newest first:
card payments and declines, refunds, card issuance, card top-ups, transfers
between the user's own cards, wallet top-ups, fees.

```ts
const page = await client.history.list({ limit: 30 });           // lang: "ru" for Russian titles
const older = await client.history.list({ cursor: page.next_cursor! });
const oneCard = await client.history.list({ cardId: card.id });
```

Each entry reads the same way: `title`, `amount` (always positive) with
`direction` (`out`, `in` or `internal`), `status` and `occurred_at`.

- `amount` is in the currency the operation happened in. When there was a
  conversion, `counter_amount` holds the other side and `fx_rate` the rate:
  a purchase in euros billed in dollars, or a top-up paid in roubles that
  arrived in dollars.
- On a card payment or refund, `card_amount` is what left the card or came
  onto it, in the card's currency, and `fee` is the part of it that is the
  card provider's fee, when the provider names one. Show all three, so the
  holder sees where the money went. A 0 USD card check (adding the card to
  Apple Pay or Google Pay) that cost 0.25 USD reads "Charged 0.25 USD,
  including a 0.25 USD fee. Transaction amount 0 USD"; a 3 SGD purchase reads
  "Charged 2.62 USD, including a 0.25 USD fee. Transaction amount 3 SGD".
  Without a `fee`, show `card_amount` alone and don't work a fee out of the
  difference: across currencies that difference is the exchange rate.
  `card_amount` is null when nothing left the card: a declined or reversed
  payment, a free check. A fee the provider took for a declined payment is
  an entry of its own, a settled `card_purchase` whose `fee` is all of it.
- A declined payment has `status: "declined"` and a `decline_reason` with a
  stable `code` and a `text` to show as is.
- What the card's issuer takes for keeping a card, once a month as a rule, is
  an entry of its own: `kind: "card_maintenance"`, with the `card`, the amount
  in its currency and no `merchant`. Word it yourself or show the `title`
  ("Card maintenance"). It is not a payment: leave it out of anything that
  counts purchases or spending at shops. When the card holds less, it gives
  what it has and the rest is a debt line with `fee_kind: "provider"`, which
  then has no `transaction_id`.
- A transfer between cards is one entry with `card` and `to_card`.
- A shop's QR code paid from the balance is `kind: "payout"`: `amount` is what
  left the balance, `fee` the part of it that is fees, and `counter_amount`
  what the shop got. If a card paid for some of it, that move is an entry of
  its own, `card_withdrawal`, with `direction: "internal"`. Don't count it as
  spending. A charge from a linked method for such a payment is an entry of its
  own too, a `wallet_deposit` like any top-up.
- Money sent to a wallet or a bank account is `kind: "payout"` too, with the
  same amounts. Its `merchant` is null, and the wallet or the bank is named in
  `title`.
- `pending` means the operation isn't finished yet.

New kinds will be added. Show an entry of an unknown `kind` with its
`title`, `amount` and `status` rather than hiding it.

A `bonus` entry counts bonuses, not money: its `amount.currency` is `BNS`.
When bonuses paid for something, `counter_amount` is the part of the price
they covered.

## Bonuses

Bonuses are a discount on the platform's services. They pay for part of a
new card's price or of the subscription fee. Bonuses that came with a
payment can also be added on top of a top-up; gifts can't.

```ts
const bonus = await client.bonus.get();      // balance, where they can go, credits, history

// "Was / now" before the user confirms, worked out on the server:
const p = await client.bonus.preview({ purpose: "card_issuance", amount: "10", currency: "USD", productId });
// p.amount "10", p.bonus_units "5", p.due "5"

const card = await client.cards.create({ productId, currency: "USD", idempotencyKey });
// card.bonus: { units, price, covered, paid, currency } when bonuses were used

const top = await client.deposits.initiate({ amount: "25", currency: "USD", method: "card", idempotencyKey });
// top.bonus_units / top.bonus_value: what was added on top of the 25
```

- Bonuses are used by default whenever the user has some. Pass
  `useBonus: false` (cards) or `use_bonus: false` (deposits) to pay in money
  only, or `bonusAmount` / `bonus_amount` to cap how many go in. The
  subscription fee takes bonuses on its own.
- Show the balance as a number of bonuses and nothing else. No money figure
  next to it: money belongs next to a price ("was / now", "N bonuses will be
  used").
- In your copy, call bonuses a discount. Keep words like funds, withdraw or
  exchange away from them.

## Card fees and debt

A card product has a tariff (`product.tariff`): a fee per payment (fixed
and percent), per decline that was the user's doing (not enough money, wrong
details, a frozen card, a subscription not cancelled with the merchant), and
per cash withdrawal. Show it on the product card. A fee comes off the card
and is a line of its own in the history (`kind: "card_fee"`).

What the card can't cover is owed by the user, and the next top-up of any of
their cards or of the wallet pays it first. The same goes for the card
provider's own fee (a charge for a declined payment, say) when it is more
than the card holds: the card gives what it has, and the rest is a debt line
with `fee_kind: "provider"`. Always show that amount before
the user pays:

```ts
const debt = await client.debt.get();           // { total: [{ amount, currency }], items }
const owed = await client.debt.owedIn("USD");  // "0.8", or "0"

const q = await client.deposits.quote({ amount: "1000", currency: "RUB", card_id });
// q.debt_withheld "0.8" comes off q.credited_amount; the card gets the rest

const order = await client.cards.order({ productId, method: "sbp", idempotencyKey });
// order.debt_withheld is already in order.card_amount and order.amount

const terms = await client.cards.topUpTerms(cardId);
// terms.debt: { amount, currency } or null; a top-up from the wallet pays it first
```

A deposit carries `debt_quoted` (what it will withhold at most) and, once
paid, `debt_withheld`. The user is notified when a debt arises and when it is
paid; a payment against the debt shows in the history as `debt_payment`.

## Cards that give their money back only on close

With some issuers the money on a card comes back only when the card is
closed. Such a card has `card.balance_on_close_only` set to `true` (the same
flag is on its product). While it is open, nothing can be moved off it to
another card, so leave it out when you list the cards a top-up or a transfer
can come from:

```ts
const cards = await client.cards.list();
const sources = cards.filter(
  (c) => c.status === "active" && c.id !== target.id && !c.balance_on_close_only,
);
```

`client.cards.transfer()` from such a card fails with 409
`balance_on_close_only` before anything moves. To get the money back, the
person closes the card with a refund (see the next section). The card itself
can still be topped up the usual ways. On platforms before 0.9.12 the field is
missing: treat that as `false`.

## Cards an organization gave

A user may hold a card an organization ordered for them. It has
`card.organization_tops_up` set to `true`: only the organization puts money on
it. The card is in `client.cards.list()` and pays like any other, but don't
offer to top it up, and leave it out of the cards a top-up or a transfer can
go to:

```ts
const destinations = cards.filter((c) => c.status === "active" && !c.organization_tops_up);
```

A top-up of such a card from the wallet, a transfer to it from another card and
a deposit or a deposit quote with its `card_id` fail with 409
`organization_tops_up` before anything moves, and `topUpTerms()` answers
`available: false` with the reason. On platforms before 0.9.12 the field is
missing: treat that as `false`.

## Closing a card with money on it

`cards.terminate()` refuses a card that still holds money (409
`move_balance_first` or `contact_support_to_close`). Offer a close with a
refund instead: the card is closed at its issuer right away, and once the
issuer returns what was left on it, the money goes back to the payments the
card was topped up with, in the currency they were paid in, newest payment
first. Unspent bonuses are not refunded, and a debt the user was told about
is withheld first.

```ts
const req = await client.closeRequests.request(cardId); // asking again returns the same request
// req.status: "accepted" → "awaiting_issuer" → "refunding" → "refunded"
// req.balance { amount, currency }: what the card held
// req.bonus_excluded, req.debt_withheld: kept back, in the card's currency
// req.refund_total { amount, currency }: what goes back in all, once known
// req.refunded, req.on_the_way, req.refunds[]: what went back so far
// req.deadline_at: when the refund is due by

const mine = await client.closeRequests.list();       // newest first
const one = await client.closeRequests.forCard(cardId); // or null
```

Show amounts only; the API never gives the exchange rate, and the UI should
not work one out either.

When the money can't go back the way it came, the request turns
`payout_details_required` and the user is notified. Ask for a bank account
or a card in their own name:

```ts
await client.closeRequests.submitPayoutDetails(req.id, {
  kind: "account",
  holder_name: "Ivan Petrov",
  account_number: "40817810099910004312",
  bank_code: "044525225",
});
// or { kind: "card", holder_name, card_number }
// → "identity_check" (details can still be corrected) → "manual_payout" → "refunded"
```

Only the last four digits come back (`payout_details.masked`). 409 codes of
`request()`: `card_locked`, `first_purchase_required`, `card_not_closable`,
`topup_in_progress`, `card_closing`, `no_balance` (the card holds nothing:
`cards.terminate()` it), `provider_refused`.

## A lost or stolen card, disputes and complaints

The user can report a card lost or stolen at any time. The report is
recorded first, with the server's time: that time decides who pays for
operations someone else made with the card, so show it. Then the card is
frozen at its issuer, and from then on only support can unfreeze it
(`cards.unfreeze()` answers 409 `card_locked`).

```ts
const claim = await client.cards.reportLost(cardId, { kind: "stolen", details: "Taken with my bag" });
// claim.number: "C-000123", to quote to support
// claim.reported_at: when the report counts from
// claim.card_freeze: "frozen", or "pending" when the issuer couldn't be reached;
//   the report counts all the same and support freezes the card by hand
```

Reporting the same card again while its report is open returns that claim.
409 `card_not_open`: the card is closed or was never issued.

A card operation the user doesn't agree with, or anything else, is a claim
too. Name the operation as `client.history` does (`txn_<id>`); its card is
found from it.

```ts
await client.claims.create({
  kind: "dispute", // or "complaint"
  transactionId: entry.id,
  description: "I didn't make this payment and don't know the shop.",
});
const { items, total } = await client.claims.list(); // newest first, every kind
const one = await client.claims.get(claimId);
// status: "open" → "in_review" → "resolved" | "rejected", with support's answer in `resolution`
```

The user is notified when a claim comes in and each time its status
changes. 409 `too_many_claims`: 20 claims are waiting for an answer already.

## Promo and referral codes

A code goes with the operation it is for. At sign-up an unknown or expired
code never blocks the account: it is created, and `code_result` says why the
code wasn't applied.

```ts
// Sign-up on the site, with the code from the form or the link.
const s = await client.auth.register({ email, password, code: "SPRING" });
// s.code_result: { status: "applied" | "rejected", reason, message, effects }

// Mini App: a `startapp=<code>` link is read by the server; `code` overrides it.
const tg = await client.auth.exchangeTelegram({ initData });
// tg.code_result is set for a new account opened with a code

// Check a code before the user pays; nothing is used up.
const c = await client.codes.validate({ code: "SPRING", operation: "card_issuance", amount: "10", currency: "USD" });
// c.valid, c.discount, c.discount_value "5", c.effects

await client.cards.create({ productId, currency: "USD", promoCode: "SPRING", idempotencyKey });
await client.deposits.initiate({ amount: "100", currency: "USD", method: "card", promo_code: "SPRING", idempotencyKey });
await client.subscription.setPromoCode("SPRING"); // the monthly fee, while the code allows

// For referrers: the code, the link to share, friends (no names) and rewards.
const ref = await client.referral.get();
```

- A code that can't be used on a card or a top-up fails the request with
  400 `promo_code_<reason>` and a sentence to show.
- A code the user signed up with keeps working on the operations its
  program covers, within its limits, so "half off the first card" can come
  with a sign-up link without the user typing it again.
- The fee can be charged from a linked bank account or card when the balance
  is short: see [Paying for the subscription from a linked method](#paying-for-the-subscription-from-a-linked-method).
- `client.subscription.get()` shows a gift subscription as `kind: "gift"`;
  `gift_until: null` means it doesn't end.
- `tier_icon_url` is the plan's own picture (WebP or SVG) that the operator
  uploaded. When it is `null`, show your own generic one. Draw it with
  `<img>`, not inline, so an SVG stays a picture.
- Rewards and code bonuses are bonuses: a discount on our services, not
  money. Show friends without names; the API sends none.

## Documents

Everything the operators write lives in one tree: blog posts, the knowledge
base, legal pages. `client.documents` reads it. The calls work before the
user signs in and show more once they have: a signed-in user also gets the
articles marked for users. The SDK attaches the session token when it has
one, so the same call serves the public site and the cabinet.

```ts
// The public blog, newest first.
const { documents, total } = await client.documents.list({ category: "blog", perPage: 10 });

// The knowledge base for a sidebar: folders plus the articles in them.
const tree = await client.documents.tree({ category: "knowledge-base" });
const roots = tree.folders.filter((f) => f.parent_id === null);

// One document by its permanent address.
const doc = await client.documents.get("how-to-top-up");

// Tags work across categories.
const tagged = await client.documents.list({ tag: "fees" });
const tags = await client.documents.tags();
```

A document comes as `body_blocks` (typed nodes to map onto your components)
and `body_markdown` (for your own renderer). Image URLs are relative to the
API origin; `client.assetUrl(url)` makes them absolute.

Links between documents arrive as site paths: `/blog/<slug>` for a post,
`/docs/<slug>` for anything else. Each document's `site_path` says which one
it lives at. Route those two prefixes to your document pages and the links
keep working when a document is renamed or moved.

### Legal pages and their history

Every saved text is a version with the date it took effect. The footer
links to the current text; a contract page can show what applied on a given
day.

```ts
const offer = await client.documents.get("offer");               // in force now
const history = await client.documents.versions("offer");        // newest first
const old = await client.documents.get("offer", { at: "2026-01-01T00:00:00Z" });
const v2 = await client.documents.version("offer", 2);
```

A version dated ahead stays out of `get()` until its day comes, so a new
redaction can be prepared in advance.

### Changing the email

A new address proves it is the user's with a code sent there; nothing
changes before the code comes back, and the old address gets a notice.

```ts
const { challenge_id, destination_hint } = await client.auth.requestEmailChange({ email });
// "We sent a code to ne***@example.com"
const user = await client.auth.confirmEmailChange({ challengeId: challenge_id, code });
```

`linkEmail` is only for the first address of an account made in the Mini App.

### Setting or changing the password

An account made by signing in with a code from an e-mail has no password.
`user.has_password` (from `auth.me()`) says which form to show. With a
password, the user changes it with the current one. Without one, a code goes
to the account's address first, so a session left open on someone else's
device is not enough to set a password.

```ts
const user = await client.auth.me();
if (user.has_password) {
  await client.auth.changePassword({ current_password, new_password });
} else {
  const { challenge_id, destination_hint } = await client.auth.requestPasswordSetup();
  // "We sent a code to al***@example.com"
  await client.auth.confirmPasswordSetup({ challengeId: challenge_id, code, newPassword });
}
```

Changing or setting the password pauses
[one-click top-ups](#the-pause) for a while, so say it on the form of a user
with linked payment methods.

Signing in with a code keeps working after a password is set. Errors to
handle: `weak_password` (400, fix the password, the code still works),
`invalid_code` (401), `resend_too_soon` and `too_many_requests` (429), `email_required` (409, a
Telegram account adds an address first), `email_not_proven` (409, sign in
with a code first).

### Receipts

Every payment gets a numbered receipt within a minute: a wallet top-up, a
card top-up and a card's issue price. It is mailed to the user and can be
shown next to the payment.

```ts
const [receipt] = await client.receipts.list({ refId: deposit.id });
// receipt.number "R-000123", paid_amount + paid_currency, method,
// and for a top-up credited_amount + credited_currency and rate
```

### Consents

Send the boxes the user ticked with the sign-up and with a card order. The
server records each one with the version of its documents in force at that
moment, so the client never sends document versions.

```ts
await client.auth.register({ email, password, consents: ["terms", "personal_data", "marketing"] });
await client.cards.create({ productId, currency: "USD", consents: ["terms"], idempotencyKey });

const { consents } = await client.consents.get();   // where each one stands
await client.consents.set("marketing", false);       // advertising off in every channel
```

The cookie banner reports its choice the same way, signed in or not; before
sign-in it is kept under the anonymous key and moves to the account at
sign-up. Declining analytics deletes the visitor's recorded visits and
analytics ids.

```ts
await client.consents.setCookies({ analytics: false });
```

`terms` covers the offer, the tariffs and the privacy policy. A deployment
can refuse a sign-up without `terms` and `personal_data`
(400 `consents_required`). Only `marketing`, `cookies_analytics`,
`holder_data_transfer`, `dispute_documents_transfer`, `identity_verification`,
`biometric_processing`, `payment_method_linking` and `recurring_charges` can be
withdrawn later; the required ones go with the account.

`payment_method_linking` is given by the box on the top-up form (see
[Topping up in one click](#topping-up-in-one-click)). `recurring_charges` is a
separate consent, to charges by a subscription; `subscription.setAutopay()` gives
it (see [Paying for the subscription from a linked method](#paying-for-the-subscription-from-a-linked-method)).
These two are given only there. `client.consents.set()` with `true` records
nothing for them and doesn't throw, so don't draw them as switches that can be
turned on: the answer shows where each one really stands.
Withdrawing the first unlinks at once the payment methods linked under it.
Withdrawing the second stops the charges at once and leaves the method linked.
Neither touches the other.

#### What reaches the card issuer

By default the card issuer gets no real details of the user. A product with
`holder_data_required: true` is different: its cards go out with the user's
real details, so the cabinet shows a consent screen before the order and
sends `holder_data_transfer` with it. Without the consent the order fails
with 409 `holder_data_consent_required`. Once given, the consent stands for
later cards until the user withdraws it.

```ts
import { HOLDER_DATA_CONSENT, type ConsentKind } from "@takeal/cusfront-sdk";

const consents: ConsentKind[] = ["terms"];
if (product.holder_data_required) {
  if (!(await askHolderDataConsent())) return; // your consent screen
  consents.push(HOLDER_DATA_CONSENT);
}
await client.cards.order({ productId: product.id, method: "sbp", consents, idempotencyKey });
```

The user's documents go to the issuer in a dispute only after a consent of
its own, given for the disputed card:

```ts
await client.consents.allowDisputeDocuments({ cardId: card.id });
```

### Identity verification

Some features may need the user to verify who they are first: a card
product, a plastic card, a way to top up. Which ones, and which level each
needs, is up to the site. The lists say so: a card product and each method
of `fundingOptions.list()` carry `required_level` (null when nothing is
needed) and `verification_needed` (the user doesn't hold that level yet).
Show the item with its price and send the user to the check instead of
hiding it.

```ts
const v = await client.verification.get();
// v.level: what the user holds; v.next_level: what a new check is for.
const next = v.level_details.find((d) => d.level === v.next_level);
showBeforeCheck(next?.opens, next?.needs); // the site's own words

if (v.available) {
  const attempt = await client.verification.start(); // or start("full")
  window.location.assign(attempt.url!);
}
```

The check runs on the provider's page. Afterwards the user comes back to
the address the site set up, with `verificationSessionId` and `status` added
to it. Don't go by that `status`, anyone can type it into the address. Call
`client.verification.get()` and show what it says: `latest.state` and
`level`. The result can take a few seconds to arrive, so ask again if
`latest.state` is still `in_progress`.

A feature used without its level throws `VerificationRequiredError`, a kind
of `ApiError` with the level in `requiredLevel`. Nothing was charged.

```ts
import { isVerificationRequired } from "@takeal/cusfront-sdk";

try {
  await client.cards.order({ productId: product.id, method: "card", idempotencyKey });
} catch (e) {
  if (isVerificationRequired(e)) return goToVerification(e.requiredLevel);
  throw e;
}
```

When `available` is false, the site checks documents by hand: the user
writes to support, and the level shows up in `get()` once given.

#### Before an identity check

An identity check needs the user's consent to it, and a check that looks at
the face also needs a separate consent to the processing of biometric data,
signed with a code from an e-mail. The texts are the ones the tenant
published; show each before asking. Without a consent, starting the check
fails with 409 `verification_consent_required` or
`biometric_consent_required`, so the cabinet knows which screen to show.

```ts
import { BIOMETRIC_CONSENT, VERIFICATION_CONSENT } from "@takeal/cusfront-sdk";

// 1. The consent to the check.
const plain = await client.consents.text(VERIFICATION_CONSENT);
if (!plain.stands) {
  if (!(await showConsent(plain.documents))) return; // your consent screen
  await client.consents.allowVerification();
}

// 2. The biometric consent, signed with a code.
const bio = await client.consents.text(BIOMETRIC_CONSENT);
if (!bio.stands) {
  if (!(await showConsent(bio.documents))) return;
  const { challenge_id, destination_hint } = await client.consents.requestCode();
  const code = await askForCode(destination_hint); // "we sent a code to al***@example.com"
  await client.consents.signBiometrics({ challengeId: challenge_id, code });
}

// 3. The check itself.
const check = await client.verification.start();
location.href = check.url!;
```

A consent counts for the text the user saw. When the tenant publishes a new
version, `stands` turns back to `false` and the user is asked again. A
level the tenant marked as having no face check needs only the first
consent.

A consent with no text is no consent. While the tenant hasn't published a
text, `published` is `false`, giving the consent fails with 409
`consent_text_missing`, and starting a check fails with 409
`verification_unavailable`. Hide the check in that case.

`biometric_processing` can't be withdrawn in the middle of a check that
looks at the face: that fails with 409 `face_check_in_progress` until the
check is decided, expired or abandoned. `identity_verification` can be
withdrawn at any time, and a check that has already started carries on.

### From `client.blog`

`client.blog` still works for one release and is marked deprecated. Same
posts, same slugs: `client.blog.list()` is `client.documents.list({ category: "blog" })`
with `documents` instead of `posts` in the result, and `client.blog.get(slug)`
is `client.documents.get(slug)`.

## Where users come from

Every account gets a record of where its owner came from: the first visit,
the last one before sign-up and how many there were in between. The app's
part is to report visits and to pass the visitor's key at sign-up.

```ts
import { anonymousKey, currentTouch } from "@takeal/cusfront-sdk";

// On every page load. A visit with nothing new is not stored, so there is
// no need to decide on the client side.
const key = anonymousKey();
if (key) await client.attribution.touch({ anonymous_key: key, ...currentTouch() });

// In the sign-up form.
await client.auth.register({ email, password, attribution: { anonymous_key: key } });
```

`anonymousKey()` keeps a random id in a cookie and in `localStorage` for a
year. If one of the two is cleared, the id comes back from the other. Pass
`{ cookieDomain: ".example.com" }` when the site and the app live on
different subdomains. In the Telegram Mini App the key is the Telegram id,
and the server reads the `startapp` code from `initData` itself.

A visit counts as your campaign only when its code is in the operator's
campaign directory. Put the code in `utm_campaign`, or in a Telegram link as
`startapp=<code>`.

After sign-up, ask how the user heard about you, once:

```ts
const { survey_pending } = await client.attribution.status();
if (survey_pending) {
  // "friend" | "telegram_channel" | "search" | "ads" | "review" | "other" | "skipped"
  await client.attribution.answerSurvey("other", "A podcast");
}
```

## Analytics

Call `track()` once per event and the SDK hands it on: to PostHog on every page, to Yandex Metrica on public pages only. Nothing is bundled. PostHog comes from your own `posthog-js` when you pass `load`, otherwise from its script; Metrica comes from its tag script. Neither loads until `initAnalytics` asks for it.

Every page belongs to a zone, and the zone decides what is collected:

| | `public` | `cabinet`, `miniapp` |
|---|---|---|
| PostHog autocapture | on, with element texts | on, without texts or attributes |
| Heatmaps | on | off |
| Masking in recordings | every input | every input and all text |
| Session recording | off; `sessionRecording: true` turns it on | off; `sessionRecording: true` turns it on |
| Yandex Metrica | yes, without Webvisor | never |

### Public pages

```ts
import { initAnalytics, track, identify, posthogDistinctId } from "@takeal/cusfront-sdk/analytics";

initAnalytics({
  zone: "public",
  posthog: { key: "phc_…", host: "https://example.com/ingest", sessionRecording: true },
  metrika: { counterId: 12345678 },
});

track("signup_started");

// The sign-up form.
const session = await client.auth.register({
  email,
  password,
  attribution: { anonymous_key: key, posthog_distinct_id: await posthogDistinctId() },
});
track("signup_completed");
identify(session.user.id);
```

### Cabinet

```ts
import { initAnalytics, identify, resetAnalytics, NO_CAPTURE_CLASS } from "@takeal/cusfront-sdk/analytics";

initAnalytics({
  zone: "cabinet",
  posthog: {
    key: "phc_…",
    host: "https://example.com/ingest",
    load: () => import("posthog-js").then((m) => m.default), // posthog-js 1.187 or later
  },
});

identify(session.user.id); // after sign-in
resetAnalytics();          // on sign-out
```

Put card details, balances and the operations history inside `NO_CAPTURE_CLASS` (`ph-no-capture`). PostHog leaves these blocks out of autocapture and blanks them in recordings.

```tsx
<div className={NO_CAPTURE_CLASS}>{balance}</div>
```

Turn on `sessionRecording: true` last, after you have watched one of your own cabinet sessions in PostHog and seen no values in it at all: no card number, balance, amount or e-mail.

### Session recording

With `sessionRecording: true` PostHog records the visit in every zone, and a walk from the home page through sign-up into the cabinet is one recording. Without the flag nothing is recorded anywhere.

On public pages every input is masked and the page text is kept. In the cabinet and the Mini App every text and every input is masked. Blocks with `NO_CAPTURE_CLASS` are left out of recordings everywhere. `setAnalyticsZone` switches the masking at once and leaves the recording running.

The masking is decided when the recorder first sees a piece of text, and nothing goes back over what it has already recorded. Text recorded on a public page stays readable in the recording; text that first appears in the cabinet is masked. So:

- Call `setAnalyticsZone("cabinet")` before the cabinet renders: in the router's before-navigation hook, not after it. Going back to the site, calling it after the page has changed is fine, the masking just lasts a moment longer.
- Put `data-analytics-zone="cabinet"` (`ZONE_ATTRIBUTE`) on the root element of the cabinet's layout, and `"miniapp"` on the Mini App's. Text inside it is masked from the first render even if the zone call comes late.
- Anything that shows personal data outside that root and stays on screen across the move, such as a header with the user's e-mail or balance after sign-in, gets `MASK_TEXT_CLASS` (`ph-mask`, text masked on every page) or `NO_CAPTURE_CLASS` (not recorded at all). Otherwise the header the recorder saw on the public page, already holding the e-mail, stays readable.

When the SDK can't tell where the page is (before `initAnalytics`, an unknown zone), recordings mask everything.

### Consent

Call `initAnalytics` once the visitor has agreed to analytics cookies, or call it early with `consent: false`: then nothing loads until they agree. When the answer changes in an open tab, tell the SDK:

```ts
setAnalyticsConsent(false); // recording stops, PostHog opts out, Metrica falls silent
setAnalyticsConsent(true);  // PostHog opts back in, the recording resumes when it is on
```

Deleting the analytics cookies and the kept ids on a refusal stays with the app (`forgetAnalyticsIds()` and the cookie banner's own cleanup).

### Telegram Mini App

The same as the cabinet, with `zone: "miniapp"`.

### Metrica only on public pages

Metrica never loads in the cabinet or in the Mini App, even when `metrika` is passed. From the browser it gets page views and two goals, `signup_started` and `signup_completed`. Deposits, cards and subscriptions reach Metrica from the server with their amount in roubles, so the browser doesn't send them. Webvisor, the click map and link tracking are off: Metrica sees only what the SDK sends it.

When the site and the cabinet are one app, call `setAnalyticsZone("cabinet")` as the user enters the cabinet, before its page renders. PostHog switches to masking, and Metrica stops receiving anything. A full page load into the cabinet is safer, because then Metrica isn't on the page at all. If `initAnalytics` finds Metrica on a cabinet page, it warns in the console.

### Events and page views

`track(name, props)` accepts only names from `ANALYTICS_EVENTS`, and any other name is a type error. Besides the two sign-up events, the list holds the platform's own event types (`deposit_confirmed`, `card_issued` and the rest), so an event has the same name in PostHog and in reports built from the database.

Call `page()` on every route change. `initAnalytics` sends the first page view itself, and the same address twice in a row counts once.

Identify users by the platform's user id (`session.user.id`), never by e-mail. PostHog creates profiles for identified users only.

### What never leaves the browser

Every event goes through one filter, PostHog's autocapture included:

- in page addresses, UUIDs, numeric ids and long tokens become `:id`, query parameters with secrets or personal data are dropped, and so is the fragment;
- campaign tags (`utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`) and click ids (`yclid`, `gclid`, `fbclid`, `msclkid` and the like) stay exactly as they came, ids of any length included. A tag goes only when it holds an e-mail address, a phone number written as one (`+7 900 …`, `8 (900) 123-45-67`), a card number or a token. Ids an ad account strings together with `|`, `:`, `,`, `;`, `=` or `/` (Yandex Direct's `gid|…|aid|…`, say) are read as separate ids and stay. A click id goes when it has characters a click id never has;
- properties named `email`, `phone`, `name`, `first_name` and the like are dropped, and so is any value that looks like an e-mail address, a phone number or a card number;
- amounts and currencies pass.

The same filter is exported as `sanitizeUrl` and `sanitizeProperties`.

### A proxy on your own domain

Ad blockers cut direct requests to PostHog, so serve it from a path on your domain and pass that path as `host`. The path should:

- forward `/static/*` to `https://eu-assets.i.posthog.com/static/*` and everything else to `https://eu.i.posthog.com`;
- be left out of the service worker's offline cache, and never cached anywhere else either;
- stay out of the sitemap and be closed to indexing (`Disallow` in `robots.txt`, `X-Robots-Tag: noindex`).

With Next.js:

```js
// next.config.js
export default {
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      { source: "/ingest/static/:path*", destination: "https://eu-assets.i.posthog.com/static/:path*" },
      { source: "/ingest/:path*", destination: "https://eu.i.posthog.com/:path*" },
    ];
  },
};
```

With Workbox, add `/^\/ingest\//` to `navigateFallbackDenylist` and give the path no runtime caching route.

## Support chat

`client.support` is the chat with support: one conversation per person, the
same one the Telegram bot feeds. Support agents answer from their own inbox,
and the answers come back here.

```ts
// A message with a picture from a file input.
const file = input.files![0];
const sent = await client.support.send({
  text: "The card was declined at the shop",
  files: [{ fileName: file.name, contentType: file.type, data: file }],
});
// sent.status === "queued" at first; "delivered" once support has it.

const chat = await client.support.list();
// chat.status: "none" | "open" | "resolved"; chat.items oldest first.
for (const m of chat.items) {
  if (m.author === "support") {
    // Cleaned HTML, ready to show: paragraphs, line breaks, bold, italic,
    // strikethrough, code, links, lists and quotes. Nothing else gets through.
    bubble.innerHTML = m.html;
    caption.textContent = m.operator_name ?? "Support";
  } else {
    bubble.textContent = m.text;
  }
  for (const a of m.attachments) {
    const blob = await client.support.attachment(a.id); // the person's own or support's
  }
}

// Older messages:
if (chat.has_more) await client.support.list({ before: chat.items[0].created_at });
```

Show what the person sent right away, with its `status`: `queued` turns into
`delivered` within seconds, and `failed` means the message could not be passed
on (support sees those too and can send them again). Files are pictures and
PDF up to 20 MB by default; the platform sets both, and a file it doesn't take
comes back as a 400 with the reason. Up to 10 files per message.

When support closes the conversation after answering, `chat.rating_request`
asks how it went (a `support_rating_requested` notification points there too).
Show 1 to 5 and an optional comment, then
`client.support.rate(chat.rating_request.id, { rating: 5, comment })`. The
question goes away once answered; a person who wrote from Telegram is asked
there instead, with buttons.

A new answer also arrives as a `support_reply` notification (see
[Notifications](#notifications-inbox)) with `href: "/support"`. Writing to a
conversation support has closed opens it again.

## Notifications (inbox)

Everything the API tells a user (a confirmed deposit, a card transaction, a
sign-in from a new device) is kept as an inbox item, whatever else was sent
as a nudge (a push, a Telegram message, an email). The inbox is what your app
shows; `client.notifications` reads it.

```ts
const page = await client.notifications.list({ limit: 20 });
// page.items (newest first), page.next_cursor, page.unread_count

const more = await client.notifications.list({ cursor: page.next_cursor! });
const onlyMoney = await client.notifications.list({ unreadOnly: true, category: "money" });

await client.notifications.markRead(page.items[0].id);
await client.notifications.markAllRead();          // or markAllRead(isoTimestamp)
await client.notifications.remove(page.items[1].id);
const badge = await client.notifications.unreadCount();
```

An item has `title`, `body`, a `category` (`money`, `card`, `security`,
`account`, `marketing`), `read_at` (`null` while unread), free-form `data`
about the event, and `href`: a path inside your app to open on tap
(`/cards/<id>`, `/deposits/<id>`, `/subscription`, `/settings/sessions`) or
`null`. Route `href` through your own router; the SDK doesn't navigate.

A `card_otp` item carries a code the card issuer sent and could not deliver
itself; the user needs it right now. `data.purpose` says what for: `payment`
(a 3-D Secure purchase; `merchant_name`, `amount` and `currency` are there)
or `wallet` (adding the card to Apple Pay or Google Pay). Show the code large,
with a copy button and a countdown from `expires_in_minutes`; `isCardOtp(item)`
narrows the type.

A small inbox screen:

```tsx
function Inbox() {
  const [page, setPage] = useState<NotificationPage | null>(null);
  useEffect(() => { client.notifications.list({ limit: 20 }).then(setPage); }, []);
  if (!page) return <Spinner />;
  return (
    <ul>
      {page.items.map((n) => (
        <li key={n.id} className={n.read_at ? "" : "unread"}
            onClick={async () => { await client.notifications.markRead(n.id); if (n.href) router.push(n.href); }}>
          <strong>{n.title}</strong>
          <p>{n.body}</p>
        </li>
      ))}
    </ul>
  );
}
```

(The React entry has `useNotifications()` and `useUnreadCount()`, which do the
state handling for you; see [React hooks](#react-hooks-takealcusfront-sdkreact).)

### Preferences

Where the nudge goes is up to the user:

```ts
const prefs = await client.notifications.getPreferences();
// prefs.primary_channel: "push" | "telegram" | "email" | "sms" | null (automatic)
// prefs.categories: { money: { push: true, email: false }, ... }
// prefs.locale: "en" | "ru" | null
// prefs.available_channels: what this deployment can deliver on; render toggles only for these

await client.notifications.setPreferences({
  primary_channel: "telegram",
  categories: { marketing: { email: true, telegram: false } },
  locale: "ru",
});
```

Every field of `setPreferences` is optional; only what you pass changes. Send
the switches the user changed and nothing else:

```ts
// The user turned one switch off.
const saved = await client.notifications.setPreferences({
  categories: { card: { push: false } },
});
// Draw the screen from `saved`.
```

An operator can change the same switches at the user's request. A form that
sends back everything it got from `getPreferences()` overwrites what the
operator set after the page was opened. Switch by switch works from platform
0.10.0; an older one replaces the whole of `categories` with what it gets, so
there send all the switches.

`primary_channel: null` goes back to automatic (the server picks by the user's
devices). `security` and `money` can't be switched off completely: the inbox
always gets them and at least one outward channel stays on. `marketing` is off
until the user opts in. A `locale` of `null` means "use the language of the
Telegram profile, else the deployment's default".

`client.subscriptions` (announcement channels) is deprecated: it now reads and
writes `categories.marketing` and keeps working, but new code should use
`setPreferences({ categories: { marketing: { ... } } })`.

## Devices

A user has many devices: each browser with a Web Push subscription, each phone
with an FCM or APNs token, and a marker that says "uses the Telegram Mini App".
The server picks where a notification goes from them: a mobile app first,
otherwise the device seen most recently. What each platform can receive:

| Platform | Outward channel | Inbox |
|---|---|---|
| PWA / browser | Web Push | yes |
| Telegram Mini App | messages from the bot (no Web Push) | yes |
| iOS / Android app | FCM / APNs (tokens are accepted now; delivery comes later) | yes |

Web Push in a browser, once notification permission is granted:

```ts
const reg = await navigator.serviceWorker.ready;
if ((await Notification.requestPermission()) === "granted") {
  const device = await client.devices.registerWebPush(reg, { label: "Chrome on Mac" });
  // device.id, device.vapid_public_key
}

// Settings screen, later:
await client.devices.unregisterWebPush(reg);              // this session's Web Push devices
await client.devices.unregisterWebPush(reg, { deviceId }); // or exactly one
```

`registerWebPush` fetches the deployment's VAPID key, subscribes the browser
and registers the subscription as a `webpush` device on the client's platform
(`pwa` or `web`). It throws when push isn't set up on the deployment. Pass
`vapidPublicKey` in the options to skip the key lookup when you already hold it.

Anything else goes through `register` / `list` / `remove`:

```ts
// A native app with a push token:
await client.devices.register({ kind: "fcm", platform: "android", credential: { token }, app_version: "1.4.0" });
// A Telegram Mini App (done for you by @takeal/cusfront-sdk/telegram):
await client.devices.register({ kind: "telegram_miniapp", platform: "telegram", credential: {} });

const devices = await client.devices.list();   // is_current marks the ones from this session
await client.devices.remove(devices[0].id);
```

Registering the same credential twice refreshes the device (and re-enables a
disabled one) instead of creating another. `app_version` defaults to the
version in `X-Takeal-Client`.

`client.push` (`enable`, `disable`, `save`, `remove`, `status`) is deprecated.
The endpoint behind it keeps working as an alias over Web Push devices, but
new code should use `devices.registerWebPush` / `devices.unregisterWebPush`.

Your service worker shows the notification; the payload is JSON with `title`,
`body` and `url`. To keep an open tab's badge fresh, also post a message to
the open clients:

```js
self.addEventListener("push", (event) => {
  const payload = event.data.json();
  event.waitUntil(Promise.all([
    self.registration.showNotification(payload.title, { body: payload.body, data: { url: payload.url } }),
    self.clients.matchAll({ type: "window" }).then((clients) =>
      clients.forEach((c) => c.postMessage({ type: "takeal:push" }))),
  ]));
});
```

## Client platform (`X-Takeal-Client`)

Every request carries `X-Takeal-Client: <platform>; <version>`, for example
`pwa; 0.3.0` or `telegram-miniapp; 0.2.8`. The server stores it on the session
and uses it to notice a sign-in from a new device and to choose the
notification channel. Set it with the `client` option:

```ts
const client = createClient({
  baseUrl: "https://api.your-deployment.example.com",
  client: { platform: "ios", version: "1.4.0" },
});
client.client; // { platform: "ios", version: "1.4.0" }
```

`platform` is one of `pwa`, `web`, `telegram-miniapp`, `ios`, `android`.
When you leave the option out, the SDK detects it: `telegram-miniapp` when
`window.Telegram.WebApp.initData` is present, `pwa` when the page runs
installed (`navigator.standalone` or a `display-mode: standalone` media
query), `web` otherwise and on any non-browser runtime. Native wrappers
(Capacitor, React Native) can't be told apart from a browser, so pass `ios`
or `android` yourself. `version` defaults to the SDK version (`SDK_VERSION`).

## Device fingerprint (`X-Takeal-Device`)

Every request that isn't a GET (sign-up, sign-in, the actions a user
confirms) carries `X-Takeal-Device`: what the browser says about its device.
The platform keeps it with the sign-in or the action and links accounts made
on the same device, so the operator can find them. You don't need to call
anything: `createClient` starts collecting when it is created, and a request
that comes before the signals are ready goes without them.

What is collected: the WebGL vendor and renderer with a hash of its limits,
hashes of a canvas drawing and of an audio signal, the screen and pixel
density, the time zone, languages, platform, the number of cores and the
memory, touch, the fonts found from a fixed list, the Client Hints the
browser gives to scripts, and the browser's persistent key (the same one
`anonymousKey()` returns). Card details, passwords and one-time codes are
never part of it.

It serves the security of the accounts, so it doesn't depend on
`initAnalytics` or on the analytics consent: it is sent whatever the
visitor chose in the cookie banner. The operator can switch collecting off
on the platform; the SDK keeps sending and the platform keeps nothing.

`deviceHash()` gives the device hash the platform keeps for this browser.
Tag your own error reports with it to find them by device:

```ts
import { deviceHash } from "@takeal/cusfront-sdk";

const hash = await deviceHash(); // undefined outside a browser or without HTTPS
if (hash) Sentry.setTag("device_hash", hash);
```

The platform's own Sentry events use the same tag name. `collectDevice()`
returns the signals themselves.

If your storefront calls the API through its own server, that server must
pass `X-Takeal-Device` on, together with `User-Agent`, `Accept-Language` and
the `Sec-CH-UA*` headers.

## Platform version (`client.ready()`)

Each SDK release works with a range of platform versions, published as
`SUPPORTED_MEISTER` (for example `">=0.5.0, <0.7.0"`). `client.ready()` calls
`GET /ready` (public, no login) and checks the version the deployment reports
against that range:

```ts
import { createClient, SUPPORTED_MEISTER } from "@takeal/cusfront-sdk";

const client = createClient({ baseUrl: "https://api.your-deployment.example.com" });
const r = await client.ready();
// {
//   compatible: true,
//   platformVersion: "0.5.0",
//   supportedMeister: ">=0.5.0, <0.7.0",
//   healthy: true,
//   status: "ready",
//   raw: { ... }   // the full /ready body
// }
if (!r.compatible) console.warn(r.warning);
```

`compatible` is `false`, with a one-line `warning`, in two cases: the version
is outside the range, or the platform didn't report one (deployments older
than 0.5.0). A degraded platform answers 503 with the same body; `ready()`
returns it with `healthy: false` rather than throwing. Network failures and
other errors throw as usual. `satisfies(version, range)` is exported too if
you want to run the same check yourself.

## Brand config

Whitelabel-friendly by design — the SDK ships no embedded brand. Pass `brand` at runtime and the client app reads it back via `client.brand`:

```ts
type BrandConfig = {
  name: string;
  logoUrl?: string;
  primaryColor?: string;
  supportUrl?: string;
  walletLabel?: string; // how the user's balance is called, e.g. "Acme Wallet"
};
```

Switching brands does **not** require forking or re-publishing the SDK.

The deployment also publishes its live brand config at `GET /branding` (public,
no login needed) — `client.branding.get()` returns `platform_name`,
`merchant_portal_name`, `logo_url`, `favicon_url`, `wallet_label` and the
`primary_color` / `secondary_color` / `accent_color` hex values, so a
client app can re-theme itself at runtime and call the balance whatever the
operator configured. Server values win over the build-time `brand` when both
are present. Any of them can be empty, `platform_name` too: the operator hasn't
set it, so keep your own (`branding.platform_name || client.brand?.name`).

## Sub-exports

Tree-shaking-friendly: import only the resource you need.

```ts
import { AuthResource } from "@takeal/cusfront-sdk/auth";
```

Available now:

- `@takeal/cusfront-sdk` — `createClient` + types.
- `@takeal/cusfront-sdk/auth` — auth-only entry.
- `@takeal/cusfront-sdk/deposits` — `DepositsResource` (money IN via a funder connector) and `depositPayment` (see [Showing the payment](#showing-the-payment)).
- `@takeal/cusfront-sdk/payment-methods` — `PaymentMethodsResource` (linked bank accounts and cards; see [Topping up in one click](#topping-up-in-one-click)).
- `@takeal/cusfront-sdk/payouts` — `PayoutsResource` (payments from the balance), `costIncreasedQuote` (see [Paying a shop's QR code](#paying-a-shops-qr-code)) and `invalidRecipientFields` (see [Sending money to a wallet or a bank account](#sending-money-to-a-wallet-or-a-bank-account)).
- `@takeal/cusfront-sdk/funding-options` — `FundingOptionsResource` (the ways to top up; see [Topping up a card directly](#topping-up-a-card-directly)).
- `@takeal/cusfront-sdk/cards` — `CardsResource` (cards backed by the wallet balance).
- `@takeal/cusfront-sdk/balance` — `BalanceResource` (per-currency wallet balance).
- `@takeal/cusfront-sdk/bonus` — `BonusResource` (bonuses and a price preview; see [Bonuses](#bonuses)).
- `@takeal/cusfront-sdk/close-requests` — `CloseRequestsResource` (close a card with money on it; see [Closing a card with money on it](#closing-a-card-with-money-on-it)).
- `@takeal/cusfront-sdk/documents` — `DocumentsResource` (blog posts, the knowledge base, legal pages; see [Documents](#documents)).
- `@takeal/cusfront-sdk/blog` — `BlogResource` (deprecated: the blog is a category of Documents now).
- `@takeal/cusfront-sdk/subscription` — `SubscriptionResource` (the user's plan; see [Paying for the subscription from a linked method](#paying-for-the-subscription-from-a-linked-method)).
- `@takeal/cusfront-sdk/subscriptions` — `SubscriptionsResource` (announcement channels; deprecated, see [Preferences](#preferences)).
- `@takeal/cusfront-sdk/wallet` — `WalletResource` (the wallet's currency).
- `@takeal/cusfront-sdk/sessions` — `SessionsResource` (where the user is signed in).
- `@takeal/cusfront-sdk/push` — `PushResource` (Web Push subscription; deprecated, see [Devices](#devices)).
- `@takeal/cusfront-sdk/notifications` — `NotificationsResource` (the inbox and notification preferences).
- `@takeal/cusfront-sdk/devices` — `DevicesResource` (Web Push, mobile push tokens, the Telegram Mini App marker).
- `@takeal/cusfront-sdk/me` — `MeResource` (link or unlink Telegram for the signed-in user).
- `@takeal/cusfront-sdk/history` — `HistoryResource` (the user's money history).
- `@takeal/cusfront-sdk/consents` — `ConsentsResource` (what the user agreed to).
- `@takeal/cusfront-sdk/receipts` — `ReceiptsResource` (a numbered receipt for every payment).
- `@takeal/cusfront-sdk/support` — `SupportResource` (the chat with support; see [Support chat](#support-chat)).
- `@takeal/cusfront-sdk/attribution` — `AttributionResource`, `anonymousKey`, `currentTouch` (where users come from).
- `@takeal/cusfront-sdk/webhooks` — HMAC-SHA256 signature verifier (no network, isomorphic).
- `@takeal/cusfront-sdk/react` — optional React hooks layer (`ClientProvider` + `useMe` / `useDeposits` / `useCards` / `useCardProducts` / `useBalance` / `useNotifications` / `useUnreadCount`). React is a `peerDependency`, never bundled.
- `@takeal/cusfront-sdk/telegram` — Telegram Mini App `initData` → authenticated client bridge.
- `@takeal/cusfront-sdk/analytics` — `initAnalytics`, `setAnalyticsZone`, `setAnalyticsConsent`, `track`, `page`, `identify`, `resetAnalytics`, `posthogDistinctId` (PostHog and Yandex Metrica behind one call; see [Analytics](#analytics)).

### Verifying webhooks

`verifyWebhook` is pure (no network) and isomorphic (Web Crypto — Node 20+,
browsers, Bun, Deno, Workers). Verify against the **raw** request body bytes —
not re-serialised JSON — using the secret your endpoint was provisioned with:

```ts
import { verifyWebhook, SIGNATURE_HEADER } from "@takeal/cusfront-sdk/webhooks";

const ok = await verifyWebhook({
  payload: rawBody,                              // string, Uint8Array or Buffer, verbatim
  signatureHeader: req.headers[SIGNATURE_HEADER.toLowerCase()],
  secret: process.env.TAKEAL_WEBHOOK_SECRET!,
});
if (!ok) return res.status(401).end();
```

Algorithm: HMAC-SHA256, header `X-Takeal-Signature: sha256=<hex>`, signed over
the raw body bytes (no timestamp). Comparison is constant-time.

Webhooks about a failure have `failure_code` next to `failure_reason` from
platform 0.10.1 on. Choose your own wording by the code, and show the reason for a
code you don't know: new ones may be added.

| Event | `failure_code` |
|---|---|
| `payment.refund_failed` | `declined` (the payment provider refused), `not_sent` (it didn't send the refund), `provider_unavailable` (it could not be asked), `insufficient_funds` (the merchant's balance didn't cover the refund), `other` |
| `card.*`, `card.reload_failed` to an organization | `declined` (the card provider refused), `provider_unavailable` (it couldn't be asked), `insufficient_funds` (the prepay balance didn't cover it); `null` when nothing failed |

> **Card details:** `client.cards.reveal()` returns the full card number and
> CVV to the signed-in user, along with the billing address the card is
> registered at, which merchants ask for at checkout; no password or code is
> asked again, and the API rate-limits and logs every call. The rest of
> `client.cards` is catalog, listProducts, getProduct, create, get, list,
> update, balance, topUpTerms, topUp, freeze, unfreeze and terminate.

## React hooks (`@takeal/cusfront-sdk/react`)

An optional React layer ships from a separate entry point. React is a
`peerDependency` (`>=18`) and is never bundled, so non-React consumers pay
nothing for it. Install React in your app, then:

```sh
pnpm add react   # if not already present
```

Wrap your tree once in a `ClientProvider`, then read data with the hooks:

```tsx
import { createClient } from "@takeal/cusfront-sdk";
import { ClientProvider, useBalance } from "@takeal/cusfront-sdk/react";

// Build the client once — module scope or a useMemo, not per-render.
const client = createClient({
  baseUrl: "https://api.your-deployment.example.com",
});

function Root() {
  return (
    <ClientProvider client={client}>
      <Wallet />
    </ClientProvider>
  );
}

function Wallet() {
  const { data, error, loading, refetch } = useBalance("USD");

  if (loading) return <Spinner />;
  if (error) return <ErrorBanner onRetry={refetch} />;
  return (
    <div>
      {data!.amount} {data!.currency}
      <button onClick={() => void refetch()}>Refresh</button>
    </div>
  );
}
```

Every hook returns the same shape — `{ data, error, loading, refetch }`:

- `useMe()` — current authenticated user (`client.auth.me()`).
- `useDeposits()` — the user's deposits (`client.deposits.list()`).
- `useCards()` — the user's cards (`client.cards.list()`).
- `useCardProducts()` — the cards the user can order (`client.cards.listProducts()`).
- `useBalance(currency)` — wallet balance for one currency
  (`client.balance.get(currency)`); re-fetches when `currency` changes.
- `useUnreadCount({ pollMs? })` — unread inbox items for a badge
  (`client.notifications.unreadCount()`). Refreshes in the background every
  `pollMs` (default 30000; `0` turns polling off) and whenever the page's
  service worker posts `{ type: "takeal:push" }` (see [Devices](#devices)),
  without flipping `loading`.

`useNotifications({ unreadOnly?, category?, limit? })` returns the same shape
plus `markRead(id)`, `markAllRead()`, `loadMore()` and `loadingMore`.
`loadMore` fetches the next page by `next_cursor` and appends its items to
`data.items`; the two mark helpers update `data` right away so the list
doesn't flicker.

```tsx
function Inbox() {
  const inbox = useNotifications({ limit: 20 });
  const unread = useUnreadCount();

  if (inbox.loading) return <Spinner />;
  if (inbox.error) return <ErrorBanner onRetry={inbox.refetch} />;
  return (
    <>
      <h2>Inbox {unread.data ? `(${unread.data})` : ""}</h2>
      <button onClick={() => void inbox.markAllRead()}>Mark all read</button>
      {inbox.data!.items.map((n) => (
        <Row key={n.id} unread={!n.read_at} onClick={() => void inbox.markRead(n.id)}>
          {n.title}
        </Row>
      ))}
      {inbox.data!.next_cursor && (
        <button disabled={inbox.loadingMore} onClick={() => void inbox.loadMore()}>More</button>
      )}
    </>
  );
}
```

`useClient()` exposes the raw client from context for one-off writes
(e.g. `client.deposits.initiate(...)`) — it throws a clear error if called
outside a `ClientProvider`.

The hooks are SSR-safe (fetches run only inside `useEffect`, never during
server render) and have no third-party data-fetching dependency. In-flight
requests are guarded against unmounted-component writes.

## Token storage

`createClient` accepts a pluggable `TokenStore`. The default is:

- Browser: `localStorage` (key `takeal_jwt`).
- Node / SSR / Worker: in-memory.
- Capacitor / React Native: pass your own (Keychain / EncryptedSharedPreferences wrapper).

```ts
import { createClient, inMemoryStore } from "@takeal/cusfront-sdk";

const client = createClient({
  baseUrl: "...",
  tokenStore: inMemoryStore(), // never persist
});
```

## Errors

Two narrow error types — branch on the type guard, not `instanceof`:

```ts
import { isApiError, isNetworkError } from "@takeal/cusfront-sdk";

try {
  await client.auth.login({ email, password });
} catch (e) {
  if (isApiError(e)) {
    // e.status, e.code, e.message, e.body
    if (e.code === "invalid_credentials") showInlineError();
  } else if (isNetworkError(e)) {
    showOfflineBanner();
  } else {
    throw e;
  }
}
```

A form the API didn't take is refused with 400 `validation`. When a single field
is to blame, `field` in the body is its name as you sent it, so the message can go
next to it. It is absent when there is no such field, and on platforms before
0.10.1:

```ts
if (e.code === "validation") {
  const { field } = e.body as { field?: string }; // "amount", "billing_address.country"
  if (field) markInvalid(field);
  else showFormError();
}
```

Codes worth a wording of their own on the card screens:

| `e.code` | What happened | What to tell the user |
|---|---|---|
| `provider_unavailable` (503) | The card issuer did not answer. Nothing was moved. | Try again in a few minutes. The card itself keeps paying: only the action failed. |
| `provider_declined` (502) | The issuer refused the move. Nothing was moved. | The issuer would not do it; the wallet is untouched. |
| `provider_refused` (409) | The issuer did not take the PIN. | Try another PIN or later. |
| `card_locked` (409) | Support holds the card, or the issuer froze it. | Only support can change this card. |
| `wallet_not_supported` (409) | The card can't be added to a phone wallet. | Hide the "Add to wallet" button. |
| `balance_on_close_only` (409) | The money on this card comes back only when it is closed, so it can't move to another card. Nothing was moved. | Close the card with a refund to get the money back. Leave such cards out of the sources of a top-up. |
| `organization_tops_up` (409) | An organization gave the user this card, and only it puts money on it. Nothing was moved. | Hide the top-up button on this card and leave it out of the destinations of a transfer. |
| `holder_data_consent_required` (409) | The card goes out with the user's real details and they have not agreed to that. | Show the consent screen, then order again with `holder_data_transfer`. |
| `not_supported` (501) | This issuer cannot do that (take money back off a card, reveal, PIN). | Hide the control. |
| `insufficient_funds` (402) | The wallet holds less than that. | Top up the wallet first. |
| `verification_required` (403) | The feature needs an identity verification level the user doesn't hold. Thrown as `VerificationRequiredError`. | Lead them to the check for `e.requiredLevel`. |
| `address_blocked` (403) | Access from the user's network is closed for a while because of suspicious activity from it. Any request can get it, sign-in and sign-up most often. `isAddressBlocked(e)` tells it apart; `e.retryAfterSeconds` says when it opens again, and is missing when the block has no set end. | Try again later, in that many minutes or hours when you know it. |

## Development

```sh
pnpm install
pnpm refresh-types   # regenerate src/types.gen.ts from openapi-snapshot.json
pnpm build           # tsup → dist/
pnpm test            # vitest
pnpm typecheck       # tsc --noEmit
```

The OpenAPI snapshot lives at `openapi-snapshot.json` and is committed; refresh it from a running Takeal deployment with:

```sh
curl https://api.your-deployment.example.com/docs/openapi.json > openapi-snapshot.json
pnpm refresh-types
```

## License

MIT — see [LICENSE](./LICENSE).
