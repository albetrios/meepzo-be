import type { WebauthnCredentialRow } from './webauthn-credential.repository.js';

/**
 * Allowlist a registered passkey row for the owner-facing API response.
 *
 * @remarks
 * - **Algorithm:** projects only the fields safe to return to the owning user; the emitted `id`
 *   is the opaque `public_id` accepted by `PATCH` / `DELETE /auth/me/webauthn/credentials/{credential_id}`;
 *   `name` is the owner's name for it (change-sign-in PK1).
 * - **Failure modes:** none — pure projection.
 * - **Side effects:** none.
 * - **Notes:** NEVER emits credential material (`public_key`), the raw WebAuthn `credential_id`
 *   blob, the signature `counter`, internal ids (`id`, `user_id`), or the "not settled" marks
 *   (`provisional_until`, `enrolled_on_session_public_id` — PK12, as authenticator apps). Revoked
 *   rows are excluded upstream by the repository, so `revoked_at` is not part of the contract.
 */
export function serializeWebauthnCredential(row: WebauthnCredentialRow) {
  return {
    id: row.public_id,
    name: row.name,
    device_type: row.device_type,
    backed_up: row.backed_up,
    transports: row.transports as string[],
    created_at: row.created_at,
    last_used_at: row.last_used_at,
  };
}

/** Shapes a list of registered passkeys for the `GET /auth/me/webauthn/credentials` response (newest first, as the repository reads them). */
export function serializeWebauthnCredentialList(rows: WebauthnCredentialRow[]) {
  return rows.map(serializeWebauthnCredential);
}
