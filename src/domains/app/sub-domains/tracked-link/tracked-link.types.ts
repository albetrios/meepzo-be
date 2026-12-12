import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { TrackedLinkClickClient } from './tracked-link-click/tracked-link-click.constants.js';

/** The part of a tracked link the redirect needs (routes-final § 1.A.3). */
export interface TrackedLinkForOpen {
  /** `app.tracked_links.id`. */
  id: number;
  organizationId: number;
  /** The stored owner URL — the only place the redirect ever sends (§ 1.10). */
  targetUrl: string;
}

/** One open of a tracked link, as the redirect records it (TL6). */
export interface TrackedLinkOpenInput {
  /** The code from the path — any string; a malformed one is a 404 without a database read. */
  code: string;
  /** `true` for a `HEAD` request (never counted). */
  isHeadRequest: boolean;
  /** The `User-Agent` header, when sent. */
  userAgent: string | undefined;
  /** The client address (the rate-limit key's source). */
  ipAddress: string;
}

/** What the redirect answers: where to send the person. */
export interface TrackedLinkOpenResult {
  targetUrl: string;
  /** Whether this open was stored, and how (TL6, TL7) — for tests and logs only. */
  recorded: { client: TrackedLinkClickClient; isCounted: boolean } | null;
}

/** One owner URL of a composed message and where it sits (TL5): `button_<n>` or `card_<n>`. */
export interface TrackedLinkSlotUrl {
  slot: string;
  /** The owner-typed `http(s)` URL, as composed. */
  targetUrl: string;
}

/**
 * The links of one outgoing message to make (or find) before its Meta call (TL4): the message, its
 * contact and its source — an automation run, or a broadcast.
 */
export interface TrackedLinkEnsureInput {
  organizationId: number;
  channelAccountId: number;
  /** The outgoing message's public id (`igm_…`) — with the slot, the link's identity. */
  messagePublicId: string;
  contactId: number;
  source:
    | { kind: 'automation'; automationId: number; automationRunPublicId: string }
    | { kind: 'broadcast'; broadcastId: number };
  links: readonly TrackedLinkSlotUrl[];
}

/**
 * The tracked-link maker the send composer calls (TL4): the code per slot, made in the sending
 * organization's own unit (one per attempt). The compose service holds it as a port, so a unit test needs no database.
 */
export interface TrackedLinkEnsurePort {
  ensureTrackedLinks(options: {
    scope: OrganizationPrincipalDatabaseScope;
    input: TrackedLinkEnsureInput;
  }): Promise<ReadonlyMap<string, string>>;
}
