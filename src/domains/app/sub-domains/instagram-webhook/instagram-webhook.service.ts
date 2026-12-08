import { createHash, timingSafeEqual } from 'node:crypto';
import {
  type OrganizationPrincipalDatabaseScope,
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import {
  recordInstagramWebhookEntryStoreRefused,
  recordInstagramWebhookUnknownAccountEntry,
} from '@/infrastructure/observability/metrics/prometheus-metrics.js';
import {
  type WorkerDatabaseSlotLimiter,
  getWorkerDatabaseSlotLimiter,
  toDatabaseSlotRunner,
} from '@/infrastructure/queue/worker-runtime/worker-database-slot-limiter.js';
import { retryWithBackoff } from '@/infrastructure/resilience/retry-with-backoff.util.js';
import { getEnv } from '@/shared/config/env.config.js';
import { ServiceUnavailableError } from '@/shared/errors/index.js';
import {
  INSTAGRAM_WEBHOOK_ENTRY_STORE_CONCURRENCY,
  INSTAGRAM_WEBHOOK_ORGANIZATION_LOOKUP_SLOT_LIMITER_NAME,
  INSTAGRAM_WEBHOOK_STORE_BATCH_EVENTS,
  INSTAGRAM_WEBHOOK_STORE_LOCK_RETRY_DELAY_MS,
  INSTAGRAM_WEBHOOK_STORE_ORGANIZATION_SLOTS,
  INSTAGRAM_WEBHOOK_STORE_POOL_SHARE_DIVISOR,
  INSTAGRAM_WEBHOOK_STORE_SLOT_LIMITER_NAME,
  INSTAGRAM_WEBHOOK_STORE_TIMEOUT_MS,
} from '@/shared/constants/instagram.constants.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  getPostgresErrorCode,
  isDatabaseUnavailableError,
  isPostgresDataRefusal,
  isPostgresLockConflict,
} from '@/shared/utils/infrastructure/postgres-error.util.js';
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

/**
 * What storing one account's batch of entries came to (the delivery's counts add these up): its
 * account unknown (`entryCount` entries), or stored.
 */
type EntryOutcome =
  | { outcome: 'unknown_account'; entryCount: number }
  | {
      outcome: 'stored';
      storedEventCount: number;
      duplicateEventCount: number;
      droppedEventCount: number;
    };

/** One `entry[]` item of a delivery as received, with its place in the delivery. */
interface DeliveryEntry {
  entryIndex: number;
  rawEntry: unknown;
}

/** One entry read and cleaned: its account's Instagram user id, its items and Meta's entry time. */
interface ReadEntry {
  entryIndex: number;
  instagramUserId: string;
  items: InstagramWebhookEntryItem[];
  entryTime: unknown;
}

/** What reading one entry came to: dropped (no account id), empty (no items), or read. */
type ReadEntryOutcome =
  | { outcome: 'dropped' }
  | { outcome: 'empty' }
  | ({ outcome: 'read' } & ReadEntry);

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
 * The items an entry carries before it is read — its `changes` and `messaging` lengths — which
 * size the batches (fix-webhook-intake-load P-D5).
 */
function rawEntryItemCount(rawEntry: unknown): number {
  if (typeof rawEntry !== 'object' || rawEntry === null) return 0;
  const { changes, messaging } = rawEntry as { changes?: unknown; messaging?: unknown };
  return (
    (Array.isArray(changes) ? changes.length : 0) +
    (Array.isArray(messaging) ? messaging.length : 0)
  );
}

/**
 * Cuts one account's entries (in delivery order) into batches of at most
 * {@link INSTAGRAM_WEBHOOK_STORE_BATCH_EVENTS} items, keeping the order; an entry with more items is
 * a batch alone (fix-webhook-intake-load P-D1, P-D5).
 */
