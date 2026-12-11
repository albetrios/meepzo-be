import { describe, expect, it } from 'vitest';
import { validateCreateOrganizationApiKey } from '@/domains/tenancy/sub-domains/organization/organization-api-key/organization-api-key.validator.js';
import { ValidationError } from '@/shared/errors/index.js';

const baseValidPayload = {
  name: 'Service API key',
  scopes: ['read:users'],
};

describe('organization-api-key.validator scope edges', () => {
  it('rejects empty scopes array (min 1 required)', () => {
    expect(() => validateCreateOrganizationApiKey({ ...baseValidPayload, scopes: [] })).toThrow(
      ValidationError,
    );
  });

  it('rejects a scope string longer than 100 chars', () => {
    const overlongScope = 'a'.repeat(101);
    expect(() =>
      validateCreateOrganizationApiKey({ ...baseValidPayload, scopes: [overlongScope] }),
    ).toThrow(ValidationError);
  });

  it('rejects name longer than configured max (255 chars)', () => {
    const overlongName = 'n'.repeat(256);
    expect(() =>
      validateCreateOrganizationApiKey({ ...baseValidPayload, name: overlongName }),
    ).toThrow(ValidationError);
  });

  // change-sign-in AK4 / D-C12: only an omitted `scopes` gets the default (everything the creator
  // may grant, resolved by the service); `[]`, `null`, over 50 and a blank code stay invalid.
  it('accepts a body without scopes and leaves them undefined for the service to default', () => {
    const parsed = validateCreateOrganizationApiKey({ name: 'Default scopes key' });
    expect(parsed.scopes).toBeUndefined();
    expect(parsed).toEqual({ name: 'Default scopes key' });
  });

  it('rejects scopes sent as null (only an omitted field gets the default)', () => {
    expect(() => validateCreateOrganizationApiKey({ ...baseValidPayload, scopes: null })).toThrow(
      ValidationError,
    );
  });

  it('rejects more than 50 scopes (the cap is on what is sent)', () => {
    const scopes = Array.from({ length: 51 }, (_, index) => `scope:${index}`);
    expect(() => validateCreateOrganizationApiKey({ ...baseValidPayload, scopes })).toThrow(
      ValidationError,
    );
  });

  it('accepts exactly 50 scopes', () => {
    const scopes = Array.from({ length: 50 }, (_, index) => `scope:${index}`);
    expect(validateCreateOrganizationApiKey({ ...baseValidPayload, scopes }).scopes).toHaveLength(
      50,
    );
  });

  it('rejects a blank scope code', () => {
    expect(() =>
      validateCreateOrganizationApiKey({ ...baseValidPayload, scopes: ['   '] }),
    ).toThrow(ValidationError);
  });

  it('rejects unknown root keys (strict)', () => {
    expect(() =>
      validateCreateOrganizationApiKey({ ...baseValidPayload, unknown: 'oops' }),
    ).toThrow(ValidationError);
  });
});
