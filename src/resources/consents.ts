import type { HttpClient } from "../http.js";
import { anonymousKey, forgetAnalyticsIds } from "./attribution.js";

/**
 * Consents resource — `client.consents.*`: what the user agreed to.
 *
 * ```ts
 * const { consents } = await client.consents.get();
 * await client.consents.set("marketing", false); // advertising off everywhere
 * ```
 *
 * Consents are first given with the sign-up (`auth.register({ consents })`,
 * `auth.exchangeTelegram({ consents })`) and with a card order
 * (`cards.create({ consents })`). Each one is recorded with the version of
 * its documents in force at that moment; the client sends kinds only.
 *
 * Two of them guard what reaches a card issuer:
 *
 * - `holder_data_transfer`: the user's real personal details go to the card
 *   issuer. A product with `holder_data_required` is issued only while it
 *   stands; show the consent screen before the order and send the kind in
 *   the order's `consents` (or give it with {@link ConsentsResource.allowHolderData}).
 *   Without it the order fails with 409 `holder_data_consent_required`.
 * - `dispute_documents_transfer`: the user's documents go to the card issuer
 *   when a payment is disputed. Nothing is sent without it; give it with
 *   {@link ConsentsResource.allowDisputeDocuments}, naming the disputed card.
 *
 * Two of them come before an identity check:
 *
 * - `identity_verification`: needed for any check. Give it with
 *   {@link ConsentsResource.allowVerification}.
 * - `biometric_processing`: needed for a check that looks at the face. It is
 *   signed with a code from an e-mail: {@link ConsentsResource.requestCode},
 *   then {@link ConsentsResource.signBiometrics}.
 *
 * Both of these count for the text the user saw; when the tenant publishes a new
 * version, they are asked again. {@link ConsentsResource.text} gives the
 * text and says whether the user still has to agree.
 *
 * Two of them stand under linked payment methods. Each is given only where a
 * method is linked: `set(kind, true)` records nothing for them. Withdrawing one
 * stops the charges under it at once and leaves the other alone:
 *
 * - `payment_method_linking`: top-ups from a linked method without going to
 *   the bank. It is given by `save_payment_method` of `deposits.initiate`.
 *   Withdrawing it unlinks those methods.
 * - `recurring_charges`: charges by a subscription. It is given by
 *   `subscription.setAutopay()`. Withdrawing it leaves the method linked.
 */

/** The user's real personal details go to the card issuer. */
export const HOLDER_DATA_CONSENT = "holder_data_transfer";
/** The user's documents go to the card issuer in a dispute. */
export const DISPUTE_DOCUMENTS_CONSENT = "dispute_documents_transfer";
/** The user agrees to an identity check. */
export const VERIFICATION_CONSENT = "identity_verification";
/** The user agrees to the processing of biometric data in a check that looks
 *  at the face. Signed with a code. */
export const BIOMETRIC_CONSENT = "biometric_processing";
/** The user agrees to link a payment method and top up from it without going
 *  to the bank. */
export const PAYMENT_METHOD_CONSENT = "payment_method_linking";
/** The user agrees to charges by a subscription from a linked payment method. */
export const RECURRING_CHARGES_CONSENT = "recurring_charges";

/** `terms` covers the offer, the tariffs and the privacy policy together. */
export type ConsentKind =
  | "terms"
  | "personal_data"
  | "marketing"
  | "cookies_analytics"
  | typeof HOLDER_DATA_CONSENT
  | typeof DISPUTE_DOCUMENTS_CONSENT
  | typeof VERIFICATION_CONSENT
  | typeof BIOMETRIC_CONSENT
  | typeof PAYMENT_METHOD_CONSENT
  | typeof RECURRING_CHARGES_CONSENT
  // Kinds added later still type-check.
  | (string & {});

/** Where a consent was given. Read from the client header when omitted. */
export type ConsentChannel = "site" | "cabinet" | "miniapp" | "bot";

/** A document a consent refers to, at the version the user accepted. */
export interface ConsentDocument {
  slug: string;
  version: number;
}

export interface ConsentState {
  kind: ConsentKind;
  /** Given and not withdrawn since. */
  given: boolean;
  /** When it was last given; `null` if never. */
  given_at: string | null;
  /** When it was withdrawn after that; `null` while it stands. */
  withdrawn_at: string | null;
  /** The documents it referred to when last given. */
  documents: ConsentDocument[];
  /** Can be withdrawn with {@link ConsentsResource.set}. The required ones
   *  (`terms`, `personal_data`) can't: closing the account withdraws them. */
  optional: boolean;
}

export interface Consents {
  consents: ConsentState[];
}

