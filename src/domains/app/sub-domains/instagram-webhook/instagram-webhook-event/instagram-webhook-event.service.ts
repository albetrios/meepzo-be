import { InstagramAccountRepository } from '@/domains/app/sub-domains/instagram-account/instagram-account.repository.js';
import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { assertTeamOrganizationForRead } from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import { env } from '@/shared/config/env.config.js';
import {
  INSTAGRAM_WEBHOOK_EVENT_KEEP_DAYS,
  INSTAGRAM_WEBHOOK_EVENT_KEY_NEARBY_DAYS,
} from '@/shared/constants/instagram.constants.js';
import { MILLISECONDS_PER_DAY } from '@/shared/constants/ttl.constants.js';
import type { ContactErasureStepInput } from '@/domains/app/sub-domains/contact/contact.types.js';
import type { AutomationRunIgnoredReason } from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';
import { INSTAGRAM_WEBHOOK_UNSEND_MARKER_HOURS } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.constants.js';
import {
  INSTAGRAM_WEBHOOK_ERASED_KEY_PREFIX,
  INSTAGRAM_WEBHOOK_UNSEND_KEY_PREFIX,
  type InstagramWebhookEventIntakeGroup,
  type InstagramWebhookEventSkipReason,
} from './instagram-webhook-event.constants.js';
import { maskInstagramWebhookEventPayload } from './instagram-webhook-event-payload-masking.util.js';
import { InstagramWebhookEventKeyRepository } from './instagram-webhook-event-key.repository.js';
import type {
  InstagramWebhookEventAccountKey,
  InstagramWebhookEventClaimKey,
  InstagramWebhookEventClaimOrder,
  InstagramWebhookEventClaimResult,
  InstagramWebhookEventRepository,
  InstagramWebhookEventRow,
  NewInstagramWebhookEvent,
} from './instagram-webhook-event.repository.js';
import { serializeInstagramWebhookEvent } from './instagram-webhook-event.serializer.js';
import type {
  InstagramWebhookEventListInput,
  InstagramWebhookEventListResult,
} from './instagram-webhook-event.types.js';

/**
 * The organization scope and the account an event write acts on.
 *
 * @remarks
 * Notes: the scope's organization must be the account's — under any other the rows are invisible
 * and unwritable (RLS). The receiver passes its verified organization scope (WH3 — a signed Meta
 * delivery, the minter it ledgers), processing its job scope (K8); a call inside the caller's open
 * unit of work joins it.
 */
export interface InstagramWebhookEventAccountTarget {
  scope: OrganizationPrincipalDatabaseScope;
  /** The organization and the channel account the events belong to (§ 5.B.3). */
  channelAccount: InstagramWebhookEventAccountKey;
}

/**
 * The UTC day (`YYYY-MM-DD`) an event's key is filed under (WH20): the day of Meta's own time for
 * the item, else — Meta named no time — the day it was received.
 *
 * @remarks
 * Algorithm: the ISO date of the time, in UTC. Failure modes: none — pure. Side effects: none.
 * Notes: computed once in the store function for all three paths (webhook, missed comments, past
 * comments), so a comment read twice files under one day (WHC12).
 */
export function instagramWebhookEventDay({
  occurredAt,
  receivedAt,
}: {
  occurredAt: Date | null;
  receivedAt: Date;
}): string {
  return (occurredAt ?? receivedAt).toISOString().slice(0, 10);
}

/**
 * The replay guard (WH9 step 5): whether Meta's time for the event is more than
 * {@link INSTAGRAM_WEBHOOK_EVENT_KEEP_DAYS} days before `now` — its key's day part may already be
 * gone, so it is never saved. An event without a Meta time is never a replay.
 *
 * @remarks
 * Algorithm: one comparison in milliseconds. Failure modes: none — pure. Side effects: none.
 * Notes: exactly 8 days old is still kept; older is dropped (AC-16.4).
 */
