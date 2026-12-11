import type { FastifyReply, FastifyRequest } from 'fastify';
import { ForbiddenError } from '@/shared/errors/index.js';
import { successResponse } from '@/shared/utils/http/response.util.js';
import { getRequestIdentifier, requireAuth } from '@/shared/utils/http/request.util.js';
import { recordScopedAuditEvent } from '@/shared/utils/infrastructure/audit-request-context.util.js';
import {
  getIpAddress,
  readRequestOrigin,
  setSessionCookie,
  readTrustedDeviceCookie,
} from '@/domains/auth/auth.http.util.js';
import { getUserAgent } from '@/shared/utils/http/user-agent.util.js';
import { translateMessageKeyPayload } from '@/shared/utils/i18n/i18n-response.util.js';
import { redisConnection } from '@/infrastructure/cache/redis.client.js';
import { recordRecentStepUp } from '@/shared/utils/auth/recent-step-up.util.js';
import { AuthSerializer } from '@/domains/auth/auth.serializer.js';
import { validateWebauthnCredentialIdParam } from '@/domains/auth/sub-domains/auth-webauthn/webauthn.validator.js';
import { buildPasskeyDefaultName } from '@/domains/auth/sub-domains/auth-webauthn/webauthn-default-name.util.js';
import {
  recordLoginAuditEvent,
  recordLoginFailureAuditEvent,
} from '@/domains/auth/shared/audit-login.util.js';
import type { AuthContainer } from '@/domains/auth/auth.container.js';
import { ACCOUNT_SECURITY_NOTICE } from '@/domains/auth/sub-domains/auth-method/events/auth.events.js';
import { toSupportedLanguage } from '@/shared/constants/i18n.constants.js';

type AuthWebauthnHandlersDependencies = Pick<
  AuthContainer,
  'webauthnService' | 'authMethodService'
>;

/**
 * Builds the WebAuthn Fastify handlers: `webauthnRegisterOptions` / `webauthnRegisterVerify` for
 * credential enrollment, `webauthnAuthenticateOptions` / `webauthnAuthenticateVerify` for passkey
 * login (sets the session cookie on success), `webauthnListCredentials` /
 * `webauthnRenameCredential` / `webauthnRevokeCredential` for owner-scoped passkey management, and
 * `webauthnStepUpOptions` / `webauthnStepUpVerify` for the signed-in passkey re-sign-in
 * (change-sign-in PK7, PK8 — records the step-up window, never marks the session MFA-verified).
 */
