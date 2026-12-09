/** Auth and user resource schemas. */
import { LIVE_AUTH_METHOD_TYPES } from '@/domains/auth/sub-domains/auth-method/auth-method.constants.js';
import { loadConfig } from '@tooling/setup/common/config.js';

/** TOTP issuer used in example provisioning URIs — matches the runtime issuer. */
const BRAND_EXAMPLE = loadConfig().project.brandName ?? loadConfig().project.displayName;
const TOTP_ISSUER_EXAMPLE = BRAND_EXAMPLE;

// ── User ──
export const userSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    email: { type: 'string', format: 'email' },
    is_email_verified: { type: 'boolean' },
    is_mfa_enabled: { type: 'boolean' },
    first_name: { type: 'string', nullable: true },
    last_name: { type: 'string', nullable: true },
    instagram_handle: {
      type: 'string',
      nullable: true,
      description: "Onboarding's Instagram handle — no `@`, lower case; a profile note only.",
      example: 'john.doe',
    },
    goal: {
      type: 'string',
      nullable: true,
      enum: ['capture_leads', 'drive_sales', 'grow_community', null],
      description: 'Possible values: capture_leads | drive_sales | grow_community | null',
      example: 'capture_leads',
    },
    avatar_url: { type: 'string', nullable: true },
    presence: { type: 'string', enum: ['online', 'busy', 'away'] },
    status: {
      type: 'string',
      enum: ['ACTIVE', 'LOCKED', 'SUSPENDED'],
      description: 'Possible values: ACTIVE | LOCKED | SUSPENDED',
      example: 'ACTIVE',
    },
    created_at: { type: 'string', format: 'date-time' },
    updated_at: { type: 'string', format: 'date-time' },
  },
};

export const userExample = {
  id: 'usr_k7x9m2pqr4w8n1v3a1b2c',
  email: 'john.doe@example.com',
  is_email_verified: true,
  is_mfa_enabled: false,
  first_name: 'John',
  last_name: 'Doe',
  instagram_handle: 'john.doe',
  goal: 'capture_leads',
  avatar_url: 'https://cdn.example.com/avatars/john-doe.jpg',
  presence: 'online',
  status: 'ACTIVE',
  created_at: '2026-01-15T10:30:00.000Z',
  updated_at: '2026-02-10T14:20:00.000Z',
};

// ── User Settings ──
// What `serializeUserSettings` returns — no id or timestamps of the row; the analytics consent
// decision, its policy version and when (launch D85), all three null until first answered.
export const userSettingsSchema = {
  type: 'object',
  required: [
    'is_dark_mode_enabled',
    'is_reduce_motion_enabled',
    'is_notifications_enabled',
    'language',
    'preferred_locales',
    'analytics_consent',
    'analytics_consent_version',
    'analytics_consent_at',
  ],
  properties: {
    is_dark_mode_enabled: { type: 'boolean' },
    is_reduce_motion_enabled: { type: 'boolean' },
    is_notifications_enabled: { type: 'boolean' },
    language: { type: 'string' },
    preferred_locales: { type: 'array', items: { type: 'string' } },
    analytics_consent: { type: ['string', 'null'], enum: ['granted', 'denied', null] },
    analytics_consent_version: { type: ['integer', 'null'], minimum: 1 },
    analytics_consent_at: { type: ['string', 'null'], format: 'date-time' },
  },
};

export const userSettingsExample = {
  is_dark_mode_enabled: false,
  is_reduce_motion_enabled: false,
  is_notifications_enabled: true,
  language: 'en',
  preferred_locales: ['en', 'es'],
  analytics_consent: 'granted',
  analytics_consent_version: 1,
  analytics_consent_at: '2026-10-10T08:00:00.000Z',
};

// ── Notification Preferences (routes 135–136, feat-instagram-dm-sending UN10) ──
const notificationPreferenceChannelSchema = {
  type: 'object',
  properties: {
    channel: {
      type: 'string',
      enum: ['EMAIL', 'IN_APP', 'WEB_PUSH'],
      description: 'Possible values: EMAIL | IN_APP | WEB_PUSH',
      example: 'EMAIL',
    },
    is_enabled: { type: 'boolean', description: 'The effective value' },
    is_default: { type: 'boolean', description: 'True while the person never chose one' },
    is_locked: { type: 'boolean', description: 'Always on (billing email); cannot be set off' },
  },
};

