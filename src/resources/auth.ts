import type { ConsentChannel, ConsentKind } from "./consents.js";
import type { HttpClient } from "../http.js";
import type { TokenStore } from "../token-store.js";
import { isApiError } from "../error.js";
import { withAnalyticsIds, type SignupAttribution } from "./attribution.js";
import type { CodeResult } from "./codes.js";
import {
  cardOrderBody,
  type CardOrder,
  type CardOrderError,
  type CardOrderInput,
} from "./cards.js";

/**
 * Auth resource — `client.auth.*`.
 *
 * Covers the end-user-facing staged auth flow: password login
 * with optional TOTP/OTP step-up, and signing in (or up) with a code sent
 * to the e-mail, no password. The shape mirrors the responses
 * the Takeal API returns from `/auth/login`, `/auth/login/totp`,
 * `/auth/login/otp/verify`, `/auth/login/2fa/switch`, and `/auth/me`.
 *
 * The login methods stash the JWT in the configured `TokenStore` on
 * success so subsequent `client.*` calls authenticate automatically.
 * Step-up responses (TotpRequired / OtpSent) carry their own short-
 * lived challenge token which the caller passes to the next method
 * — those tokens DO NOT go through the TokenStore (they're not the
 * end-state JWT).
 */

export interface User {
  id: string;
  email: string;
  role: string;
  is_active: boolean;
  /** True for users auto-provisioned via the Telegram Mini App who still hold
   *  a synthetic placeholder email. The client should prompt for a real email
   *  and attach it via `auth.linkEmail` — this flips the flag to false. */
  email_pending?: boolean;
  created_at: string;
  updated_at: string;
  /** ISO 4217 code the user's wallet is held in (their own choice, else the
   *  deployment default). Present on `GET /auth/me`. */
  wallet_currency?: string;
  /** The Telegram account linked to this user, or `null` when none is.
   *  Present on `GET /auth/me` and inside every `stage: "jwt"` envelope. */
  telegram?: TelegramLink | null;
  /** Whether the account has a password. `false` for an account that signs
   *  in with codes only: offer "set a password"
   *  ({@link AuthResource.requestPasswordSetup}) instead of "change password"
   *  ({@link AuthResource.changePassword}). Present on `GET /auth/me` and
   *  inside every `stage: "jwt"` envelope from platform 0.8.2; absent on
   *  older servers. */
  has_password?: boolean;
}

/** A Telegram account attached to a user. One Telegram per account and one
 *  account per Telegram. */
export interface TelegramLink {
  /** Telegram username without the `@`, or `null` when the user has none. */
  username: string | null;
  /** When the link was made, ISO-8601. */
  linked_at: string;
}

export interface ExchangeTelegramInput {
  /** Raw `window.Telegram.WebApp.initData`, passed to the server verbatim. */
  initData: string;
  /** Analytics ids for a new account. The Telegram id is the anonymous key
   *  here, and a `startapp` code in `initData` is read by the server. */
  attribution?: SignupAttribution;
  /** Create an account for a Telegram id the deployment has not seen before.
   *  Default `true`. With `false` the exchange resolves to
   *  `{ stage: "unknown" }` instead, so the app can offer "create an account"
   *  or "I already have one". */
  provision?: boolean;
  /** A promo or referral code for a new account. Without it the server
   *  reads the `startapp` of the link the Mini App was opened with, when
   *  that is a code. The result comes back as `code_result`. */
  code?: string;
  /** Consents for a new account, as in `register`. Sent as `consents`;
   *  ignored for an account that already exists. */
  consents?: ConsentKind[];
  /** Sent as `consent_channel`; the server takes `miniapp` when omitted. */
  consentChannel?: ConsentChannel;
}

/** `exchangeTelegram({ provision: false })` for a Telegram id nobody has
 *  signed in with yet. No account was created and no JWT was stored. */
export interface TelegramUnknown {
  stage: "unknown";
}

export interface LinkTelegramInput {
  /** Raw `window.Telegram.WebApp.initData`, passed to the server verbatim. */
  initData: string;
  email: string;
  password: string;
}

