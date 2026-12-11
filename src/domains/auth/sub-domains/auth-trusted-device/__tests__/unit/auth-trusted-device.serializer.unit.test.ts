import { describe, expect, it } from 'vitest';
import {
  serializeTrustedDevice,
  serializeTrustedDevices,
} from '@/domains/auth/sub-domains/auth-trusted-device/auth-trusted-device.serializer.js';
import type { TrustedDeviceListEntry } from '@/domains/auth/sub-domains/auth-trusted-device/auth-trusted-device.types.js';

/**
 * The trusted-device list's public shape (change-sign-in TD2, § 3.6): the session object's shape
 * without `ip_address`, `place` and `last_active_at`, `browser` and `device` parsed from the stored
 * user agent, ISO dates, and never the cookie's hash.
 */
function entry(overrides: Partial<TrustedDeviceListEntry> = {}): TrustedDeviceListEntry {
  return {
    public_id: 'tdv_q4w8e2r6t1y5u9i3o7p0a',
    user_agent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    created_at: new Date('2026-11-20T09:00:00.000Z'),
    last_used_at: new Date('2026-11-23T09:00:00.000Z'),
    expires_at: new Date('2026-12-20T09:00:00.000Z'),
    is_current: true,
    ...overrides,
  };
}

describe('serializeTrustedDevice', () => {
  it('answers exactly the § 3.6 fields, in order, with ISO dates', () => {
    const output = serializeTrustedDevice(entry());

    expect(Object.keys(output)).toEqual([
      'id',
      'browser',
      'device',
      'user_agent',
      'is_current',
      'created_at',
      'last_used_at',
      'expires_at',
    ]);
    expect(output).toMatchObject({
      id: 'tdv_q4w8e2r6t1y5u9i3o7p0a',
      is_current: true,
      created_at: '2026-11-20T09:00:00.000Z',
      last_used_at: '2026-11-23T09:00:00.000Z',
      expires_at: '2026-12-20T09:00:00.000Z',
    });
  });

  it('parses browser and device from the stored user agent', () => {
    const output = serializeTrustedDevice(entry());

    expect(output.browser).toBe('Chrome');
    expect(output.device).toBe('Mac');
  });

  it('answers nulls for a missing user agent and a device never used since', () => {
    const output = serializeTrustedDevice(entry({ user_agent: null, last_used_at: null }));

    expect(output).toMatchObject({
      browser: null,
      device: null,
      user_agent: null,
      last_used_at: null,
    });
  });

  it('never answers a hash, an IP address or a place', () => {
    const output = serializeTrustedDevice({
      ...entry(),
      token_hash: 'a'.repeat(64),
    } as TrustedDeviceListEntry);

    expect(output).not.toHaveProperty('token_hash');
    expect(output).not.toHaveProperty('ip_address');
    expect(output).not.toHaveProperty('place');
  });
});

describe('serializeTrustedDevices', () => {
  it('keeps the order it is given (newest first from the repository)', () => {
    const output = serializeTrustedDevices([
      entry({ public_id: 'tdv_newer000000000000000', is_current: false }),
      entry({ public_id: 'tdv_older000000000000000' }),
    ]);

    expect(output.map((device) => device.id)).toEqual([
      'tdv_newer000000000000000',
      'tdv_older000000000000000',
    ]);
  });

  it('answers an empty list for a person without trusted devices', () => {
    expect(serializeTrustedDevices([])).toEqual([]);
  });
});
