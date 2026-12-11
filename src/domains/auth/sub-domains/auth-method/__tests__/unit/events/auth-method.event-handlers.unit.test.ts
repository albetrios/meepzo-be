import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { enterOnCommitScope, eventBus } from '@/core/events/event-bus.js';
import {
  ACCOUNT_SECURITY_NOTICE,
  AUTH_EVENT,
} from '@/domains/auth/sub-domains/auth-method/events/auth.events.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { registerAuthMethodEventHandlers } from '@/domains/auth/sub-domains/auth-method/events/auth.event-handlers.js';
import { isMailConfigured } from '@/infrastructure/mail/mail.service.js';
import { ServiceUnavailableError } from '@/shared/errors/index.js';
import { initializeI18nextForBackgroundWork } from '@/shared/middlewares/core/i18n.middleware.js';

const recordOutboxEmailMock = vi.fn();
const dispatchOutboxEmailMock = vi.fn();

vi.mock('@/infrastructure/mail/queues/mail.queue.js', () => ({
  recordOutboxEmail: (...arguments_: unknown[]) => recordOutboxEmailMock(...arguments_),
  dispatchOutboxEmail: (...arguments_: unknown[]) => dispatchOutboxEmailMock(...arguments_),
}));

vi.mock('@/infrastructure/mail/mail.service.js', () => ({
  isMailConfigured: vi.fn(() => true),
}));