export function isInstagramWebhookEventReplay({
  occurredAt,
  now,
}: {
  occurredAt: Date | null;
  now: Date;
}): boolean {
  if (occurredAt === null) return false;
  return (
    now.getTime() - occurredAt.getTime() > INSTAGRAM_WEBHOOK_EVENT_KEEP_DAYS * MILLISECONDS_PER_DAY
  );
}

/**
 * A done event's stored payload (fix-dm-engine-hardening WH4): given, it is kept masked for 72 h
 * with `SCALED_SWEEPS_ENABLED`; absent (or the flag off), the body is cleared as before.
 */
interface DoneEventPayload {
  payload?: unknown;
}

/** The masked copy to keep (WH4, D7), or `null` to clear the body. */
/**
 * The claim order of a kind group (WH11, S11; fix-dm-engine-hardening WH2): comments the oldest free
 * row; messages a conversation's head with `FAIR_SENDING_ENABLED` (read at each call), else — and
 * Live always — the account's head.
 *
 * @remarks
 * Algorithm: the group, then the flag — the one place the message claim order is decided (intake's
 * claim and the stuck-event pick-up both read it). Failure modes: none. Side effects: none.
 */
export function instagramWebhookEventClaimOrder(
  intakeGroup: InstagramWebhookEventIntakeGroup,
): InstagramWebhookEventClaimOrder {
  if (intakeGroup === 'comments') return 'oldest_free';
  if (intakeGroup === 'messages' && env.FAIR_SENDING_ENABLED) return 'conversation_head';
  return 'account_head';
}

function maskedPayloadOf(payload: unknown): Record<string, unknown> | null {
  if (!env.SCALED_SWEEPS_ENABLED || payload === null || payload === undefined) return null;
  return maskInstagramWebhookEventPayload(payload);
}

/**
 * The organization scope and the claim a processing write acts on (WH12–WH14).
 *
 * @remarks
 * Notes: the claim's attempt count is its token — a write applies only while the row still carries
 * it, so a run whose 5-minute lease ran out (and another run claimed the event) changes nothing.
 */
export interface InstagramWebhookEventClaimTarget {
  scope: OrganizationPrincipalDatabaseScope;
  claim: InstagramWebhookEventClaimKey;
}

/**
 * The Instagram webhook events service (routes-final § 4.B): route 62's list, and the one write
 * path for `app.instagram_webhook_events` — the receiver (5.A, routes 60–61) stores events, intake
 * per kind claims, reads and marks them; neither holds the table's SQL (WH1).
 *
 * @remarks
 * Algorithm:
 * - Every method runs in `withAppDatabaseContext` with the caller's organization scope, so a call
 *   inside an open unit of work joins it (the receiver reads the account's state and stores the
 *   entry's events in one unit, WH10).
 * - Route 62 is a team-only read (K1): a personal organization answers
 *   `404 team_organization_required` (`assertTeamOrganizationForRead`) behind the permission gate.
 *
 * Failure modes:
 * - Route 62: `400` on `after` for a cursor minted elsewhere or under other filters (from the
 *   repository); `404 team_organization_required`.
 * - The write methods return `null` / `false` / `0` when the rows are not in the state they need.
 *
 * Side effects:
 * - Writes `app.instagram_webhook_events` and its key table only. No audit entry — events are not
 *   team actions (WH6). A contact erase's step here saves only her erasure marker
 *   (fix-dm-engine-hardening WH6, with `SCALED_SWEEPS_ENABLED`): her stored events go with their day
 *   part (WH18, contacts CQ1), and intake skips the ones from before the erasure.
 *
 * Notes:
 * - Which kind, key and status an event gets (WH9, WH10) and when it is claimed or marked (WH12–
 *   WH14) are the receiver's and processing's decisions; this service only writes them.
 */