export const notificationPreferencesSchema = {
  type: 'object',
  properties: {
    kinds: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kind: {
            type: 'string',
            enum: [
              'automation_problem',
              'direct_message_limit',
              'contact_details_left',
              'team_change',
              'billing',
              'weekly_summary',
              'broadcast_or_past_comments_done',
              'instagram_conversation_new_message',
              'instagram_conversation_window_closing',
            ],
          },
          types: { type: 'array', items: { type: 'string' } },
          channels: { type: 'array', items: notificationPreferenceChannelSchema },
        },
      },
    },
  },
};

export const notificationPreferencesExample = {
  kinds: [
    {
      kind: 'contact_details_left',
      types: ['contact.details_left'],
      channels: [
        { channel: 'EMAIL', is_enabled: false, is_default: true, is_locked: false },
        { channel: 'IN_APP', is_enabled: true, is_default: true, is_locked: false },
        { channel: 'WEB_PUSH', is_enabled: false, is_default: true, is_locked: false },
      ],
    },
    {
      kind: 'billing',
      types: [
        'billing.payment_failed',
        'billing.payment_succeeded',
        'subscription.updated',
        'billing.trial_ending',
        'billing.plan_choice_required',
      ],
      channels: [
        { channel: 'EMAIL', is_enabled: true, is_default: true, is_locked: true },
        { channel: 'IN_APP', is_enabled: false, is_default: false, is_locked: false },
        { channel: 'WEB_PUSH', is_enabled: false, is_default: true, is_locked: false },
      ],
    },
  ],
};

// ── Access Token ──
export const accessTokenSchema = {
  type: 'object',
  properties: {
    access_token: {
      type: 'string',
      description: 'JWT to send as `Authorization: Bearer <ACCESS_TOKEN>`',
    },
    session_id: {
      type: 'string',
      pattern: '^ses_[a-z0-9]{21}$',
      description:
        'ID of the session this token belongs to (revocable via DELETE /auth/me/sessions/{session_id})',
    },
  },
};

export const accessTokenExample = {
  access_token:
    'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c3Jfazd4OW0ycHFyNHc4bjF2M2EiLCJpYXQiOjE3Mzk1MjAwMDAsImV4cCI6MTczOTUyMzYwMH0.abc123',
  session_id: 'ses_m7n2p5q8w1r4x9k3a1b2c',
};

// ── Email Verification Code Sent ──
export const verificationCodeSentSchema = {
  type: 'object',
  properties: {
    message: { type: 'string' },
    resend_after_seconds: { type: 'integer' },
    expires_in_seconds: { type: 'integer' },
  },
};

export const verificationCodeSentExample = {
  message: 'If an account exists with this email, you will receive a sign-in code shortly.',
  resend_after_seconds: 60,
  expires_in_seconds: 900,
};

// ── Confirm your email (feat-instagram-dm-sending § 11.B) ──
export const emailConfirmationSentSchema = {
  type: 'object',
  properties: {
    resend_after_seconds: { type: 'integer' },
    expires_at: { type: 'string', format: 'date-time' },
  },
};

export const emailConfirmationSentExample = {
  resend_after_seconds: 60,
  expires_at: '2026-11-25T10:00:00.000Z',
};

export const emailConfirmedSchema = {
  type: 'object',
  properties: {
    is_email_verified: { type: 'boolean', enum: [true] },
  },
};

export const emailConfirmedExample = {
  is_email_verified: true,
};

// ── Email change (change-sign-in § 5.6) ──
export const emailChangeRequestedSchema = {
  type: 'object',
  properties: {
    email_change_requested: { type: 'boolean', enum: [true] },
    new_email: {
      type: 'string',
      format: 'email',
      description: 'The new address as normalized (trimmed, lower-cased).',
    },
    expires_at: {
      type: 'string',
      format: 'date-time',
      description: 'When the code sent to the new address stops working (15 minutes).',
    },
    resend_after_seconds: {
      type: 'integer',
      description: 'Seconds before a new request is accepted (60).',
    },
  },
};

export const emailChangeRequestedExample = {
  email_change_requested: true,
  new_email: 'new.address@example.com',
  expires_at: '2026-12-08T10:15:00.000Z',
  resend_after_seconds: 60,
};

export const emailChangedSchema = {
  type: 'object',
  properties: {
    email: { type: 'string', format: 'email', description: 'The new sign-in address.' },
    is_email_verified: { type: 'boolean', enum: [true] },
  },
};

