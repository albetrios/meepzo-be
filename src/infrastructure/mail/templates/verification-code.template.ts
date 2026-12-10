import { DEFAULT_LANGUAGE, type SupportedLanguage } from '@/shared/constants/i18n.constants.js';
import { baseTemplate, translateMailText } from './base.template.js';
import { escapeHtml } from './escape-html.util.js';

/**
 * What a six-digit code email is for (change-sign-in EM10): signing in (the default) or proving a
 * new address during an email change. One code pipeline, two sets of copy.
 */
export const VERIFICATION_CODE_PURPOSE = {
  SIGN_IN: 'sign_in',
  EMAIL_CHANGE: 'email_change',
} as const;

/** One of {@link VERIFICATION_CODE_PURPOSE}'s values. */
export type VerificationCodePurpose =
  (typeof VERIFICATION_CODE_PURPOSE)[keyof typeof VERIFICATION_CODE_PURPOSE];

/** The `mail:` keys of each purpose's subject, heading, preheader and body. */
export const VERIFICATION_CODE_MAIL_KEYS: Record<
  VerificationCodePurpose,
  { subject: string; heading: string; preheader: string; body: string }
> = {
  [VERIFICATION_CODE_PURPOSE.SIGN_IN]: {
    subject: 'verificationCodeSubject',
    heading: 'verificationCodeHeading',
    preheader: 'verificationCodePreheader',
    body: 'verificationCodeBody',
  },
  [VERIFICATION_CODE_PURPOSE.EMAIL_CHANGE]: {
    subject: 'emailChangeCodeSubject',
    heading: 'emailChangeCodeHeading',
    preheader: 'emailChangeCodePreheader',
    body: 'emailChangeCodeBody',
  },
};

/** Template variables for {@link verificationCodeTemplate} — the six-digit code, its TTL in minutes, the recipient's language and what the code is for. */
export interface VerificationCodeTemplateData {
  code: string;
  expiresInMinutes: number;
  locale?: SupportedLanguage;
  /** Chooses the copy; `sign_in` when absent. */
  purpose?: VerificationCodePurpose | undefined;
}

/**
 * Renders the six-digit verification-code HTML email (wrapped in `baseTemplate`): the sign-in code,
 * or the email-change code when `purpose` is `email_change` (change-sign-in EM10).
 * Emitted from the auth-method event handlers when a code is requested.
 *
 * @remarks
 * The sign-in code is a server-generated alphanumeric code, but it is still passed through
 * {@link escapeHtml} as defence-in-depth in case the code source ever changes. The code is displayed
 * for the user to type into the login form — it is delivered as a one-time code (never a clickable
 * link), and its guess-resistance comes from the large keyspace + short TTL + single-use consume +
 * per-user attempt cap.
 */
export function verificationCodeTemplate(data: VerificationCodeTemplateData): string {
  const locale = data.locale ?? DEFAULT_LANGUAGE;
  const code = escapeHtml(data.code);
  const expiresInMinutes = data.expiresInMinutes;
  const keys = VERIFICATION_CODE_MAIL_KEYS[data.purpose ?? VERIFICATION_CODE_PURPOSE.SIGN_IN];

  return baseTemplate({
    locale,
    title: translateMailText({ key: keys.heading, locale }),
    preheader: translateMailText({
      key: keys.preheader,
      locale,
      values: {
        code: data.code,
        expiresInMinutes,
      },
    }),
    body: `
      <h1>${translateMailText({ key: keys.heading, locale })}</h1>
      <p>${translateMailText({ key: keys.body, locale, values: { expiresInMinutes } })}</p>
      <p style="text-align: center; margin: 32px 0;">
        <span style="display: inline-block; font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #111827;">${code}</span>
      </p>
      <p style="font-size: 13px; color: #6b7280;">${translateMailText({ key: 'ignoreIfNotRequested', locale })}</p>
    `,
  });
}
