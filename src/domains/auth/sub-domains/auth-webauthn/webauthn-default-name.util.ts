import { parseUserAgent } from '@/shared/utils/http/user-agent.util.js';

/** The translation keys of a passkey's default name (change-sign-in PK2, `common.json`). */
export const PASSKEY_DEFAULT_NAME_KEY = {
  /** en "{{browser}} on {{device}}" — browser and device both known. */
  BROWSER_ON_DEVICE: 'common:passkeys.defaultName',
  /** en "Passkey" — the browser is unknown. */
  UNKNOWN: 'common:passkeys.defaultNameUnknown',
} as const;

/** A translate function bound to the request's language (`request.t`). */
export type PasskeyNameTranslate = (key: string, params?: Record<string, string>) => string;

/**
 * The default name of a passkey added without one, from the browser text (change-sign-in PK2).
 *
 * @remarks
 * - **Algorithm:** {@link parseUserAgent} → browser and device known → "Chrome on Mac"
 *   ({@link PASSKEY_DEFAULT_NAME_KEY.BROWSER_ON_DEVICE}); browser only → the browser word
 *   ("Chrome"); browser unknown → "Passkey" ({@link PASSKEY_DEFAULT_NAME_KEY.UNKNOWN}).
 * - **Failure modes:** none — pure; an absent or unknown `User-Agent` gives "Passkey".
 * - **Side effects:** none.
 * - **Notes:** built in the request's language; the browser and device words are not translated.
 *   Two passkeys may share a name. Every result is a short fixed word set, well inside the
 *   1–100 characters of `chk_webauthn_credentials_name`.
 */
export function buildPasskeyDefaultName({
  userAgent,
  translate,
}: {
  userAgent: string | null | undefined;
  translate: PasskeyNameTranslate;
}): string {
  const { browser, device } = parseUserAgent(userAgent);
  if (browser === null) return translate(PASSKEY_DEFAULT_NAME_KEY.UNKNOWN);
  if (device === null) return browser;
  return translate(PASSKEY_DEFAULT_NAME_KEY.BROWSER_ON_DEVICE, { browser, device });
}
