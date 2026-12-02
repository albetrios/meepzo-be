import type { MetaUsageBand } from './instagram-account-health.types.js';

/** A timestamp as ISO 8601, or `null`. */
export function isoOrNull(value: Date | null | undefined): string | null {
  return value === null || value === undefined ? null : value.toISOString();
}

/** Meta's usage band of a percent (§ 3.6): `normal` < 80, `slow` 80–94, `wait` ≥ 95. */
export function metaUsageBandOf(percent: number): MetaUsageBand {
  if (percent >= 95) return 'wait';
  if (percent >= 80) return 'slow';
  return 'normal';
}

/**
 * The code of a connection's last check error (AH6): its leading word (`token_expires_soon`,
 * `permission_missing`) or Meta's number — never Meta's raw message; `null` when it passed.
 */
export function checkErrorCodeOf(error: string | null): string | null {
  if (error === null) return null;
  const match = /^\s*([a-z_]+|\d+)/i.exec(error);
  return match?.[1]?.toLowerCase() ?? 'check_failed';
}

/** Whole days from `now` to `at`, never below 0; `null` without an end. */
export function daysUntil({ at, now }: { at: Date | null; now: Date }): number | null {
  if (at === null) return null;
  return Math.max(0, Math.floor((at.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)));
}