export function createAuthWebauthnHandlers({
  webauthnService,
  authMethodService,
}: AuthWebauthnHandlersDependencies) {
  return {
    webauthnRegisterOptions: async (request: FastifyRequest, _reply: FastifyReply) => {
      const auth = requireAuth(request);
      const data = await webauthnService.generateRegistrationOptions(auth.userId);
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    webauthnRegisterVerify: async (request: FastifyRequest, _reply: FastifyReply) => {
      const auth = requireAuth(request);
      // PK2: a passkey sent without a name is named from the browser text, in the request language.
      const defaultName = buildPasskeyDefaultName({
        userAgent: getUserAgent(request),
        translate: (messageKey, messageParams) =>
          translateMessageKeyPayload({
            request,
            payload: { messageKey, ...(messageParams ? { messageParams } : {}) },
          }).message,
      });
      const { settled, ...data } = await webauthnService.verifyRegistration({
        userPublicId: auth.userId,
        sessionPublicId: auth.sessionPublicId,
        defaultName,
        body: request.body,
        requestOrigin: readRequestOrigin(request),
      });
      // Enrolling a new passkey adds a login credential (a takeover-persistence move), so audit it —
      // symmetric with the already-audited passkey revoke. `settled` (K2) stays out of the answer.
      await recordScopedAuditEvent({
        request,
        input: {
          actorUserPublicId: auth.userId,
          action: 'auth.webauthn.register',
          resource_type: 'webauthn_credential',
          metadata: { credential_id: data.credential_id, settled },
        },
      });
      await authMethodService.sendAccountSecurityNotice({
        userPublicId: auth.userId,
        notice: ACCOUNT_SECURITY_NOTICE.FACTOR_ENROLLED,
        locale: toSupportedLanguage(request.language),
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    webauthnListCredentials: async (request: FastifyRequest, _reply: FastifyReply) => {
      const auth = requireAuth(request);
      const data = await webauthnService.listCredentials(auth.userId);
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    webauthnRenameCredential: async (
      request: FastifyRequest<{ Params: { credential_id: string } }>,
      _reply: FastifyReply,
    ) => {
      const auth = requireAuth(request);
      const credentialPublicId = validateWebauthnCredentialIdParam(request.params.credential_id);
      const data = await webauthnService.renameCredential({
        userPublicId: auth.userId,
        credentialPublicId,
        body: request.body,
      });
      // PK4: the name is the person's own text — it stays out of the audit log.
      await recordScopedAuditEvent({
        request,
        input: {
          actorUserPublicId: auth.userId,
          action: 'auth.webauthn.rename',
          resource_type: 'webauthn_credential',
          metadata: { credential_id: credentialPublicId },
        },
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    webauthnStepUpOptions: async (request: FastifyRequest, _reply: FastifyReply) => {
      const auth = requireAuth(request);
      // The step-up window is per-(user, session) (sec-A2): a token without a session cannot earn one.
      const sessionPublicId = auth.sessionPublicId;
      if (!sessionPublicId) {
        throw new ForbiddenError('errors:recentStepUpRequired');
      }
      const data = await webauthnService.generateStepUpOptions({
        userPublicId: auth.userId,
        sessionPublicId,
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    webauthnStepUpVerify: async (request: FastifyRequest, _reply: FastifyReply) => {
      const auth = requireAuth(request);
      // Fail closed before any attempt: the window is per-(user, session) (sec-A2).
      const sessionPublicId = auth.sessionPublicId;
      if (!sessionPublicId) {
        throw new ForbiddenError('errors:recentStepUpRequired');
      }
      let data: Awaited<ReturnType<typeof webauthnService.verifyStepUp>>;
      try {
        data = await webauthnService.verifyStepUp({
          userPublicId: auth.userId,
          sessionPublicId,
          body: request.body,
          requestOrigin: readRequestOrigin(request),
        });
      } catch (error) {
        await recordScopedAuditEvent({
          request,
          input: {
            actorUserPublicId: auth.userId,
            action: 'auth.webauthn.step_up_failure',
            resource_type: 'webauthn_credential',
            severity: 'INFO',
          },
        });
        throw error;
      }
      // K1, K2: `passkey` is strong; `provisional_passkey` (a passkey not settled on this session)
      // only weak. A passkey is not 2FA (PK10): never markSessionMfaVerified here.
      await recordRecentStepUp({
        redis: redisConnection,
        userPublicId: auth.userId,
        sessionPublicId,
        factor: data.factor,
      });
      await recordScopedAuditEvent({
        request,
        input: {
          actorUserPublicId: auth.userId,
          action: 'auth.webauthn.step_up',
          resource_type: 'webauthn_credential',
          metadata: { factor: data.factor, credential_id: data.credential_id },
        },
      });
      return successResponse({
        data: { stepped_up: true, factor: data.factor },
        request_id: getRequestIdentifier(request),
      });
    },
    webauthnRevokeCredential: async (
      request: FastifyRequest<{ Params: { credential_id: string } }>,
      reply: FastifyReply,
    ) => {
      const auth = requireAuth(request);
      const credentialPublicId = validateWebauthnCredentialIdParam(request.params.credential_id);
      await webauthnService.revokeCredential({ userPublicId: auth.userId, credentialPublicId });
      await recordScopedAuditEvent({
        request,
        input: {
          actorUserPublicId: auth.userId,
          action: 'auth.webauthn.revoke',
          resource_type: 'webauthn_credential',
          metadata: { credential_id: credentialPublicId },
        },
      });
      return reply.code(204).send();
    },
    webauthnAuthenticateOptions: async (request: FastifyRequest, _reply: FastifyReply) => {
      const data = await webauthnService.generateAuthenticationOptions(request.body);
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    webauthnAuthenticateVerify: async (request: FastifyRequest, reply: FastifyReply) => {
      let data: Awaited<ReturnType<typeof webauthnService.verifyAuthentication>>;
      try {
        data = await webauthnService.verifyAuthentication({
          body: request.body,
          ipAddress: getIpAddress(request),
          requestOrigin: readRequestOrigin(request),
          userAgent: getUserAgent(request) ?? undefined,
          trustedDeviceToken: readTrustedDeviceCookie(request),
        });
      } catch (error) {
        // sec-A8 follow-up: record the failure side of the auth.overview.md invariant.
        await recordLoginFailureAuditEvent({ request, source: 'webauthn', error });
        throw error;
      }
      if ('mfa_required' in data && data.mfa_required === true) {
        return successResponse({
          data: AuthSerializer.mfaRequired(data),
          request_id: getRequestIdentifier(request),
        });
      }
      if (
        'session_public_id' in data &&
        'session_refresh_secret' in data &&
        typeof data.session_public_id === 'string' &&
        typeof data.session_refresh_secret === 'string'
      ) {
        setSessionCookie({
          reply,
          sessionPublicId: data.session_public_id,
          refreshSecret: data.session_refresh_secret,
        });
        // sec-A8: audit WebAuthn passkey login so the auth.overview.md "every login
        // records a row" invariant holds across every entrypoint.
        if ('access_token' in data && typeof data.access_token === 'string') {
          await recordLoginAuditEvent({
            request,
            loginResult: {
              access_token: data.access_token,
              session_public_id: data.session_public_id,
            },
            source: 'webauthn',
          });
        }
      }
      return successResponse({
        data: AuthSerializer.accessToken(
          data as { access_token: string; session_public_id?: string },
        ),
        request_id: getRequestIdentifier(request),
      });
    },
  };
}
