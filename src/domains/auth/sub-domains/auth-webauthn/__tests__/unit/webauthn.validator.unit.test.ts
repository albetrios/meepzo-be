import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import {
  validateWebauthnAuthenticateOptions,
  validateWebauthnRegisterVerify,
  validateWebauthnAuthenticateVerify,
  validateWebauthnCredentialIdParam,
  validateWebauthnCredentialRename,
} from '@/domains/auth/sub-domains/auth-webauthn/webauthn.validator.js';

/** The fields a validator's `ValidationError` names (fails the test when it does not throw one). */
function refusedFields(validate: () => unknown): string[] {
  try {
    validate();
  } catch (error) {
    expect(error).toBeInstanceOf(ValidationError);
    return ((error as ValidationError).errors ?? []).map((item) => item.field);
  }
  throw new Error('expected a ValidationError');
}

describe('webauthn.validator', () => {
  describe('validateWebauthnAuthenticateOptions', () => {
    it('accepts a valid email and returns parsed data', () => {
      const result = validateWebauthnAuthenticateOptions({ email: 'user@example.com' });
      expect(result).toEqual({ email: 'user@example.com' });
    });

    // sec-A finding #24: `email` is now required at the DTO layer. The prior "optional"
    // contract was inconsistent with the service's enumeration-defense decoy path — the
    // service threw a different error for missing-email than for unknown-email, leaking a
    // present-vs-absent oracle that bypassed the decoy. Making `email` required at the
    // schema layer keeps the contract honest.
    it('throws ValidationError when email is omitted (required by DTO)', () => {
      expect(() => validateWebauthnAuthenticateOptions({})).toThrow(ValidationError);
    });

    it('throws ValidationError when body is undefined', () => {
      expect(() => validateWebauthnAuthenticateOptions(undefined)).toThrow(ValidationError);
    });

    it('throws ValidationError for empty string email', () => {
      expect(() => validateWebauthnAuthenticateOptions({ email: '' })).toThrow(ValidationError);
    });

    it('throws ValidationError for invalid email format "notanemail"', () => {
      expect(() => validateWebauthnAuthenticateOptions({ email: 'notanemail' })).toThrow(
        ValidationError,
      );
    });

    it('throws ValidationError for email missing TLD', () => {
      expect(() => validateWebauthnAuthenticateOptions({ email: 'user@domain' })).toThrow(
        ValidationError,
      );
    });

    it('throws ValidationError for unknown extra fields (strict mode)', () => {
      expect(() =>
        validateWebauthnAuthenticateOptions({ email: 'user@example.com', extra: true }),
      ).toThrow(ValidationError);
    });
  });

  describe('validateWebauthnRegisterVerify', () => {
    const minToken = 'a'.repeat(64);
    const maxToken = 'b'.repeat(128);
    const validResponse = {
      id: 'credential-id',
      rawId: 'raw-id',
      response: { clientDataJSON: 'data', attestationObject: 'obj' },
      type: 'public-key' as const,
    };

    it('accepts challenge_token exactly 64 chars (min boundary) with valid response', () => {
      const result = validateWebauthnRegisterVerify({
        challenge_token: minToken,
        response: validResponse,
      });
      expect(result.challenge_token).toBe(minToken);
      // Zod applies the clientExtensionResults default; assert on the input keys we care about.
      expect(result.response.id).toBe(validResponse.id);
      expect(result.response.rawId).toBe(validResponse.rawId);
      expect(result.response.response).toEqual(validResponse.response);
      expect(result.response.type).toBe(validResponse.type);
    });

    it('accepts challenge_token exactly 128 chars (max boundary)', () => {
      const result = validateWebauthnRegisterVerify({
        challenge_token: maxToken,
        response: validResponse,
      });
      expect(result.challenge_token).toBe(maxToken);
    });

    it('throws ValidationError for challenge_token 63 chars (min-1 boundary)', () => {
      expect(() =>
        validateWebauthnRegisterVerify({
          challenge_token: 'a'.repeat(63),
          response: validResponse,
        }),
      ).toThrow(ValidationError);
    });

    it('throws ValidationError for challenge_token 129 chars (max+1 boundary)', () => {
      expect(() =>
        validateWebauthnRegisterVerify({
          challenge_token: 'a'.repeat(129),
          response: validResponse,
        }),
      ).toThrow(ValidationError);
    });

    it('throws ValidationError when challenge_token is missing', () => {
      expect(() =>
        validateWebauthnRegisterVerify({
          response: validResponse,
        }),
      ).toThrow(ValidationError);
    });

    it('throws ValidationError when response field is missing', () => {
      expect(() =>
        validateWebauthnRegisterVerify({
          challenge_token: minToken,
        }),
      ).toThrow(ValidationError);
    });

    it('throws ValidationError for extra unknown field (strict mode)', () => {
      expect(() =>
        validateWebauthnRegisterVerify({
          challenge_token: minToken,
          response: validResponse,
          extra_field: 'should-fail',
        }),
      ).toThrow(ValidationError);
    });

    // change-sign-in PK11: an optional name, 1–100 characters after trimming, stored trimmed.
    it('accepts an optional name and returns it trimmed', () => {
      const result = validateWebauthnRegisterVerify({
        challenge_token: minToken,
        name: '  Work laptop  ',
        response: validResponse,
      });
      expect(result.name).toBe('Work laptop');
    });

    it('leaves name undefined when it is not sent', () => {
      const result = validateWebauthnRegisterVerify({
        challenge_token: minToken,
        response: validResponse,
      });
      expect(result.name).toBeUndefined();
    });

    it.each([
      ['blank after trimming', '   '],
      ['over 100 characters', 'x'.repeat(101)],
    ])('throws ValidationError on name for a name %s', (_label, name) => {
      expect(
        refusedFields(() =>
          validateWebauthnRegisterVerify({
            challenge_token: minToken,
            name,
            response: validResponse,
          }),
        ),
      ).toEqual(['name']);
    });
  });

  describe('validateWebauthnCredentialRename', () => {
    it('accepts a name of exactly 100 characters after trimming and trims it', () => {
      const name = 'n'.repeat(100);
      expect(validateWebauthnCredentialRename({ name: ` ${name} ` })).toEqual({ name });
    });

    it.each([
      ['missing', {}],
      ['blank after trimming', { name: '  ' }],
      ['over 100 characters', { name: 'n'.repeat(101) }],
      ['not a string', { name: 7 }],
    ])('throws ValidationError on name when it is %s', (_label, body) => {
      expect(refusedFields(() => validateWebauthnCredentialRename(body))).toEqual(['name']);
    });

    it('throws ValidationError for an unknown key (strict mode)', () => {
      expect(() => validateWebauthnCredentialRename({ name: 'Phone', extra: true })).toThrow(
        ValidationError,
      );
    });
  });

  describe('validateWebauthnAuthenticateVerify', () => {
    const validToken = 'c'.repeat(64);
    const validCredential = {
      id: 'credential-id',
      rawId: 'raw-id',
      response: { clientDataJSON: 'data', authenticatorData: 'auth', signature: 'sig' },
      type: 'public-key',
    };

    it('accepts a valid complete input and returns parsed data', () => {
      const result = validateWebauthnAuthenticateVerify({
        challenge_token: validToken,
        response: validCredential,
      });
      expect(result.challenge_token).toBe(validToken);
      // Zod applies the clientExtensionResults default; assert on the input keys we care about.
      expect(result.response.id).toBe(validCredential.id);
      expect(result.response.rawId).toBe(validCredential.rawId);
      expect(result.response.response).toEqual(validCredential.response);
      expect(result.response.type).toBe(validCredential.type);
    });

    it('throws ValidationError when challenge_token is missing', () => {
      expect(() =>
        validateWebauthnAuthenticateVerify({
          response: validCredential,
        }),
      ).toThrow(ValidationError);
    });

    it('throws ValidationError when response field is missing', () => {
      expect(() =>
        validateWebauthnAuthenticateVerify({
          challenge_token: validToken,
        }),
      ).toThrow(ValidationError);
    });

    it('throws ValidationError for challenge_token below minimum length', () => {
      expect(() =>
        validateWebauthnAuthenticateVerify({
          challenge_token: 'short',
          response: validCredential,
        }),
      ).toThrow(ValidationError);
    });

    it('throws ValidationError for extra unknown fields (strict mode)', () => {
      expect(() =>
        validateWebauthnAuthenticateVerify({
          challenge_token: validToken,
          response: validCredential,
          injected: 'payload',
        }),
      ).toThrow(ValidationError);
    });
  });

  describe('validateWebauthnCredentialIdParam', () => {
    it('accepts a well-formed public id', () => {
      const id = 'wac_a1b2c3d4e5f6g7h8i9j0k';
      expect(validateWebauthnCredentialIdParam(id)).toBe(id);
    });

    it('throws ValidationError for the raw bigserial id or a malformed value', () => {
      expect(() => validateWebauthnCredentialIdParam('42')).toThrow(ValidationError);
      expect(() => validateWebauthnCredentialIdParam('wac_TOOSHORT')).toThrow(ValidationError);
    });
  });
});