export class InstagramWebhookEventService {
  constructor(
    private readonly eventRepository: InstagramWebhookEventRepository,
    private readonly organizationService: OrganizationService,
    private readonly eventKeyRepository: InstagramWebhookEventKeyRepository = new InstagramWebhookEventKeyRepository(),
  ) {}

  /**
   * Route 62 (WH17): the organization's events newest first, filtered and paged, each with its
   * payload masked.
   *
   * @remarks
   * Algorithm: in the caller's organization scope — the team check (`404
   * team_organization_required` for a personal organization), then the repository's keyset page
   * (organization filter plus RLS), then the serializer (masking). Failure modes: as the class lists
   * for route 62. Side effects: none — route 62 never changes an event.
   */
  async listEvents({
    scope,
    filters,
  }: InstagramWebhookEventListInput): Promise<InstagramWebhookEventListResult> {
    const page = await withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        assertTeamOrganizationForRead({ organization });
        return this.eventRepository.listByOrganization({
          organizationId: organization.id,
          filters,
        });
      },
    });
    return {
      items: page.items.map((row) => serializeInstagramWebhookEvent(row)),
      total: page.total,
      limit: page.limit,
      has_more: page.has_more,
      next_cursor: page.next_cursor,
    };
  }

  /**
   * The store function (WH9 steps 5–6, WH20): saves one account's events — born `received`, or
   * `skipped` with their reason and no body — and returns the rows this call inserted. A repeat (a
   * key already seen on its Meta day or a nearby one) and a replay (Meta's time over 8 days old) save nothing. The
   * one write path of the webhook, the missed-comment check and a past-comments read.
   *
   * @remarks
   * Algorithm: in one unit of the caller's organization scope — the received time (the database's
   * `now()` with `SCALED_SWEEPS_ENABLED`, WH9); drop the replays
   * ({@link isInstagramWebhookEventReplay}); with the flag, an advisory lock per key (WH7); file
   * each key under its Meta day
   * ({@link instagramWebhookEventDay}, computed here once for every path); drop the keys already
   * saved on a nearby day (± {@link INSTAGRAM_WEBHOOK_EVENT_KEY_NEARBY_DAYS} — a comment's day is
   * Meta's send time, which a retry moves); insert the keys into
   * `app.instagram_webhook_event_keys` `ON CONFLICT DO NOTHING`; insert, in one statement, the events
   * of only the keys that statement returned. Failure modes: a database error propagates and the
   * unit rolls back whole — the receiver then answers `500` / `503` so Meta delivers again (WH2).
   * Side effects: inserts key rows and event rows.
   */
  async recordReceivedEvents({
    scope,
    channelAccount,
    requestId,
    events,
    now: givenNow,
    isWebhookDelivery = true,
  }: InstagramWebhookEventAccountTarget & {
    requestId: string | null;
    events: readonly NewInstagramWebhookEvent[];
    /**
     * Whether Meta delivered them as webhooks (default) — the account's last event is stamped and its
     * silence mark emptied (feat-automation-health AH3, AH4); `false` for the missed-comment look's finds.
     */
    isWebhookDelivery?: boolean;
    /**
     * The received time the replay guard and a time-less event's day read; defaults to now — the
     * database's `now()` with `SCALED_SWEEPS_ENABLED` (WH9), else this server's clock.
     */
    now?: Date;
  }): Promise<InstagramWebhookEventRow[]> {
    if (events.length === 0) return [];
    const isScaled = env.SCALED_SWEEPS_ENABLED;
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const now =
          givenNow ?? (isScaled ? await this.eventRepository.readDatabaseNow() : new Date());
        const fresh = events.filter(
          (event) => !isInstagramWebhookEventReplay({ occurredAt: event.occurredAt, now }),
        );
        if (fresh.length === 0) return [];
        const dayOf = (event: NewInstagramWebhookEvent) =>
          instagramWebhookEventDay({ occurredAt: event.occurredAt, receivedAt: now });
        if (isScaled) {
          // WH7: one writer at a time per key, so a second writer around UTC midnight sees the
          // first one's key in the nearby-day look.
          await this.eventKeyRepository.lockEventKeys({
            ...channelAccount,
            eventKeys: fresh.map((event) => event.eventKey),
          });
        }
        const unseen = await this.dropKeysSeenNearby({ channelAccount, events: fresh, dayOf });
        const newKeys = await this.eventKeyRepository.insertNewKeys({
          ...channelAccount,
          keys: unseen.map((event) => ({ eventKey: event.eventKey, eventDay: dayOf(event) })),
        });
        const newKeySet = new Set(newKeys.map((key) => `${key.eventDay}|${key.eventKey}`));
        const newEvents = unseen.filter((event) =>
          newKeySet.has(`${dayOf(event)}|${event.eventKey}`),
        );
        const inserted = await this.eventRepository.insertEvents({
          ...channelAccount,
          requestId,
          events: newEvents,
        });
        if (inserted.length > 0 && isWebhookDelivery) {
          // feat-automation-health AH3, AH4: the account's last event, throttled; webhooks speak again.
          await new InstagramAccountRepository().recordEventReceived(channelAccount);
        }
        return inserted;
      },
    });
  }

  /**
   * The missed-comment look found comments Meta had that never arrived (feat-automation-health AH4):
   * the account's silence mark, set to the oldest one's time — kept when already set — in its own
   * unit of the look's scope.
   *
   * @remarks
   * Algorithm: one guarded update (`InstagramAccountRepository.recordWebhooksSilent`). Failure
   * modes: a database error propagates. Side effects: at most one row.
   */
  async recordWebhooksSilent({
    scope,
    channelAccount,
    since,
  }: InstagramWebhookEventAccountTarget & { since: Date }): Promise<boolean> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        new InstagramAccountRepository().recordWebhooksSilent({ ...channelAccount, since }),
    });
  }

  /**
   * The events whose key was not saved on a nearby day (±
   * {@link INSTAGRAM_WEBHOOK_EVENT_KEY_NEARBY_DAYS}) — a repeat whose day moved (a comment's day is
   * the entry's send time, which moves with each retry) is dropped here, as is one on its own day.
   */
  private async dropKeysSeenNearby({
    channelAccount,
    events,
    dayOf,
  }: {
    channelAccount: InstagramWebhookEventAccountKey;
    events: readonly NewInstagramWebhookEvent[];
    dayOf: (event: NewInstagramWebhookEvent) => string;
  }): Promise<NewInstagramWebhookEvent[]> {
    const days = events.map((event) => Date.parse(dayOf(event)));
    const nearby = INSTAGRAM_WEBHOOK_EVENT_KEY_NEARBY_DAYS * MILLISECONDS_PER_DAY;
    const toDay = (time: number) => new Date(time).toISOString().slice(0, 10);
    const seen = await this.eventKeyRepository.findKeysBetweenDays({
      ...channelAccount,
      eventKeys: [...new Set(events.map((event) => event.eventKey))],
      fromDay: toDay(Math.min(...days) - nearby),
      toDay: toDay(Math.max(...days) + nearby),
    });
    if (seen.length === 0) return [...events];
    return events.filter((event) => {
      const eventDay = Date.parse(dayOf(event));
      return !seen.some(
        (key) =>
          key.eventKey === event.eventKey &&
          Math.abs(Date.parse(key.eventDay) - eventDay) <= nearby,
      );
    });
  }

  /**
   * Caps each later statement of the caller's open unit of work at `milliseconds` (WH2, WHC2) — the
   * receiver's store unit, so a slow Postgres fails it inside Meta's 5-second budget.
   *
   * @remarks
   * Algorithm: one transaction-local `statement_timeout`, through the repository, inside the
   * caller's scope (it joins the caller's unit; outside one it would last one statement). Failure
   * modes: none of its own. Side effects: the setting, until the unit ends.
   */
  async limitStoreStatementTime({
    scope,
    milliseconds,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    milliseconds: number;
  }): Promise<void> {
    await withAppDatabaseContext({
      scope,
      callback: () => this.eventRepository.limitStatementTime(milliseconds),
    });
  }

  /**
   * Claims the oldest waiting event of one kind group of the account (WH11, WH12 step 1), or fails
   * it when its tries ran out (`next_attempt_at` set); `null` when nothing of the group waits or
   * (strict order) another run holds its head.
   *
   * @remarks
   * Algorithm: the repository's `MATERIALIZED` CTE claim — the head for `live` (and `messages` with
   * `FAIR_SENDING_ENABLED` off), the head of a conversation for `messages` with it on
   * (fix-dm-engine-hardening WH2, read at each claim: one head per (account, contact), the
   * conversations in `heldBackContactInstagramUserIds` left out), the oldest free row `SKIP LOCKED`
   * for `comments` (S11) — in one short unit. Failure modes: none of its own. Side effects: updates
   * at most one row.
   */
  async claimNextEvent({
    scope,
    channelAccount,
    intakeGroup,
    heldBackContactInstagramUserIds,
    maxProcessingAttempts,
    claimLeaseMinutes,
    retryAfterMinutes,
  }: InstagramWebhookEventAccountTarget & {
    intakeGroup: InstagramWebhookEventIntakeGroup;
    /** The conversations (by contact) the job leaves for its retry (WH2; per-conversation only). */
    heldBackContactInstagramUserIds?: readonly (string | null)[] | undefined;
    maxProcessingAttempts: number;
    claimLeaseMinutes: number;
    retryAfterMinutes: number;
  }): Promise<InstagramWebhookEventClaimResult | null> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.eventRepository.claimOldestWaitingEvent({
          ...channelAccount,
          intakeGroup,
          claimOrder: instagramWebhookEventClaimOrder(intakeGroup),
          heldBackContactInstagramUserIds: heldBackContactInstagramUserIds ?? [],
          maxProcessingAttempts,
          claimLeaseMinutes,
          retryAfterMinutes,
        }),
    });
  }

  /**
   * How many of her message events (echoes aside) the account saved since `since` — the inbound
   * flood count (WH16, P63).
   *
   * @remarks
   * Algorithm: one indexed count in the caller's scope. Failure modes: none of its own. Side
   * effects: none.
   */
  async countContactMessageEventsSince({
    scope,
    channelAccount,
    contactInstagramUserId,
    since,
    before,
    upToEventId,
  }: InstagramWebhookEventAccountTarget & {
    contactInstagramUserId: string;
    since: Date;
    /** The window's exclusive end (fix-dm-engine-hardening WH1); absent — no end. */
    before?: Date | undefined;
    /** The last event that counts, inclusive — a batch saved in one instant (fix-inbound-flood-window). */
    upToEventId?: number | undefined;
  }): Promise<number> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.eventRepository.countContactMessageEventsSince({
          ...channelAccount,
          contactInstagramUserId,
          since,
          before,
          upToEventId,
        }),
    });
  }

  /**
   * Whether she took this message back in the last
   * {@link INSTAGRAM_WEBHOOK_UNSEND_MARKER_HOURS} hours (fix-dm-engine-hardening WH5): the unsend's
   * key `unsend:<mid>` saved on the account since then — the marker that keeps a message arriving
   * after its unsend from starting anything.
   *
   * @remarks
   * Algorithm: one read of the key table's latest `received_at` for that key over the days the
   * window spans, compared with the database's clock. Failure modes: none of its own. Side
   * effects: none.
   */
  async hasRecentUnsend({
    scope,
    channelAccount,
    instagramMessageId,
  }: InstagramWebhookEventAccountTarget & { instagramMessageId: string }): Promise<boolean> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const now = await this.eventRepository.readDatabaseNow();
        const since = new Date(now.getTime() - INSTAGRAM_WEBHOOK_UNSEND_MARKER_HOURS * 3_600_000);
        const receivedAt = await this.eventKeyRepository.findLatestKeyReceivedAt({
          ...channelAccount,
          eventKey: `${INSTAGRAM_WEBHOOK_UNSEND_KEY_PREFIX}:${instagramMessageId}`,
          sinceDay: since.toISOString().slice(0, 10),
        });
        return receivedAt !== null && receivedAt.getTime() >= since.getTime();
      },
    });
  }

  /**
   * When her contact on the account was last erased, within the events' keep time
   * ({@link INSTAGRAM_WEBHOOK_EVENT_KEEP_DAYS} days) — her erasure marker's `received_at`
   * (fix-dm-engine-hardening WH6), or `null` when she was not erased.
   *
   * @remarks
   * Algorithm: one read of the key table for `erased:<her id>`. Failure modes: none of its own.
   * Side effects: none.
   */
  async findContactErasedAt({
    scope,
    channelAccount,
    contactInstagramUserId,
  }: InstagramWebhookEventAccountTarget & {
    contactInstagramUserId: string;
  }): Promise<Date | null> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const now = await this.eventRepository.readDatabaseNow();
        return this.eventKeyRepository.findLatestKeyReceivedAt({
          ...channelAccount,
          eventKey: `${INSTAGRAM_WEBHOOK_ERASED_KEY_PREFIX}:${contactInstagramUserId}`,
          sinceDay: new Date(
            now.getTime() - INSTAGRAM_WEBHOOK_EVENT_KEEP_DAYS * MILLISECONDS_PER_DAY,
          )
            .toISOString()
            .slice(0, 10),
        });
      },
    });
  }

  /**
   * The contact erase's step (CT11, `ContactErasureStep`; fix-dm-engine-hardening WH6, F30): with
   * `SCALED_SWEEPS_ENABLED`, saves her erasure marker in the erase's unit, so intake skips every
   * event of hers whose Meta time is before the erasure (`erased`) instead of starting her afresh.
   *
   * @remarks
   * Algorithm: one insert into the key table on the request's unit (`erased:<her id>`, today's day,
   * `received_at` now). Failure modes: a database error throws and rolls the whole erase back. Side
   * effects: one key row; her id is kept no longer than her stored events keep it (8 days).
   */
  async recordContactErasure({
    organizationId,
    contactId,
    instagramUserId,
  }: ContactErasureStepInput): Promise<void> {
    if (!env.SCALED_SWEEPS_ENABLED) return;
    await this.eventKeyRepository.insertErasureMarker({
      organizationId,
      contactId,
      instagramUserId,
    });
  }

  /**
   * The `mid`s of the echoes to her the account took in since `since` (WH10) — the owner's quiet
   * time drops the ones that are our own messages and starts on any other.
   *
   * @remarks
   * Algorithm: one indexed read in the caller's scope. Failure modes: none of its own. Side
   * effects: none.
   */
  async listEchoMessageIdsSince({
    scope,
    channelAccount,
    contactInstagramUserId,
    since,
  }: InstagramWebhookEventAccountTarget & {
    contactInstagramUserId: string;
    since: Date;
  }): Promise<string[]> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.eventRepository.listEchoMessageIdsSince({
          ...channelAccount,
          contactInstagramUserId,
          since,
        }),
    });
  }

  /**
   * How many events of one kind group still wait, counted up to `cap` (WH11 — a flooded account's
   * comment intake runs at the lowest priority).
   *
   * @remarks
   * Algorithm: one capped count. Failure modes: none of its own. Side effects: none.
   */
  async countWaitingEvents({
    scope,
    channelAccount,
    intakeGroup,
    cap,
  }: InstagramWebhookEventAccountTarget & {
    intakeGroup: InstagramWebhookEventIntakeGroup;
    cap: number;
  }): Promise<number> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.eventRepository.countWaitingEvents({ ...channelAccount, intakeGroup, cap }),
    });
  }

  /**
   * Marks a claimed event `processed` (WH12 step 4); `false` when the claim no longer holds. With
   * `SCALED_SWEEPS_ENABLED` and its `payload` given, the body is kept masked for 72 h (WH4, D7).
   *
   * @remarks
   * Algorithm: one guarded update. Failure modes: none of its own. Side effects: updates one row.
   */
  async markEventProcessed({
    scope,
    claim,
    payload = null,
  }: InstagramWebhookEventClaimTarget & DoneEventPayload): Promise<boolean> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.eventRepository.markProcessed({ ...claim, maskedPayload: maskedPayloadOf(payload) }),
    });
  }

  /**
   * Keeps why the run engine started or moved nothing for a processed event — its
   * `ignored_reason` (fix-instagram-automation-test-run WH1); `false` when the row is not this
   * claim's processed event.
   *
   * @remarks
   * Algorithm: one guarded update, called in the event's own unit after the engine (the
   * `processed` mark is that unit's first statement, so the reason cannot ride on it). Failure
   * modes: none of its own. Side effects: updates one row.
   */
  async recordEventIgnoredReason({
    scope,
    claim,
    ignoredReason,
  }: InstagramWebhookEventClaimTarget & {
    ignoredReason: AutomationRunIgnoredReason;
  }): Promise<boolean> {
    return withAppDatabaseContext({
      scope,
      callback: () => this.eventRepository.recordIgnoredReason({ ...claim, ignoredReason }),
    });
  }

  /**
   * Marks a claimed event `skipped` with its reason (WH12 step 2); `false` when the claim no longer
   * holds. With `SCALED_SWEEPS_ENABLED` and its `payload` given, the body is kept masked for 72 h
   * (WH4, D7).
   *
   * @remarks
   * Algorithm: one guarded update. Failure modes: none of its own. Side effects: updates one row.
   */
  async markEventSkipped({
    scope,
    claim,
    skipReason,
    payload = null,
  }: InstagramWebhookEventClaimTarget &
    DoneEventPayload & {
      skipReason: InstagramWebhookEventSkipReason;
    }): Promise<boolean> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.eventRepository.markSkipped({
          ...claim,
          skipReason,
          maskedPayload: maskedPayloadOf(payload),
        }),
    });
  }

  /**
   * Marks a claimed event `failed` with a code and a short reason (WH14); `false` when the claim no
   * longer holds.
   *
   * @remarks
   * Algorithm: one guarded update. Failure modes: none of its own. Side effects: updates one row.
   */
  async markEventFailed({
    scope,
    claim,
    errorMessage,
    retryAfterMinutes,
  }: InstagramWebhookEventClaimTarget & {
    errorMessage: string;
    /** The hourly retry (WH12): `next_attempt_at` this many minutes later; `null` for a refusal. */
    retryAfterMinutes: number | null;
  }): Promise<boolean> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.eventRepository.markFailed({ ...claim, errorMessage, retryAfterMinutes }),
    });
  }

  /**
   * Gives a claim back so the next run claims the event at once (WH14): an outage — Postgres
   * unreachable, no worker database slot (fix-intake-slot-try), an Instagram outage — gives its
   * attempt back too; a temporary failure (`isAttemptSpent`) keeps it and only ends the lease.
   * `false` when the claim no longer holds.
   *
   * @remarks
   * Algorithm: one guarded update. Failure modes: none of its own. Side effects: updates one row.
   */
  async releaseEventClaim({
    scope,
    claim,
    isAttemptSpent = false,
  }: InstagramWebhookEventClaimTarget & {
    /** `true` keeps the claim's attempt (a temporary failure); default `false` (an outage or a slot shortage). */
    isAttemptSpent?: boolean;
  }): Promise<boolean> {
    return withAppDatabaseContext({
      scope,
      callback: () => this.eventRepository.releaseClaim({ ...claim, isAttemptSpent }),
    });
  }
}
