import { createHash, timingSafeEqual } from 'node:crypto';
import {
  type OrganizationPrincipalDatabaseScope,
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { recordInstagramWebhookUnknownAccountEntry } from '@/infrastructure/observability/metrics/prometheus-metrics.js';
import {
  type WorkerDatabaseSlotLimiter,
  getWorkerDatabaseSlotLimiter,
  toDatabaseSlotRunner,
} from '@/infrastructure/queue/worker-runtime/worker-database-slot-limiter.js';
import { getEnv } from '@/shared/config/env.config.js';
import {
  INSTAGRAM_WEBHOOK_ENTRY_STORE_CONCURRENCY,
  INSTAGRAM_WEBHOOK_ORGANIZATION_LOOKUP_SLOT_LIMITER_NAME,
  INSTAGRAM_WEBHOOK_STORE_ORGANIZATION_SLOTS,
  INSTAGRAM_WEBHOOK_STORE_POOL_SHARE_DIVISOR,
  INSTAGRAM_WEBHOOK_STORE_SLOT_LIMITER_NAME,
  INSTAGRAM_WEBHOOK_STORE_TIMEOUT_MS,
} from '@/shared/constants/instagram.constants.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { cleanStorableJson } from '@/shared/utils/text/storable-text.util.js';
import type { InstagramAccountService } from '@/domains/app/sub-domains/instagram-account/instagram-account.service.js';
import type { InstagramWebhookAccountState } from '@/domains/app/sub-domains/instagram-account/instagram-account.types.js';
import { shouldRecordInstagramMessagesWebhookSeen } from '@/domains/app/sub-domains/instagram-account/instagram-messages-webhook-watch.util.js';
import {
  INSTAGRAM_SWITCH_OFF_TAKEN_IN_EVENT_KINDS,
  INSTAGRAM_MESSAGING_EVENT_KINDS,
  INSTAGRAM_WEBHOOK_EVENT_INTAKE_GROUPS,
  type InstagramWebhookEventIntakeGroup,
  type InstagramWebhookEventSkipReason,
} from './instagram-webhook-event/instagram-webhook-event.constants.js';
import type { InstagramWebhookEventRow } from './instagram-webhook-event/instagram-webhook-event.repository.js';
import type { InstagramWebhookEventService } from './instagram-webhook-event/instagram-webhook-event.service.js';
import {
  INSTAGRAM_WEBHOOK_OBJECT,
  INSTAGRAM_WEBHOOK_SUBSCRIBE_MODE,
} from './instagram-webhook.constants.js';
import { readMetaWebhookSettings } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-signature.js';
import { InstagramWebhookDeliveryDto, InstagramWebhookEntryDto } from './instagram-webhook.dto.js';
import {
  type ClassifiedInstagramWebhookEvent,
  type InstagramWebhookEntryItem,
  classifyInstagramWebhookItem,
  listInstagramWebhookEntryItems,
  readInstagramWebhookUserId,
} from './instagram-webhook-event-classifier.util.js';
import {
  instagramWebhookNotConfiguredError,
  invalidWebhookVerifyTokenError,
  toInstagramWebhookStoreFailure,
} from './instagram-webhook-error.util.js';
import {
  type InstagramOwnSentMessageLookup,
  type InstagramWebhookIntakeEnqueue,
  type InstagramWebhookDeliveryInput,
  type InstagramWebhookDeliveryResult,
  type InstagramWebhookSubscriptionCheck,
  NO_OWN_SENT_MESSAGES,
} from './instagram-webhook.types.js';

/** What storing one delivery entry came to (the delivery's counts add these up). */
type EntryOutcome =
  | { outcome: 'dropped' }
  | { outcome: 'unknown_account' }
  | {
      outcome: 'stored';
      storedEventCount: number;
      duplicateEventCount: number;
      droppedEventCount: number;
    };

/**
 * Whether the presented verify token equals the expected one — compared in constant time over the
 * two values' SHA-256 digests, so neither the content nor the length leaks (WH4).
 */
function isVerifyTokenEqual({
  presentedToken,
  expectedToken,
}: {
  presentedToken: string;
  expectedToken: string;
}): boolean {
  const presentedDigest = createHash('sha256').update(presentedToken, 'utf8').digest();
  const expectedDigest = createHash('sha256').update(expectedToken, 'utf8').digest();
  return timingSafeEqual(presentedDigest, expectedDigest);
}

/**
 * The status an event is born with (WH3): the kind's own skip reason first (WH8), then the
 * automation switch off (`automation_disabled`) — except a kind the team inbox reads, a comment or
 * a mention, taken in with automations off (I-D22, feat-instagram-engage IC1, IM1); `null` saves it
 * `received` — an `error` account's events too, so its messages wait in its stopped lanes until the
 * owner reconnects (WH3).
 */
function storedSkipReason({
  event,
  account,
}: {
  event: ClassifiedInstagramWebhookEvent;
  account: InstagramWebhookAccountState;
}): InstagramWebhookEventSkipReason | null {
  if (event.kindSkipReason !== null) return event.kindSkipReason;
  if (
    !(account.isAutomationEnabled || INSTAGRAM_SWITCH_OFF_TAKEN_IN_EVENT_KINDS.has(event.eventKind))
  ) {
    return 'automation_disabled';
  }
  return null;
}

/**
 * Runs one entry's store unit (the organization's) in a slot of the process's store limiter — or,
 * flag off, as it is (the whole entry already holds its slot).
 */
type StoreSlotRunner = <T>(input: {
  organizationPublicId: string;
  callback: () => Promise<T>;
}) => Promise<T>;

/** Flag off: the entry took its slot before anything else (today's first-come store). */
const RUN_IN_HELD_SLOT: StoreSlotRunner = ({ callback }) => callback();

/** Runs one entry's organization lookup — in a lookup slot with the fair store, else as it is. */
type LookupSlotRunner = <T>(callback: () => Promise<T>) => Promise<T>;

/**
 * The webhook store's slot count (P262; fix-dm-engine-hardening WH3, D20): 8 — with
 * `FAIR_SENDING_ENABLED` at most a quarter of the HTTP pool (`DATABASE_POOL_MAX / 4`, at least 1).
 */
function webhookStoreSlotSize(): number {
  const environment = getEnv();
  if (!environment.FAIR_SENDING_ENABLED) return INSTAGRAM_WEBHOOK_ENTRY_STORE_CONCURRENCY;
  return Math.max(
    1,
    Math.min(
      INSTAGRAM_WEBHOOK_ENTRY_STORE_CONCURRENCY,
      Math.floor(environment.DATABASE_POOL_MAX / INSTAGRAM_WEBHOOK_STORE_POOL_SHARE_DIVISOR),
    ),
  );
}

/**
 * The process's one webhook-store limiter (P262; fix-dm-engine-hardening WH3, D20):
 * {@link webhookStoreSlotSize} slots, at most {@link INSTAGRAM_WEBHOOK_STORE_ORGANIZATION_SLOTS}
 * per organization. The size is fixed when the process first stores an entry.
 */
function webhookStoreSlotLimiter(): WorkerDatabaseSlotLimiter {
  return getWorkerDatabaseSlotLimiter({
    name: INSTAGRAM_WEBHOOK_STORE_SLOT_LIMITER_NAME,
    size: webhookStoreSlotSize(),
    organizationLimit: INSTAGRAM_WEBHOOK_STORE_ORGANIZATION_SLOTS,
  });
}

/**
 * The process's one limiter for the fair store's organization lookups (fix-dm-engine-hardening
 * WH3): as many slots as the store, no per-organization cap — the lookup's read holds a connection
 * before its entry takes a store slot, so it is capped on its own. The size is fixed when the
 * process first looks an organization up.
 */
function webhookOrganizationLookupSlotLimiter(): WorkerDatabaseSlotLimiter {
  return getWorkerDatabaseSlotLimiter({
    name: INSTAGRAM_WEBHOOK_ORGANIZATION_LOOKUP_SLOT_LIMITER_NAME,
    size: webhookStoreSlotSize(),
  });
}

/** Keeps the first event of each key — an item Meta repeats inside one entry is stored once. */
function firstEventPerKey(
  events: readonly ClassifiedInstagramWebhookEvent[],
): ClassifiedInstagramWebhookEvent[] {
  const seenKeys = new Set<string>();
  return events.filter((event) => {
    if (seenKeys.has(event.eventKey)) return false;
    seenKeys.add(event.eventKey);
    return true;
  });
}

/** The kind groups among the rows this save inserted `received`, in the groups' fixed order (WH5). */
function receivedIntakeGroupsOf(
  rows: readonly InstagramWebhookEventRow[],
): InstagramWebhookEventIntakeGroup[] {
  const groups = new Set(
    rows.filter((row) => row.status === 'received').map((row) => row.intake_group),
  );
  return INSTAGRAM_WEBHOOK_EVENT_INTAKE_GROUPS.filter((group) => groups.has(group));
}

/**
 * Runs `storeOne` over a delivery's entries, at most
 * {@link INSTAGRAM_WEBHOOK_ENTRY_STORE_CONCURRENCY} accounts at once (and `storeOne` takes a slot of
 * the process-wide limiter of the same size, so every delivery in flight shares it): the entries of one account
 * (the same `entry.id`) one after another in delivery order; an entry without a readable id on its
 * own. `storeOne` never throws (it records its failure).
 */
async function storeEntriesByAccount({
  entries,
  storeOne,
}: {
  entries: readonly unknown[];
  storeOne: (entry: { entryIndex: number; rawEntry: unknown }) => Promise<void>;
}): Promise<void> {
  const accountQueues = new Map<string, Array<{ entryIndex: number; rawEntry: unknown }>>();
  for (const [entryIndex, rawEntry] of entries.entries()) {
    const entryId =
      typeof rawEntry === 'object' && rawEntry !== null
        ? readInstagramWebhookUserId((rawEntry as { id?: unknown }).id)
        : null;
    const queueKey = entryId ?? `entry:${entryIndex}`;
    const queue = accountQueues.get(queueKey) ?? [];
    queue.push({ entryIndex, rawEntry });
    accountQueues.set(queueKey, queue);
  }
  const queues = [...accountQueues.values()];
  let nextQueue = 0;
  const runner = async () => {
    while (nextQueue < queues.length) {
      const queue = queues[nextQueue] ?? [];
      nextQueue += 1;
      for (const entry of queue) await storeOne(entry);
    }
  };
  const runnerCount = Math.min(INSTAGRAM_WEBHOOK_ENTRY_STORE_CONCURRENCY, queues.length);
  await Promise.all(Array.from({ length: runnerCount }, runner));
}

/**
 * The Instagram webhook receiver (feat-instagram-dm-sending routes-final § 5.A, routes 60–61):
 * Meta's subscription check, and the save of each delivered event before Meta gets its answer — it
 * saves only; intake per kind decides later (WH5, ROUTE row R38).
 *
 * @remarks
 * Algorithm:
 * - Route 60 (WH4): the Meta webhook verify token must be set (`503`); `hub.mode` must be
 *   `subscribe` and `hub.verify_token` equal the setting in constant time (`400`); the challenge
 *   is then returned as received.
 * - Route 61 (WH9), after the ingress plugin checked `X-Hub-Signature-256` with the Meta app
 *   secret (step 1): a body that is not a readable delivery, or whose `object` is not `instagram`,
 *   is logged and saved nowhere. Each `entry[]` is then handled on its own, its text cleaned first
 *   of what Postgres refuses (NUL and lone surrogates, D53): its Instagram user id (digits; else the
 *   entry is dropped with a log line), instagram-account's resolver for the organization (step 4 —
 *   `null`: an account no organization holds or a revoked one, logged and counted, never saved,
 *   WH3) — up to {@link INSTAGRAM_WEBHOOK_ENTRY_STORE_CONCURRENCY} accounts at once, one account's
 *   entries in delivery order, each in a slot of the process's store limiter (P262; with
 *   `FAIR_SENDING_ENABLED`, fix-dm-engine-hardening WH3 / D20: the organization is resolved first
 *   — the lookup in a slot of its own lookup limiter, as many slots as the store and no
 *   per-organization cap, so lookups waiting for store slots never take more connections than
 *   that — then its store unit takes a slot of a store capped at a quarter of the HTTP pool, at most
 *   {@link INSTAGRAM_WEBHOOK_STORE_ORGANIZATION_SLOTS} per organization, organizations in turn) —
 *   then **one unit of work** in that organization's `PRINCIPAL_SCOPE.VERIFIED` scope whose
 *   first statement caps every statement at {@link INSTAGRAM_WEBHOOK_STORE_TIMEOUT_MS} (WH2): the
 *   account's state, every item classified (step 2 — a read receipt is dropped), the echoes of our
 *   own sent messages dropped through the {@link InstagramOwnSentMessageLookup} (step 3, WHQ1), the
 *   rest born `received` or `skipped` with its reason and handed to 5.B's store function
 *   (`recordReceivedEvents`: the 8-day replay guard, the keys first, then the events of only the new
 *   keys — steps 5–6), then the commit (step 7).
 * - After each commit (step 8), through the wired {@link InstagramWebhookIntakeEnqueue} (the app
 *   container's `enqueueInstagramWebhookIntake`): one intake job per kind group that got `received`
 *   events (`intake-messages`, `intake-live`, `intake-comments`, WH5); the rows stay `received`
 *   (S25, P97 — no `queued` update).
 *
 * Failure modes:
 * - `503 instagram_webhook_not_configured`, `400 invalid_webhook_verify_token` (route 60).
 * - A store failure never stops the delivery's other entries (other organizations'): each is
 *   handled, then the first failure is thrown — the answer is `500` / `503`, never `200`, so Meta
 *   delivers again and the part already saved is a repeat (D53). A unit over its time — a statement
 *   or lock wait cancelled — is a `503` (WH2, {@link toInstagramWebhookStoreFailure}), as is an
 *   entry that found no store slot within 2 s (the store full, or its organization at its 2 —
 *   WH3) or, with the fair store, no organization-lookup slot within 2 s; Postgres down is the error handler's `503`. Nothing is kept anywhere else meanwhile — no Redis buffer
 *   (P32). A failed intake add is only logged.
 *
 * Side effects:
 * - Writes `app.instagram_webhook_event_keys` and `app.instagram_webhook_events` only, through
 *   `InstagramWebhookEventService` (WH1). Log lines and the
 *   `instagram_webhook_unknown_account_entries_total` metric. No audit entry, no `*_by_user_id` —
 *   nobody signed in acts here (WH6).
 *
 * Notes:
 * - Logs carry the request id, Instagram ids, public ids and counts — never the payload, message or
 *   comment text, emails or phone numbers (WH6, K7).
 * - Taking the saved events in is intake's (`workers/instagram-webhook-intake.processor.ts`,
 *   intake per kind); this service stops at the save and the enqueue hook.
 */
export class InstagramWebhookService {
  constructor(
    private readonly accountService: InstagramAccountService,
    private readonly eventService: InstagramWebhookEventService,
    /** The intake enqueue; without one (a unit test) no intake job is added. */
    private readonly enqueueIntake?: InstagramWebhookIntakeEnqueue,
    /** The own-message lookup (WH9 step 3); sub-domain 6's from ROUTE row R19, none before. */
    private readonly findOwnSentMessageIds: InstagramOwnSentMessageLookup = NO_OWN_SENT_MESSAGES,
  ) {}

  /**
   * Meta's subscription check (route 60, WH4): returns the challenge to echo as `text/plain`.
   *
   * @remarks
   * Algorithm: the setting first (unset → `503`), then the mode and the token — both checked, the
   * token in constant time, so a wrong mode costs what a wrong token does. Failure modes:
   * `503 instagram_webhook_not_configured`; `400 invalid_webhook_verify_token`. Side effects: none.
   */
  verifySubscription({ mode, verifyToken, challenge }: InstagramWebhookSubscriptionCheck): string {
    const expectedToken = readMetaWebhookSettings().verifyToken;
    if (!expectedToken) {
      throw instagramWebhookNotConfiguredError();
    }
    const isTokenEqual = isVerifyTokenEqual({ presentedToken: verifyToken, expectedToken });
    if (mode !== INSTAGRAM_WEBHOOK_SUBSCRIBE_MODE || !isTokenEqual) {
      throw invalidWebhookVerifyTokenError();
    }
    return challenge;
  }

  /**
   * Saves a signed delivery's events (route 61, WH9) — each once, before Meta gets its answer —
   * and returns what it saved, in counts.
   *
   * @remarks
   * Algorithm: as the class describes for route 61; each entry is stored in its own unit of work,
   * whatever happened to the others — up to {@link INSTAGRAM_WEBHOOK_ENTRY_STORE_CONCURRENCY}
   * accounts at once, one account's entries one after another in delivery order; with
   * `FAIR_SENDING_ENABLED` (read per delivery, WH3) each store unit waits for a slot of its own
   * organization (at most {@link INSTAGRAM_WEBHOOK_STORE_ORGANIZATION_SLOTS}), its organization
   * lookup first in a slot of the lookup limiter (as many as the store). Failure modes:
   * after every entry, the failure of the first failed entry (in delivery order) is thrown (the answer is not `200`); each is one error log line — the
   * request id, the entry's place and the error's name. Side effects: inserts events; log lines; the
   * unknown-account metric; the intake enqueue per kind group.
   */
  async receiveDelivery({
    body,
    requestId,
  }: InstagramWebhookDeliveryInput): Promise<InstagramWebhookDeliveryResult> {
    const result: InstagramWebhookDeliveryResult = {
      ignoredBecause: null,
      entryCount: 0,
      droppedEntryCount: 0,
      unknownAccountEntryCount: 0,
      failedEntryCount: 0,
      storedEventCount: 0,
      duplicateEventCount: 0,
      droppedEventCount: 0,
    };
    const delivery = InstagramWebhookDeliveryDto.safeParse(body);
    if (!delivery.success) {
      logger.warn({ requestId }, 'instagram.webhook.unreadable_body');
      return { ...result, ignoredBecause: 'unreadable_body' };
    }
    if (delivery.data.object !== INSTAGRAM_WEBHOOK_OBJECT) {
      logger.warn({ requestId }, 'instagram.webhook.unsupported_object');
      return { ...result, ignoredBecause: 'unsupported_object' };
    }

    result.entryCount = delivery.data.entry.length;
    const failures: Array<{ entryIndex: number; failure: unknown }> = [];
    // WH3 (read at each delivery): fair — each store unit takes its slot by its organization once
    // resolved; else the whole entry takes a first-come slot, as before.
    const isFairStore = getEnv().FAIR_SENDING_ENABLED === true;
    const limiter = webhookStoreSlotLimiter();
    // WH3: fair, the organization lookup runs before the store slot — so in a lookup slot of its
    // own (a `result`-class unit: it may use every slot); flag off it is inside the entry's slot.
    const runInLookupSlot: LookupSlotRunner = toDatabaseSlotRunner({
      limiter: isFairStore ? webhookOrganizationLookupSlotLimiter() : null,
      priority: 'result',
    });
    const runInStoreSlot: StoreSlotRunner = isFairStore
      ? ({ organizationPublicId, callback }) =>
          limiter.runInSlot({
            callback,
            // K5: the store is a save — the class that may use every slot of its limiter.
            priority: 'result',
            organizationKey: organizationPublicId,
          })
      : RUN_IN_HELD_SLOT;
    const storeOne = async ({
      entryIndex,
      rawEntry,
    }: {
      entryIndex: number;
      rawEntry: unknown;
    }) => {
      try {
        // One process-wide cap across every delivery in flight, not only this one (P262): each
        // unit holds one connection of the HTTP pool, so a burst of deliveries cannot take it all.
        const storeThisEntry = () =>
          this.storeEntry({
            rawEntry: cleanStorableJson(rawEntry),
            entryIndex,
            requestId,
            runInLookupSlot,
            runInStoreSlot,
          });
        const entryOutcome = isFairStore
          ? await storeThisEntry()
          : await limiter.runInSlot({ callback: storeThisEntry });
        if (entryOutcome.outcome === 'dropped') result.droppedEntryCount += 1;
        else if (entryOutcome.outcome === 'unknown_account') result.unknownAccountEntryCount += 1;
        else {
          result.storedEventCount += entryOutcome.storedEventCount;
          result.duplicateEventCount += entryOutcome.duplicateEventCount;
          result.droppedEventCount += entryOutcome.droppedEventCount;
        }
      } catch (error) {
        // D53: one entry is one organization's — its failure must not cost the others their events.
        failures.push({ entryIndex, failure: toInstagramWebhookStoreFailure(error) });
        result.failedEntryCount += 1;
        logger.error(
          {
            requestId,
            entryIndex,
            errorName: error instanceof Error ? error.name : typeof error,
          },
          'instagram.webhook.entry_store_failed',
        );
      }
    };
    await storeEntriesByAccount({ entries: delivery.data.entry, storeOne });
    logger.info({ requestId, ...result }, 'instagram.webhook.delivery_received');
    failures.sort((left, right) => left.entryIndex - right.entryIndex);
    const firstFailure = failures[0];
    if (firstFailure !== undefined) throw firstFailure.failure;
    return result;
  }

  /**
   * One `entry[]` item (its text already cleaned): resolve its organization — through
   * `runInLookupSlot` (WH3: a lookup slot with the fair store) — then store its events in that
   * organization's unit — through `runInStoreSlot` (WH3: the organization's store slot).
   */
  private async storeEntry({
    rawEntry,
    entryIndex,
    requestId,
    runInLookupSlot,
    runInStoreSlot,
  }: {
    rawEntry: unknown;
    entryIndex: number;
    requestId: string;
    runInLookupSlot: LookupSlotRunner;
    runInStoreSlot: StoreSlotRunner;
  }): Promise<EntryOutcome> {
    const entry = InstagramWebhookEntryDto.safeParse(rawEntry);
    const instagramUserId = entry.success ? readInstagramWebhookUserId(entry.data.id) : null;
    if (!entry.success || instagramUserId === null) {
      logger.warn({ requestId, entryIndex }, 'instagram.webhook.entry_without_account_id');
      return { outcome: 'dropped' };
    }
    const { items, droppedItemCount } = listInstagramWebhookEntryItems(entry.data);
    if (droppedItemCount > 0) {
      logger.warn(
        { requestId, instagramUserId, droppedItemCount },
        'instagram.webhook.items_not_objects',
      );
    }
    if (items.length === 0) {
      if (Array.isArray(entry.data.changed_fields)) {
        // The app's webhook "Include values" is off: Meta named the fields, not what changed —
        // nothing to save (a dashboard setting; the field names only, never a value).
        logger.warn({ requestId, instagramUserId }, 'instagram.webhook.entry_without_values');
      }
      return {
        outcome: 'stored',
        storedEventCount: 0,
        duplicateEventCount: 0,
        droppedEventCount: 0,
      };
    }

    const organizationPublicId = await runInLookupSlot(() =>
      this.accountService.resolveOrganizationPublicIdForInstagramUser(instagramUserId),
    );
    if (organizationPublicId === null) {
      return this.recordUnknownAccount({ requestId, instagramUserId, eventCount: items.length });
    }

    // WH9: a signed Meta delivery is a flow-proved id — the resolver named the organization.
    const scope = PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId });
    const stored = await runInStoreSlot({
      organizationPublicId,
      callback: () =>
        this.storeEntryEvents({
          scope,
          instagramUserId,
          items,
          entryTime: entry.data.time,
          requestId,
        }),
    });
    if (stored === null) {
      return this.recordUnknownAccount({ requestId, instagramUserId, eventCount: items.length });
    }

    const { account, eventCount, receivedIntakeGroups, storedEventCount, droppedEventCount } =
      stored;
    logger.info(
      {
        requestId,
        instagramUserId,
        organizationPublicId,
        channelAccountPublicId: account.instagramAccountPublicId,
        eventCount,
        storedEventCount,
        droppedEventCount,
        receivedIntakeGroups,
      },
      'instagram.webhook.entry_stored',
    );
    await this.enqueueIntakeBestEffort({ scope, account, receivedIntakeGroups, requestId });
    return {
      outcome: 'stored',
      storedEventCount,
      duplicateEventCount: eventCount - storedEventCount,
      droppedEventCount,
    };
  }

  /**
   * One unit of work in the organization's verified scope (WH9 steps 2–7): the statement cap first
   * (WH2), the account's state, every item classified, read receipts and our own echoes dropped,
   * the rest handed to the store function. `null` when the organization holds no live account with
   * this Instagram user id any more.
   */
  private async storeEntryEvents({
    scope,
    instagramUserId,
    items,
    entryTime,
    requestId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    instagramUserId: string;
    items: readonly InstagramWebhookEntryItem[];
    entryTime: unknown;
    requestId: string;
  }): Promise<{
    account: InstagramWebhookAccountState;
    eventCount: number;
    storedEventCount: number;
    droppedEventCount: number;
    receivedIntakeGroups: InstagramWebhookEventIntakeGroup[];
  } | null> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        await this.eventService.limitStoreStatementTime({
          scope,
          milliseconds: INSTAGRAM_WEBHOOK_STORE_TIMEOUT_MS,
        });
        const account = await this.accountService.findWebhookAccountState({
          scope,
          instagramUserId,
        });
        if (account === null) return null;
        const channelAccount = {
          organizationId: account.instagramAccount.organizationId,
          channelAccountId: account.channelAccountId,
        };
        // Under Unified Login the id send URLs take is the Instagram user id (2.A IA8).
        const accountIds = { instagramUserId: account.instagramUserId };
        const classified = items.flatMap((entryItem) => {
          const event = classifyInstagramWebhookItem({ ...entryItem, accountIds, entryTime });
          return event === null ? [] : [event];
        });
        await this.recordMessagesWebhookSeen({ scope, account, events: classified, requestId });
        await this.recordHandoffNotices({ scope, channelAccount, events: classified });
        const ownSentMessageIds = await this.readOwnSentMessageIds({
          scope,
          channelAccount,
          events: classified,
        });
        const kept = classified.filter(
          (event) =>
            event.echoMessageId === undefined || !ownSentMessageIds.has(event.echoMessageId),
        );
        const events = firstEventPerKey(kept);
        const rows = await this.eventService.recordReceivedEvents({
          scope,
          channelAccount,
          requestId,
          events: events.map((event) => ({
            instagramUserId,
            contactInstagramUserId: event.contactInstagramUserId,
            eventKind: event.eventKind,
            eventKey: event.eventKey,
            skipReason: storedSkipReason({ event, account }),
            payload: event.payload,
            occurredAt: event.occurredAt,
          })),
        });
        return {
          account,
          eventCount: events.length,
          storedEventCount: rows.length,
          droppedEventCount: items.length - kept.length,
          receivedIntakeGroups: receivedIntakeGroupsOf(rows),
        };
      },
    });
  }

  /**
   * feat-never-silent RG3: a Meta Business Agent hand-off notice in the entry moves the account's
   * routing fact (`routing_owned_elsewhere_at` to the notice's time, its reason kept), in the entry's
   * unit — the notice itself is still saved skipped (`unsupported`) and never starts an automation.
   */
  private async recordHandoffNotices({
    scope,
    channelAccount,
    events,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    channelAccount: { organizationId: number; channelAccountId: number };
    events: readonly ClassifiedInstagramWebhookEvent[];
  }): Promise<void> {
    const notices = events.filter((event) => event.handoffReason !== undefined);
    const latest = notices.reduce<ClassifiedInstagramWebhookEvent | null>(
      (newest, event) =>
        newest === null || (event.occurredAt?.getTime() ?? 0) >= (newest.occurredAt?.getTime() ?? 0)
          ? event
          : newest,
      null,
    );
    if (latest === null) return;
    await this.accountService.recordRoutingOwnedElsewhere({
      scope,
      channelAccount,
      at: latest.occurredAt ?? new Date(),
      handoffReason: latest.handoffReason,
    });
  }

  /**
   * P358: the entry carried a messaging item (our own echoes included — they arrive by the same
   * `messages` webhook), so the account's messaging webhooks work — the seen mark moves (at most
   * hourly) and a missing-messages flag of the subscription check is emptied, in the entry's unit.
   */
  private async recordMessagesWebhookSeen({
    scope,
    account,
    events,
    requestId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    account: InstagramWebhookAccountState;
    events: readonly ClassifiedInstagramWebhookEvent[];
    requestId: string;
  }): Promise<void> {
    if (!events.some((event) => INSTAGRAM_MESSAGING_EVENT_KINDS.has(event.eventKind))) return;
    const shouldRecord = shouldRecordInstagramMessagesWebhookSeen({
      messagesWebhookSeenAt: account.messagesWebhookSeenAt,
      isMessagesWebhookMissing: account.isMessagesWebhookMissing,
      now: new Date(),
    });
    if (!shouldRecord) return;
    await this.accountService.recordMessagesWebhookSeen({
      scope,
      instagramAccount: account.instagramAccount,
    });
    if (account.isMessagesWebhookMissing) {
      logger.info(
        { requestId, channelAccountPublicId: account.instagramAccountPublicId },
        'app.instagram_account.messages_webhook_restored',
      );
    }
  }

  /**
   * The echoes' `mid`s the own-message lookup knows as our sent messages (WH9 step 3) — no lookup
   * when the entry holds no echo.
   */
  private async readOwnSentMessageIds({
    scope,
    channelAccount,
    events,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    channelAccount: { organizationId: number; channelAccountId: number };
    events: readonly ClassifiedInstagramWebhookEvent[];
  }): Promise<ReadonlySet<string>> {
    const messageIds = events.flatMap((event) =>
      event.echoMessageId === undefined ? [] : [event.echoMessageId],
    );
    if (messageIds.length === 0) return new Set<string>();
    return this.findOwnSentMessageIds({ scope, channelAccount, messageIds });
  }

  /**
   * An entry for an account no organization holds, or a revoked one (WH3): one log line (the
   * Instagram user id and the event count, never the payload) and the metric; nothing stored.
   */
  private recordUnknownAccount({
    requestId,
    instagramUserId,
    eventCount,
  }: {
    requestId: string;
    instagramUserId: string;
    eventCount: number;
  }): EntryOutcome {
    logger.info({ requestId, instagramUserId, eventCount }, 'instagram.webhook.unknown_account');
    recordInstagramWebhookUnknownAccountEntry();
    return { outcome: 'unknown_account' };
  }

  /**
   * After the entry's commit (WH9 step 8): one intake job per kind group that got `received` events
   * (WH5). The rows stay `received` (S25, P97: no `queued` update). Without an enqueue, or with
   * nothing `received`, it does nothing; a failed add is logged and left to the stuck-event pick-up
   * (WH17) — it never fails Meta's answer.
   */
  private async enqueueIntakeBestEffort({
    scope,
    account,
    receivedIntakeGroups,
    requestId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    account: InstagramWebhookAccountState;
    receivedIntakeGroups: readonly InstagramWebhookEventIntakeGroup[];
    requestId: string;
  }): Promise<void> {
    if (this.enqueueIntake === undefined) return;
    for (const intakeKind of receivedIntakeGroups) {
      try {
        await this.enqueueIntake({
          organizationPublicId: scope.organizationPublicId,
          channelAccountPublicId: account.instagramAccountPublicId,
          intakeKind,
          requestId,
        });
      } catch (error) {
        logger.warn(
          {
            requestId,
            channelAccountPublicId: account.instagramAccountPublicId,
            intakeKind,
            errorName: error instanceof Error ? error.name : typeof error,
          },
          'instagram.webhook.intake_enqueue_failed',
        );
      }
    }
  }
}
