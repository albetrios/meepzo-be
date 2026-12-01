import { DelayedError, type Job } from 'bullmq';
import {
  recordWorkerDatabaseSlotGivenBack,
  recordWorkerDatabaseSlotWait,
} from '@/infrastructure/observability/metrics/prometheus-metrics.js';
import { getEnv } from '@/shared/config/env.config.js';
import { MILLISECONDS_PER_SECOND } from '@/shared/constants/ttl.constants.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';

/**
 * How long a unit of work waits for a database slot before its ticket goes back (P91, SN24): 2 s.
 */
export const WORKER_DATABASE_SLOT_WAIT_MILLISECONDS = 2_000;

/**
 * How far a ticket that found no slot is pushed back (P91): it waits its turn behind the work that
 * holds the slots, with no try used.
 */
export const WORKER_DATABASE_SLOT_RETRY_DELAY_MILLISECONDS = 5_000;

/**
 * Thrown by {@link WorkerDatabaseSlotLimiter.runInSlot} when no slot came free within the wait —
 * contention, never a database failure.
 *
 * @remarks
 * The ticket's worker turns it into "the ticket goes back" ({@link runWithDatabaseSlotTicketReturn})
 * when no outside effect happened yet; after one (a sent message) the caller decides.
 */
export class WorkerDatabaseSlotUnavailableError extends Error {
  constructor(
    public readonly limiterName: string,
    public readonly waitedMilliseconds: number,
  ) {
    super(`no database slot of ${limiterName} within ${String(waitedMilliseconds)} ms`);
    this.name = 'WorkerDatabaseSlotUnavailableError';
  }
}

/**
 * The priority classes of a database slot, highest first (fix-dm-engine-hardening K5): `result` —
 * a save after an outside effect (a sent message's result); `repair` — repair duties and sweeps;
 * `claim` — a claim and the reads before it (the default); `intake` — intake reads.
 */
export const WORKER_DATABASE_SLOT_PRIORITIES = ['result', 'repair', 'claim', 'intake'] as const;

/** One value of {@link WORKER_DATABASE_SLOT_PRIORITIES}. */
export type WorkerDatabaseSlotPriority = (typeof WORKER_DATABASE_SLOT_PRIORITIES)[number];

/** The classes that may not take the last free slot of a limiter larger than one (K5). */
const BELOW_REPAIR_PRIORITIES: ReadonlySet<WorkerDatabaseSlotPriority> = new Set([
  'claim',
  'intake',
]);

interface SlotWaiter {
  readonly grant: () => void;
  timer: ReturnType<typeof setTimeout> | undefined;
  readonly priority: WorkerDatabaseSlotPriority;
  readonly organizationKey: string;
}

/** One class's waiters, by organization, with the organizations in their round-robin order. */
interface SlotClassLine {
  readonly byOrganization: Map<string, SlotWaiter[]>;
  readonly rotation: string[];
}

/**
 * An in-process counting semaphore over the database connections a family of workers may hold at
 * once (feat-instagram-dm-sending SN24, P91): every unit of work — a claim, a result save, an intake
 * event, a task piece — takes one slot first, so the process never asks the pool for more than
 * {@link size} connections however many jobs run side by side.
 *
 * @remarks
 * - **Algorithm:** a counter and a line of waiters. `runInSlot` takes a free slot at once, or waits
 *   in line up to `waitMilliseconds`; a released slot goes straight to the next waiter (no
 *   barging), so a long line drains in order. A waiter whose time ran out leaves the line. With
 *   `FAIR_SENDING_ENABLED` (fix-dm-engine-hardening K5, read at each call) the line is per
 *   {@link WorkerDatabaseSlotPriority}: a slot goes to the highest class waiting (strict), and
 *   inside a class round-robin by organization (`organizationKey`) — one organization's burst never
 *   holds another's work back; `claim` and `intake` never take the last free slot of a limiter
 *   larger than one, so a repair duty or a result save always finds one; and a limiter built with
 *   an `organizationLimit` (fix-dm-engine-hardening WH3, D20 — the webhook store's 2) never lets one
 *   organization hold more slots at once — its further units wait for one of its own slots while
 *   other organizations' units go past them. Flag off: one first-come line, every class alike, no
 *   per-organization cap.
 * - **Failure modes:** {@link WorkerDatabaseSlotUnavailableError} when the wait ran out; the
 *   callback's errors propagate after the slot is released.
 * - **Side effects:** none outside the process — the slots are memory, one limiter per name a
 *   process ({@link getWorkerDatabaseSlotLimiter}); each unit's wait for its slot (a unit that found
 *   none included) observed on `worker_database_slot_wait_seconds{limiter,class}`
 *   (fix-instagram-pipeline-tuning T1).
 * - **Notes:** the connection budget (`worker-connection-budget.ts`) counts each named limiter once
 *   per process, at its size — not the job places of the queues that share it.
 */
