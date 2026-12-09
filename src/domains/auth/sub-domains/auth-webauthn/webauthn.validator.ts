import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import { validatePublicIdParam } from '@/shared/utils/identity/public-id-param.util.js';
import {
  webauthnAuthenticateOptionsDto,
  webauthnAuthenticateVerifyDto,
  webauthnCredentialRenameDto,
  webauthnRegisterVerifyDto,
} from './webauthn.dto.js';

/** Validates the `POST /api/v1/auth/webauthn/authenticate/options` request body against {@link webauthnAuthenticateOptionsDto}; throws `ValidationError` on failure. */
export function validateWebauthnAuthenticateOptions(body: unknown) {
  return parseWithSchema({ schema: webauthnAuthenticateOptionsDto, data: body ?? {} });
}

/** Validates the `POST /api/v1/auth/me/webauthn/register/verify` request body against {@link webauthnRegisterVerifyDto}; throws `ValidationError` on failure. */
export function validateWebauthnRegisterVerify(body: unknown) {
  return parseWithSchema({ schema: webauthnRegisterVerifyDto, data: body });
}

/** Validates the `POST /api/v1/auth/webauthn/authenticate/verify` (and the passkey re-sign-in `POST /api/v1/auth/me/webauthn/step-up/verify`) request body against {@link webauthnAuthenticateVerifyDto}; throws `ValidationError` on failure. */
export function validateWebauthnAuthenticateVerify(body: unknown) {
  return parseWithSchema({ schema: webauthnAuthenticateVerifyDto, data: body });
}

/** Validates the `PATCH /api/v1/auth/me/webauthn/credentials/{credential_id}` request body against {@link webauthnCredentialRenameDto} (the trimmed `name`); throws `ValidationError` on failure. */
export function validateWebauthnCredentialRename(body: unknown) {
  return parseWithSchema({ schema: webauthnCredentialRenameDto, data: body });
}

/** Validates the `:credential_id` path param on `PATCH` / `DELETE /api/v1/auth/me/webauthn/credentials/{credential_id}` as an opaque public id; throws `ValidationError` on failure. */
export function validateWebauthnCredentialIdParam(credentialId: string): string {
  return validatePublicIdParam({ value: credentialId, fieldName: 'credential_id' });
}