export interface LoginInput {
  email: string;
  password: string;
  /** Keep this browser signed in: the SDK stores the remember token it gets
   *  and renews the session by itself when it ends. For accounts with a
   *  second factor, pass it again to `verifyTotp` / `verifyOtp` /
   *  `completeTotpSetup`. */
  remember?: boolean;
}

/** Discriminated union — `stage` is the discriminator. */
export type LoginResponse = JwtIssued | TotpRequired | TotpSetupEmailRequired | TotpSetupRequired;

export interface JwtIssued {
  stage: "jwt";
  access_token: string;
  expires_at: string;
  user: User;
  /** `exchangeTelegram` for a new account opened with a code (`startapp`
   *  or `code`): whether it was applied and what it gave. */
  code_result?: CodeResult;
  /** Present when the sign-in was remembered. The SDK keeps it in the
   *  remember store; you don't need to. */
  remember_token?: string;
  remember_expires_at?: string;
  /** True iff the user's role grants `system.view_hub`.
   *  Cusfront ignores this; the operator console uses it to gate `/dashboard`. */
  hub_access?: boolean;
}

export interface TotpRequired {
  stage: "totp_required";
  challenge_token: string;
  expires_at: string;
  /** Alternate second factors. Pick one with `/2fa/switch`. */
  available_methods: AvailableMethod[];
}

/** A staff account is about to connect an authenticator: its first one, or
 *  a new one after a backup code. The password alone is not enough, so a
 *  six-digit code went to the account's e-mail first and no secret exists
 *  yet. Send the code with {@link AuthResource.confirmTotpSetupEmail}; the
 *  answer is `totp_setup_required` with the QR. Needs platform 0.8.4; older
 *  servers answer `totp_setup_required` straight away. */
export interface TotpSetupEmailRequired {
  stage: "totp_setup_email_required";
  challenge_token: string;
  /** When the challenge ends; sign in again after that. */
  challenge_expires_at: string;
  /** Where the code went, partly hidden: `al***@example.com`. */
  destination_hint: string;
  /** When this code stops working. */
  code_expires_at: string;
}

/** The `code` of an `ApiError` from the e-mail step before an
 *  authenticator is connected (`login`, `verifyTotp` with a backup code,
 *  `confirmTotpSetupEmail`, `resendTotpSetupEmail`):
 *  - `email_required` (409): the account has no e-mail address; an
 *    administrator has to add one;
 *  - `too_many_requests` (429): too many codes went out, the message says when to
 *    try again;
 *  - `resend_too_soon` (429, platform 0.9.12): the last code went out moments
 *    ago, and the wait grows with every code asked for;
 *  - `delivery_failed` (503): the code could not be sent, try again;
 *  - `invalid_code` (401): wrong, expired, used or replaced code;
 *  - `sign_in_again` (409): the account changed while the code was on its
 *    way (its address, or an authenticator was connected meanwhile);
 *  - `too_many_attempts` (429): locked after too many wrong codes. */
export type TotpSetupEmailErrorCode =
  | "email_required"
  | "too_many_requests"
  | "resend_too_soon"
  | "delivery_failed"
  | "invalid_code"
  | "sign_in_again"
  | "too_many_attempts";

export interface TotpSetupEmailInput {
  /** From the `totp_setup_email_required` answer. */
  challenge_token: string;
  /** The six digits from the e-mail. */
  code: string;
}

export interface TotpSetupRequired {
  stage: "totp_setup_required";
  challenge_token: string;
  expires_at: string;
  /** OTPAuth URI rendered as a QR by the consumer. */
  otpauth_url: string;
  /** Same secret base32-encoded — for manual entry alongside QR. */
  secret_base32: string;
}

export interface AvailableMethod {
  kind: "totp" | "telegram_otp" | "email_otp";
  /** Short user-facing hint, e.g. `"Telegram (@user)"` or `"e****@example.com"`. */
  hint?: string;
}