function batchAccountEntries(queue: readonly DeliveryEntry[]): DeliveryEntry[][] {
  const batches: DeliveryEntry[][] = [];
  let batch: DeliveryEntry[] = [];
  let batchItemCount = 0;
  for (const entry of queue) {
    const itemCount = rawEntryItemCount(entry.rawEntry);
    if (batch.length > 0 && batchItemCount + itemCount > INSTAGRAM_WEBHOOK_STORE_BATCH_EVENTS) {
      batches.push(batch);
      batch = [];
      batchItemCount = 0;
    }
    batch.push(entry);
    batchItemCount += itemCount;
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

/**
 * Runs `storeBatch` over a delivery's entries, at most
 * {@link INSTAGRAM_WEBHOOK_ENTRY_STORE_CONCURRENCY} accounts at once (and each store unit takes a
 * slot of the process-wide limiter of the same size, so every delivery in flight shares it): the
 * entries of one account (the same `entry.id`) in batches of up to
 * {@link INSTAGRAM_WEBHOOK_STORE_BATCH_EVENTS} items, one batch after another in delivery order
 * (fix-webhook-intake-load); an entry without a readable id on its own. `storeBatch` never throws
 * (it records its failure).
 */
async function storeEntriesByAccount({
  entries,
  storeBatch,
}: {
  entries: readonly unknown[];
  storeBatch: (batch: readonly DeliveryEntry[]) => Promise<void>;
}): Promise<void> {
  const accountQueues = new Map<string, DeliveryEntry[]>();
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
      for (const batch of batchAccountEntries(queue)) await storeBatch(batch);
    }
  };
  const runnerCount = Math.min(INSTAGRAM_WEBHOOK_ENTRY_STORE_CONCURRENCY, queues.length);
  await Promise.all(Array.from({ length: runnerCount }, runner));
}

/** A delivery's counts before anything is read: all zero, nothing ignored. */
function emptyDeliveryResult(): InstagramWebhookDeliveryResult {
  return {
    ignoredBecause: null,
    entryCount: 0,
    droppedEntryCount: 0,
    unknownAccountEntryCount: 0,
    failedEntryCount: 0,
    refusedEntryCount: 0,
    storedEventCount: 0,
    duplicateEventCount: 0,
    droppedEventCount: 0,
  };
}

/**
 * Runs one store batch (its organization lookup and its unit), and once more when Postgres killed
 * it as a deadlock victim (`40P01`) or for a serialization failure (`40001`) —
 * fix-webhook-deadlock-answer P-D2, TB-27.
 *
 * @remarks
 * - **Algorithm:** {@link retryWithBackoff} with 2 attempts; the wait before the second is
 *   {@link INSTAGRAM_WEBHOOK_STORE_LOCK_RETRY_DELAY_MS} plus up to as much again at random (P-D6),
 *   outside any store slot (`store` takes its slots itself). Only a lock conflict is retried: a
 *   timeout, a full store, Postgres down or a data error fails at once, as before.
 * - **Failure modes:** the second attempt's error is thrown as it is — a lock conflict again becomes
 *   the `503` of {@link toInstagramWebhookStoreFailure}.
 * - **Side effects:** a warn line `instagram.webhook.entry_store_lock_retry` (request id, the batch's
 *   first entry, the SQLSTATE) before the retry. Safe to repeat: the killed unit rolled back in full
 *   and the store is idempotent by event key; the intake adds run only after a commit.
 */
function storeWithOneLockRetry<T>({
  store,
  requestId,
  entryIndex,
}: {
  store: () => Promise<T>;
  requestId: string;
  entryIndex: number | undefined;
}): Promise<T> {
  return retryWithBackoff({
    operation: store,
    options: {
      maxAttempts: 2,
      baseDelayMs: INSTAGRAM_WEBHOOK_STORE_LOCK_RETRY_DELAY_MS,
      jitter: { ratio: 1 },
      shouldRetry: (error) => {
        if (!isPostgresLockConflict(error)) return false;
        logger.warn(
          { requestId, entryIndex, code: getPostgresErrorCode(error) },
          'instagram.webhook.entry_store_lock_retry',
        );
        return true;
      },
    },
  });
}

/**
 * Whether a failed batch is stored again entry by entry (fix-webhook-intake-load P-D4): a batch of
 * more than one entry whose failure is a data error — never a timeout, a full store, a lock conflict
 * that failed its retry (all `503` from {@link toInstagramWebhookStoreFailure}) or Postgres
 * unreachable, which every entry would meet alike.
 */
function isBatchRetriedPerEntry({
  entryCount,
  error,
  failure,
}: {
  entryCount: number;
  error: unknown;
  failure: unknown;
}): boolean {
  return (
    entryCount > 1 &&
    !(failure instanceof ServiceUnavailableError) &&
    !isDatabaseUnavailableError(error)
  );
}