export class WorkerDatabaseSlotLimiter {
  private held = 0;
  private waiterCount = 0;
  /** Slots held now per organization key (every unit; the cap reads it only when fair). */
  private readonly heldByOrganization = new Map<string, number>();
  /** The most slots one organization may hold at once with `FAIR_SENDING_ENABLED` (WH3); none — no cap. */
  public readonly organizationLimit: number | undefined;
  private readonly lines = new Map<WorkerDatabaseSlotPriority, SlotClassLine>(
    WORKER_DATABASE_SLOT_PRIORITIES.map((priority) => [
      priority,
      { byOrganization: new Map(), rotation: [] },
    ]),
  );

  constructor(
    public readonly name: string,
    public readonly size: number,
    { organizationLimit }: { organizationLimit?: number | undefined } = {},
  ) {
    if (!Number.isInteger(size) || size < 1) {
      throw new Error(`database slot limiter ${name} needs a size of at least 1`);
    }
    if (
      organizationLimit !== undefined &&
      (!Number.isInteger(organizationLimit) || organizationLimit < 1)
    ) {
      throw new Error(`database slot limiter ${name} needs an organization limit of at least 1`);
    }
    this.organizationLimit = organizationLimit;
  }

  /** Slots held now. */
  get inUse(): number {
    return this.held;
  }

  /** Units of work waiting in line now. */
  get waiting(): number {
    return this.waiterCount;
  }

  /**
   * Runs `callback` while holding one slot; waits up to `waitMilliseconds` for it.
   *
   * @remarks
   * - **Algorithm:** take a free slot this class (and, with an `organizationLimit`, this
   *   organization) may use, else join the line (its class and organization with
   *   `FAIR_SENDING_ENABLED`); the slot is released in a `finally`.
   * - **Failure modes:** {@link WorkerDatabaseSlotUnavailableError} after the wait; the callback's
   *   own errors propagate.
   * - **Side effects:** the callback's; the wait observed on
   *   `worker_database_slot_wait_seconds{limiter,class}` — the unit's own class, with or without
   *   `FAIR_SENDING_ENABLED` (fix-instagram-pipeline-tuning T1).
   */
  async runInSlot<T>({
    callback,
    waitMilliseconds = WORKER_DATABASE_SLOT_WAIT_MILLISECONDS,
    priority = 'claim',
    organizationKey = '',
  }: {
    callback: () => Promise<T>;
    waitMilliseconds?: number;
    /** The unit's class (K5); `claim` by default. */
    priority?: WorkerDatabaseSlotPriority | undefined;
    /** The organization the unit works for — the round-robin key inside a class (K5). */
    organizationKey?: string | undefined;
  }): Promise<T> {
    const isFair = getEnv().FAIR_SENDING_ENABLED === true;
    const unitOrganizationKey = isFair ? organizationKey : '';
    const waitStartedAt = performance.now();
    const recordWait = () =>
      recordWorkerDatabaseSlotWait({
        limiterName: this.name,
        slotClass: priority,
        waitedSeconds: (performance.now() - waitStartedAt) / MILLISECONDS_PER_SECOND,
      });
    try {
      await this.acquire({
        waitMilliseconds,
        priority: isFair ? priority : 'claim',
        organizationKey: unitOrganizationKey,
        isFair,
      });
    } finally {
      recordWait();
    }
    try {
      return await callback();
    } finally {
      this.release({ isFair, organizationKey: unitOrganizationKey });
    }
  }

