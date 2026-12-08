import type { ChannelAccountStatus } from '@/domains/app/sub-domains/channel-account/channel-account.constants.js';

/**
 * The statuses an Instagram account reads with — its channel account's (`connected` · `error` ·
 * `revoked`, CA4): since ROUTE row R6 the extension holds no status of its own (2.A.3, IA8).
 */
export type InstagramAccountConnectionStatus = ChannelAccountStatus;

/**
 * What a failed Meta call classifies a broken token as (`expired` on subcode 463, else `error`);
 * either lands as the channel account's `error` (CA4 — `expired` is gone from the status).
 */
export type InstagramAccountBrokenConnectionStatus = 'expired' | 'error';

/**
 * The audit resource type of every Instagram account action (IA7): connect, disconnect, the
 * settings change, and Meta's deauthorize and data deletion.
 */
export const INSTAGRAM_ACCOUNT_AUDIT_RESOURCE_TYPE = 'instagram_account';

/**
 * The frontend's Instagram page (meepzo-fe), where the reconnect card lives — the link of the
 * reconnect notice (IA9), joined to `FRONTEND_URL` so the email's button works too.
 */
export const INSTAGRAM_ACCOUNT_FRONTEND_PATH = '/instagram';

/**
 * The fewest seconds between two Meta probes of one account's "Allow access to messages" on the
 * owner's re-check (route 154, feat-meta-connect-flow IG2): a re-check sooner answers the stored
 * result without calling Meta, so Meta's usage is spent once a minute at most per account.
 */
export const MESSAGE_ACCESS_RECHECK_MIN_SECONDS = 60;

/**
 * How often intake stamps an account's `last_event_received_at` at most, in minutes
 * (feat-automation-health AH3).
 *
 * @remarks
 * Rationale: a busy account stores events every second; one write per 5 minutes keeps its row free
 * while the silence check still sees a fresh time. Consequences of change: lower → more row writes;
 * higher → a coarser "last event" time. Last reviewed: 2026-12-01.
 */
export const INSTAGRAM_EVENT_STAMP_MINUTES = 5;

/**
 * The Redis key that holds back a best-effort webhook field Meta refused for one account
 * (fix-loose-ends R3, never-silent D-2): `…:<channel_account_public_id>:<field>`.
 */
export const INSTAGRAM_OPTIONAL_FIELD_REFUSED_KEY_PREFIX =
  'app:instagram_account:optional_field_refused';

/**
 * How long a refused best-effort field waits before the subscription check asks again (L-D5):
 * 24 hours — 144 calls a day become one.
 */
export const INSTAGRAM_OPTIONAL_FIELD_REFUSED_TTL_SECONDS = 24 * 60 * 60;