describe('auth event handlers', () => {
  // Email copy comes from the locale files, as in the API and the worker.
  beforeAll(async () => {
    await initializeI18nextForBackgroundWork();
  });

  beforeEach(() => {
    recordOutboxEmailMock.mockReset();
    dispatchOutboxEmailMock.mockReset();
    recordOutboxEmailMock.mockResolvedValue(42);
    dispatchOutboxEmailMock.mockResolvedValue(undefined);
    vi.mocked(isMailConfigured).mockReturnValue(true);
    registerAuthMethodEventHandlers();
  });

  async function emitAndFlushOnCommit(event: Parameters<typeof eventBus.emit>[0]): Promise<void> {
    enterOnCommitScope();
    await eventBus.emit(event);
    await eventBus.flushOnCommit();
  }

  it('records outbox and dispatches after commit on auth.email_verification_code.requested', async () => {
    await emitAndFlushOnCommit({
      type: AUTH_EVENT.EMAIL_VERIFICATION_CODE_REQUESTED,
      payload: {
        email: 'user@example.com',
        verification_code: '482913',
        expires_in_minutes: 15,
      },
      timestamp: new Date(),
    });

    expect(recordOutboxEmailMock).toHaveBeenCalledOnce();
    expect(recordOutboxEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'user@example.com',
        subject: 'Sign in to your account',
        tags: [{ name: 'category', value: 'verification-code' }],
      }),
    );
    expect(dispatchOutboxEmailMock).toHaveBeenCalledOnce();
    expect(dispatchOutboxEmailMock).toHaveBeenCalledWith({ mailOutboxToken: 42 });
  });

  it.each([
    [
      AUTH_EVENT.EMAIL_VERIFICATION_CODE_REQUESTED,
      { verification_code: '482913', expires_in_minutes: 15 },
      'Inicia sesión en tu cuenta',
      'caduca en 15 minutos',
    ],
    // change-sign-in EM10: the email-change code rides the sign-in code's event with a purpose.
    [
      AUTH_EVENT.EMAIL_VERIFICATION_CODE_REQUESTED,
      { verification_code: '482913', expires_in_minutes: 15, purpose: 'email_change' },
      'Confirma tu nueva dirección de correo',
      'caduca en 15 minutos',
    ],
    [
      AUTH_EVENT.EMAIL_CHANGE_ADDRESS_TAKEN,
      {},
      'Esta dirección de correo ya tiene una cuenta',
      'ya tiene una cuenta',
    ],
  ])(
    "writes %s in the requester's language",
    async (eventType, fields, expectedSubject, expectedBodyText) => {
      await emitAndFlushOnCommit({
        type: eventType,
        payload: { email: 'user@example.com', locale: 'es', ...fields },
        timestamp: new Date(),
      });

      expect(recordOutboxEmailMock).toHaveBeenCalledWith(
        expect.objectContaining({
          subject: expectedSubject,
          html: expect.stringContaining(expectedBodyText),
        }),
      );
    },
  );

  it('does not dispatch BullMQ job until flushOnCommit runs', async () => {
    enterOnCommitScope();
    await eventBus.emit({
      type: AUTH_EVENT.EMAIL_VERIFICATION_CODE_REQUESTED,
      payload: {
        email: 'user@example.com',
        verification_code: '482913',
        expires_in_minutes: 15,
      },
      timestamp: new Date(),
    });

    expect(recordOutboxEmailMock).toHaveBeenCalledOnce();
    expect(dispatchOutboxEmailMock).not.toHaveBeenCalled();

    await eventBus.flushOnCommit();
    expect(dispatchOutboxEmailMock).toHaveBeenCalledOnce();
  });

  it.each([
    [
      AUTH_EVENT.EMAIL_VERIFICATION_CODE_REQUESTED,
      { email: 'user@example.com', verification_code: '482913', expires_in_minutes: 15 },
    ],
    // EM3: a taken address answers 503 with mail off, exactly like a free one.
    [AUTH_EVENT.EMAIL_CHANGE_ADDRESS_TAKEN, { email: 'taken@example.com', locale: 'en' }],
  ])('throws when mail is not configured for %s', async (eventType, payload) => {
    vi.mocked(isMailConfigured).mockReturnValue(false);

    enterOnCommitScope();
    await expect(
      eventBus.emitStrict({ type: eventType, payload, timestamp: new Date() }),
    ).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(recordOutboxEmailMock).not.toHaveBeenCalled();
  });

  describe('when recordOutboxEmail rejects', () => {
    const recordError = new Error('outbox write failed');

    beforeEach(() => {
      recordOutboxEmailMock.mockReset();
      recordOutboxEmailMock.mockRejectedValue(recordError);
    });

    it.each([
      [
        AUTH_EVENT.EMAIL_VERIFICATION_CODE_REQUESTED,
        {
          email: 'user@example.com',
          verification_code: '482913',
          expires_in_minutes: 15,
        },
      ],
    ])(
      'isolates a non-strict handler failure but propagates the original error from emitStrict for %s',
      async (eventType, payload) => {
        const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
        const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {});

        try {
          await expect(
            emitAndFlushOnCommit({ type: eventType, payload, timestamp: new Date() }),
          ).resolves.toBeUndefined();

          expect(warnSpy).toHaveBeenCalledWith(
            expect.objectContaining({ error: recordError, eventType }),
            expect.stringMatching(/\.email\.enqueue\.failed$/),
          );
          expect(errorSpy).toHaveBeenCalledWith(
            expect.objectContaining({ error: recordError, eventType }),
            'Domain event handler failed',
          );
          expect(dispatchOutboxEmailMock).not.toHaveBeenCalled();
          await expect(
            eventBus.emitStrict({ type: eventType, payload, timestamp: new Date() }),
          ).rejects.toBe(recordError);
          expect(recordOutboxEmailMock).toHaveBeenCalledTimes(2);
          expect(dispatchOutboxEmailMock).not.toHaveBeenCalled();
        } finally {
          errorSpy.mockRestore();
          warnSpy.mockRestore();
        }
      },
    );
  });

  it('A-1: an account security notice is written in the request language with the not-me line', async () => {
    await emitAndFlushOnCommit({
      type: AUTH_EVENT.ACCOUNT_SECURITY_NOTICE_REQUESTED,
      payload: { email: 'owner@example.com', notice: 'factor_enrolled', locale: 'es' },
      timestamp: new Date(),
    });

    expect(recordOutboxEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'owner@example.com',
        subject: 'Se añadió un nuevo factor de inicio de sesión a tu cuenta',
        html: expect.stringContaining('¿No fuiste tú?'),
        tags: [{ name: 'category', value: 'account-security-notice' }],
      }),
    );
  });

  it.each([
    ['en', 'Your two-factor recovery codes were replaced', 'no longer work', "This wasn't me?"],
    [
      'es',
      'Se reemplazaron tus códigos de recuperación del acceso en dos pasos',
      'ya no funcionan',
      '¿No fuiste tú?',
    ],
  ] as const)(
    'change-sign-in MF5: the recovery-codes-changed notice is written in %s with the not-me line and no code',
    async (locale, expectedSubject, expectedBodyText, expectedNotMeText) => {
      await emitAndFlushOnCommit({
        type: AUTH_EVENT.ACCOUNT_SECURITY_NOTICE_REQUESTED,
        payload: {
          email: 'owner@example.com',
          notice: ACCOUNT_SECURITY_NOTICE.RECOVERY_CODES_CHANGED,
          locale,
        },
        timestamp: new Date(),
      });

      expect(recordOutboxEmailMock).toHaveBeenCalledOnce();
      expect(recordOutboxEmailMock).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'owner@example.com',
          subject: expectedSubject,
          html: expect.stringContaining(expectedBodyText),
          tags: [{ name: 'category', value: 'account-security-notice' }],
        }),
      );
      expect(recordOutboxEmailMock.mock.calls[0]?.[0]).toMatchObject({
        html: expect.stringContaining(expectedNotMeText),
      });
      expect(dispatchOutboxEmailMock).toHaveBeenCalledOnce();
    },
  );

  it('change-sign-in EM10: the email-change code carries its own copy and the code, the sign-in copy stays the default', async () => {
    await emitAndFlushOnCommit({
      type: AUTH_EVENT.EMAIL_VERIFICATION_CODE_REQUESTED,
      payload: {
        email: 'new@example.com',
        verification_code: '482913',
        expires_in_minutes: 15,
        locale: 'en',
        purpose: 'email_change',
      },
      timestamp: new Date(),
    });

    expect(recordOutboxEmailMock).toHaveBeenCalledOnce();
    const mail = recordOutboxEmailMock.mock.calls[0]?.[0] as { subject: string; html: string };
    expect(mail.subject).toBe('Confirm your new email address');
    expect(mail.html).toContain('482913');
    expect(mail.html).not.toContain('Sign in to your account');
  });

  it.each([
    [
      'en',
      'The email address of your account was changed',
      'no longer signs in',
      "This wasn't me?",
    ],
    ['es', 'Se cambió la dirección de correo de tu cuenta', 'ya no sirve', '¿No fuiste tú?'],
  ] as const)(
    'change-sign-in EM8: the email-changed notice is written in %s with the not-me line',
    async (locale, expectedSubject, expectedBodyText, expectedNotMeText) => {
      await emitAndFlushOnCommit({
        type: AUTH_EVENT.ACCOUNT_SECURITY_NOTICE_REQUESTED,
        payload: {
          email: 'old@example.com',
          notice: ACCOUNT_SECURITY_NOTICE.EMAIL_CHANGED,
          locale,
        },
        timestamp: new Date(),
      });

      expect(recordOutboxEmailMock).toHaveBeenCalledOnce();
      const mail = recordOutboxEmailMock.mock.calls[0]?.[0] as {
        to: string;
        subject: string;
        html: string;
      };
      expect(mail).toMatchObject({ to: 'old@example.com', subject: expectedSubject });
      expect(mail.html).toContain(expectedBodyText);
      expect(mail.html).toContain(expectedNotMeText);
    },
  );

  it('A-1: without mail configured an account security notice is skipped, not thrown', async () => {
    vi.mocked(isMailConfigured).mockReturnValue(false);
    const handlerFailure = vi.spyOn(logger, 'error');

    await emitAndFlushOnCommit({
      type: AUTH_EVENT.ACCOUNT_SECURITY_NOTICE_REQUESTED,
      payload: { email: 'owner@example.com', notice: 'sessions_revoked', locale: 'en' },
      timestamp: new Date(),
    });

    expect(recordOutboxEmailMock).not.toHaveBeenCalled();
    expect(handlerFailure).not.toHaveBeenCalledWith(
      expect.objectContaining({ eventType: AUTH_EVENT.ACCOUNT_SECURITY_NOTICE_REQUESTED }),
      'Domain event handler failed',
    );
    handlerFailure.mockRestore();
  });
});