  /** Whether a unit of `priority` may take a slot now (K5: the last one is kept for repair). */
  private canTake({
    priority,
    isFair,
  }: {
    priority: WorkerDatabaseSlotPriority;
    isFair: boolean;
  }): boolean {
    const isReserveKept = isFair && this.size > 1 && BELOW_REPAIR_PRIORITIES.has(priority);
    return this.held < (isReserveKept ? this.size - 1 : this.size);
  }

  /** Whether the organization is below its cap (WH3) — always, without a cap or the flag. */
  private isOrganizationBelowLimit({
    organizationKey,
    isFair,
  }: {
    organizationKey: string;
    isFair: boolean;
  }): boolean {
    if (!isFair || this.organizationLimit === undefined) return true;
    return (this.heldByOrganization.get(organizationKey) ?? 0) < this.organizationLimit;
  }

  /**
   * Whether anyone of this class or a higher one waits who could take a slot (no barging past
   * them) — a waiter whose organization holds its cap (WH3) is not in the way.
   */
  private hasWaiterAtOrAbove({
    priority,
    isFair,
  }: {
    priority: WorkerDatabaseSlotPriority;
    isFair: boolean;
  }): boolean {
    for (const candidate of WORKER_DATABASE_SLOT_PRIORITIES) {
      const line = this.lines.get(candidate);
      const hasEligible =
        line?.rotation.some((organizationKey) =>
          this.isOrganizationBelowLimit({ organizationKey, isFair }),
        ) ?? false;
      if (hasEligible) return true;
      if (candidate === priority) return false;
    }
    return false;
  }

  /** Counts one slot taken by the organization. */
  private holdFor(organizationKey: string): void {
    this.held += 1;
    this.heldByOrganization.set(
      organizationKey,
      (this.heldByOrganization.get(organizationKey) ?? 0) + 1,
    );
  }

  private acquire({
    waitMilliseconds,
    priority,
    organizationKey,
    isFair,
  }: {
    waitMilliseconds: number;
    priority: WorkerDatabaseSlotPriority;
    organizationKey: string;
    isFair: boolean;
  }): Promise<void> {
    if (
      this.canTake({ priority, isFair }) &&
      this.isOrganizationBelowLimit({ organizationKey, isFair }) &&
      !this.hasWaiterAtOrAbove({ priority, isFair })
    ) {
      this.holdFor(organizationKey);
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const waiter: SlotWaiter = {
        grant: () => {
          if (waiter.timer !== undefined) clearTimeout(waiter.timer);
          resolve();
        },
        timer: undefined,
        priority,
        organizationKey,
      };
      waiter.timer = setTimeout(() => {
        if (this.removeWaiter(waiter)) {
          reject(new WorkerDatabaseSlotUnavailableError(this.name, waitMilliseconds));
        }
      }, waitMilliseconds);
      this.addWaiter(waiter);
    });
  }

  private addWaiter(waiter: SlotWaiter): void {
    const line = this.lines.get(waiter.priority);
    if (line === undefined) return;
    const queue = line.byOrganization.get(waiter.organizationKey);
    if (queue === undefined) {
      line.byOrganization.set(waiter.organizationKey, [waiter]);
      line.rotation.push(waiter.organizationKey);
    } else {
      queue.push(waiter);
    }
    this.waiterCount += 1;
  }

  /** Takes a waiter out of its line; answers whether it was still there. */
  private removeWaiter(waiter: SlotWaiter): boolean {
    const line = this.lines.get(waiter.priority);
    const queue = line?.byOrganization.get(waiter.organizationKey);
    const index = queue?.indexOf(waiter) ?? -1;
    if (line === undefined || queue === undefined || index === -1) return false;
    queue.splice(index, 1);
    if (queue.length === 0) {
      line.byOrganization.delete(waiter.organizationKey);
      line.rotation.splice(line.rotation.indexOf(waiter.organizationKey), 1);
    }
    this.waiterCount -= 1;
    return true;
  }

  /**
   * The next waiter: the highest class waiting, its next organization in turn (oldest first) —
   * passing over an organization that holds its cap (WH3).
   */
  private nextWaiter(isFair: boolean): SlotWaiter | undefined {
    for (const priority of WORKER_DATABASE_SLOT_PRIORITIES) {
      const line = this.lines.get(priority);
      const organizationKey = line?.rotation.find((candidate) =>
        this.isOrganizationBelowLimit({ organizationKey: candidate, isFair }),
      );
      if (line === undefined || organizationKey === undefined) continue;
      return line.byOrganization.get(organizationKey)?.[0];
    }
    return undefined;
  }

  /** Hands a waiter its slot and moves its organization to the end of its class's turn. */
  private grantNext(waiter: SlotWaiter): void {
    this.removeWaiter(waiter);
    const line = this.lines.get(waiter.priority);
    if (line?.byOrganization.has(waiter.organizationKey) === true) {
      line.rotation.splice(line.rotation.indexOf(waiter.organizationKey), 1);
      line.rotation.push(waiter.organizationKey);
    }
    waiter.grant();
  }

  private release({ isFair, organizationKey }: { isFair: boolean; organizationKey: string }): void {
    this.held -= 1;
    const organizationHeld = (this.heldByOrganization.get(organizationKey) ?? 1) - 1;
    if (organizationHeld <= 0) this.heldByOrganization.delete(organizationKey);
    else this.heldByOrganization.set(organizationKey, organizationHeld);
    for (;;) {
      const next = this.nextWaiter(isFair);
      if (next === undefined || !this.canTake({ priority: next.priority, isFair })) return;
      // The slot passes straight to the next waiter.
      this.holdFor(next.organizationKey);
      this.grantNext(next);
    }
  }
}