export const emailChangedExample = {
  email: 'new.address@example.com',
  is_email_verified: true,
};

// ── Message ──
export const messageSchema = {
  type: 'object',
  properties: {
    message: { type: 'string' },
  },
};

// ── MFA Enroll ──
export const mfaEnrollSchema = {
  type: 'object',
  properties: {
    secret: { type: 'string' },
    provisioning_uri: { type: 'string' },
  },
};

export const mfaEnrollExample = {
  secret: 'JBSWY3DPEHPK3PXP',
  provisioning_uri: `otpauth://totp/${TOTP_ISSUER_EXAMPLE}:john.doe%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=${TOTP_ISSUER_EXAMPLE}`,
};

// ── MFA Verified ──
export const mfaVerifiedSchema = {
  type: 'object',
  properties: {
    verified: { type: 'boolean' },
  },
};

// ── OAuth Providers ──
export const oauthProvidersSchema = {
  type: 'object',
  properties: {
    providers: { type: 'array', items: { type: 'string' } },
  },
};

// ── Auth Method ──
export const authMethodSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', pattern: '^am_[a-z0-9]{21}$' },
    method_type: {
      type: 'string',
      enum: [...LIVE_AUTH_METHOD_TYPES],
      description: `Possible values: ${LIVE_AUTH_METHOD_TYPES.join(' | ')}`,
      example: 'EMAIL_CODE',
    },
    provider: { type: 'string', nullable: true },
    is_primary: { type: 'boolean' },
    created_at: { type: 'string', format: 'date-time' },
  },
};

export const authMethodExample = {
  id: 'am_k7x9m2pqr4w8n1v3a5b6c',
  method_type: 'EMAIL_CODE',
  provider: null,
  is_primary: true,
  verified_at: '2026-01-15T10:30:00.000Z',
  last_used_at: '2026-02-14T08:30:00.000Z',
  created_at: '2026-01-15T10:30:00.000Z',
};

// ── Session ──
export const sessionSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', pattern: '^ses_[a-z0-9]{21}$' },
    ip_address: { type: 'string' },
    user_agent: { type: 'string', nullable: true },
    device: {
      type: 'string',
      nullable: true,
      description:
        'Device/OS family parsed from user_agent (e.g. "Mac", "iPhone"); null if unknown.',
    },
    browser: {
      type: 'string',
      nullable: true,
      description:
        'Browser family parsed from user_agent (e.g. "Chrome", "Safari"); null if unknown.',
    },
    place: {
      type: 'object',
      nullable: true,
      description:
        "Where the session's IP is, from the server's local IP-to-place file (DB-IP IP to City Lite); null when nothing is known. Set at sign-in and when a refresh comes from a new IP.",
      properties: {
        city: {
          type: 'string',
          nullable: true,
          description: 'English city name; null if unknown.',
        },
        country_code: {
          type: 'string',
          nullable: true,
          pattern: '^[A-Z]{2}$',
          description: 'ISO 3166-1 alpha-2 country code; null if unknown.',
        },
      },
    },
    is_current: {
      type: 'boolean',
      description: 'True for the session the request is authenticated with.',
    },
    last_active_at: { type: 'string', format: 'date-time' },
    expires_at: { type: 'string', format: 'date-time' },
    created_at: { type: 'string', format: 'date-time' },
  },
};

export const sessionExample = {
  id: 'ses_m7n2p5q8w1r4x9k3a1b2c',
  ip_address: '203.0.113.42',
  user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
  device: 'Mac',
  browser: 'Chrome',
  place: { city: 'Mumbai', country_code: 'IN' },
  is_current: true,
  last_active_at: '2026-02-14T08:30:00.000Z',
  expires_at: '2026-02-21T08:30:00.000Z',
  created_at: '2026-02-10T10:00:00.000Z',
};

// ── Trusted Device ──
/**
 * One live trusted device (`GET /auth/me/trusted-devices`, change-sign-in § 3.6): the session
 * object's shape without `ip_address`, `place` and `last_active_at` — none is stored. Never the
 * cookie's hash.
 */
