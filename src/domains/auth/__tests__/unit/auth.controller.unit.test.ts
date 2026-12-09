import { describe, it, expect, vi } from 'vitest';
import type { FastifyReply } from 'fastify';
import { NotImplementedError, UnauthorizedError, ValidationError } from '@/shared/errors/index.js';
import { createAuthController } from '@/domains/auth/auth.controller.js';
import { createAuthSessionHandlers } from '@/domains/auth/handlers/auth-session.handlers.js';
import { createAuthTrustedDeviceHandlers } from '@/domains/auth/handlers/auth-trusted-device.handlers.js';
import { createAuthEmailLoginHandlers } from '@/domains/auth/handlers/auth-email-login.handlers.js';
import { createAuthEmailConfirmationHandlers } from '@/domains/auth/handlers/auth-email-confirmation.handlers.js';
import { createAuthEmailChangeHandlers } from '@/domains/auth/handlers/auth-email-change.handlers.js';
import { createAuthOauthHandlers } from '@/domains/auth/handlers/auth-oauth.handlers.js';
import { createAuthAuthMethodHandlers } from '@/domains/auth/handlers/auth-auth-method.handlers.js';
import { createAuthMfaHandlers } from '@/domains/auth/handlers/auth-mfa.handlers.js';
import { createAuthWebauthnHandlers } from '@/domains/auth/handlers/auth-webauthn.handlers.js';
import { createAuthMeContextHandlers } from '@/domains/auth/handlers/auth-me-context.handlers.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { attachPrincipalScope } from '@/tests/helpers/principal-scope.helper.js';

vi.mock('@/shared/middlewares/session/cookie-session-origin.pre-handler.js', () => ({
  requireAllowedSourceOriginForCookieSessionRoute: vi.fn(),
}));

vi.mock('@/shared/utils/auth/recent-step-up.util.js', () => ({
  recordRecentStepUp: vi.fn().mockResolvedValue(undefined),
}));

/**
 * NOTE: `DATABASE_URL` and the SSL/timeout fields are required because auth handlers
 * import `audit-request-context.util.ts`, which now imports `user-database.context.ts`
 * for scoped-RLS audit lookups. That transitively pulls in
 * `infrastructure/database/connection.ts` at module-init time, and
 * `parseSslMode(env.DATABASE_URL)` crashes on `undefined`.
 *
 * The factory is hoisted by vitest, so the object is inlined (no external refs).
 */
vi.mock('@/shared/config/env.config.js', () => {
  const env = {
    NODE_ENV: 'development',
    LOG_LEVEL: 'silent',
    AUTH_SESSION_ABSOLUTE_TIMEOUT_SECONDS: 43_200,
    AUTH_SESSION_IDLE_TIMEOUT_SECONDS: 1800,
    COOKIE_SECURE: false,
    DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
    DATABASE_SSL_ENABLED: false,
    DATABASE_SSL_REJECT_UNAUTHORIZED: false,
    DATABASE_HTTP_STATEMENT_TIMEOUT_MS: 5_000,
    DATABASE_STATEMENT_TIMEOUT_MS: 30_000,
  } as const;
  return { env, getEnv: () => env };
});

function mockRequest(overrides: Record<string, unknown> = {}): never {
  return attachPrincipalScope({
    auth: {
      kind: 'user' as const,
      userId: generatePublicId('user'),
      role: 'user',
      sessionPublicId: generatePublicId('authSession'),
    },
    params: {},
    body: {},
    query: {},
    headers: { 'user-agent': 'vitest' },
    cookies: {},
    ip: '127.0.0.1',
    id: 'request-id',
    t: (key: string) => key,
    server: {
      auditDomain: {
        auditService: { record: vi.fn().mockResolvedValue(undefined) },
      },
    },
    log: { warn: vi.fn(), error: vi.fn() },
    ...overrides,
  }) as never;
}

function mockReply(): FastifyReply {
  return {
    setCookie: vi.fn().mockReturnThis(),
    clearCookie: vi.fn().mockReturnThis(),
    status: vi.fn().mockReturnThis(),
    code: vi.fn().mockReturnThis(),
    send: vi.fn().mockReturnThis(),
    redirect: vi.fn().mockReturnThis(),
  } as unknown as FastifyReply;
}

