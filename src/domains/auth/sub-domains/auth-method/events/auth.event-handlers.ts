import i18next from 'i18next';
import { eventBus, scheduleCommitDispatch, type DomainEvent } from '@/core/events/event-bus.js';
import { ServiceUnavailableError } from '@/shared/errors/index.js';
import {
  recordOutboxEmail,
  type MailEnqueueInput,
} from '@/infrastructure/mail/queues/mail.queue.js';
import {
  VERIFICATION_CODE_MAIL_KEYS,
  VERIFICATION_CODE_PURPOSE,
  verificationCodeTemplate,
} from '@/infrastructure/mail/templates/verification-code.template.js';
import { emailConfirmLinkTemplate } from '@/infrastructure/mail/templates/email-confirm-link.template.js';
import { env } from '@/shared/config/env.config.js';
import { DEFAULT_FRONTEND_URL } from '@/shared/constants/index.js';
import { isMailConfigured } from '@/infrastructure/mail/mail.service.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  ACCOUNT_SECURITY_NOTICE,
  AUTH_EVENT,
  type AccountSecurityNotice,
  type AccountSecurityNoticePayload,
  type EmailChangeAddressTakenPayload,
  type EmailConfirmLinkPayload,
  type EmailVerificationCodePayload,
} from './auth.events.js';

async function recordAndScheduleOutboxEmail({
  data,
  options,
}: {
  data: MailEnqueueInput;
  options?: { requestId?: string } | undefined;
}): Promise<void> {
  const mailOutboxToken = await recordOutboxEmail(data);
  const requestId = options?.requestId;
  await scheduleCommitDispatch({
    task: {
      type: 'mail_outbox',
      mailOutboxToken,
      requestId,
    },
    options: requestId !== undefined ? { requestId } : undefined,
  });
}

async function handleVerificationCodeEmail({
  payload,
  requestId,
}: {
  payload: EmailVerificationCodePayload;
  requestId?: string | undefined;
}): Promise<void> {
  if (!isMailConfigured()) {
    throw new ServiceUnavailableError('errors:mailNotConfigured');
  }

  const purpose = payload.purpose ?? VERIFICATION_CODE_PURPOSE.SIGN_IN;
  const html = verificationCodeTemplate({
    code: payload.verification_code,
    expiresInMinutes: payload.expires_in_minutes,
    locale: payload.locale,
    purpose,
  });

  await recordAndScheduleOutboxEmail({
    data: {
      to: payload.email,
      subject: i18next.t(`mail:${VERIFICATION_CODE_MAIL_KEYS[purpose].subject}`, {
        lng: payload.locale,
      }),
      html,
      tags: [{ name: 'category', value: 'verification-code' }],
    },
    options: requestId !== undefined ? { requestId } : undefined,
  });
}

/**
 * Records the "this address already has an account" email (change-sign-in EM3, EM10) — sent
 * instead of a code when someone asks to move their account to a taken address. Throws when mail is
 * not configured, exactly like the code email, so a free and a taken address both answer `503`.
 */
async function handleEmailChangeAddressTakenEmail({
  payload,
  requestId,
}: {
  payload: EmailChangeAddressTakenPayload;
  requestId?: string | undefined;
}): Promise<void> {
  if (!isMailConfigured()) {
    throw new ServiceUnavailableError('errors:mailNotConfigured');
  }
  await recordAndScheduleOutboxEmail({
    data: {
      to: payload.email,
      subject: i18next.t('mail:emailChangeAddressTakenSubject', { lng: payload.locale }),
      html: i18next.t('mail:emailChangeAddressTakenHtml', { lng: payload.locale }),
      tags: [{ name: 'category', value: 'email-change-address-taken' }],
    },
    options: requestId !== undefined ? { requestId } : undefined,
  });
}

async function onEmailChangeAddressTakenEvent(event: DomainEvent): Promise<void> {
  const payload = event.payload as EmailChangeAddressTakenPayload;
  try {
    await handleEmailChangeAddressTakenEmail({ payload, requestId: event.requestId });
  } catch (error) {
    logger.warn(
      { error, eventType: event.type },
      'auth.email_change_address_taken.email.enqueue.failed',
    );
    throw error;
  }
}

/**
 * The confirm-email link a person is sent (feat-instagram-dm-sending UN6): the frontend's
 * `/confirm-email` page, which posts the token to `POST /auth/email/confirm`.
 */
export function buildEmailConfirmUrl(token: string): string {
  const frontendUrl = env.FRONTEND_URL ?? DEFAULT_FRONTEND_URL;
  return `${frontendUrl}/confirm-email?token=${encodeURIComponent(token)}`;
}

/**
 * Records the confirm-email link email in the mail outbox (always sent — never in the notification
 * grid). Throws when mail is not configured: the request's transaction rolls the new token back,
 * so a link that cannot be delivered is never left live.
 */
async function handleEmailConfirmLinkEmail({
  payload,
  requestId,
}: {
  payload: EmailConfirmLinkPayload;
  requestId?: string | undefined;
}): Promise<void> {
  if (!isMailConfigured()) {
    throw new ServiceUnavailableError('errors:mailNotConfigured');
  }
  const html = emailConfirmLinkTemplate({
    confirmUrl: buildEmailConfirmUrl(payload.token),
    expiresInHours: payload.expires_in_hours,
    locale: payload.locale,
  });
  await recordAndScheduleOutboxEmail({
    data: {
      to: payload.email,
      subject: i18next.t('mail:emailConfirmSubject', { lng: payload.locale }),
      html,
      tags: [{ name: 'category', value: 'email-confirm' }],
    },
    options: requestId !== undefined ? { requestId } : undefined,
  });
}