export const trustedDeviceSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', pattern: '^tdv_[a-z0-9]{21}$' },
    browser: {
      type: 'string',
      nullable: true,
      description:
        'Browser family parsed from user_agent (e.g. "Chrome", "Safari"); null if unknown.',
    },
    device: {
      type: 'string',
      nullable: true,
      description:
        'Device/OS family parsed from user_agent (e.g. "Mac", "iPhone"); null if unknown.',
    },
    user_agent: { type: 'string', nullable: true },
    is_current: {
      type: 'boolean',
      description:
        "True for this browser's device — the request's trusted_device cookie; false for every row without one.",
    },
    created_at: {
      type: 'string',
      format: 'date-time',
      description: 'When the device was trusted.',
    },
    last_used_at: {
      type: 'string',
      format: 'date-time',
      nullable: true,
      description: 'The last sign-in that skipped the 2FA code on this device; null if none yet.',
    },
    expires_at: {
      type: 'string',
      format: 'date-time',
      description: 'When the trust ends — 30 days after created_at; using it never extends it.',
    },
  },
};

export const trustedDeviceExample = {
  id: 'tdv_q4w8e2r6t1y5u9i3o7p0a',
  browser: 'Chrome',
  device: 'Mac',
  user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
  is_current: true,
  created_at: '2026-02-10T10:00:00.000Z',
  last_used_at: '2026-02-14T08:30:00.000Z',
  expires_at: '2026-03-12T10:00:00.000Z',
};

// ── MFA Method ──
export const mfaMethodSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    method_type: {
      type: 'string',
      enum: ['MFA_TOTP', 'MFA_SMS', 'MFA_EMAIL'],
      description: 'Possible values: MFA_TOTP | MFA_SMS | MFA_EMAIL',
      example: 'MFA_TOTP',
    },
    is_verified: { type: 'boolean' },
    created_at: { type: 'string', format: 'date-time' },
  },
};

export const mfaMethodExample = {
  id: 'mfa_t6m3n7p2q8w5k1r4a1b2c',
  method_type: 'MFA_TOTP',
  is_verified: true,
  created_at: '2026-01-20T09:00:00.000Z',
};

// ── MFA enrollment confirmation (recovery codes returned once) ──
export const mfaEnrollConfirmSchema = {
  type: 'object',
  properties: {
    recovery_codes: { type: 'array', items: { type: 'string' } },
    mfa_method_id: { type: 'string', pattern: '^am_[a-z0-9]{21}$' },
  },
};

export const mfaEnrollConfirmExample = {
  recovery_codes: ['ABCD-EFGH-IJKL', 'MNOP-QRST-UVWX'],
  mfa_method_id: 'am_t6m3n7p2q8w5k1r4a1b2c',
};

// ── MFA recovery codes replaced (change-sign-in route 12 — returned once) ──
export const mfaRecoveryCodesSchema = {
  type: 'object',
  properties: {
    recovery_codes: {
      type: 'array',
      minItems: 10,
      maxItems: 10,
      items: { type: 'string', pattern: '^[A-Z2-9]{12}$' },
      description:
        'The 10 new recovery codes, 12 characters each, shown this once. Every earlier unused code no longer works.',
    },
  },
};

export const mfaRecoveryCodesExample = {
  recovery_codes: [
    'K7MPQ2XR9TWA',
    'B3NV8HJC4ZEY',
    'Q9RT2WXK6MDP',
    'H4ZC7VNB3YAG',
    'T8PM5QRW2XKE',
    'D6YH9GBN4CZA',
    'W2XK7TRM5PQV',
    'N5CB3ZVH8YGD',
    'R9QW4KXT2MPE',
    'G3AY6DHZ7NBC',
  ],
};

// ── Step-up authentication ──
export const stepUpSchema = {
  type: 'object',
  properties: { stepped_up: { type: 'boolean' } },
};

export const stepUpExample = { stepped_up: true };

// ── WebAuthn (passkeys) ──
/**
 * WebAuthn ceremony options + opaque challenge token. `options` is the W3C
 * `PublicKeyCredentialCreationOptionsJSON` (registration) or `RequestOptionsJSON`
 * (authentication), passed verbatim to `navigator.credentials`; it is intentionally
 * an opaque object (`additionalProperties: true`) rather than re-typed field-by-field.
 */
export const webauthnCeremonyOptionsSchema = {
  type: 'object',
  properties: {
    options: {
      type: 'object',
      additionalProperties: true,
      description: 'W3C WebAuthn options JSON, passed verbatim to navigator.credentials.',
    },
    challenge_token: {
      type: 'string',
      description: 'Opaque challenge token echoed back on the matching verify call.',
    },
  },
};