const limitersByName = new Map<string, WorkerDatabaseSlotLimiter>();

/**
 * The process's one limiter of `name`, created at `size` (and its `organizationLimit`, WH3) on
 * first use (SN24: one semaphore per worker process, shared by every queue that names it).
 *
 * @remarks
 * - **Algorithm:** a process-wide map; a later call with another size or another organization
 *   limit keeps the first limiter and logs each mismatch (the size is an env setting read once at
 *   boot; so is the organization limit).
 * - **Failure modes:** a size or an organization limit below 1 throws on first use.
 * - **Side effects:** the map entry; a warn log on a size mismatch
 *   (`worker.database_slot_limiter.size_mismatch`) and on an organization-limit mismatch
 *   (`worker.database_slot_limiter.organization_limit_mismatch`).
 */
export function getWorkerDatabaseSlotLimiter({
  name,
  size,
  organizationLimit,
}: {
  name: string;
  size: number;
  /** The most slots one organization may hold at once with `FAIR_SENDING_ENABLED` (WH3). */
  organizationLimit?: number | undefined;
}): WorkerDatabaseSlotLimiter {
  const existing = limitersByName.get(name);
  if (existing !== undefined) {
    if (existing.size !== size) {
      logger.warn(
        { limiterName: name, size: existing.size, requestedSize: size },
        'worker.database_slot_limiter.size_mismatch',
      );
    }
    if (existing.organizationLimit !== organizationLimit) {
      logger.warn(
        {
          limiterName: name,
          organizationLimit: existing.organizationLimit ?? null,
          requestedOrganizationLimit: organizationLimit ?? null,
        },
        'worker.database_slot_limiter.organization_limit_mismatch',
      );
    }
    return existing;
  }
  const limiter = new WorkerDatabaseSlotLimiter(name, size, { organizationLimit });
  limitersByName.set(name, limiter);
  return limiter;
}

/**
 * Runs a ticket's work and, when it found no database slot in time, puts the ticket back — moved to
 * `delayed` without spending a try (P91, AC-17.20).
 *
 * @remarks
 * - **Algorithm:** runs `callback`; on {@link WorkerDatabaseSlotUnavailableError} moves the job to
 *   `delayed` for `retryDelayMilliseconds` and throws BullMQ's `DelayedError`, so the attempt count
 *   stays as it was (the provider-pause pattern, `provider-outage-pause.util.ts`).
 * - **Failure modes:** every other error propagates unchanged; without a lock `token` the slot error
 *   propagates (BullMQ then retries normally). A failed move (Redis) propagates.
 * - **Side effects:** one job move, an info log (`worker.database_slot.ticket_returned`) and, once
 *   the move succeeded, one `worker_database_slot_given_back_total{limiter,queue}`
 *   (fix-instagram-pipeline-tuning T1).
 * - **Notes:** only for work whose outside effect has not happened yet — a claim, an intake event, a
 *   task piece. A result save after a sent message must not give its ticket back; its caller waits
 *   again instead.
 */