export interface TotpVerifyInput {
  challenge_token: string;
  /** 6-digit TOTP code OR `XXXX-XXXX` backup code. */
  code: string;
  /** Keep this browser signed in, as in `login`. */
  remember?: boolean;
}

export interface OtpVerifyInput {
  challenge_token: string;
  /** 6-digit one-time code delivered via the selected channel. */
  code: string;
  /** Keep this browser signed in, as in `login`. */
  remember?: boolean;
}

export interface SwitchMethodInput {
  challenge_token: string;
  method: AvailableMethod["kind"];
}

export interface RegisterInput {
  email: string;
  password: string;
  /** ISO 4217 code for the new wallet; must be offered by the deployment. */
  wallet_currency?: string;
  /** Keep this browser signed in, as in `login`. */
  remember?: boolean;
  /** Where the new user came from: the anonymous key their visits were
   *  sent with (`client.attribution.touch`) and the analytics ids. Without
   *  it the account is recorded with an unknown source. */
  attribution?: SignupAttribution;
  /** A promo or referral code. An unknown or expired code doesn't stop the
   *  sign-up: the account is created and `code_result` says why the code
   *  was not applied, so the app can show it. */
  code?: string;
  /** The boxes the user ticked: `terms` (offer, tariffs and privacy policy),
   *  `personal_data`, `marketing`. A deployment can require the first two
   *  (400 `consents_required` without them). */
  consents?: ConsentKind[];
  /** Where they were ticked. Read from the client header when omitted. */
  consent_channel?: ConsentChannel;
  /** Buy this card right after signing up, as `cards.order` would. The
   *  sign-up's consents go with the order. The result then carries
   *  `card_order` (send the user to its `deposit.redirect_url`) or, when the
   *  order could not be placed, `card_order_error`; the account is created
   *  either way. */
  cardOrder?: Omit<CardOrderInput, "consents" | "consentChannel">;
}

export interface RequestEmailCodeInput {
  email: string;
  /** Language of the e-mail when the address has no account yet (`ru`,
   *  `en`, …). An account's own language wins; without either the server
   *  reads the browser's. */
  locale?: string;
}

/** What `requestEmailCode` returns. The same for an address with an account
 *  and one without. */
export interface EmailCodeSent {
  /** Send it back with the code to `verifyEmailCode`. */
  challenge_id: string;
  /** When the code stops working, ISO-8601. */
  expires_at: string;
  /** When another code can be asked for, ISO-8601: keep "send again" off
   *  until then. */
  resend_at: string;
}

export interface VerifyEmailCodeInput {
  /** From `requestEmailCode`. Sent as `challenge_id`. */
  challengeId: string;
  /** The six digits from the e-mail. */
  code: string;
  /** Keep this browser signed in, as in `login`. */
  remember?: boolean;
  /** Wallet currency for a new account; ignored for an existing one. Sent
   *  as `wallet_currency`. */
  walletCurrency?: string;
  /** Where a new user came from, as in `register`. */
  attribution?: SignupAttribution;
  /** A promo or referral code for a new account, as `code` in `register`.
   *  One that covers cards also lowers the price of `cardOrder`. Sent as
   *  `promo_code`; the result comes back as `code_result`. */
  promoCode?: string;
  /** The boxes ticked on the form. A new account records them with its
   *  sign-up and the card order with itself. A deployment can require
   *  `terms` and `personal_data` for a new account: 400
   *  `consents_required`, and the same code works again with them. */
  consents?: ConsentKind[];
  /** Where they were ticked. Sent as `consent_channel`. */
  consentChannel?: ConsentChannel;
  /** Buy this card right after signing in, as `cards.order` would, with
   *  the consents above. The result carries `card_order` (send the user to
   *  its `deposit.redirect_url`) or `card_order_error` when no payment was
   *  opened; the sign-in stands either way. Set `expectedAmount` and
   *  `expectedCurrency` from `cards.quotePublic`: when the price after
   *  sign-in differs (a code for first cards only, say),
   *  `card_order_error.code` is `price_changed` and its `quote` holds the
   *  new price. Show it, and once the user agrees, order with
   *  `cards.order` and the new `expectedAmount`. */
  cardOrder?: Omit<CardOrderInput, "consents" | "consentChannel">;
}

