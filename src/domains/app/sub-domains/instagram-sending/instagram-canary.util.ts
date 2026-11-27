import { randomUUID } from 'node:crypto';
import { env } from '@/shared/config/env.config.js';

/**
 * The canary's settings (fix-dm-engine-hardening D36, ROUTE row R8b).
 *
 * @remarks
 * Consequences of change: `passEveryMinutes` is the duty's cron step and the page alert's 1800 s
 * threshold assumes it (three missed passes); `directMessageText` is the keyword ops give the
 * canary automation (docs/deployment/runbooks/observability.md › Synthetic DM canary).
 */
export const INSTAGRAM_CANARY_SETTINGS = {
  /** One canary message every this many minutes. */
  passEveryMinutes: 10,
  /** The synthetic inbound DM's text — the canary automation's keyword. */
  directMessageText: 'canary',
  /** A message younger than this (or not yet due) is not checked yet: the fast lane still has it. */
  settleMinutes: 2,
  /** A previous message older than this is not the previous pass's — no new message flowed. */
  previousPassMaximumAgeMinutes: 25,
} as const;

/** The start of every synthetic Meta message id the dry-run sender answers (D36). */
export const INSTAGRAM_CANARY_MESSAGE_ID_PREFIX = 'mid.canary.';

/**
 * Whether an organization is the synthetic canary's (fix-dm-engine-hardening D36, ROUTE row R8b):
 * its public id equals `INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID`. The one decision behind the
 * dry-run sender — the send core asks it before every Meta call and every file upload.
 *
 * @remarks
 * Pure apart from reading `env` at call time. Unset → no organization is the canary. It is a
 * property of the organization, not of the duty's switch: a canary organization never reaches Meta,
 * whether `BACKLOG_ALERTS_ENABLED` is on or not.
 */
export function isInstagramCanaryOrganization(organizationPublicId: string): boolean {
  const canaryOrganizationPublicId = env.INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID;
  return (
    canaryOrganizationPublicId !== undefined && canaryOrganizationPublicId === organizationPublicId
  );
}

/**
 * The dry-run sender's call (D36): no Meta request and no Meta usage recorded — the answer is a
 * synthetic Meta id `mid.canary.<uuid>`, saved like a real one (attempt first, then the message).
 *
 * @remarks
 * Pure apart from the random UUID.
 */
export function callInstagramCanaryDryRun(): { instagramMessageId: string } {
  return { instagramMessageId: `${INSTAGRAM_CANARY_MESSAGE_ID_PREFIX}${randomUUID()}` };
}

/**
 * Whether a saved Meta id is one the dry-run sender made.
 *
 * @remarks
 * Pure.
 */
export function isInstagramCanaryMessageId(instagramMessageId: string | null): boolean {
  return instagramMessageId?.startsWith(INSTAGRAM_CANARY_MESSAGE_ID_PREFIX) === true;
}