export const webauthnRegistrationOptionsExample = {
  options: {
    challenge: 'Ik4oIon-oq81WEaTanMl-okW-pDuD02n34lm70GVO_E',
    rp: { name: BRAND_EXAMPLE, id: 'localhost' },
    user: { id: 'dXNyX2V4YW1wbGU', name: 'user@example.com', displayName: 'user@example.com' },
    pubKeyCredParams: [
      { alg: -8, type: 'public-key' },
      { alg: -7, type: 'public-key' },
    ],
    timeout: 60000,
    attestation: 'none',
    authenticatorSelection: {
      residentKey: 'required',
      userVerification: 'required',
      requireResidentKey: true,
    },
  },
  challenge_token: 'opaque-registration-challenge-token',
};

export const webauthnAuthenticationOptionsExample = {
  options: {
    rpId: 'localhost',
    challenge: 'R1i538VsjTay-HR5E7BnBTncygO1KRomuA_mVat31KI',
    timeout: 60000,
    userVerification: 'required',
  },
  challenge_token: 'opaque-authentication-challenge-token',
};

/**
 * Passkey re-sign-in options (`POST /auth/me/webauthn/step-up/options`): unlike sign-in, the
 * request options list the person's own live passkeys in `allowCredentials` and always require
 * user verification.
 */
export const webauthnStepUpOptionsExample = {
  options: {
    rpId: 'localhost',
    challenge: 'q2V7mZcQh0bX9rT4nL8sW1yK5pD3fG6jA0uE2iO4vB8',
    allowCredentials: [
      {
        id: 'mT5cX2vR8nQ1wK7pL4yH9sD3fG6jB0zA',
        type: 'public-key',
        transports: ['internal', 'hybrid'],
      },
    ],
    timeout: 60000,
    userVerification: 'required',
  },
  challenge_token: 'opaque-step-up-challenge-token',
};

/** A passkey's name: the person's own text, 1–100 characters after trimming. */
const webauthnCredentialNameSchema = {
  type: 'string',
  minLength: 1,
  maxLength: 100,
  description:
    'The passkey\'s name, 1–100 characters after trimming. When none is sent on register, the browser and device the passkey was added on ("Chrome on Mac"), or "Passkey" when the browser is unknown, in the request\'s language.',
  example: 'Chrome on Mac',
};

export const webauthnRegisterVerifySchema = {
  type: 'object',
  properties: {
    verified: { type: 'boolean' },
    // The stored passkey's public id — the same value DELETE .../credentials/{credential_id} takes.
    credential_id: { type: 'string', pattern: '^wac_[a-z0-9]{21}$' },
    name: webauthnCredentialNameSchema,
  },
};

export const webauthnRegisterVerifyExample = {
  verified: true,
  credential_id: 'wac_k3m9p2x7q4r8t1v6w5y0z',
  name: 'Chrome on Mac',
};

/**
 * Passkey re-sign-in result (`POST /auth/me/webauthn/step-up/verify`) — the shape of
 * `POST /auth/step-up`. `provisional_passkey` is a passkey added in the last 72 hours under an
 * email-code window, used on the session that added it: it opens the actions a recent re-sign-in
 * allows, not the strong ones.
 */
export const webauthnStepUpSchema = {
  type: 'object',
  properties: {
    stepped_up: { type: 'boolean' },
    factor: {
      type: 'string',
      enum: ['passkey', 'provisional_passkey'],
      description: 'Possible values: passkey | provisional_passkey',
      example: 'passkey',
    },
  },
};

export const webauthnStepUpExample = { stepped_up: true, factor: 'passkey' };

export const webauthnCredentialSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', pattern: '^wac_[a-z0-9]{21}$' },
    name: webauthnCredentialNameSchema,
    device_type: { type: 'string', nullable: true },
    backed_up: { type: 'boolean' },
    transports: { type: 'array', items: { type: 'string' } },
    created_at: { type: 'string', format: 'date-time' },
    last_used_at: { type: 'string', format: 'date-time', nullable: true },
  },
};

export const webauthnCredentialExample = {
  id: 'wac_t6m3n7p2q8w5k1r4a1b2c',
  name: 'Chrome on Mac',
  device_type: 'singleDevice',
  backed_up: false,
  transports: ['internal'],
  created_at: '2026-01-20T09:00:00.000Z',
  last_used_at: '2026-02-14T08:30:00.000Z',
};