/** What `verifyEmailCode` returns: a `stage: "jwt"` session, plus whether
 *  the account was made just now and the card order. */
export type EmailCodeSession = JwtIssued & {
  /** `true` when the address had no account and got one with this code. */
  account_created: boolean;
  /** `true` when this code proved the mailbox of an existing account for
   *  the first time and the password and linked sign-ins set before that
   *  were removed. */
  credentials_reset?: boolean;
  card_order?: CardOrder;
  card_order_error?: CardOrderError;
};

/** What `requestEmailChange` returns: send `challenge_id` back with the code. */
export interface EmailChangeRequested {
  challenge_id: string;
  /** Where the code went, partly hidden: `al***@example.com`. */
  destination_hint: string;
  expires_at: string;
}

/** A signed-in session without the login `stage` marker — what
 *  `register` returns. With a `code`, `code_result` is set; with a
 *  `cardOrder`, `card_order` or `card_order_error`. */
export type Session = Omit<JwtIssued, "stage"> & {
  card_order?: CardOrder;
  card_order_error?: CardOrderError;
};

export interface TotpSetupComplete extends Session {
  /** Ten one-time `XXXX-XXXX` codes, returned only this once. */
  backup_codes: string[];
}

/** What `requestPasswordSetup` returns: send `challengeId` back with the
 *  code and the new password. */
export interface PasswordSetupRequested {
  challenge_id: string;
  /** Where the code went, partly hidden: `al***@example.com`. */
  destination_hint: string;
  expires_at: string;
}

export interface ConfirmPasswordSetupInput {
  challengeId: string;
  /** The six digits from the e-mail. */
  code: string;
  /** At least 12 characters with a lower-case letter, an upper-case letter
   *  and a digit. */
  newPassword: string;
}

export interface ChangePasswordInput {
  current_password: string;
  /** At least 12 characters with a lower-case letter, an upper-case letter
   *  and a digit; must differ from the current password. */
  new_password: string;
}

export interface OtpSentResponse {
  stage: "otp_sent";
  challenge_token: string;
  expires_at: string;
  method: AvailableMethod["kind"];
  hint?: string;
  available_methods: AvailableMethod[];
}

/** Send `remember` as the API's `remember_me`. */
function withRemember<T extends { remember?: boolean }>(
  input: T,
): Omit<T, "remember"> & { remember_me?: boolean } {
  const { remember, ...rest } = input;
  return remember ? { ...rest, remember_me: true } : rest;
}

export class AuthResource {
  constructor(
    private readonly http: HttpClient,
    private readonly tokens: TokenStore,
    private readonly remembered?: TokenStore,
  ) {
    if (remembered) http.setRefresher(() => this.renew().then((r) => r.kind !== "gone"));
  }

  /** Store what a finished sign-in returned. */
  private async keep(resp: { access_token: string; remember_token?: string }): Promise<void> {
    await Promise.resolve(this.tokens.set(resp.access_token));
    if (resp.remember_token && this.remembered) {
      await Promise.resolve(this.remembered.set(resp.remember_token));
    }
  }

  /** Renew a remembered sign-in: a new session and a new remember token,
   *  both stored. Resolves `null` (and forgets the remember token) when there
   *  is none or it no longer works; the app then shows the sign-in form.
   *  The SDK does this by itself on a 401; call it on app start to resume a
   *  session without a request failing first. */
  async refresh(): Promise<JwtIssued | null> {
    const r = await this.renew();
    if (r.kind === "renewed") return r.resp;
    if (r.kind === "taken_over") {
      // Another tab renewed first: its session is already stored.
      const access = await Promise.resolve(this.tokens.get());
      const user = await this.me();
      return { stage: "jwt", access_token: access ?? "", expires_at: "", user };
    }
    return null;
  }

