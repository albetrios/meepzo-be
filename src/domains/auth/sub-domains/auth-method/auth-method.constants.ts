/**
 * Canonical `auth.auth_methods.method_type` values — the single source of truth
 * shared by the Drizzle schema CHECK constraint, validators, and every insert
 * site so casing can never drift from the database constraint
 * (`chk_auth_methods_type`).
 *
 * @remarks
 * - **Algorithm:** the object literal is the authority; {@link AUTH_METHOD_TYPES}
 *   derives the allowed-value list used by the schema CHECK so adding a method
 *   type only requires one edit here.
 * - **Failure modes:** inserting a `method_type` outside these values violates
 *   the database CHECK constraint and raises a Postgres error — always reference
 *   {@link AUTH_METHOD_TYPE} rather than a string literal at insert sites.
 * - **Side effects:** none — compile-time constants only.
 * - **Notes:** values are intentionally UPPERCASE to match the persisted column
 *   contract. `PASSWORD` is a stored value only (feat-instagram-dm-sending P84): every
 *   `PASSWORD` row was revoked by `20261124100000_auth_passwords_off.sql` and no code path
 *   creates one, so the CHECK keeps it for those historic revoked rows while the API never
 *   accepts or returns it ({@link LIVE_AUTH_METHOD_TYPES}). `EMAIL_CODE` here is the auth-method credential type (passwordless email
 *   verification-code login), distinct from the `verification_tokens.token_type` of the same name.
 */
export const AUTH_METHOD_TYPE = {
  PASSWORD: 'PASSWORD',
  EMAIL_CODE: 'EMAIL_CODE',
  OAUTH: 'OAUTH',
  MFA_TOTP: 'MFA_TOTP',
  MFA_SMS: 'MFA_SMS',
  MFA_EMAIL: 'MFA_EMAIL',
} as const;

/** Literal union of supported {@link AUTH_METHOD_TYPE} values. */
export type AuthMethodType = (typeof AUTH_METHOD_TYPE)[keyof typeof AUTH_METHOD_TYPE];

/** All allowed `method_type` values, used to derive the schema CHECK constraint. */
export const AUTH_METHOD_TYPES = Object.values(AUTH_METHOD_TYPE) as AuthMethodType[];

/**
 * Canonical `auth.verification_tokens.token_type` values — one list for every flow that mints
 * tokens (feat-instagram-dm-sending UNC5): the six-digit sign-in code, the confirm-email link and
 * the six-digit email-change code (change-sign-in EM5).
 *
 * @remarks
 * - **Notes:** the column is a `varchar(30)` without a CHECK; this constant is the allowed list,
 *   and `VerificationTokenType` is derived from it. An `EMAIL_CHANGE` row holds the NEW address in
 *   its `email` column — the pending change lives only there (no table of its own).
 */
export const VERIFICATION_TOKEN_TYPE = {
  EMAIL_CODE: 'EMAIL_CODE',
  EMAIL_CONFIRM: 'EMAIL_CONFIRM',
  EMAIL_CHANGE: 'EMAIL_CHANGE',
} as const;

/** Hours a confirm-email link stays usable (feat-instagram-dm-sending UN6). */
export const EMAIL_CONFIRM_LINK_HOURS = 24;

/**
 * The stable `error.reason` values of the confirm-email routes (routes-final § 11.B.9).
 *
 * @remarks
 * - **Notes:** `email_confirmation_resend_too_soon` carries `retry_after_seconds`
 *   (`AppError.withFields`). Listed in `docs/reference/api/response-codes.md`.
 */
export const EMAIL_CONFIRMATION_FAILURE_REASON = {
  EMAIL_ALREADY_CONFIRMED: 'email_already_confirmed',
  EMAIL_CONFIRMATION_RESEND_TOO_SOON: 'email_confirmation_resend_too_soon',
  EMAIL_CONFIRM_TOKEN_INVALID: 'email_confirm_token_invalid',
} as const;

/**
 * The stable `error.reason` values of the email-change routes (change-sign-in § 5.9, EMC2).
 *
 * @remarks
 * - **Notes:** `email_change_resend_too_soon` carries `retry_after_seconds` (`AppError.withFields`).
 *   A wrong confirm code reuses the sign-in code's reasons (`code_wrong`, `code_expired`,
 *   `code_used_up`). Listed in `docs/reference/api/response-codes.md`.
 */
export const EMAIL_CHANGE_FAILURE_REASON = {
  EMAIL_UNCHANGED: 'email_unchanged',
  EMAIL_CHANGE_NOT_ALLOWED: 'email_change_not_allowed',
  EMAIL_CHANGE_RESEND_TOO_SOON: 'email_change_resend_too_soon',
  EMAIL_CHANGE_ADDRESS_TAKEN: 'email_change_address_taken',
} as const;

/**
 * Stored-only `method_type` values: kept by the CHECK constraint for historic, revoked rows, never
 * created, accepted or returned by the API (`PASSWORD` — passwords are off, P84).
 */
export const RETIRED_AUTH_METHOD_TYPES: readonly AuthMethodType[] = [AUTH_METHOD_TYPE.PASSWORD];

/**
 * The `method_type` values a live auth method can hold — what `GET /auth/me/auth-methods` can
 * return and the OpenAPI enum documents: {@link AUTH_METHOD_TYPES} without the retired ones.
 */
export const LIVE_AUTH_METHOD_TYPES: readonly AuthMethodType[] = AUTH_METHOD_TYPES.filter(
  (methodType) => !RETIRED_AUTH_METHOD_TYPES.includes(methodType),
);