export async function runWithDatabaseSlotTicketReturn<T>({
  job,
  token,
  queueName,
  callback,
  retryDelayMilliseconds = WORKER_DATABASE_SLOT_RETRY_DELAY_MILLISECONDS,
}: {
  job: Job;
  token: string | undefined;
  queueName: string;
  callback: () => Promise<T>;
  retryDelayMilliseconds?: number;
}): Promise<T> {
  try {
    return await callback();
  } catch (error) {
    if (!(error instanceof WorkerDatabaseSlotUnavailableError) || token === undefined) throw error;
    return returnTicketForSlot({ job, token, queueName, error, retryDelayMilliseconds });
  }
}

/** Gives a ticket back for lack of a slot and counts it once the move succeeded (T1). */
async function returnTicketForSlot({
  job,
  token,
  queueName,
  error,
  retryDelayMilliseconds,
}: {
  job: Job;
  token: string;
  queueName: string;
  error: WorkerDatabaseSlotUnavailableError;
  retryDelayMilliseconds: number;
}): Promise<never> {
  try {
    return await returnTicketWithoutTry({
      job,
      token,
      delayMilliseconds: retryDelayMilliseconds,
      logFields: { queueName, limiterName: error.limiterName },
      logMessage: 'worker.database_slot.ticket_returned',
    });
  } catch (returnError) {
    if (returnError instanceof DelayedError) {
      recordWorkerDatabaseSlotGivenBack({ limiterName: error.limiterName, queueName });
    }
    throw returnError;
  }
}

/**
 * Puts a ticket back on its queue for later without spending a try: moves the job to `delayed` and
 * throws BullMQ's `DelayedError` (P91 — a ticket with no database slot; SN7 — a server that may not
 * take tickets now).
 *
 * @remarks
 * - **Algorithm:** `job.moveToDelayed(now + delay, token)`, an info log, then `DelayedError`, which
 *   tells BullMQ the job was moved on purpose (no attempt counted, no failure recorded).
 * - **Failure modes:** a failed move (Redis) propagates, and BullMQ retries the job normally.
 * - **Side effects:** the job move and the log line.
 */
export async function returnTicketWithoutTry({
  job,
  token,
  delayMilliseconds,
  logFields,
  logMessage,
}: {
  job: Job;
  token: string;
  delayMilliseconds: number;
  logFields: Record<string, unknown>;
  logMessage: string;
}): Promise<never> {
  await job.moveToDelayed(Date.now() + delayMilliseconds, token);
  logger.info({ ...logFields, jobId: job.id, delayMilliseconds }, logMessage);
  throw new DelayedError();
}

/**
 * A job's unit-of-work runner over an optional limiter: each callback in one of the limiter's
 * slots, or run as it is when there is none (a test or a caller without the limiter).
 *
 * @remarks
 * Algorithm: `limiter.runInSlot({ callback, priority, organizationKey })`, else `callback()` — the
 * class and organization of every unit the runner takes (fix-dm-engine-hardening K5, e.g. intake's
 * `intake` for its organization). Failure modes: the limiter's (`WorkerDatabaseSlotUnavailableError`
 * after its wait). Side effects: none of its own.
 */
export function toDatabaseSlotRunner({
  limiter,
  priority,
  organizationKey,
}: {
  limiter: WorkerDatabaseSlotLimiter | null | undefined;
  priority?: WorkerDatabaseSlotPriority | undefined;
  organizationKey?: string | undefined;
}): <T>(callback: () => Promise<T>) => Promise<T> {
  if (limiter === null || limiter === undefined) return (callback) => callback();
  return (callback) => limiter.runInSlot({ callback, priority, organizationKey });
}