  /** The renewal itself, for the 401 path: it must not call the API again
   *  through the client, or a second 401 would wait on this very renewal. */
  private async renew(): Promise<
    { kind: "renewed"; resp: JwtIssued } | { kind: "taken_over" } | { kind: "gone" }
  > {
    const token = this.remembered ? await Promise.resolve(this.remembered.get()) : null;
    if (!token) return { kind: "gone" };
    try {
      const resp = await this.http.post<JwtIssued>("/auth/refresh", {
        body: { remember_token: token },
        skipAuth: true,
      });
      await this.keep(resp);
      return { kind: "renewed", resp };
    } catch (e) {
      if (isApiError(e) && e.status === 401) {
        // Another tab of the same browser may have renewed first; its
        // tokens are then already in the (shared) stores.
        const now = await Promise.resolve(this.remembered!.get());
        if (now && now !== token && (await Promise.resolve(this.tokens.get()))) {
          return { kind: "taken_over" };
        }
        await Promise.resolve(this.remembered!.clear());
        await Promise.resolve(this.tokens.clear());
        return { kind: "gone" };
      }
      throw e;
    }
  }

  /** Password-auth entry. May resolve to a JWT, or to a step-up
   *  challenge that needs `verifyTotp` / `verifyOtp` next. */
  async login(input: LoginInput): Promise<LoginResponse> {
    const body: Record<string, unknown> = withRemember(input);
    // The analytics ids go with a sign-in too: the server reports the
    // account's later payments with them.
    const attribution = withAnalyticsIds(undefined);
    if (attribution !== undefined) body["attribution"] = attribution;
    const resp = await this.http.post<LoginResponse>("/auth/login", {
      body,
      skipAuth: true,
    });
    if (resp.stage === "jwt") {
      await this.keep(resp);
    }
    return resp;
  }

  /** Verify a TOTP code (or XXXX-XXXX backup code) against a
   *  `totp_required` challenge. On success the JWT is stored. A backup code
   *  signs nobody in: it is used up and the answer is
   *  `totp_setup_email_required`, the start of connecting a new
   *  authenticator ({@link confirmTotpSetupEmail}). Nothing is stored then.
   *  Errors after a backup code: see {@link TotpSetupEmailErrorCode}. */
  async verifyTotp(input: TotpVerifyInput): Promise<JwtIssued | TotpSetupEmailRequired> {
    const resp = await this.http.post<JwtIssued | TotpSetupEmailRequired>("/auth/login/totp", {
      body: withRemember(input),
      skipAuth: true,
    });
    if (resp.stage === "totp_setup_email_required") return resp;
    await this.keep(resp);
    return resp;
  }

  /** Verify a 6-digit OTP code (Telegram / email) against an
   *  `otp_sent` challenge. */
  async verifyOtp(input: OtpVerifyInput): Promise<JwtIssued> {
    const resp = await this.http.post<JwtIssued>("/auth/login/otp/verify", {
      body: withRemember(input),
      skipAuth: true,
    });
    await this.keep(resp);
    return resp;
  }

  /** Create an end-user account and sign it in. The JWT is stored.
   *  `wallet_currency` must be one the deployment offers; omit it to take
   *  the deployment default (it can be switched later via `client.wallet`
   *  while the wallet is empty).
   *  Errors: 400 `validation` / `currency_not_allowed` / `consents_required`
   *  / `unknown_consent`, 409 email taken. */
  async register(input: RegisterInput): Promise<Session> {
    const { cardOrder, ...rest } = input;
    const body: Record<string, unknown> = withRemember(rest);
    const attribution = withAnalyticsIds(rest.attribution);
    if (attribution !== undefined) body["attribution"] = attribution;
    if (cardOrder !== undefined) body["card_order"] = cardOrderBody(cardOrder);
    const resp = await this.http.post<Session>("/auth/register", {
      body,
      skipAuth: true,
    });
    await this.keep(resp);
    return resp;
  }

