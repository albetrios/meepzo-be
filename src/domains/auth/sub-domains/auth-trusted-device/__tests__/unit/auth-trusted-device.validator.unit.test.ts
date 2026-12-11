import { describe, expect, it } from 'vitest';
import { trustedDeviceIdParamsDto } from '@/domains/auth/sub-domains/auth-trusted-device/auth-trusted-device.dto.js';
import { validateTrustedDeviceIdParam } from '@/domains/auth/sub-domains/auth-trusted-device/auth-trusted-device.validator.js';
import { ValidationError } from '@/shared/errors/index.js';
import { PARAM_NAME_TO_ENTITY, generatePublicId } from '@/shared/utils/identity/public-id.util.js';

/**
 * The `{trusted_device_id}` path id (change-sign-in TD7): strict `^tdv_[a-z0-9]{21}$`, like
 * `credential_id`, and registered as the `trustedDevice` entity.
 */
describe('trusted_device_id path param', () => {
  it('accepts a minted trusted-device id', () => {
    const id = generatePublicId('trustedDevice');

    expect(validateTrustedDeviceIdParam(id)).toBe(id);
    expect(trustedDeviceIdParamsDto.safeParse({ trusted_device_id: id }).success).toBe(true);
  });

  it.each([
    ['another entity prefix', 'ses_q4w8e2r6t1y5u9i3o7p0a'],
    ['a short id', 'tdv_q4w8e2r6t1'],
    ['upper case', 'tdv_Q4W8E2R6T1Y5U9I3O7P0A'],
    ['the cookie value', 'kq9Xv2_RmT4pZ8wLs3NcYb6HdJ1fGa5eUo7iKx0VnQ'],
    ['an empty value', ''],
  ])('refuses %s with a 400 naming trusted_device_id', (_label, value) => {
    let thrown: unknown;
    try {
      validateTrustedDeviceIdParam(value);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ValidationError);
    expect((thrown as ValidationError).statusCode).toBe(400);
    expect(JSON.stringify((thrown as ValidationError).errors)).toContain('trusted_device_id');
    expect(trustedDeviceIdParamsDto.safeParse({ trusted_device_id: value }).success).toBe(false);
  });

  it('refuses any extra param (strict)', () => {
    const id = generatePublicId('trustedDevice');

    expect(
      trustedDeviceIdParamsDto.safeParse({ trusted_device_id: id, session_id: 'x' }).success,
    ).toBe(false);
  });

  it('is registered as the trustedDevice entity', () => {
    expect(PARAM_NAME_TO_ENTITY.trusted_device_id).toBe('trustedDevice');
  });
});