/** Where and for what a consent is given with {@link ConsentsResource.set}. */
export interface ConsentOptions {
  /** Where it was given. Read from the client header when omitted. */
  channel?: ConsentChannel;
  /**
   * One of the user's cards, for `holder_data_transfer` and
   * `dispute_documents_transfer` only: the card the consent is given for,
   * such as the card a dispute is about. Sent as `card_id` and kept with the
   * consent; a consent given for a card is recorded every time, even when
   * one already stands.
   */
  cardId?: string;
}

/** A document a consent refers to, with its text in force now. */
export interface ConsentText {
  slug: string;
  version: number;
  title: string;
  /** The text in Markdown. `client.documents.get(slug)` gives it as blocks. */
  body_markdown: string;
}

export interface ConsentTexts {
  kind: ConsentKind;
  /** Given with a code: {@link ConsentsResource.requestCode} first. */
  signed: boolean;
  /** Empty when the tenant has published no text for it. */
  documents: ConsentText[];
  /**
   * Every document the consent refers to is published. When `false`,
   * `identity_verification` and `biometric_processing` can't be given
   * (409 `consent_text_missing`) and no identity check starts, so don't show
   * the consent screen.
   */
  published: boolean;
  /**
   * Signed in only: whether the user has given it and it still counts.
   * For `identity_verification` and `biometric_processing` a new version of
   * the text turns this back to `false`. `null` when not signed in.
   */
  stands: boolean | null;
}

/** A code sent for signing a consent. */
export interface ConsentCode {
  /** Send it back with the code to {@link ConsentsResource.signBiometrics}. */
  challenge_id: string;
  /** Where the code went, partly hidden: `al***@example.com`. */
  destination_hint: string;
  expires_at: string;
}

export interface SignConsentInput {
  /** From {@link ConsentsResource.requestCode}. */
  challengeId: string;
  /** The six digits from the e-mail. */
  code: string;
  /** Where it was given. Read from the client header when omitted. */
  channel?: ConsentChannel;
}

export interface CookieChoiceInput {
  /** `true`: analytics cookies allowed; `false`: declined. */
  analytics: boolean;
  /** The visitor's anonymous key. Defaults to the one `anonymousKey()`
   *  keeps (the key visits are sent with); ignored for a signed-in user. */
  anonymousKey?: string;
  /** Where the choice was made. Read from the client header when omitted. */
  channel?: ConsentChannel;
}

export class ConsentsResource {
  constructor(private readonly http: HttpClient) {}

  /** Where each consent stands. */
  async get(): Promise<Consents> {
    return this.http.get<Consents>("/me/consents");
  }

  /**
   * The text of a consent, for the consent screen: the documents it refers
   * to, each in the version in force now. Works signed in or not; signed in,
   * `stands` says whether the user still has to agree.
   *
   * Errors: 400 `unknown_consent`.
   */
  async text(kind: ConsentKind): Promise<ConsentTexts> {
    return this.http.get<ConsentTexts>(`/consents/${encodeURIComponent(kind)}`);
  }

  /** Whether `kind` stands now: given and not withdrawn since. For
   *  `identity_verification` and `biometric_processing` read
   *  `(await text(kind)).stands` instead: it also knows about a new text. */
  async stands(kind: ConsentKind): Promise<boolean> {
    const { consents } = await this.get();
    return consents.some((c) => c.kind === kind && c.given);
  }

  /**
   * Give (`true`) or withdraw (`false`) an optional consent: `marketing`,
   * `cookies_analytics`, `holder_data_transfer` or
   * `dispute_documents_transfer`. `payment_method_linking` and
   * `recurring_charges` can only be withdrawn here: with `true` nothing is
   * recorded, there is no error, and the answer shows where the consent really
   * stands. Withdrawing `marketing` turns advertising
   * off in every channel at once; giving it turns on advertising by e-mail.
   * Withdrawing `holder_data_transfer` leaves the user's cards alone and
   * stops new cards whose product has `holder_data_required`. Withdrawing
   * `payment_method_linking` unlinks the payment methods linked under it; to
   * link one again, send `save_payment_method` with a top-up. Withdrawing `recurring_charges`
   * stops the charges by the subscription and leaves the method linked; to
   * switch them on, call `subscription.setAutopay()`. A call that changes
   * nothing records nothing, unless it names a card.
   *
   * The third argument is the channel, or {@link ConsentOptions} with the
   * channel and the card.
   *
   * Errors: 400 `consent_required` for `terms` or `personal_data`,
   * 409 `consent_text_missing` and `face_check_in_progress` for the
   * identity-check consents (see {@link allowVerification} and
   * {@link signBiometrics}),
   * 400 `unknown_consent`, 400 `card_not_allowed` (a card named with a kind
   * that takes none), 404 `not_found` (not one of the user's cards).
   */
  async set(
    kind: ConsentKind,
    given: boolean,
    options?: ConsentChannel | ConsentOptions,
  ): Promise<Consents> {
    const opts: ConsentOptions =
      typeof options === "string" ? { channel: options } : (options ?? {});
    const body: { kind: ConsentKind; given: boolean; channel?: ConsentChannel; card_id?: string } =
      { kind, given };
    if (opts.channel !== undefined) body.channel = opts.channel;
    if (opts.cardId !== undefined) body.card_id = opts.cardId;
    return this.http.post<Consents>("/me/consents", { body });
  }