  /** Step one of signing in without a password: a six-digit code goes to
   *  the address. It works for an address with an account and for a new one
   *  alike, and the answer doesn't say which. The code works for 10 minutes;
   *  another can be asked for after `resend_at` and replaces it.
   *  Errors: 400 `validation` (not an address), 429 `resend_too_soon` /
   *  `too_many_requests` (the message says when to try again), 503
   *  `delivery_failed`. */
  async requestEmailCode(input: RequestEmailCodeInput): Promise<EmailCodeSent> {
    const body: Record<string, unknown> = { email: input.email };
    if (input.locale !== undefined) body["locale"] = input.locale;
    return this.http.post<EmailCodeSent>("/auth/email-code", { body, skipAuth: true });
  }

  /** Step two: the code signs in to the account with that address, or
   *  creates one (no password) when there is none; `account_created` says
   *  which. The JWT is stored. With `cardOrder`, the card is ordered for
   *  that account in the same call.
   *  Errors: 401 `invalid_code` (wrong, expired or used; after five checks a
   *  new code is needed), 400 `consents_required` for a new account, 403
   *  `user_disabled` / `second_factor_required` (operator accounts sign in
   *  with a password and their authenticator). */
  async verifyEmailCode(input: VerifyEmailCodeInput): Promise<EmailCodeSession> {
    const body: Record<string, unknown> = {
      challenge_id: input.challengeId,
      code: input.code,
    };
    if (input.remember) body["remember_me"] = true;
    if (input.walletCurrency !== undefined) body["wallet_currency"] = input.walletCurrency;
    const attribution = withAnalyticsIds(input.attribution);
    if (attribution !== undefined) body["attribution"] = attribution;
    if (input.promoCode !== undefined) body["promo_code"] = input.promoCode;
    if (input.consents !== undefined) body["consents"] = input.consents;
    if (input.consentChannel !== undefined) body["consent_channel"] = input.consentChannel;
    if (input.cardOrder !== undefined) body["card_order"] = cardOrderBody(input.cardOrder);
    const resp = await this.http.post<EmailCodeSession>("/auth/email-code/verify", {
      body,
      skipAuth: true,
    });
    await this.keep(resp);
    return resp;
  }

  /** Send the code from the e-mail of a `totp_setup_email_required`
   *  answer. A right code answers `totp_setup_required`: show its
   *  `otpauth_url` as a QR, then finish with {@link completeTotpSetup}.
   *  Each code works for 5 minutes and takes five tries; only the newest
   *  one works. Nothing is stored. Errors: {@link TotpSetupEmailErrorCode}. */
  async confirmTotpSetupEmail(input: TotpSetupEmailInput): Promise<TotpSetupRequired> {
    return this.http.post<TotpSetupRequired>("/auth/login/totp-setup/email", {
      body: { challenge_token: input.challenge_token, code: input.code },
      skipAuth: true,
    });
  }

  /** A new e-mail code for the same `totp_setup_email_required` sign-in;
   *  the one before it stops working. Use the `challenge_token` of the
   *  answer from now on. Five codes an hour at most.
   *  Errors: {@link TotpSetupEmailErrorCode}; 401 means the sign-in is over,
   *  so start again with {@link login}. */
  async resendTotpSetupEmail(input: { challenge_token: string }): Promise<TotpSetupEmailRequired> {
    return this.http.post<TotpSetupEmailRequired>("/auth/login/totp-setup/email/resend", {
      body: { challenge_token: input.challenge_token },
      skipAuth: true,
    });
  }

  /** Finish a `totp_setup_required` login: send the first code from the
   *  authenticator app. The JWT is stored. The response carries ten
   *  one-time `backup_codes` that are never returned again, so show them to
   *  the user right away and don't keep them on the device. */
  async completeTotpSetup(input: TotpVerifyInput): Promise<TotpSetupComplete> {
    const resp = await this.http.post<TotpSetupComplete>("/auth/login/totp-setup", {
      body: withRemember(input),
      skipAuth: true,
    });
    await this.keep(resp);
    return resp;
  }

