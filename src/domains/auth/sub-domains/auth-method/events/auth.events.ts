import type { SupportedLanguage } from '@/shared/constants/i18n.constants.js';
import type { VerificationCodePurpose } from '@/infrastructure/mail/templates/verification-code.template.js';

/** Event-bus topic codes emitted by the auth-method service so the email handlers can enqueue the corresponding transactional emails. */
export const AUTH_EVENT = {
  EMAIL_VERIFICATION_CODE_REQUESTED: 'auth.email_verification_code.requested',
  ACCOUNT_SECURITY_NOTICE_REQUESTED: 'auth.account_security_notice.requested',
  EMAIL_CONFIRM_LINK_REQUESTED: 'auth.email_confirm_link.requested',
  EMAIL_CHANGE_ADDRESS_TAKEN: 'auth.email_change_address_taken.requested',
} as const;

/** Union of valid event-bus topic codes in {@link AUTH_EVENT}. */
export type AuthEventType = (typeof AUTH_EVENT)[keyof typeof AUTH_EVENT];

/** Payload of `AUTH_EVENT.EMAIL_VERIFICATION_CODE_REQUESTED`; carries the six-digit code (persisted only as a keyed hash) and the TTL minutes the email displays. */
export interface EmailVerificationCodePayload {
  email: string;
  verification_code: string;
  expires_in_minutes: number;
  /** The language of the request that asked for the code — the email is written in it. */
  locale: SupportedLanguage;
  /** What the code is for — the sign-in code when absent, else the email-change code (change-sign-in EM10). */
  purpose?: VerificationCodePurpose | undefined;
}

/**
 * Payload of `AUTH_EVENT.EMAIL_CHANGE_ADDRESS_TAKEN` (change-sign-in EM3, EM10): someone asked to
 * move their account to `email`, which already has an account — that address is told so instead of
 * receiving a code. It never names the asking account.
 */
export interface EmailChangeAddressTakenPayload {
  email: string;
  /** The language of the request that asked for the change — the email is written in it. */
  locale: SupportedLanguage;
}

/**
 * The account changes the owner is emailed about, each with a "this wasn't me" line (A-1): a new
 * second factor or passkey, the 2FA recovery codes replaced (change-sign-in MF5), the sign-in
 * address changed (sent to the OLD address, change-sign-in EM8), and every other session signed out.
 */
export const ACCOUNT_SECURITY_NOTICE = {
  FACTOR_ENROLLED: 'factor_enrolled',
  RECOVERY_CODES_CHANGED: 'recovery_codes_changed',
  EMAIL_CHANGED: 'email_changed',
  SESSIONS_REVOKED: 'sessions_revoked',
} as const;

/** One of {@link ACCOUNT_SECURITY_NOTICE}'s values. */
export type AccountSecurityNotice =
  (typeof ACCOUNT_SECURITY_NOTICE)[keyof typeof ACCOUNT_SECURITY_NOTICE];

/** Payload of `AUTH_EVENT.ACCOUNT_SECURITY_NOTICE_REQUESTED`; names the change the owner is told about. */
export interface AccountSecurityNoticePayload {
  email: string;
  notice: AccountSecurityNotice;
  /** The language of the request that made the change — the email is written in it. */
  locale: SupportedLanguage;
}

/**
 * Payload of `AUTH_EVENT.EMAIL_CONFIRM_LINK_REQUESTED` (feat-instagram-dm-sending UN6): the raw link
 * token (persisted only as its SHA-256), the hours the link lasts and the email's language. The
 * handler builds `<FRONTEND_URL>/confirm-email?token=<token>`.
 */
export interface EmailConfirmLinkPayload {
  email: string;
  token: string;
  expires_in_hours: number;
  /** The language of the request that asked for the link — the email is written in it. */
  locale: SupportedLanguage;
}