describe('createAuthController', () => {
  const authService = {
    logout: vi.fn().mockResolvedValue(undefined),
    refreshToken: vi
      .fn()
      .mockResolvedValue({ access_token: 'new-token', refresh_secret: 'new-refresh-secret' }),
  };

  const authMethodService = {
    list: vi.fn().mockResolvedValue([]),
    create: vi.fn().mockResolvedValue({ id: 1 }),
    delete: vi.fn().mockResolvedValue(undefined),
    sendAccountSecurityNotice: vi.fn().mockResolvedValue(undefined),
  };

  const emailLoginService = {
    sendCode: vi.fn().mockResolvedValue({
      messageKey: 'success:verificationCodeSent',
      resend_after_seconds: 60,
      expires_in_seconds: 900,
    }),
    login: vi.fn().mockResolvedValue({
      access_token: 'token',
      session_public_id: 'session',
      session_refresh_secret: 'refresh-secret',
    }),
  };

  const oauthService = {
    listProviders: vi.fn().mockReturnValue({ providers: ['google', 'apple'] }),
    getRedirectUrl: vi
      .fn()
      .mockResolvedValue({ redirect_url: 'https://oauth.example/authorize', nonce: 'oauth-nonce' }),
    handleCallback: vi.fn().mockResolvedValue({
      access_token: 'token',
      session_public_id: 'session',
      session_refresh_secret: 'refresh-secret',
    }),
  };

  const mfaService = {
    verify: vi.fn().mockResolvedValue({ verified: true, factor: 'mfa' }),
    // sec-A finding #3: two-phase enrollment. `enrollInit` stages the secret in Redis and
    // returns only `{ secret, provisioning_uri }`; `enrollConfirm` verifies a code and
    // returns the freshly minted plaintext recovery codes plus the method_id.
    enrollInit: vi.fn().mockResolvedValue({ secret: 'secret', provisioning_uri: 'uri' }),
    enrollConfirm: vi.fn().mockResolvedValue({
      recovery_codes: ['CODE1', 'CODE2'],
      method_public_id: 'testmethodpub000000a',
    }),
    verifyLoginMfa: vi.fn().mockResolvedValue({
      access_token: 'token',
      session_public_id: 'session',
      session_refresh_secret: 'refresh-secret',
    }),
    listMfaMethods: vi.fn().mockResolvedValue([]),
    deleteMfa: vi.fn().mockResolvedValue({ revoked_trusted_device_ids: [] }),
    regenerateRecoveryCodes: vi.fn().mockResolvedValue({
      recovery_codes: ['K7MPQ2XR9TWA', 'B3NV8HJC4ZEY'],
      method_public_id: 'am_totpmethod000000000000',
    }),
  };

  const authSessionService = {
    list: vi.fn().mockResolvedValue([]),
    revoke: vi.fn().mockResolvedValue(undefined),
    revokeAllSessions: vi.fn().mockResolvedValue(undefined),
    revokeAllSessionsExceptCurrent: vi.fn().mockResolvedValue({ revoked_trusted_device_ids: [] }),
    markSessionMfaVerified: vi.fn().mockResolvedValue(true),
  };

  const webauthnService = {
    generateRegistrationOptions: vi.fn(),
    verifyRegistration: vi.fn(),
    generateAuthenticationOptions: vi.fn(),
    verifyAuthentication: vi.fn(),
  };

  const trustedDeviceService = {
    listForUser: vi.fn().mockResolvedValue([]),
    revokeOne: vi.fn().mockResolvedValue({ was_current: false }),
  };

  const emailChangeExpiresAt = new Date('2026-12-08T10:15:00.000Z');
  const emailChangeService = {
    request: vi.fn().mockResolvedValue({
      email_change_requested: true,
      new_email: 'new@example.com',
      expires_at: emailChangeExpiresAt,
      resend_after_seconds: 60,
    }),
    confirm: vi.fn().mockResolvedValue({
      email: 'new@example.com',
      is_email_verified: true,
      previous_email: 'old@example.com',
      revoked_trusted_device_ids: [],
    }),
    cancel: vi.fn().mockResolvedValue({ ended: true }),
  };

  const controller = createAuthController({
    authService: authService as never,
    authMethodService: authMethodService as never,
    emailLoginService: emailLoginService as never,
    emailConfirmationService: { requestLink: vi.fn(), confirm: vi.fn() } as never,
    emailChangeService: emailChangeService as never,
    oauthService: oauthService as never,
    mfaService: mfaService as never,
    webauthnService: webauthnService as never,
    authSessionService: authSessionService as never,
    trustedDeviceService: trustedDeviceService as never,
    authMeContextService: { getContext: vi.fn() } as never,
  });

  it('logout requires bearer token and clears cookie', async () => {
    const reply = mockReply();
    await controller.logout(
      mockRequest({ headers: { authorization: 'Bearer access-token', 'user-agent': 'vitest' } }),
      reply,
    );
    expect(authService.logout).toHaveBeenCalledWith('access-token');
    expect(reply.clearCookie).toHaveBeenCalled();
  });

  it('logout rejects missing authorization header', async () => {
    await expect(controller.logout(mockRequest(), mockReply())).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it('email login uses secure session cookies when COOKIE_SECURE is enabled', async () => {
    const { env } = await import('@/shared/config/env.config.js');
    const previousCookieSecure = env.COOKIE_SECURE;
    Object.assign(env, { COOKIE_SECURE: true });
    const reply = mockReply();
    await controller.emailLogin(
      mockRequest({ body: { email: 'a@b.com', code: '482913' }, ip: undefined }),
      reply,
    );
    expect(reply.setCookie).toHaveBeenCalledWith(
      'session_id',
      expect.any(String),
      expect.objectContaining({ secure: true }),
    );
    Object.assign(env, { COOKIE_SECURE: previousCookieSecure });
  });

  it('email login handlers delegate to the email login service', async () => {
    const loginReply = mockReply();
    await controller.sendEmailCode(
      mockRequest({ body: { email: 'user@example.com' } }),
      mockReply(),
    );
    await controller.emailLogin(
      mockRequest({ body: { email: 'user@example.com', code: 'ABCDEF' } }),
      loginReply,
    );
    expect(emailLoginService.sendCode).toHaveBeenCalled();
    expect(loginReply.setCookie).toHaveBeenCalled();
  });

  it('oauth handlers delegate to oauth service', async () => {
    await controller.listOauthProviders(mockRequest(), mockReply());
    await controller.oauthRedirect(mockRequest({ params: { provider: 'google' } }), mockReply());
    const callbackReply = mockReply();
    await controller.oauthCallback(
      mockRequest({
        params: { provider: 'google' },
        query: { code: 'code', state: 'state' },
      }),
      callbackReply,
    );
    expect(oauthService.listProviders).toHaveBeenCalled();
    expect(oauthService.getRedirectUrl).toHaveBeenCalled();
    expect(callbackReply.setCookie).toHaveBeenCalled();
  });

  it('oauthRedirect returns 501 for not implemented providers', async () => {
    vi.mocked(oauthService.getRedirectUrl).mockRejectedValueOnce(
      new NotImplementedError('errors:notImplemented'),
    );
    const reply = mockReply();
    await controller.oauthRedirect(mockRequest({ params: { provider: 'unknown' } }), reply);
    expect(reply.status).toHaveBeenCalledWith(501);
  });

  it('MFA handlers delegate to mfa service', async () => {
    const loginReply = mockReply();
    await controller.enrollMfa(mockRequest({ body: { method_type: 'MFA_TOTP' } }), mockReply());
    // sec-A finding #3: confirm is a separate handler at POST /auth/me/mfa/enroll/confirm.
    await controller.confirmEnrollMfa(mockRequest({ body: { code: '123456' } }), mockReply());
    await controller.verifyMfa(mockRequest({ body: { code: '123456' } }), mockReply());
    await controller.verifyMfaLogin(
      mockRequest({ body: { mfa_session_token: 'session-token', totp_code: '123456' } }),
      loginReply,
    );
    await controller.listMfaMethods(mockRequest(), mockReply());
    const deleteReply = mockReply();
    await controller.deleteMfa(
      mockRequest({ params: { mfa_method_id: 'mfa_a1b2c3d4e5f6g7h8i9j0k' } }),
      deleteReply,
    );
    expect(mfaService.enrollInit).toHaveBeenCalled();
    expect(mfaService.enrollConfirm).toHaveBeenCalled();
    expect(mfaService.verifyLoginMfa).toHaveBeenCalled();
    expect(deleteReply.code).toHaveBeenCalledWith(204);
    // MFA step-up and enrollment prove a second factor on the current session.
    expect(authSessionService.markSessionMfaVerified).toHaveBeenCalled();
  });

  it('regenerateRecoveryCodes (change-sign-in route 12) answers the codes, audits WARNING without a code and emails the notice', async () => {
    const request = mockRequest() as unknown as {
      auth: { userId: string };
      server: { auditDomain: { auditService: { record: ReturnType<typeof vi.fn> } } };
    };
    const response = await controller.regenerateRecoveryCodes(request as never, mockReply());

    expect(mfaService.regenerateRecoveryCodes).toHaveBeenCalledWith({
      userPublicId: request.auth.userId,
    });
    expect(response.data).toEqual({ recovery_codes: ['K7MPQ2XR9TWA', 'B3NV8HJC4ZEY'] });
    const auditRow = request.server.auditDomain.auditService.record.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(auditRow).toMatchObject({
      action: 'auth.mfa.recovery_codes_regenerate',
      resource_type: 'mfa_method',
      severity: 'WARNING',
      metadata: { mfa_method_id: 'am_totpmethod000000000000' },
    });
    expect(JSON.stringify(auditRow)).not.toContain('K7MPQ2XR9TWA');
    expect(authMethodService.sendAccountSecurityNotice).toHaveBeenCalledWith(
      expect.objectContaining({
        userPublicId: request.auth.userId,
        notice: 'recovery_codes_changed',
      }),
    );
  });

  it('requestEmailChange (change-sign-in route 13) answers the request and audits it without an address', async () => {
    const request = mockRequest({ body: { email: 'new@example.com' } }) as unknown as {
      auth: { userId: string };
      server: { auditDomain: { auditService: { record: ReturnType<typeof vi.fn> } } };
    };
    const response = await controller.requestEmailChange(request as never, mockReply());

    expect(emailChangeService.request).toHaveBeenCalledWith(
      expect.objectContaining({ body: { email: 'new@example.com' } }),
    );
    expect(response.data).toEqual({
      email_change_requested: true,
      new_email: 'new@example.com',
      expires_at: '2026-12-08T10:15:00.000Z',
      resend_after_seconds: 60,
    });
    const auditRow = request.server.auditDomain.auditService.record.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(auditRow).toMatchObject({ action: 'user.email.change_request', resource_type: 'user' });
    expect(JSON.stringify(auditRow)).not.toContain('new@example.com');
  });

  it("confirmEmailChange (route 14) audits WARNING, mails the OLD address, keeps this session and this browser's device", async () => {
    vi.mocked(authSessionService.revokeAllSessionsExceptCurrent).mockClear();
    vi.mocked(authMethodService.sendAccountSecurityNotice).mockClear();
    vi.mocked(emailChangeService.confirm).mockClear();
    vi.mocked(emailChangeService.confirm).mockResolvedValueOnce({
      email: 'new@example.com',
      is_email_verified: true,
      previous_email: 'old@example.com',
      revoked_trusted_device_ids: ['td_otherbrowser00000000000'],
    });
    const request = mockRequest({
      body: { code: '123456' },
      headers: { authorization: 'Bearer access-token', 'user-agent': 'vitest' },
      cookies: { trusted_device: 'this-browser' },
    }) as unknown as {
      auth: { userId: string };
      server: { auditDomain: { auditService: { record: ReturnType<typeof vi.fn> } } };
    };
    const response = await controller.confirmEmailChange(request as never, mockReply());

    expect(response.data).toEqual({ email: 'new@example.com', is_email_verified: true });
    expect(JSON.stringify(response)).not.toContain('old@example.com');
    expect(authMethodService.sendAccountSecurityNotice).toHaveBeenCalledWith(
      expect.objectContaining({
        userPublicId: request.auth.userId,
        notice: 'email_changed',
        recipientEmail: 'old@example.com',
      }),
    );
    // One notice only: no second "sessions signed out" mail (EM8).
    expect(authMethodService.sendAccountSecurityNotice).toHaveBeenCalledOnce();
    // EM8 (2), D-CL2: the service ends the other sessions and devices inside its unit of work,
    // keeping this bearer's session and this browser's device — the handler revokes nothing after.
    expect(emailChangeService.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        body: { code: '123456' },
        currentAccessToken: 'access-token',
        keepTrustedDeviceToken: 'this-browser',
      }),
    );
    expect(authSessionService.revokeAllSessionsExceptCurrent).not.toHaveBeenCalled();
    const auditRows = request.server.auditDomain.auditService.record.mock.calls.map(
      (call) => call[0] as Record<string, unknown>,
    );
    expect(auditRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: 'user.email.change',
          resource_type: 'user',
          severity: 'WARNING',
        }),
        expect.objectContaining({
          action: 'auth.trusted_device.revoke',
          metadata: { trusted_device_ids: ['td_otherbrowser00000000000'], reason: 'email_changed' },
        }),
      ]),
    );
    expect(JSON.stringify(auditRows)).not.toContain('new@example.com');
  });

  it.each([
    [true, 1],
    [false, 0],
  ])(
    'cancelEmailChange (route 15) answers 204; a pending change ended: %s → %i audit rows',
    async (ended, auditCount) => {
      vi.mocked(emailChangeService.cancel).mockResolvedValueOnce({ ended });
      const request = mockRequest() as unknown as {
        server: { auditDomain: { auditService: { record: ReturnType<typeof vi.fn> } } };
      };
      const reply = mockReply();
      await controller.cancelEmailChange(request as never, reply);
      expect(reply.code).toHaveBeenCalledWith(204);
      const cancelRows = request.server.auditDomain.auditService.record.mock.calls.filter(
        (call) => (call[0] as { action?: string }).action === 'user.email.change_cancel',
      );
      expect(cancelRows).toHaveLength(auditCount);
    },
  );

  it('regenerateRecoveryCodes refuses any body field with 400 before the service runs', async () => {
    vi.mocked(mfaService.regenerateRecoveryCodes).mockClear();
    await expect(
      controller.regenerateRecoveryCodes(mockRequest({ body: { count: 5 } }), mockReply()),
    ).rejects.toBeInstanceOf(ValidationError);
    // No body at all is an empty one.
    await controller.regenerateRecoveryCodes(mockRequest({ body: undefined }), mockReply());
    expect(mfaService.regenerateRecoveryCodes).toHaveBeenCalledOnce();
  });

  it('verifyMfaLogin returns session_id and sets session cookie', async () => {
    const loginReply = mockReply();
    const responsePayload = await controller.verifyMfaLogin(
      mockRequest({ body: { mfa_session_token: 'session-token', totp_code: '123456' } }),
      loginReply,
    );
    expect(responsePayload.data).toMatchObject({
      access_token: 'token',
      session_id: 'session',
    });
    expect(loginReply.setCookie).toHaveBeenCalledWith(
      'session_id',
      'session.refresh-secret',
      expect.objectContaining({ httpOnly: true }),
    );
  });

  it('auth method and session handlers delegate to services', async () => {
    await controller.listAuthMethods(mockRequest(), mockReply());
    await controller.createAuthMethod(mockRequest({ body: { type: 'password' } }), mockReply());
    const deleteMethodReply = mockReply();
    await controller.deleteAuthMethod(
      mockRequest({ params: { auth_method_id: 'am_a1b2c3d4e5f6g7h8i9j0k' } }), // gitleaks:allow
      deleteMethodReply,
    );
    await controller.listSessions(mockRequest(), mockReply());
    const revokeReply = mockReply();
    await controller.revokeSession(mockRequest({ params: {} }), revokeReply);
    expect(authMethodService.list).toHaveBeenCalled();
    expect(authSessionService.revoke).toHaveBeenCalled();
  });

  it('refreshToken uses session cookie and revokeAllSessions does NOT clear the cookie', async () => {
    // sec-r4-A1: revokeAllSessions must NOT call clearSessionCookie — the caller's
    // own session is preserved (sec-new-A3) so the browser cookie must remain intact.
    const refreshReply = mockReply();
    await controller.refreshToken(
      mockRequest({ cookies: { session_id: 'session.refresh-secret' } }),
      refreshReply,
    );
    const revokeAllReply = mockReply();
    await controller.revokeAllSessions(mockRequest(), revokeAllReply);
    expect(authService.refreshToken).toHaveBeenCalledWith({
      sessionPublicId: 'session',
      refreshSecret: 'refresh-secret',
      // The refreshing request's IP — a new one moves the session's place (§ 10.D AT18).
      ipAddress: '127.0.0.1',
    });
    expect(refreshReply.setCookie).toHaveBeenCalledWith(
      'session_id',
      'session.new-refresh-secret',
      expect.objectContaining({ httpOnly: true }),
    );
    // The cookie must NOT be cleared — the caller's preserved session still needs it.
    expect(revokeAllReply.clearCookie).not.toHaveBeenCalled();
  });

  // change-sign-in TD2–TD4: the trusted-device handlers pass this browser's cookie to the service,
  // and the revoke clears the cookie only when the revoked device was this browser's.
  it("listTrustedDevices passes this browser's trusted_device cookie and answers the list", async () => {
    const request = mockRequest({ cookies: { trusted_device: 'this-browser' } });
    trustedDeviceService.listForUser.mockResolvedValueOnce([
      {
        public_id: 'tdv_q4w8e2r6t1y5u9i3o7p0a',
        user_agent: null,
        created_at: new Date('2026-11-20T09:00:00.000Z'),
        last_used_at: null,
        expires_at: new Date('2026-12-20T09:00:00.000Z'),
        is_current: true,
      },
    ]);

    const response = (await controller.listTrustedDevices(request, mockReply())) as {
      data: { id: string; is_current: boolean }[];
    };

    expect(trustedDeviceService.listForUser).toHaveBeenCalledWith({
      userPublicId: (request as { auth: { userId: string } }).auth.userId,
      currentToken: 'this-browser',
    });
    expect(response.data).toEqual([
      expect.objectContaining({ id: 'tdv_q4w8e2r6t1y5u9i3o7p0a', is_current: true }),
    ]);
  });

  it.each([
    [true, 'clears'],
    [false, 'keeps'],
  ])(
    'revokeTrustedDevice answers 204; was_current %s → %s the trusted_device cookie',
    async (wasCurrent) => {
      const trustedDeviceId = generatePublicId('trustedDevice');
      trustedDeviceService.revokeOne.mockResolvedValueOnce({ was_current: wasCurrent });
      const reply = mockReply();

      await controller.revokeTrustedDevice(
        mockRequest({
          params: { trusted_device_id: trustedDeviceId },
          cookies: { trusted_device: 'this-browser' },
        }),
        reply,
      );

      expect(trustedDeviceService.revokeOne).toHaveBeenLastCalledWith(
        expect.objectContaining({
          trustedDevicePublicId: trustedDeviceId,
          currentToken: 'this-browser',
        }),
      );
      expect(reply.code).toHaveBeenCalledWith(204);
      if (wasCurrent) {
        expect(reply.clearCookie).toHaveBeenCalledWith('trusted_device', expect.any(Object));
      } else {
        expect(reply.clearCookie).not.toHaveBeenCalled();
      }
    },
  );

  it('revokeTrustedDevice refuses a path id that is not a tdv_ id before the service', async () => {
    trustedDeviceService.revokeOne.mockClear();

    await expect(
      controller.revokeTrustedDevice(
        mockRequest({ params: { trusted_device_id: generatePublicId('authSession') } }),
        mockReply(),
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(trustedDeviceService.revokeOne).not.toHaveBeenCalled();
  });

  it('refreshToken rejects missing session cookie', async () => {
    await expect(controller.refreshToken(mockRequest(), mockReply())).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it('deleteAuthMethod rejects invalid publicId param (too short)', async () => {
    await expect(
      controller.deleteAuthMethod(mockRequest({ params: { publicId: '0' } }), mockReply()),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('logout rejects malformed bearer authorization header', async () => {
    await expect(
      controller.logout(
        mockRequest({ headers: { authorization: 'NotBearer token-value' } }),
        mockReply(),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('oauthRedirect returns 501 when provider is not supported', async () => {
    vi.mocked(oauthService.getRedirectUrl).mockRejectedValueOnce(
      new NotImplementedError('errors:notImplemented'),
    );
    const reply = mockReply();
    await controller.oauthRedirect(
      mockRequest({
        params: { provider: 'unknown' },
        t: vi.fn((key: string) => key) as never,
      }),
      reply,
    );
    expect(reply.status).toHaveBeenCalledWith(501);
  });

  it('oauthRedirect rethrows unexpected errors', async () => {
    vi.mocked(oauthService.getRedirectUrl).mockRejectedValueOnce(new Error('upstream failure'));
    await expect(
      controller.oauthRedirect(mockRequest({ params: { provider: 'google' } }), mockReply()),
    ).rejects.toThrow('upstream failure');
  });

  it('emailLogin skips session cookie when session_public_id is absent', async () => {
    vi.mocked(emailLoginService.login).mockResolvedValueOnce({
      access_token: 'token-only',
    } as never);
    const reply = mockReply();
    await controller.emailLogin(mockRequest({ body: { email: 'a@b.com', code: 'ABCDEF' } }), reply);
    expect(reply.setCookie).not.toHaveBeenCalled();
  });

  it('oauthCallback sets session cookie and returns access token payload', async () => {
    const callbackReply = mockReply();
    const response = await controller.oauthCallback(
      mockRequest({
        params: { provider: 'google' },
        query: { code: 'auth-code', state: 'state' },
      }),
      callbackReply,
    );
    expect(oauthService.handleCallback).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'google', code: 'auth-code', state: 'state' }),
    );
    expect(response).toMatchObject({
      data: { access_token: 'token' },
      meta: { request_id: 'request-id' },
    });
    expect(callbackReply.setCookie).toHaveBeenCalledWith(
      'session_id',
      'session.refresh-secret',
      expect.objectContaining({ httpOnly: true }),
    );
  });

  it('oauthRedirect returns 501 when error name is NotImplementedError', async () => {
    const notImplemented = new Error('not implemented');
    notImplemented.name = 'NotImplementedError';
    vi.mocked(oauthService.getRedirectUrl).mockRejectedValueOnce(notImplemented);
    const reply = mockReply();
    await controller.oauthRedirect(
      mockRequest({ params: { provider: 'unknown' }, t: vi.fn((key: string) => key) }),
      reply,
    );
    expect(reply.status).toHaveBeenCalledWith(501);
  });

  it('oauthRedirect returns 501 for plain errors with statusCode 501', async () => {
    vi.mocked(oauthService.getRedirectUrl).mockRejectedValueOnce({ statusCode: 501 });
    const reply = mockReply();
    await controller.oauthRedirect(
      mockRequest({ params: { provider: 'unknown' }, t: vi.fn((key: string) => key) }),
      reply,
    );
    expect(reply.status).toHaveBeenCalledWith(501);
  });

  it('oauthRedirect returns 501 for errors that include not supported message', async () => {
    vi.mocked(oauthService.getRedirectUrl).mockRejectedValueOnce(
      Object.assign(new Error('provider not supported'), { name: 'NotImplementedError' }),
    );
    const reply = mockReply();
    await controller.oauthRedirect(
      mockRequest({ params: { provider: 'unknown' }, t: vi.fn((key: string) => key) }),
      reply,
    );
    expect(reply.status).toHaveBeenCalledWith(501);
  });

  // sec-new-A3: DELETE /me/sessions must preserve the caller's current session.
  // sec-r4-A1: the session cookie must NOT be cleared — clearing it would invalidate
  // the preserved session's browser-side refresh token even though the DB row survives.
  it('revokeAllSessions calls revokeAllSessionsExceptCurrent with bearer token, skips revokeAllSessions, and does NOT clear the cookie (sec-new-A3 + sec-r4-A1)', async () => {
    const reply = mockReply();
    await controller.revokeAllSessions(
      mockRequest({
        headers: { authorization: 'Bearer current-session-token', 'user-agent': 'vitest' },
      }),
      reply,
    );
    expect(authSessionService.revokeAllSessionsExceptCurrent).toHaveBeenCalledWith({
      userPublicId: expect.any(String),
      currentAccessToken: 'current-session-token',
      keepTrustedDeviceToken: undefined,
    });
    expect(authSessionService.revokeAllSessions).not.toHaveBeenCalled();
    // Cookie must NOT be cleared — the preserved session still needs it.
    expect(reply.clearCookie).not.toHaveBeenCalled();
  });

  it('revokeAllSessions falls back to empty token when Authorization header is absent, does not clear cookie (sec-new-A3 + sec-r4-A1)', async () => {
    vi.mocked(authSessionService.revokeAllSessionsExceptCurrent).mockClear();
    const reply = mockReply();
    await controller.revokeAllSessions(mockRequest(), reply);
    expect(authSessionService.revokeAllSessionsExceptCurrent).toHaveBeenCalledWith({
      userPublicId: expect.any(String),
      currentAccessToken: '',
      keepTrustedDeviceToken: undefined,
    });
    // Cookie must NOT be cleared — the caller's preserved session still needs it.
    expect(reply.clearCookie).not.toHaveBeenCalled();
  });

  it('sendEmailCode uses i18next fallback when request.t is absent', async () => {
    const responsePayload = await controller.sendEmailCode(
      mockRequest({ body: { email: 'a@b.com' }, t: undefined }),
      mockReply(),
    );
    expect(responsePayload.data).toHaveProperty('message');
  });

  it('oauthRedirect uses i18next fallback when request.t is absent', async () => {
    vi.mocked(oauthService.getRedirectUrl).mockRejectedValueOnce(
      new NotImplementedError('errors:notImplemented'),
    );
    const reply = mockReply();
    await controller.oauthRedirect(
      mockRequest({ params: { provider: 'unknown' }, t: undefined }),
      reply,
    );
    expect(reply.status).toHaveBeenCalledWith(501);
  });

  it('oauthCallback omits session cookie when session_public_id is absent', async () => {
    vi.mocked(oauthService.handleCallback).mockResolvedValueOnce({
      access_token: 'token-only',
    } as never);
    const reply = mockReply();
    await controller.oauthCallback(
      mockRequest({
        params: { provider: 'google' },
        query: { code: 'auth-code', state: 'oauth-state' },
      }),
      reply,
    );
    expect(oauthService.handleCallback).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'google',
        code: 'auth-code',
        state: 'oauth-state',
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
      }),
    );
    expect(reply.setCookie).not.toHaveBeenCalled();
  });

  it('deleteAuthMethod rejects publicId with wrong format (uppercase)', async () => {
    await expect(
      controller.deleteAuthMethod(
        mockRequest({ params: { publicId: 'INVALIDFORMAT123456789' } }),
        mockReply(),
      ),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  /**
   * The ten `handlers/*.ts` factories are exercised transitively by the cases above, but nothing
   * asserted the composition itself. `createAuthController` is a flat spread of ten factory
   * results — dropping one line silently removes a whole flow's handlers, and the failure only
   * surfaces at route-registration time as an `undefined` handler.
   */
  describe('handler composition', () => {
    const container = {
      authService: authService as never,
      authMethodService: authMethodService as never,
      emailLoginService: emailLoginService as never,
      emailConfirmationService: { requestLink: vi.fn(), confirm: vi.fn() } as never,
      emailChangeService: emailChangeService as never,
      oauthService: oauthService as never,
      mfaService: mfaService as never,
      webauthnService: webauthnService as never,
      authSessionService: authSessionService as never,
      trustedDeviceService: trustedDeviceService as never,
      authMeContextService: { getContext: vi.fn() } as never,
    };

    const handlerFactories = [
      createAuthSessionHandlers,
      createAuthTrustedDeviceHandlers,
      createAuthEmailLoginHandlers,
      createAuthEmailConfirmationHandlers,
      createAuthEmailChangeHandlers,
      createAuthOauthHandlers,
      createAuthAuthMethodHandlers,
      createAuthMfaHandlers,
      createAuthWebauthnHandlers,
      createAuthMeContextHandlers,
    ];

    it('exposes every handler contributed by all ten factories', () => {
      const composed = createAuthController(container);
      for (const factory of handlerFactories) {
        const contributed = Object.keys(factory(container));
        // A factory that contributes nothing would make this assertion vacuous.
        expect(contributed.length).toBeGreaterThan(0);
        for (const handlerName of contributed) {
          expect(composed).toHaveProperty(handlerName);
          expect(composed[handlerName as keyof typeof composed]).toBeTypeOf('function');
        }
      }
    });

    it('composes exactly the union of the factories — no extra and no shadowed handler', () => {
      const composed = createAuthController(container);
      const contributed = handlerFactories.flatMap((factory) => Object.keys(factory(container)));
      const union = new Set(contributed);
      // A Set union alone hides duplicate handler names; check contributions before deduplication.
      expect(contributed).toHaveLength(union.size);
      expect(Object.keys(composed).sort()).toEqual([...union].sort());
    });
  });
});