  /** Change the signed-in user's password. Every other session of the
   *  account is signed out; this one stays valid.
   *  Errors: 400 `weak_password` when the new password fails the policy,
   *  400 `no_password` when the account has none yet (use
   *  {@link requestPasswordSetup}), 401 when the current one is wrong. */
  async changePassword(input: ChangePasswordInput): Promise<{ revoked_sessions: number }> {
    return this.http.post<{ revoked_sessions: number }>("/auth/password", {
      body: input,
    });
  }

  /** Step one of setting the first password of an account that has none
   *  (`user.has_password === false`, e.g. made by signing in with an e-mail
   *  code): a six-digit code goes to the account's address and works for 5
   *  minutes. Nothing changes yet.
   *  Errors: 409 `password_exists` (use {@link changePassword}),
   *  `email_required` (a Telegram account with no address yet: attach one
   *  with {@link requestEmailChange} first), `email_not_proven` (sign in
   *  with an e-mail code first); 429 `resend_too_soon` /
   *  `too_many_requests` (the message says when to try again); 503 `delivery_failed`. Platform 0.8.2 and newer. */
  async requestPasswordSetup(): Promise<PasswordSetupRequested> {
    return this.http.post<PasswordSetupRequested>("/auth/password/setup", {});
  }

  /** Step two: the code from the e-mail and the new password set the
   *  account's first password. Every other session of the account is signed
   *  out; this one stays valid, and signing in with a code keeps working.
   *  Errors: 400 `weak_password` (the code is not used up, fix the password
   *  and send again), 401 `invalid_code` (after five wrong codes ask for a
   *  new one), 409 `password_exists`. */
  async confirmPasswordSetup(
    input: ConfirmPasswordSetupInput,
  ): Promise<{ revoked_sessions: number }> {
    return this.http.post<{ revoked_sessions: number }>("/auth/password/setup/confirm", {
      body: {
        challenge_id: input.challengeId,
        code: input.code,
        new_password: input.newPassword,
      },
    });
  }

  /** Swap the 2FA method mid-flow. Resolves to `otp_sent` for
   *  telegram/email; for TOTP it short-circuits back to the challenge. */
  async switchMethod(input: SwitchMethodInput): Promise<OtpSentResponse> {
    return this.http.post<OtpSentResponse>("/auth/login/2fa/switch", {
      body: input,
      skipAuth: true,
    });
  }

  /** Exchange a signed Telegram Mini App `initData` payload for a session
   *  JWT. The server validates the initData HMAC against the deployment's bot
   *  token, then looks the Telegram id up. A known id signs in. An unknown id
   *  gets a fresh account (`user.email_pending === true` — prompt for a real
   *  email and call {@link linkEmail}) unless `provision: false` is passed, in
   *  which case the call resolves to `{ stage: "unknown" }`, nothing is
   *  created and nothing is stored; the app then offers to create the account
   *  (call again with `provision: true`) or to attach the Telegram to an
   *  existing one ({@link linkTelegram}). Stores the JWT on `stage: "jwt"`.
   *
   *  Every other error still throws an `ApiError` (401 `invalid_init_data`,
   *  503 `telegram_not_configured`, …).
   *
   *  Most consumers use the higher-level `fromInitData` / `fromTelegramWebApp`
   *  helpers in `@takeal/cusfront-sdk/telegram`; reach for this directly when
   *  you already hold a configured client. */
  exchangeTelegram(input: { initData: string; provision?: true }): Promise<JwtIssued>;
  exchangeTelegram(input: ExchangeTelegramInput): Promise<JwtIssued | TelegramUnknown>;
  async exchangeTelegram(input: ExchangeTelegramInput): Promise<JwtIssued | TelegramUnknown> {
    const body: {
      init_data: string;
      provision?: boolean;
      attribution?: SignupAttribution;
      code?: string;
      consents?: ConsentKind[];
      consent_channel?: ConsentChannel;
    } = {
      init_data: input.initData,
    };
    if (input.provision !== undefined) body.provision = input.provision;
    const attribution = withAnalyticsIds(input.attribution);
    if (attribution !== undefined) body.attribution = attribution;
    if (input.code !== undefined) body.code = input.code;
    if (input.consents !== undefined) body.consents = input.consents;
    if (input.consentChannel !== undefined) body.consent_channel = input.consentChannel;
    let resp: JwtIssued;
    try {
      resp = await this.http.post<JwtIssued>("/auth/telegram/exchange", {
        body,
        skipAuth: true,
      });
    } catch (e) {
      if (isApiError(e) && e.status === 404 && e.code === "telegram_unknown") {
        return { stage: "unknown" };
      }
      throw e;
    }
    await Promise.resolve(this.tokens.set(resp.access_token));
    return resp;
  }