  /**
   * The user agreed on the consent screen that their real personal details
   * go to the card issuer (`holder_data_transfer`). Needed before ordering a
   * product with `holder_data_required`, unless the order itself carries the
   * kind in its `consents`.
   */
  async allowHolderData(options?: ConsentOptions): Promise<Consents> {
    return this.set(HOLDER_DATA_CONSENT, true, options);
  }

  /**
   * The user agreed that their documents go to the card issuer for a
   * dispute (`dispute_documents_transfer`). Name the disputed card with
   * `cardId`; each call is then recorded on its own.
   */
  async allowDisputeDocuments(options?: ConsentOptions): Promise<Consents> {
    return this.set(DISPUTE_DOCUMENTS_CONSENT, true, options);
  }

  /**
   * The user agreed on the consent screen to an identity check
   * (`identity_verification`). Every check needs it.
   *
   * Errors: 409 `consent_text_missing` (the tenant hasn't published the
   * text). It can be withdrawn at any time with
   * `set(VERIFICATION_CONSENT, false)`; a check that has already started
   * carries on.
   */
  async allowVerification(channel?: ConsentChannel): Promise<Consents> {
    return this.set(VERIFICATION_CONSENT, true, channel);
  }

  /**
   * Send a code for signing a consent to the account's e-mail address. Only
   * `biometric_processing` is signed this way. The code works for 5 minutes.
   *
   * Errors: 409 `consent_text_missing` (the tenant hasn't published the
   * text), 409 `email_required` (no address on the account yet),
   * 409 `email_not_proven` (the user has to sign in once with a code sent to
   * it), 429 `resend_too_soon` / `too_many_requests` (the message says when to try
   * again), 503 `delivery_failed`.
   */
  async requestCode(kind: ConsentKind = BIOMETRIC_CONSENT): Promise<ConsentCode> {
    return this.http.post<ConsentCode>("/me/consents/code", { body: { kind } });
  }

  /**
   * Sign the consent to the processing of biometric data
   * (`biometric_processing`) with the code from {@link requestCode}. A check
   * that looks at the face starts only after it.
   *
   * Errors: 401 `invalid_code` (wrong, expired or used; nothing is
   * recorded), 409 `consent_text_missing` (the tenant hasn't published the
   * text). Withdrawing it with `set(BIOMETRIC_CONSENT, false)` fails with
   * 409 `face_check_in_progress` while a check that looks at the face hasn't
   * finished.
   */
  async signBiometrics(input: SignConsentInput): Promise<Consents> {
    const body: {
      kind: ConsentKind;
      given: true;
      challenge_id: string;
      code: string;
      channel?: ConsentChannel;
    } = { kind: BIOMETRIC_CONSENT, given: true, challenge_id: input.challengeId, code: input.code };
    if (input.channel !== undefined) body.channel = input.channel;
    return this.http.post<Consents>("/me/consents", { body });
  }

  /**
   * Record what the cookie banner or the cookie settings say about
   * analytics. Works signed in or not: before sign-in the choice is kept
   * under the anonymous key and moves to the account at sign-up (send the
   * same key in `register({ attribution })`). Declining deletes the
   * visitor's recorded visits and analytics ids and stops their conversions
   * going to Metrica. Call it on every change, not on every page load; the
   * same answer twice records nothing (`recorded: false`).
   *
   * Errors: 400 `invalid_anonymous_key` when not signed in and no key could
   * be found.
   */
  async setCookies(input: CookieChoiceInput): Promise<{ recorded: boolean }> {
    const body: { analytics: boolean; anonymous_key?: string; channel?: ConsentChannel } = {
      analytics: input.analytics,
    };
    const key = input.anonymousKey ?? anonymousKey();
    if (key !== undefined) body.anonymous_key = key;
    if (input.channel !== undefined) body.channel = input.channel;
    if (!input.analytics) forgetAnalyticsIds();
    return this.http.post<{ recorded: boolean }>("/consents/cookies", { body });
  }
}
