import type { FastifyReply, FastifyRequest } from 'fastify';
import { successResponse } from '@/shared/utils/http/response.util.js';
import { getRequestIdentifier, requireUserScope } from '@/shared/utils/http/request.util.js';
import { recordScopedAuditEvent } from '@/shared/utils/infrastructure/audit-request-context.util.js';
import { toSupportedLanguage } from '@/shared/constants/i18n.constants.js';
import { readTrustedDeviceCookie } from '@/domains/auth/auth.http.util.js';
import { AuthSerializer } from '@/domains/auth/auth.serializer.js';
import type { AuthContainer } from '@/domains/auth/auth.container.js';
import { recordTrustedDeviceAudit } from '@/domains/auth/shared/audit-login.util.js';
import { ACCOUNT_SECURITY_NOTICE } from '@/domains/auth/sub-domains/auth-method/events/auth.events.js';

type AuthEmailChangeHandlersDependencies = Pick<
  AuthContainer,
  'emailChangeService' | 'authSessionService' | 'authMethodService'
>;

/**
 * Builds the email-change Fastify handlers (change-sign-in § 5, routes 13–15):
 * `requestEmailChange` — a code to the new address (behind a strong re-sign-in), audited
 * `user.email.change_request`; `confirmEmailChange` — the address moves, audited `user.email.change`
 * (`WARNING`), then the OLD address gets a security notice and every other session and trusted
 * device ends while this session and this browser's device stay (EM8); `cancelEmailChange` — ends
 * the pending change, audited `user.email.change_cancel` only when one was pending.
 */
export function createAuthEmailChangeHandlers({
  emailChangeService,
  authSessionService,
  authMethodService,
}: AuthEmailChangeHandlersDependencies) {
  return {
    requestEmailChange: async (request: FastifyRequest, _reply: FastifyReply) => {
      const scope = requireUserScope(request);
      const result = await emailChangeService.request({
        scope,
        body: request.body,
        locale: toSupportedLanguage(request.language),
      });
      // EM11: no address in the metadata, and never whether it was taken (K6).
      await recordScopedAuditEvent({
        request,
        input: {
          actorUserPublicId: scope.userPublicId,
          action: 'user.email.change_request',
          resource_type: 'user',
        },
      });
      return successResponse({
        data: AuthSerializer.emailChangeRequested(result),
        request_id: getRequestIdentifier(request),
      });
    },
    confirmEmailChange: async (request: FastifyRequest, _reply: FastifyReply) => {
      const scope = requireUserScope(request);
      const result = await emailChangeService.confirm({ scope, body: request.body });
      await recordScopedAuditEvent({
        request,
        input: {
          actorUserPublicId: scope.userPublicId,
          action: 'user.email.change',
          resource_type: 'user',
          severity: 'WARNING',
        },
      });
      // EM8 (1): the OLD address is told; the notice never names the new one. Best effort.
      await authMethodService.sendAccountSecurityNotice({
        userPublicId: scope.userPublicId,
        notice: ACCOUNT_SECURITY_NOTICE.EMAIL_CHANGED,
        locale: toSupportedLanguage(request.language),
        recipientEmail: result.previous_email,
      });
      // EM8 (2): every other session and trusted device ends; this session and this browser's
      // trusted device (its cookie reaches /api/v1/auth, EM1) stay. No second "signed out" mail.
      const currentAccessToken =
        request.headers.authorization?.match(/^Bearer\s+(\S.*)$/i)?.[1] ?? '';
      const revoked = await authSessionService.revokeAllSessionsExceptCurrent({
        userPublicId: scope.userPublicId,
        currentAccessToken,
        keepTrustedDeviceToken: readTrustedDeviceCookie(request),
      });
      await recordTrustedDeviceAudit({
        request,
        actorUserPublicId: scope.userPublicId,
        action: 'auth.trusted_device.revoke',
        trustedDeviceIds: revoked.revoked_trusted_device_ids,
        reason: 'email_changed',
      });
      return successResponse({
        data: AuthSerializer.emailChanged(result),
        request_id: getRequestIdentifier(request),
      });
    },
    cancelEmailChange: async (request: FastifyRequest, reply: FastifyReply) => {
      const scope = requireUserScope(request);
      const { ended } = await emailChangeService.cancel({ scope });
      // EM11: a cancel with nothing pending writes no audit row.
      if (ended) {
        await recordScopedAuditEvent({
          request,
          input: {
            actorUserPublicId: scope.userPublicId,
            action: 'user.email.change_cancel',
            resource_type: 'user',
          },
        });
      }
      return reply.code(204).send();
    },
  };
}