async function onEmailConfirmLinkEvent(event: DomainEvent): Promise<void> {
  const payload = event.payload as EmailConfirmLinkPayload;
  try {
    await handleEmailConfirmLinkEmail({ payload, requestId: event.requestId });
  } catch (error) {
    logger.warn({ error, eventType: event.type }, 'auth.email_confirm_link.email.enqueue.failed');
    throw error;
  }
}

/** The `mail:` keys of each account security notice's subject and opening paragraph. */
const ACCOUNT_SECURITY_NOTICE_MAIL_KEYS: Record<
  AccountSecurityNotice,
  { subject: string; html: string }
> = {
  [ACCOUNT_SECURITY_NOTICE.FACTOR_ENROLLED]: {
    subject: 'mail:securityNoticeFactorEnrolledSubject',
    html: 'mail:securityNoticeFactorEnrolledHtml',
  },
  [ACCOUNT_SECURITY_NOTICE.RECOVERY_CODES_CHANGED]: {
    subject: 'mail:securityNoticeRecoveryCodesChangedSubject',
    html: 'mail:securityNoticeRecoveryCodesChangedHtml',
  },
  [ACCOUNT_SECURITY_NOTICE.EMAIL_CHANGED]: {
    subject: 'mail:securityNoticeEmailChangedSubject',
    html: 'mail:securityNoticeEmailChangedHtml',
  },
  [ACCOUNT_SECURITY_NOTICE.SESSIONS_REVOKED]: {
    subject: 'mail:securityNoticeSessionsRevokedSubject',
    html: 'mail:securityNoticeSessionsRevokedHtml',
  },
};

/**
 * Records the account security notice email (A-1): what changed, then the "this wasn't me" line.
 * Best-effort — with mail not configured it logs and sends nothing, since the change it reports
 * has already happened and must not fail on the notice.
 */
async function handleAccountSecurityNoticeEmail({
  payload,
  requestId,
}: {
  payload: AccountSecurityNoticePayload;
  requestId?: string | undefined;
}): Promise<void> {
  if (!isMailConfigured()) {
    logger.warn({ notice: payload.notice }, 'auth.account_security_notice.mail_not_configured');
    return;
  }
  const keys = ACCOUNT_SECURITY_NOTICE_MAIL_KEYS[payload.notice];
  const html = `${i18next.t(keys.html, { lng: payload.locale })}${i18next.t(
    'mail:securityNoticeNotYouHtml',
    { lng: payload.locale },
  )}`;
  await recordAndScheduleOutboxEmail({
    data: {
      to: payload.email,
      subject: i18next.t(keys.subject, { lng: payload.locale }),
      html,
      tags: [{ name: 'category', value: 'account-security-notice' }],
    },
    options: requestId !== undefined ? { requestId } : undefined,
  });
}

async function onAccountSecurityNoticeEvent(event: DomainEvent): Promise<void> {
  const payload = event.payload as AccountSecurityNoticePayload;
  try {
    await handleAccountSecurityNoticeEmail({ payload, requestId: event.requestId });
  } catch (error) {
    logger.warn(
      { error, eventType: event.type, notice: payload.notice },
      'auth.account_security_notice.email.enqueue.failed',
    );
    throw error;
  }
}

async function onVerificationCodeEmailEvent(event: DomainEvent): Promise<void> {
  const payload = event.payload as EmailVerificationCodePayload;
  try {
    await handleVerificationCodeEmail({ payload, requestId: event.requestId });
  } catch (error) {
    logger.warn(
      { error, eventType: event.type, email: payload.email },
      'auth.email_verification_code.email.enqueue.failed',
    );
    throw error;
  }
}

let authEventHandlersRegistered = false;

function registerAuthMethodEmailEventHandlers(): void {
  eventBus.on({
    eventType: AUTH_EVENT.EMAIL_VERIFICATION_CODE_REQUESTED,
    handler: onVerificationCodeEmailEvent,
  });
  eventBus.on({
    eventType: AUTH_EVENT.ACCOUNT_SECURITY_NOTICE_REQUESTED,
    handler: onAccountSecurityNoticeEvent,
  });
  eventBus.on({
    eventType: AUTH_EVENT.EMAIL_CONFIRM_LINK_REQUESTED,
    handler: onEmailConfirmLinkEvent,
  });
  eventBus.on({
    eventType: AUTH_EVENT.EMAIL_CHANGE_ADDRESS_TAKEN,
    handler: onEmailChangeAddressTakenEvent,
  });
}

/** Subscribes the auth-method side-effect handlers to the in-process event bus (the six-digit code — sign-in or email change —, the confirm-email link, the email-change "address taken" and the account security notice emails). Idempotent: subsequent calls are no-ops. */
export function registerAuthMethodEventHandlers(): void {
  if (authEventHandlersRegistered) return;
  authEventHandlersRegistered = true;
  registerAuthMethodEmailEventHandlers();
}
