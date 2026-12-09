/** OpenAPI success responses — health, auth, and current user. */
import type { ResponseDefinition } from '@tooling/openapi/response-map/building-blocks.js';
import {
  wrapSuccess,
  wrapUncountedPaginated,
} from '@tooling/openapi/response-map/building-blocks.js';
import * as schemas from '@tooling/openapi/response-map/resource-schemas.js';

/**
 * The active organization in `GET /auth/me/context` and the organization switches: the organization
 * plus its plan access (owner decision D3 — read-only mode for unpaid organizations) and its
 * not-revoked channel account count (feat-instagram-dm-sending BL16).
 */
const activeOrganizationSchema = {
  ...schemas.organizationSchema,
  properties: {
    ...schemas.organizationSchema.properties,
    plan_access: schemas.planAccessSchema,
    channel_accounts_count: {
      type: 'integer',
      minimum: 0,
      description: 'How many not-revoked channel accounts the organization has.',
    },
  },
};

const activeOrganizationExample = {
  ...schemas.organizationExample,
  plan_access: schemas.planAccessExample,
  channel_accounts_count: 1,
};

export const healthAuthUserRouteResponses: Record<string, ResponseDefinition> = {
  // ── Health ──
  'GET /livez': {
    statusCode: 200,
    schema: {
      type: 'object',
      properties: {
        status: { type: 'string' },
      },
    },
    example: {
      status: 'ok',
    },
  },
  'GET /readyz': {
    statusCode: 200,
    schema: {
      type: 'object',
      properties: {
        status: { type: 'string' },
        database: { type: 'string' },
        redis: { type: 'string' },
        bullmq: { type: 'string' },
        latencyMs: {
          type: 'object',
          properties: {
            database: { type: 'integer', nullable: true },
            redis: { type: 'integer', nullable: true },
            bullmq: { type: 'integer', nullable: true },
          },
        },
        migration_version: { type: 'string', nullable: true },
        mail_outbox_pending: { type: 'integer' },
        dlq_depth: { type: 'integer' },
        draining: { type: 'boolean' },
        worker_queues: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              queue: { type: 'string' },
              last_job_at: { type: 'string', nullable: true },
            },
          },
        },
      },
    },
    example: {
      status: 'ok',
      database: 'connected',
      redis: 'connected',
      bullmq: 'connected',
      latencyMs: { database: 4, redis: 2, bullmq: 3 },
      migration_version: '20260520000000',
      mail_outbox_pending: 0,
      dlq_depth: 0,
      draining: false,
      worker_queues: [],
    },
  },

  // ── MCP (Model Context Protocol) ──
  'GET /api/v1/mcp': {
    statusCode: 200,
    schema: {
      type: 'object',
      description: 'MCP streamable HTTP response (SSE or JSON per MCP transport)',
      additionalProperties: true,
    },
    example: null,
  },
  'POST /api/v1/mcp': {
    statusCode: 200,
    schema: {
      type: 'object',
      description: 'MCP JSON-RPC 2.0 response (tools/list, resources/list, tools/call, etc.)',
      additionalProperties: true,
    },
    example: {
      jsonrpc: '2.0',
      id: 1,
      result: {
        tools: [{ name: 'call_api', description: 'Call any REST API endpoint on this server' }],
      },
    },
  },

  // ── Auth ──
  'POST /api/v1/auth/logout': { statusCode: 200, schema: null, example: null },
  'POST /api/v1/auth/email/send-code': {
    statusCode: 200,
    schema: wrapSuccess(schemas.verificationCodeSentSchema, schemas.verificationCodeSentExample),
    example: null,
  },
  'POST /api/v1/auth/email/login': {
    statusCode: 200,
    schema: wrapSuccess(schemas.accessTokenSchema, schemas.accessTokenExample),
    example: null,
  },
  'POST /api/v1/auth/email/confirm': {
    statusCode: 200,
    schema: wrapSuccess(schemas.emailConfirmedSchema, schemas.emailConfirmedExample),
    example: null,
  },
  // ── Auth: Email change (change-sign-in routes 13–15) ──
  'POST /api/v1/auth/me/email-change': {
    statusCode: 200,
    schema: wrapSuccess(schemas.emailChangeRequestedSchema, schemas.emailChangeRequestedExample),
    example: null,
  },
  'POST /api/v1/auth/me/email-change/confirm': {
    statusCode: 200,
    schema: wrapSuccess(schemas.emailChangedSchema, schemas.emailChangedExample),
    example: null,
  },
  'DELETE /api/v1/auth/me/email-change': { statusCode: 204, schema: null, example: null },
  'GET /api/v1/auth/oauth/providers': {
    statusCode: 200,
    schema: wrapSuccess(schemas.oauthProvidersSchema, { providers: ['google', 'apple'] }),
    example: null,
  },
  'GET /api/v1/auth/oauth/{provider}': {
    // 200 with the authorize URL in the JSON body — the API does not 302; the
    // client performs the redirect itself (verified by the observed-status gate).
    statusCode: 200,
    schema: wrapSuccess(
      { type: 'object', properties: { redirect_url: { type: 'string', format: 'uri' } } },
      { redirect_url: 'https://accounts.google.com/o/oauth2/v2/auth?...' },
    ),
    example: null,
  },
  'POST /api/v1/auth/oauth/apple/callback': {
    // Apple's form post (route 124): no body — 303 with Location to the app's /callback/apple page,
    // the one named exception to the method→status policy (P85).
    statusCode: 303,
    schema: null,
    example: null,
  },
  'GET /api/v1/auth/oauth/{provider}/callback': {
    statusCode: 200,
    schema: wrapSuccess(schemas.accessTokenSchema, schemas.accessTokenExample),
    example: null,
  },
  'POST /api/v1/auth/me/mfa/enroll': {
    statusCode: 200,
    schema: wrapSuccess(schemas.mfaEnrollSchema, schemas.mfaEnrollExample),
    example: null,
  },
  'POST /api/v1/auth/me/mfa/verify': {
    statusCode: 200,
    schema: wrapSuccess(schemas.mfaVerifiedSchema, { verified: true }),
    example: null,
  },
  'POST /api/v1/auth/mfa/login': {
    statusCode: 200,
    schema: wrapSuccess(schemas.accessTokenSchema, schemas.accessTokenExample),
    example: null,
  },
  'GET /api/v1/auth/me/mfa': {
    statusCode: 200,
    schema: wrapSuccess({ type: 'array', items: schemas.mfaMethodSchema }, [
      schemas.mfaMethodExample,
    ]),
    example: null,
  },
  'DELETE /api/v1/auth/me/mfa/{mfa_method_id}': { statusCode: 204, schema: null, example: null },
  'POST /api/v1/auth/refresh': {
    statusCode: 200,
    schema: wrapSuccess(schemas.accessTokenSchema, schemas.accessTokenExample),
    example: null,
  },

  // ── Auth: Active-organization switch + me context (REQ-5) ──
  'POST /api/v1/auth/switch-to-organization': {
    // Re-mints the access token bound to the newly active organization AND returns the active-organization delta
    // (active_organization + my_permissions + global_role) so the client repaints the dashboard
    // without a follow-up GET /auth/me/context.
    statusCode: 200,
    schema: wrapSuccess(
      {
        type: 'object',
        properties: {
          ...schemas.accessTokenSchema.properties,
          active_organization: activeOrganizationSchema,
          my_permissions: { type: 'array', items: { type: 'string' } },
          global_role: { type: 'string', nullable: true },
        },
      },
      {
        access_token: schemas.accessTokenExample.access_token,
        active_organization: activeOrganizationExample,
        my_permissions: ['organization:read', 'membership:create'],
        global_role: null,
      },
    ),
    example: null,
  },
  'POST /api/v1/auth/switch-to-personal': {
    // Same active-organization delta envelope as switch-to-organization; active_organization is the caller's
    // own personal organization (type PERSONAL, all capabilities false).
    statusCode: 200,
    schema: wrapSuccess(
      {
        type: 'object',
        properties: {
          ...schemas.accessTokenSchema.properties,
          active_organization: activeOrganizationSchema,
          my_permissions: { type: 'array', items: { type: 'string' } },
          global_role: { type: 'string', nullable: true },
        },
      },
      {
        access_token: schemas.accessTokenExample.access_token,
        active_organization: {
          ...activeOrganizationExample,
          plan_access: {
            ...schemas.planAccessExample,
            state: 'active',
            grace_ends_at: null,
            plan: { id: 'pln_a1b2c3d4e5f6g7h8i9j0k', name: 'Free' },
          },
          channel_accounts_count: 0,
        },
        my_permissions: ['organization:read'],
        global_role: null,
      },
    ),
    example: null,
  },
  'GET /api/v1/auth/me/context': {
    statusCode: 200,
    schema: wrapSuccess(
      {
        type: 'object',
        properties: {
          user: schemas.userSchema,
          active_organization: { ...activeOrganizationSchema, nullable: true },
          membership_id: {
            type: 'string',
            nullable: true,
            description:
              "The caller's own membership in the active organization (the `id` of their `GET /tenancy/organization/memberships` row); null with no active organization or no live membership.",
          },
          my_permissions: { type: 'array', items: { type: 'string' } },
          my_role_ids: {
            type: 'array',
            items: { type: 'string' },
            description: 'Every live role the caller holds, the main role first.',
          },
          my_roles: {
            type: 'array',
            description:
              'The same roles in the same order, named — so a member without role:read can name their own role. A system role keeps its name.',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
                tone: { type: 'string', example: 'sky' },
                is_system: { type: 'boolean' },
              },
              required: ['id', 'name', 'tone', 'is_system'],
            },
          },
          global_role: { type: 'string', nullable: true },
          // The organization LIST is not here: it lives at
          // `GET /users/me/organizations`, which pages. Embedded it was a flat
          // array with no cursor, so a caller in more than 25 organizations was
          // silently truncated.
        },
      },
      {
        user: schemas.userExample,
        active_organization: activeOrganizationExample,
        membership_id: 'mem_q8w3n7p2m5k1r4t6a1b2c',
        my_permissions: ['organization:read', 'membership:read'],
        my_role_ids: ['rol_m3n7p2q8w5k1r4t6a1b2c'],
        my_roles: [
          { id: 'rol_m3n7p2q8w5k1r4t6a1b2c', name: 'Admin', tone: 'slate', is_system: true },
        ],
        global_role: null,
      },
    ),
    example: null,
  },

  // ── Auth: Sessions ──
  'GET /api/v1/auth/me/sessions': {
    statusCode: 200,
    schema: wrapSuccess({ type: 'array', items: schemas.sessionSchema }, [schemas.sessionExample]),
    example: null,
  },
  'DELETE /api/v1/auth/me/sessions': { statusCode: 204, schema: null, example: null },
  'DELETE /api/v1/auth/me/sessions/{session_id}': { statusCode: 204, schema: null, example: null },

  // ── Auth: Trusted Devices ──
  'GET /api/v1/auth/me/trusted-devices': {
    statusCode: 200,
    schema: wrapSuccess({ type: 'array', items: schemas.trustedDeviceSchema }, [
      schemas.trustedDeviceExample,
    ]),
    example: null,
  },
  'DELETE /api/v1/auth/me/trusted-devices/{trusted_device_id}': {
    statusCode: 204,
    schema: null,
    example: null,
  },

  // ── Auth: Auth Methods ──
  'GET /api/v1/auth/me/auth-methods': {
    statusCode: 200,
    schema: wrapSuccess({ type: 'array', items: schemas.authMethodSchema }, [
      schemas.authMethodExample,
      {
        ...schemas.authMethodExample,
        id: 2,
        method_type: 'oauth',
        provider: 'google',
        is_primary: false,
      },
    ]),
    example: null,
  },
  'POST /api/v1/auth/me/auth-methods': {
    statusCode: 200,
    schema: wrapSuccess(schemas.authMethodSchema, {
      ...schemas.authMethodExample,
      id: 3,
      method_type: 'oauth',
      provider: 'github',
      is_primary: false,
    }),
    example: null,
  },
  'DELETE /api/v1/auth/me/auth-methods/{auth_method_id}': {
    statusCode: 204,
    schema: null,
    example: null,
  },

  // ── WebAuthn (passkeys) ──
  'POST /api/v1/auth/me/webauthn/register/options': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.webauthnCeremonyOptionsSchema,
      schemas.webauthnRegistrationOptionsExample,
    ),
    example: null,
  },
  'POST /api/v1/auth/me/webauthn/register/verify': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.webauthnRegisterVerifySchema,
      schemas.webauthnRegisterVerifyExample,
    ),
    example: null,
  },
  'GET /api/v1/auth/me/webauthn/credentials': {
    statusCode: 200,
    schema: wrapSuccess({ type: 'array', items: schemas.webauthnCredentialSchema }, [
      schemas.webauthnCredentialExample,
    ]),
    example: null,
  },
  'PATCH /api/v1/auth/me/webauthn/credentials/{credential_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.webauthnCredentialSchema, schemas.webauthnCredentialExample),
    example: null,
  },
  'DELETE /api/v1/auth/me/webauthn/credentials/{credential_id}': {
    statusCode: 204,
    schema: null,
    example: null,
  },
  'POST /api/v1/auth/me/webauthn/step-up/options': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.webauthnCeremonyOptionsSchema,
      schemas.webauthnStepUpOptionsExample,
    ),
    example: null,
  },
  'POST /api/v1/auth/me/webauthn/step-up/verify': {
    statusCode: 200,
    schema: wrapSuccess(schemas.webauthnStepUpSchema, schemas.webauthnStepUpExample),
    example: null,
  },
  'POST /api/v1/auth/webauthn/authenticate/options': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.webauthnCeremonyOptionsSchema,
      schemas.webauthnAuthenticationOptionsExample,
    ),
    example: null,
  },
  'POST /api/v1/auth/webauthn/authenticate/verify': {
    statusCode: 200,
    schema: wrapSuccess(schemas.accessTokenSchema, schemas.accessTokenExample),
    example: null,
  },

  // ── Step-up + MFA enrollment confirm + recovery codes ──
  'POST /api/v1/auth/step-up': {
    statusCode: 200,
    schema: wrapSuccess(schemas.stepUpSchema, schemas.stepUpExample),
    example: null,
  },
  'POST /api/v1/auth/me/mfa/enroll/confirm': {
    statusCode: 200,
    schema: wrapSuccess(schemas.mfaEnrollConfirmSchema, schemas.mfaEnrollConfirmExample),
    example: null,
  },
  'POST /api/v1/auth/me/mfa/recovery-codes': {
    statusCode: 200,
    schema: wrapSuccess(schemas.mfaRecoveryCodesSchema, schemas.mfaRecoveryCodesExample),
    example: null,
  },

  // ── User: Me ──
  'GET /api/v1/users/me': {
    statusCode: 200,
    schema: wrapSuccess(schemas.userSchema, schemas.userExample),
    example: null,
  },
  // Tenancy data, user scope — the route lives under /users/me because the caller scopes it. It
  // never counts: no `meta.pagination.estimated_total` (SHELL-M2). The chooser (route 132, UN5).
  'GET /api/v1/users/me/organizations': {
    statusCode: 200,
    schema: wrapUncountedPaginated(schemas.organizationChooserSchema, [
      schemas.organizationChooserExample,
    ]),
    example: null,
  },
  // The caller's pending invitations (launch D84) — tenancy data in the caller's scope, uncounted.
  'GET /api/v1/users/me/membership-invitations': {
    statusCode: 200,
    schema: wrapUncountedPaginated(schemas.myInvitationSchema, [schemas.myInvitationExample]),
    example: null,
  },
  'PATCH /api/v1/users/me': {
    statusCode: 200,
    schema: wrapSuccess(schemas.userSchema, schemas.userExample),
    example: null,
  },
  'PUT /api/v1/users/me/presence': {
    statusCode: 200,
    schema: wrapSuccess(schemas.userSchema, schemas.userExample),
    example: null,
  },
  'DELETE /api/v1/users/me': { statusCode: 204, schema: null, example: null },
  'GET /api/v1/users/me/settings': {
    statusCode: 200,
    schema: wrapSuccess(schemas.userSettingsSchema, schemas.userSettingsExample),
    example: null,
  },
  'PATCH /api/v1/users/me/settings': {
    statusCode: 200,
    schema: wrapSuccess(schemas.userSettingsSchema, schemas.userSettingsExample),
    example: null,
  },
  'POST /api/v1/users/me/email-confirmation': {
    statusCode: 200,
    schema: wrapSuccess(schemas.emailConfirmationSentSchema, schemas.emailConfirmationSentExample),
    example: null,
  },
  'GET /api/v1/users/me/notification-preferences': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.notificationPreferencesSchema,
      schemas.notificationPreferencesExample,
    ),
    example: null,
  },
  'PUT /api/v1/users/me/notification-preferences': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.notificationPreferencesSchema,
      schemas.notificationPreferencesExample,
    ),
    example: null,
  },
  'PUT /api/v1/users/me/avatar': {
    statusCode: 200,
    schema: wrapSuccess(schemas.userSchema, {
      ...schemas.userExample,
      avatar_url: 'https://cdn.example.com/avatars/usr_k7x9m2pqr4w8n1v3a1b2c.png',
    }),
    example: null,
  },
  'DELETE /api/v1/users/me/avatar': {
    statusCode: 204,
    schema: null,
    example: null,
  },
  'POST /api/v1/users/me/bug-reports': {
    statusCode: 200,
    schema: wrapSuccess(
      {
        type: 'object',
        properties: {
          id: { type: 'string' },
          description: { type: 'string' },
          input_method: {
            type: 'string',
            enum: ['typed', 'voice', 'mixed'],
            description: 'Possible values: typed | voice | mixed',
          },
          page_path: { type: 'string', nullable: true },
          app_version: { type: 'string', nullable: true },
          user_id: { type: 'string', description: 'The reporter, stamped from the session.' },
          reporter_name: { type: 'string', nullable: true },
          organization_id: { type: 'string', nullable: true },
          created_at: { type: 'string', format: 'date-time' },
        },
        required: ['id', 'description', 'input_method', 'user_id', 'created_at'],
      },
      {
        id: 'bug_k7x9m2pqr4w8n1v3a1b2c',
        description: 'The invoice total does not update after I remove a line.',
        input_method: 'voice',
        page_path: '/organization/acme/billing',
        app_version: '1.13.0',
        user_id: 'usr_k7x9m2pqr4w8n1v3a1b2c',
        reporter_name: 'Asha Rao',
        organization_id: 'org_k7x9m2pqr4w8n1v3a1b2c',
        created_at: '2026-10-13T12:00:00.000Z',
      },
    ),
    example: null,
  },
  'POST /api/v1/users/me/data-export': {
    statusCode: 200,
    schema: wrapSuccess(
      {
        type: 'object',
        properties: {
          id: { type: 'string' },
          status: {
            type: 'string',
            enum: ['pending', 'processing', 'completed', 'failed'],
            description: 'Possible values: pending | processing | completed | failed',
          },
          download_url: { type: 'string', nullable: true },
          expires_at: { type: 'string', format: 'date-time', nullable: true },
          completed_at: { type: 'string', format: 'date-time', nullable: true },
          failed_at: { type: 'string', format: 'date-time', nullable: true },
          error_code: { type: 'string', nullable: true },
          created_at: { type: 'string', format: 'date-time' },
        },
        required: ['id', 'status', 'created_at'],
      },
      {
        id: 'exp_k7x9m2pqr4w8n1v3a1b2c',
        status: 'pending',
        download_url: null,
        expires_at: '2026-05-27T12:00:00.000Z',
        completed_at: null,
        failed_at: null,
        error_code: null,
        created_at: '2026-05-20T12:00:00.000Z',
      },
    ),
    example: null,
  },
  'GET /api/v1/users/me/data-export/{data_export_id}': {
    statusCode: 200,
    schema: wrapSuccess(
      {
        type: 'object',
        properties: {
          id: { type: 'string' },
          status: {
            type: 'string',
            enum: ['pending', 'processing', 'completed', 'failed'],
            description: 'Possible values: pending | processing | completed | failed',
          },
          download_url: { type: 'string', nullable: true },
          expires_at: { type: 'string', format: 'date-time', nullable: true },
          completed_at: { type: 'string', format: 'date-time', nullable: true },
          failed_at: { type: 'string', format: 'date-time', nullable: true },
          error_code: { type: 'string', nullable: true },
          created_at: { type: 'string', format: 'date-time' },
        },
        required: ['id', 'status', 'created_at'],
      },
      {
        id: 'exp_k7x9m2pqr4w8n1v3a1b2c',
        status: 'completed',
        download_url:
          'https://bucket.s3.amazonaws.com/user-data-export/usr/exp.json.gz?X-Amz-Signature=example',
        expires_at: '2026-05-27T12:00:00.000Z',
        completed_at: '2026-05-20T12:05:00.000Z',
        failed_at: null,
        error_code: null,
        created_at: '2026-05-20T12:00:00.000Z',
      },
    ),
    example: null,
  },

  // ── Admin: Users ──
};