  /** Attach the Telegram account behind `initData` to an existing email +
   *  password account and sign in as that account. No bearer needed; the
   *  password is checked the same way `login` checks it. The JWT is stored.
   *
   *  Errors: 401 `unauthenticated` (wrong email or password, as with
   *  `login`) / `invalid_init_data`; 403
   *  `user_disabled` / `second_factor_required` (accounts that sign in with
   *  a second factor can't be linked from a Mini App); 409
   *  `telegram_already_linked_other` (this account already has a different
   *  Telegram; unlink it first) / `telegram_in_use` (this Telegram belongs to
   *  another account); 503 `telegram_not_configured`. */
  async linkTelegram(input: LinkTelegramInput): Promise<JwtIssued> {
    const resp = await this.http.post<JwtIssued>("/auth/telegram/link", {
      body: { init_data: input.initData, email: input.email, password: input.password },
      skipAuth: true,
    });
    await Promise.resolve(this.tokens.set(resp.access_token));
    return resp;
  }

  /** Always answers 409 `email_change_needs_code` on platform 0.8.1 and
   *  newer: an address is attached only after a code sent to it comes back.
   *  For the first real email of a Telegram-made account use
   *  {@link requestEmailChange} and {@link confirmEmailChange}; they clear
   *  `email_pending` too.
   *  @deprecated Use {@link requestEmailChange} and {@link confirmEmailChange}. */
  async linkEmail(input: { email: string }): Promise<User> {
    return this.http.post<User>("/me/email", { body: { email: input.email } });
  }

  /** Step one of an email change: a six-digit code goes to the new address
   *  and works for 5 minutes. Nothing changes yet.
   *  Errors: 400 `same_email`, 409 address taken, 429 `resend_too_soon` /
   *  `too_many_requests` (the message says when to try again). */
  async requestEmailChange(input: { email: string }): Promise<EmailChangeRequested> {
    return this.http.post<EmailChangeRequested>("/me/email/change", {
      body: { email: input.email },
    });
  }

  /** Step two: the code from the e-mail changes the address; the old one
   *  gets a notice. Errors: 401 `invalid_code` (after five wrong codes a new
   *  request is needed), 409 the address was taken meanwhile. */
  async confirmEmailChange(input: { challengeId: string; code: string }): Promise<User> {
    return this.http.post<User>("/me/email/change/confirm", {
      body: { challenge_id: input.challengeId, code: input.code },
    });
  }

  /** Current user — fails 401 when the stored JWT is expired or
   *  missing. Useful as a "do I have a session" probe on app boot. */
  async me(): Promise<User> {
    return this.http.get<User>("/auth/me");
  }

  /** Sign out: ends this session and the remembered sign-in on the
   *  server (best effort: a network failure still signs out locally), then
   *  forgets both tokens. */
  async signOut(): Promise<void> {
    const remember = this.remembered ? await Promise.resolve(this.remembered.get()) : null;
    try {
      await this.http.post<void>("/auth/logout", {
        body: remember ? { remember_token: remember } : {},
        retried: true,
      });
    } catch {
      // Signed out locally either way.
    }
    await Promise.resolve(this.tokens.clear());
    if (this.remembered) await Promise.resolve(this.remembered.clear());
  }
}
