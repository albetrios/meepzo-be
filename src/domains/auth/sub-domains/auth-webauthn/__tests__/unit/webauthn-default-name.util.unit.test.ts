import { describe, it, expect, vi } from 'vitest';
import {
  PASSKEY_DEFAULT_NAME_KEY,
  buildPasskeyDefaultName,
} from '@/domains/auth/sub-domains/auth-webauthn/webauthn-default-name.util.js';

/**
 * change-sign-in PK2: a passkey added without a name is named from the browser text, in the
 * request's language — "Chrome on Mac", "Chrome", or "Passkey".
 */
const CHROME_ON_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CHROME_WITHOUT_DEVICE = 'Chrome/131.0.0.0';

/** An English-like stand-in for `request.t` that renders the two keys. */
function englishTranslate(key: string, params?: Record<string, string>): string {
  if (key === PASSKEY_DEFAULT_NAME_KEY.BROWSER_ON_DEVICE) {
    return `${params?.browser} on ${params?.device}`;
  }
  return key === PASSKEY_DEFAULT_NAME_KEY.UNKNOWN ? 'Passkey' : key;
}

describe('buildPasskeyDefaultName', () => {
  it('names a known browser on a known device "<browser> on <device>" through the translation', () => {
    const translate = vi.fn(englishTranslate);
    expect(buildPasskeyDefaultName({ userAgent: CHROME_ON_MAC, translate })).toBe('Chrome on Mac');
    expect(translate).toHaveBeenCalledWith('common:passkeys.defaultName', {
      browser: 'Chrome',
      device: 'Mac',
    });
  });

  it('uses the untranslated browser word alone when the device is unknown', () => {
    const translate = vi.fn(englishTranslate);
    expect(buildPasskeyDefaultName({ userAgent: CHROME_WITHOUT_DEVICE, translate })).toBe('Chrome');
    expect(translate).not.toHaveBeenCalled();
  });

  it.each([
    ['an absent', undefined],
    ['an empty', ''],
    ['an unknown', 'curl/8.4.0'],
  ])('falls back to the translated "Passkey" for %s browser text', (_label, userAgent) => {
    const translate = vi.fn(englishTranslate);
    expect(buildPasskeyDefaultName({ userAgent, translate })).toBe('Passkey');
    expect(translate).toHaveBeenCalledWith('common:passkeys.defaultNameUnknown');
  });

  it('builds the name in the request language (the words stay untranslated)', () => {
    const spanish = (key: string, params?: Record<string, string>) =>
      key === PASSKEY_DEFAULT_NAME_KEY.BROWSER_ON_DEVICE
        ? `${params?.browser} en ${params?.device}`
        : 'Llave de acceso';
    expect(buildPasskeyDefaultName({ userAgent: CHROME_ON_MAC, translate: spanish })).toBe(
      'Chrome en Mac',
    );
    expect(buildPasskeyDefaultName({ userAgent: null, translate: spanish })).toBe(
      'Llave de acceso',
    );
  });
});