/**
 * The entry a failure gives up, if any (fix-webhook-poison-entry P-D6): a lone entry already read
 * (so stored in a unit of its own — a one-entry batch or the per-entry retry) whose failure is a
 * database refusal of its data ({@link isPostgresDataRefusal}); else `null` — a multi-entry batch,
 * an entry that failed while being read, or any other error stays a failure of the delivery.
 */
function refusedReadEntry({
  entries,
  error,
}: {
  entries: readonly (DeliveryEntry | ReadEntry)[];
  error: unknown;
}): ReadEntry | null {
  const [onlyEntry] = entries;
  if (entries.length !== 1 || onlyEntry === undefined || !('items' in onlyEntry)) return null;
  return isPostgresDataRefusal(error) ? onlyEntry : null;
}

/**
 * Gives up one entry the database refused for its data (SQLSTATE class 22 / 23) in a unit of its
 * own (fix-webhook-poison-entry P-D1, P-D8): every redelivery would fail the same way, so it is
 * counted in `refusedEntryCount`, logged once and counted on the metric — and never fails the
 * delivery, so Meta gets its `200` and the account stays subscribed.
 */
function giveUpRefusedEntry({
  result,
  requestId,
  entry,
  error,
}: {
  result: InstagramWebhookDeliveryResult;
  requestId: string;
  entry: ReadEntry;
  error: unknown;
}): void {
  result.refusedEntryCount += 1;
  recordInstagramWebhookEntryStoreRefused();
  // The entry's place, account and size, and the SQLSTATE — never the payload text (WH6, D53).
  logger.error(
    {
      requestId,
      entryIndex: entry.entryIndex,
      instagramUserId: entry.instagramUserId,
      itemCount: entry.items.length,
      code: getPostgresErrorCode(error),
      errorName: error instanceof Error ? error.name : typeof error,
    },
    'instagram.webhook.entry_store_refused',
  );
}

