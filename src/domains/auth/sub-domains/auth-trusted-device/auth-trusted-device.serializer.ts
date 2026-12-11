import { parseUserAgent } from '@/shared/utils/http/user-agent.util.js';
import type { TrustedDeviceListEntry } from './auth-trusted-device.types.js';

/**
 * Public shape of a trusted device (change-sign-in TD2, § 3.6) — the session object's shape without
 * `ip_address`, `place` and `last_active_at` (none is stored). Never the cookie's `token_hash`.
 */
export interface TrustedDeviceOutput {
  /** The `tdv_` public id `DELETE /auth/me/trusted-devices/{trusted_device_id}` takes. */
  id: string;
  /** Browser family parsed from `user_agent` (e.g. `"Chrome"`), or null. */
  browser: string | null;
  /** Device/OS family parsed from `user_agent` (e.g. `"Mac"`), or null. */
  device: string | null;
  /** The browser text stored when the device was trusted, or null. */
  user_agent: string | null;
  /** True when this row is the browser the request came from (its `trusted_device` cookie). */
  is_current: boolean;
  /** When the device was trusted. */
  created_at: string;
  /** The last sign-in that skipped the 2FA code on it, or null. */
  last_used_at: string | null;
  /** When the trust ends (30 days after `created_at`). */
  expires_at: string;
}

/** Maps one live trusted device to its public shape, parsing `browser` and `device` from `user_agent`. */
export function serializeTrustedDevice(entry: TrustedDeviceListEntry): TrustedDeviceOutput {
  const { device, browser } = parseUserAgent(entry.user_agent);
  return {
    id: entry.public_id,
    browser,
    device,
    user_agent: entry.user_agent ?? null,
    is_current: entry.is_current,
    created_at: entry.created_at.toISOString(),
    last_used_at: entry.last_used_at?.toISOString() ?? null,
    expires_at: entry.expires_at.toISOString(),
  };
}

/** Maps the person's live trusted devices (newest first) to their public shapes. */
export function serializeTrustedDevices(entries: TrustedDeviceListEntry[]): TrustedDeviceOutput[] {
  return entries.map((entry) => serializeTrustedDevice(entry));
}
