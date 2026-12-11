import { z } from 'zod';
import { trimmedStringMinMax } from '@/shared/utils/validation/validation.util.js';

/**
 * Zod schema for the `POST /api/v1/auth/webauthn/authenticate/options` request body —
 * requires an `email` to scope the credential discovery. The service equalises unknown
 * accounts (and known accounts without credentials) via a deterministic decoy challenge so
 * the response does not reveal whether the email maps to a real account; making `email`
 * required at the DTO layer keeps the contract honest (the service throws an enumeration
 * oracle when `email` is absent — a present-vs-absent oracle that bypasses the decoy path).
 */
export const webauthnAuthenticateOptionsDto = z
  .object({
    email: trimmedStringMinMax({ min: 3, max: 320 }).pipe(z.email()),
  })
  .strict();

/**
 * Base64URL-encoded binary field (id, rawId, clientDataJSON, etc.).
 * Bounded to 65536 bytes (64 KB) to prevent oversized attestation objects.
 */
const base64URLString = z.string().min(1).max(65536);

/**
 * Known transport types from the WebAuthn Level 3 spec plus `cable`/`hybrid`.
 * Mirrors the transport strings accepted by `@simplewebauthn/server`.
 */
const authenticatorTransport = z.enum([
  'ble',
  'cable',
  'hybrid',
  'internal',
  'nfc',
  'smart-card',
  'usb',
]);

/**
 * Subset of `AuthenticationExtensionsClientOutputs` covering the three extensions
 * recognised by `@simplewebauthn/server`. Unknown extension fields are stripped
 * (Zod's default behaviour without `.strict()`).
 */
const clientExtensionResultsSchema = z.object({
  appid: z.boolean().optional(),
  credProps: z.object({ rk: z.boolean().optional() }).optional(),
  hmacCreateSecret: z.boolean().optional(),
});

/**
 * Typed shape for `AuthenticatorAttestationResponseJSON` — the registration ceremony
 * payload produced by `navigator.credentials.create()` serialised to Base64URL strings.
 */
const attestationResponseSchema = z.object({
  clientDataJSON: base64URLString,
  attestationObject: base64URLString,
  authenticatorData: base64URLString.optional(),
  transports: z.array(authenticatorTransport).max(10).optional(),
  publicKeyAlgorithm: z.number().int().optional(),
  publicKey: base64URLString.optional(),
});

/**
 * Typed shape for `AuthenticatorAssertionResponseJSON` — the authentication ceremony
 * payload produced by `navigator.credentials.get()` serialised to Base64URL strings.
 */
const assertionResponseSchema = z.object({
  clientDataJSON: base64URLString,
  authenticatorData: base64URLString,
  signature: base64URLString,
  userHandle: base64URLString.optional(),
});

/**
 * A passkey's owner-facing name: 1–100 characters after trimming, stored trimmed
 * (`chk_webauthn_credentials_name`, change-sign-in PK1).
 */
const passkeyName = trimmedStringMinMax({ min: 1, max: 100 });

/**
 * Zod schema for the `POST /api/v1/auth/me/webauthn/register/verify` request body.
 * The `response` field mirrors `RegistrationResponseJSON` from `@simplewebauthn/server`
 * with explicit bounds on all binary fields, eliminating the need for an unsafe cast
 * in the service layer. The optional `name` (1–100 characters after trimming) names the new
 * passkey; without it the server names it from the browser text (change-sign-in PK2, PK11).
 */
export const webauthnRegisterVerifyDto = z
  .object({
    challenge_token: trimmedStringMinMax({ min: 64, max: 128 }),
    name: passkeyName.optional(),
    response: z.object({
      id: base64URLString,
      rawId: base64URLString,
      response: attestationResponseSchema,
      authenticatorAttachment: z.enum(['cross-platform', 'platform']).optional(),
      clientExtensionResults: clientExtensionResultsSchema.optional(),
      type: z.literal('public-key'),
    }),
  })
  .strict();

/**
 * Zod schema for the `POST /api/v1/auth/webauthn/authenticate/verify` request body — reused as is
 * by the passkey re-sign-in `POST /api/v1/auth/me/webauthn/step-up/verify` (change-sign-in PK8).
 * The `response` field mirrors `AuthenticationResponseJSON` from `@simplewebauthn/server`
 * with explicit bounds on all binary fields, eliminating the need for an unsafe cast
 * in the service layer.
 */
export const webauthnAuthenticateVerifyDto = z
  .object({
    challenge_token: trimmedStringMinMax({ min: 64, max: 128 }),
    response: z.object({
      id: base64URLString,
      rawId: base64URLString,
      response: assertionResponseSchema,
      authenticatorAttachment: z.enum(['cross-platform', 'platform']).optional(),
      clientExtensionResults: clientExtensionResultsSchema.optional(),
      type: z.literal('public-key'),
    }),
  })
  .strict();

/**
 * Zod schema for the `PATCH /api/v1/auth/me/webauthn/credentials/{credential_id}` request body —
 * the new `name` (1–100 characters after trimming, change-sign-in PK4).
 */
export const webauthnCredentialRenameDto = z
  .object({
    name: passkeyName,
  })
  .strict();
/** Inferred input type of {@link webauthnCredentialRenameDto}. */
export type WebauthnCredentialRenameInput = z.infer<typeof webauthnCredentialRenameDto>;

/**
 * Zod schema for the `POST /api/v1/auth/me/webauthn/step-up/options` request body — empty and
 * strict, like the registration options (change-sign-in PK7).
 */
export const webauthnStepUpOptionsDto = z.object({}).strict();

/**
 * Zod schema for the `:credential_id` path param on the passkey-management routes
 * (`PATCH` and `DELETE /api/v1/auth/me/webauthn/credentials/{credential_id}`). The value is the opaque
 * `wac_`-prefixed public id returned by `GET /auth/me/webauthn/credentials`, never the raw
 * WebAuthn credential blob or the sequential DB id.
 */
export const webauthnCredentialIdParamsDto = z
  .object({
    credential_id: z
      .string()
      .trim()
      .regex(/^wac_[a-z0-9]{21}$/),
  })
  .strict();
/** Inferred input type of {@link webauthnCredentialIdParamsDto}. */
export type WebauthnCredentialIdParamsInput = z.infer<typeof webauthnCredentialIdParamsDto>;