/** Two batch outcomes added up (an unknown account and a stored one count as stored). */
function addEntryOutcomes({
  left,
  right,
}: {
  left: EntryOutcome;
  right: EntryOutcome;
}): EntryOutcome {
  if (left.outcome === 'unknown_account' && right.outcome === 'unknown_account') {
    return { outcome: 'unknown_account', entryCount: left.entryCount + right.entryCount };
  }
  const storedOf = (outcome: EntryOutcome) =>
    outcome.outcome === 'stored'
      ? outcome
      : { storedEventCount: 0, duplicateEventCount: 0, droppedEventCount: 0 };
  return {
    outcome: 'stored',
    storedEventCount: storedOf(left).storedEventCount + storedOf(right).storedEventCount,
    duplicateEventCount: storedOf(left).duplicateEventCount + storedOf(right).duplicateEventCount,
    droppedEventCount: storedOf(left).droppedEventCount + storedOf(right).droppedEventCount,
  };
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
 *   entries in delivery order in batches of up to {@link INSTAGRAM_WEBHOOK_STORE_BATCH_EVENTS}
 *   events (fix-webhook-intake-load: one organization lookup and one unit per batch, so a
 *   1,000-entry delivery of one account is 4 units), each batch in a slot of the process's store
 *   limiter (P262; with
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
 *   keys — steps 5–6), then the account's own writes (the messaging seen mark, a hand-off notice's
 *   routing fact) — after the store, so every unit locks the event keys before the account row
 *   (fix-store-lock-order) — then the commit (step 7).
 * - After each batch's commit (step 8), through the wired {@link InstagramWebhookIntakeEnqueue} (the app
 *   container's `enqueueInstagramWebhookIntake`): one intake job per kind group that got `received`
 *   events (`intake-messages`, `intake-live`, `intake-comments`, WH5); the rows stay `received`
 *   (S25, P97 — no `queued` update).
 *
 * Failure modes:
 * - `503 instagram_webhook_not_configured`, `400 invalid_webhook_verify_token` (route 60).
 * - A store failure never stops the delivery's other entries (other organizations'): each is
 *   handled — a batch that failed with a data error again entry by entry, so one entry the
 *   database refuses never costs its account's other entries (fix-webhook-intake-load P-D4) —
 *   then the first failure is thrown — the answer is `500` / `503`, never `200`, so Meta
 *   delivers again and the part already saved is a repeat (D53). The one exception: an entry
 *   the database refused for its data (SQLSTATE class 22 / 23, {@link isPostgresDataRefusal}) in a
 *   unit of its own is given up — one `instagram.webhook.entry_store_refused` error line, the
 *   `instagram_webhook_entry_store_refused_total` metric, `refusedEntryCount` — and never fails the
 *   delivery, since every redelivery would fail the same way until Meta unsubscribes the account
 *   (fix-webhook-poison-entry P-D1, P-D6–P-D8). A unit over its time — a statement
 *   or lock wait cancelled — is a `503` (WH2, {@link toInstagramWebhookStoreFailure}), as is an
 *   entry that found no store slot within 2 s (the store full, or its organization at its 2 —
 *   WH3) or, with the fair store, no organization-lookup slot within 2 s; Postgres down is the error handler's `503`.
 *   A batch Postgres kills as a deadlock victim (`40P01`) or for a serialization failure (`40001`)
 *   — e.g. against the hourly partition upkeep — is run once more after 100–199 ms; failing again
 *   it is a `503` with `Retry-After` too, never the error handler's `409`
 *   (fix-webhook-deadlock-answer, TB-27). Nothing is kept anywhere else meanwhile — no Redis buffer
 *   (P32). A failed intake add is only logged.
 *
 * Side effects:
 * - Writes `app.instagram_webhook_event_keys` and `app.instagram_webhook_events` only, through
 *   `InstagramWebhookEventService` (WH1). Log lines and the
 *   `instagram_webhook_unknown_account_entries_total` and
 *   `instagram_webhook_entry_store_refused_total` metrics. No audit entry, no `*_by_user_id` —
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
   * Algorithm: as the class describes for route 61; one account's entries are stored in batches of
   * up to {@link INSTAGRAM_WEBHOOK_STORE_BATCH_EVENTS} events, each batch in its own unit of work,
   * whatever happened to the others — up to {@link INSTAGRAM_WEBHOOK_ENTRY_STORE_CONCURRENCY}
   * accounts at once, one account's batches one after another in delivery order
   * (fix-webhook-intake-load); a batch whose unit fails with a data error is stored again entry by
   * entry (P-D4); a batch killed as a deadlock victim or for a serialization failure is run once
   * more after a short random wait (fix-webhook-deadlock-answer, `storeWithOneLockRetry`); with
   * `FAIR_SENDING_ENABLED` (read per delivery, WH3) each store unit waits for a slot of its own
   * organization (at most {@link INSTAGRAM_WEBHOOK_STORE_ORGANIZATION_SLOTS}), its organization
   * lookup first in a slot of the lookup limiter (as many as the store). Failure modes:
   * after every entry, the failure of the first failed entry (in delivery order) is thrown (the
   * answer is not `200`); each failed unit is one error log line — the request id, its first
   * entry's place (and its entry count when more than one) and the error's name. An entry the
   * database refused for its data in a unit of its own is given up instead — counted in
   * `refusedEntryCount`, one `instagram.webhook.entry_store_refused` line (its place, Instagram user
   * id, item count, SQLSTATE and error name, never the payload) and the refused-entry metric — and
   * is never thrown (fix-webhook-poison-entry). Side effects: inserts events; log lines; the
   * unknown-account and refused-entry metrics; the intake enqueue per kind group.
   */
  async receiveDelivery({
    body,
    requestId,
  }: InstagramWebhookDeliveryInput): Promise<InstagramWebhookDeliveryResult> {
    const result = emptyDeliveryResult();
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
    // P262: the whole unit (lookup and store) in a first-come slot with the flag off; fair, the
    // unit takes its lookup and store slots itself (WH3).
    const runEntryUnit = <T>(callback: () => Promise<T>): Promise<T> =>
      isFairStore ? callback() : limiter.runInSlot({ callback });
    const addOutcome = (entryOutcome: EntryOutcome) => {
      if (entryOutcome.outcome === 'unknown_account') {
        result.unknownAccountEntryCount += entryOutcome.entryCount;
        return;
      }
      result.storedEventCount += entryOutcome.storedEventCount;
      result.duplicateEventCount += entryOutcome.duplicateEventCount;
      result.droppedEventCount += entryOutcome.droppedEventCount;
    };
    const addFailure = ({
      entries,
      error,
    }: {
      entries: readonly (DeliveryEntry | ReadEntry)[];
      error: unknown;
    }) => {
      const refusedEntry = refusedReadEntry({ entries, error });
      if (refusedEntry !== null) {
        giveUpRefusedEntry({ result, requestId, entry: refusedEntry, error });
        return;
      }
      const firstEntryIndex = entries[0]?.entryIndex ?? 0;
      // D53: one account's failure must not cost the other accounts their events.
      failures.push({
        entryIndex: firstEntryIndex,
        failure: toInstagramWebhookStoreFailure(error),
      });
      result.failedEntryCount += entries.length;
      logger.error(
        {
          requestId,
          entryIndex: firstEntryIndex,
          ...(entries.length > 1 ? { entryCount: entries.length } : {}),
          errorName: error instanceof Error ? error.name : typeof error,
        },
        'instagram.webhook.entry_store_failed',
      );
    };
    const storeReadEntries = (entries: readonly ReadEntry[]) =>
      storeWithOneLockRetry({
        requestId,
        entryIndex: entries[0]?.entryIndex,
        store: () =>
          runEntryUnit(() =>
            this.storeAccountEntries({ entries, requestId, runInLookupSlot, runInStoreSlot }),
          ),
      });
    const readBatch = (batch: readonly DeliveryEntry[]): ReadEntry[] => {
      const readEntries: ReadEntry[] = [];
      for (const entry of batch) {
        try {
          const read = this.readEntry({ ...entry, requestId });
          if (read.outcome === 'dropped') result.droppedEntryCount += 1;
          else if (read.outcome === 'read') readEntries.push(read);
        } catch (error) {
          addFailure({ entries: [entry], error });
        }
      }
      return readEntries;
    };
    const storeOneByOne = async (readEntries: readonly ReadEntry[]) => {
      for (const entry of readEntries) {
        try {
          addOutcome(await storeReadEntries([entry]));
        } catch (error) {
          addFailure({ entries: [entry], error });
        }
      }
    };
    const storeBatch = async (batch: readonly DeliveryEntry[]) => {
      const readEntries = readBatch(batch);
      if (readEntries.length === 0) return;
      try {
        addOutcome(await storeReadEntries(readEntries));
      } catch (error) {
        const failure = toInstagramWebhookStoreFailure(error);
        if (!isBatchRetriedPerEntry({ entryCount: readEntries.length, error, failure })) {
          addFailure({ entries: readEntries, error });
          return;
        }
        // P-D4: a data error — each entry in its own unit again, so one entry the database
        // refuses never costs the account's other entries their events (D53).
        logger.warn(
          {
            requestId,
            entryIndex: readEntries[0]?.entryIndex,
            entryCount: readEntries.length,
            errorName: error instanceof Error ? error.name : typeof error,
          },
          'instagram.webhook.entry_batch_store_failed',
        );
        await storeOneByOne(readEntries);
      }
    };
    await storeEntriesByAccount({ entries: delivery.data.entry, storeBatch });
    logger.info({ requestId, ...result }, 'instagram.webhook.delivery_received');
    failures.sort((left, right) => left.entryIndex - right.entryIndex);
    const firstFailure = failures[0];
    if (firstFailure !== undefined) throw firstFailure.failure;
    return result;
  }

  /**
   * Reads one `entry[]` item: its text cleaned of what Postgres refuses (D53), its Instagram user id
   * (none → `dropped`, with a log line) and its items (none → `empty`; with only `changed_fields`, a
   * warning).
   */
  private readEntry({
    entryIndex,
    rawEntry,
    requestId,
  }: DeliveryEntry & { requestId: string }): ReadEntryOutcome {
    const entry = InstagramWebhookEntryDto.safeParse(cleanStorableJson(rawEntry));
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
      return { outcome: 'empty' };
    }
    return { outcome: 'read', entryIndex, instagramUserId, items, entryTime: entry.data.time };
  }

  /**
   * One batch of one account's read entries (fix-webhook-intake-load P-D1): resolve its
   * organization once — through `runInLookupSlot` (WH3: a lookup slot with the fair store) — then
   * store every entry's events in one unit of that organization — through `runInStoreSlot` (WH3:
   * the organization's store slot) — one `entry_stored` line and the intake adds after its commit.
   * Entries of another Instagram user id (never, as the batches are cut per account) go in their
   * own unit after.
   */
  private async storeAccountEntries({
    entries,
    requestId,
    runInLookupSlot,
    runInStoreSlot,
  }: {
    entries: readonly ReadEntry[];
    requestId: string;
    runInLookupSlot: LookupSlotRunner;
    runInStoreSlot: StoreSlotRunner;
  }): Promise<EntryOutcome> {
    const instagramUserId = entries[0]?.instagramUserId ?? '';
    const ownEntries = entries.filter((entry) => entry.instagramUserId === instagramUserId);
    const otherEntries = entries.filter((entry) => entry.instagramUserId !== instagramUserId);
    const outcome = await this.storeOneAccountEntries({
      instagramUserId,
      entries: ownEntries,
      requestId,
      runInLookupSlot,
      runInStoreSlot,
    });
    if (otherEntries.length === 0) return outcome;
    const otherOutcome = await this.storeAccountEntries({
      entries: otherEntries,
      requestId,
      runInLookupSlot,
      runInStoreSlot,
    });
    return addEntryOutcomes({ left: outcome, right: otherOutcome });
  }

  /** {@link storeAccountEntries} for entries that all carry `instagramUserId`. */
  private async storeOneAccountEntries({
    instagramUserId,
    entries,
    requestId,
    runInLookupSlot,
    runInStoreSlot,
  }: {
    instagramUserId: string;
    entries: readonly ReadEntry[];
    requestId: string;
    runInLookupSlot: LookupSlotRunner;
    runInStoreSlot: StoreSlotRunner;
  }): Promise<EntryOutcome> {
    const itemCount = entries.reduce((total, entry) => total + entry.items.length, 0);
    const organizationPublicId = await runInLookupSlot(() =>
      this.accountService.resolveOrganizationPublicIdForInstagramUser(instagramUserId),
    );
    if (organizationPublicId === null) {
      return this.recordUnknownAccount({
        requestId,
        instagramUserId,
        entryCount: entries.length,
        eventCount: itemCount,
      });
    }

    // WH9: a signed Meta delivery is a flow-proved id — the resolver named the organization.
    const scope = PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId });
    const stored = await runInStoreSlot({
      organizationPublicId,
      callback: () =>
        this.storeEntryEvents({
          scope,
          instagramUserId,
          entries,
          requestId,
        }),
    });
    if (stored === null) {
      return this.recordUnknownAccount({
        requestId,
        instagramUserId,
        entryCount: entries.length,
        eventCount: itemCount,
      });
    }

    const { account, eventCount, receivedIntakeGroups, storedEventCount, droppedEventCount } =
      stored;
    logger.info(
      {
        requestId,
        instagramUserId,
        organizationPublicId,
        channelAccountPublicId: account.instagramAccountPublicId,
        entryCount: entries.length,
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
   * the rest handed to the store function, then the account's own writes — the messaging seen mark
   * (P358) and a hand-off notice's routing fact (RG3). One lock order: the event keys, then the
   * account row (fix-store-lock-order). `null` when the organization holds no live account with
   * this Instagram user id any more.
   */
  private async storeEntryEvents({
    scope,
    instagramUserId,
    entries,
    requestId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    instagramUserId: string;
    /** One account's entries of the batch, in delivery order — each item read with its entry's time. */
    entries: readonly Pick<ReadEntry, 'items' | 'entryTime'>[];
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
        const classified = entries.flatMap(({ items, entryTime }) =>
          items.flatMap((entryItem) => {
            const event = classifyInstagramWebhookItem({ ...entryItem, accountIds, entryTime });
            return event === null ? [] : [event];
          }),
        );
        const itemCount = entries.reduce((total, entry) => total + entry.items.length, 0);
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
        // One lock order (fix-store-lock-order): the store function took the event keys, then the
        // account row (its last-event stamp); the account's other writes come after it, never
        // before — written first, two deliveries of one account deadlocked (account row ↔ key).
        await this.recordMessagesWebhookSeen({ scope, account, events: classified, requestId });
        await this.recordHandoffNotices({ scope, channelAccount, events: classified });
        return {
          account,
          eventCount: events.length,
          storedEventCount: rows.length,
          droppedEventCount: itemCount - kept.length,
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
    entryCount,
    eventCount,
  }: {
    requestId: string;
    instagramUserId: string;
    entryCount: number;
    eventCount: number;
  }): EntryOutcome {
    logger.info(
      {
        requestId,
        instagramUserId,
        ...(entryCount > 1 ? { entryCount } : {}),
        eventCount,
      },
      'instagram.webhook.unknown_account',
    );
    for (let entry = 0; entry < entryCount; entry += 1) recordInstagramWebhookUnknownAccountEntry();
    return { outcome: 'unknown_account', entryCount };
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
