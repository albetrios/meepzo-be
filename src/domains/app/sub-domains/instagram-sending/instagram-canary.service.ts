import { randomUUID } from 'node:crypto';
import { env } from '@/shared/config/env.config.js';
import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { recordInstagramCanaryPass } from '@/infrastructure/observability/metrics/prometheus-metrics.js';
import { MILLISECONDS_PER_MINUTE } from '@/shared/constants/ttl.constants.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import type { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import type { AutomationRunService } from '@/domains/app/sub-domains/automation/automation-run/automation-run.service.js';
import type { AutomationRunHandlingOutcome } from '@/domains/app/sub-domains/automation/automation-run/automation-run.types.js';
import {
  type InstagramCanaryMessageCheck,
  InstagramCanaryRepository,
  type InstagramCanaryTarget,
} from './instagram-canary.repository.js';
import { INSTAGRAM_CANARY_SETTINGS, isInstagramCanaryMessageId } from './instagram-canary.util.js';

/**
 * How the previous canary message did: `passed` — `sent` with a synthetic `mid.canary.` id on the
 * message and its attempt; `failed` — anything else; `none` — no message of the previous pass.
 *
 * @remarks
 * Notes: only `passed` sets the gauge; `failed` also logs `app.instagram_canary.check_failed`.
 */
export type InstagramCanarySendCheck = 'passed' | 'failed' | 'none';

/**
 * The run-through-expiry check (fix-dm-engine-hardening R13, D36, D50): `passed` — the previous
 * pass's waiting run was ended `wait_expired` through the expiry path; `failed` — a previous pass
 * left no waiting run to end; `none` — no previous pass to check; `deferred` — `SCALED_SWEEPS_ENABLED`
 * is off (the expiry path is not on), so the check never blocks.
 *
 * @remarks
 * Notes: with the flag on, the gauge needs `passed` here as well as on the send check.
 */
export type InstagramCanaryExpiryCheck = 'passed' | 'failed' | 'none' | 'deferred';

/**
 * The previous pass's verdict on the expiry (see {@link InstagramCanaryExpiryCheck}).
 *
 * @remarks
 * Pure.
 */
export function checkInstagramCanaryExpiry({
  sendCheck,
  expiredRunCount,
}: {
  sendCheck: InstagramCanarySendCheck;
  /** The runs the expiry path ended this pass; `null` while `SCALED_SWEEPS_ENABLED` is off. */
  expiredRunCount: number | null;
}): InstagramCanaryExpiryCheck {
  if (expiredRunCount === null) return 'deferred';
  if (expiredRunCount > 0) return 'passed';
  return sendCheck === 'none' ? 'none' : 'failed';
}

/**
 * What one canary pass did (Bull Board, the `app.instagram_canary.completed` log line).
 *
 * @remarks
 * Notes: `skipped` passes (switch off, no canary organization, not set up) set no gauge and start
 * nothing.
 */
export type InstagramCanaryPassResult =
  | { outcome: 'skipped'; reason: 'switched_off' | 'not_configured' | 'not_set_up' }
  | {
      outcome: 'passed' | 'not_passed';
      sendCheck: InstagramCanarySendCheck;
      expiryCheck: InstagramCanaryExpiryCheck;
      /** The engine's answer to the next synthetic DM (`run_started` when the next message is on). */
      nextRun: AutomationRunHandlingOutcome;
    };

/**
 * What the canary is built from — each other sub-domain through its owner's service.
 *
 * @remarks
 * Notes: the worker composition root's `tenancyDomain` / `appDomain`; unit tests pass fakes.
 */
export interface InstagramCanaryDependencies {
  organizationService: Pick<OrganizationService, 'findOrganizationByPublicId'>;
  contactService: Pick<ContactService, 'recordInboundContactEvent'>;
  automationRunService: Pick<
    AutomationRunService,
    'handleDirectMessage' | 'expireContactWaitingRuns'
  >;
  /** The canary organization's job scope, minted by the worker wiring (scope minting stays on worker paths). */
  jobScopeFor(organizationPublicId: string): OrganizationPrincipalDatabaseScope;
  /** Each database unit in a slot of the process's `instagram-database` limiter (SN24). */
  runInDatabaseSlot?: (<T>(callback: () => Promise<T>) => Promise<T>) | undefined;
}

/**
 * The previous message's verdict (see {@link InstagramCanarySendCheck}).
 *
 * @remarks
 * Pure.
 */
export function checkInstagramCanarySend(
  previous: InstagramCanaryMessageCheck | null,
): InstagramCanarySendCheck {
  if (previous === null) return 'none';
  const isSent =
    previous.status === 'sent' &&
    isInstagramCanaryMessageId(previous.instagramMessageId) &&
    isInstagramCanaryMessageId(previous.attemptProviderMessageId);
  return isSent ? 'passed' : 'failed';
}

/**
 * The synthetic DM canary (fix-dm-engine-hardening D36, D37, WC-2; ROUTE row R8b): every
 * {@link INSTAGRAM_CANARY_SETTINGS.passEveryMinutes} minutes it proves the DM engine end to end
 * without Meta — a synthetic inbound DM on the canary organization's contact starts a run of its
 * canary automation, whose message goes the normal way (the port's waiting message, the fast
 * ticket after commit, claim → send → save) through the dry-run sender
 * (`isInstagramCanaryOrganization` in the send core); the next pass checks that message landed.
 *
 * @remarks
 * - **Algorithm:** off unless `BACKLOG_ALERTS_ENABLED` and `INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID`
 *   name an organization. One read unit under the canary organization's job scope: the target (its
 *   oldest connected Instagram account and that account's oldest live contact) and the previous
 *   pass's message — the newest one made and due between 25 and 2 minutes ago. Sent with a
 *   `mid.canary.` id on the message and its attempt → a full pass: the gauge
 *   `instagram_canary_last_pass_timestamp_seconds` is set — with `SCALED_SWEEPS_ENABLED`, only when
 *   the run-through-expiry check passes too (R13): her waiting runs go through the run engine's
 *   expiry path (`expireContactWaitingRuns` with a zero wait — the previous pass's run, which waits
 *   for its hello's tap, is ended `wait_expired` by `endRun`, its key freed); with the flag off the
 *   check is `deferred` and never blocks. Then
 *   one unit, as intake does for her DM: her synthetic DM recorded on the contact (her window
 *   opens), then the engine's `handleDirectMessage` with a `canary.<uuid>` event and the canary
 *   keyword.
 * - **Failure modes:** an organization, account or contact missing → one warning
 *   (`app.instagram_canary.not_set_up`), nothing else; a failed check → a warning
 *   (`app.instagram_canary.check_failed`), no gauge — also when a previous pass left no waiting run to
 *   expire (the canary automation must wait for a tap); the engine starting nothing → a warning
 *   (`app.instagram_canary.not_started`) — the next pass then finds no message and the gauge ages
 *   into the page alert. A database error propagates (the run fails; the next one runs).
 * - **Side effects:** the gauge; the contact's activity row; the previous run ended `wait_expired`
 *   (its key, event and waiting messages); the engine's run, run event and waiting message, and the
 *   fast ticket after its commit. No Meta call anywhere (the dry-run sender).
 * - **Notes:** the job carries no payload — the organization is configuration, read at call time;
 *   the ticket it causes carries `organizationPublicId` as every fast ticket does. Safe to run
 *   twice: each pass is its own synthetic event.
 */
export class InstagramCanaryService {
  constructor(private readonly dependencies: InstagramCanaryDependencies) {}

  /**
   * One canary pass (see the class).
   *
   * @remarks
   * Algorithm, failure modes and side effects: as the class says.
   */
  async runCanaryPass({
    now = new Date(),
  }: {
    now?: Date;
  } = {}): Promise<InstagramCanaryPassResult> {
    if (!env.BACKLOG_ALERTS_ENABLED) return { outcome: 'skipped', reason: 'switched_off' };
    const organizationPublicId = env.INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID;
    if (organizationPublicId === undefined) {
      return { outcome: 'skipped', reason: 'not_configured' };
    }
    const organization =
      await this.dependencies.organizationService.findOrganizationByPublicId(organizationPublicId);
    const scope = this.dependencies.jobScopeFor(organizationPublicId);
    const read =
      organization === null
        ? null
        : await this.inSlot(() => this.readPass({ scope, organizationId: organization.id, now }));
    if (organization === null || read === null) {
      logger.warn({ organizationPublicId }, 'app.instagram_canary.not_set_up');
      return { outcome: 'skipped', reason: 'not_set_up' };
    }
    const sendCheck = checkInstagramCanarySend(read.previous);
    const expiredRunCount = env.SCALED_SWEEPS_ENABLED
      ? await this.inSlot(() =>
          this.dependencies.automationRunService.expireContactWaitingRuns({
            scope,
            organizationId: organization.id,
            contactId: read.target.contactId,
            // The canary's run waits since its own pass: a zero wait sends it the expiry way now.
            waitLimitMilliseconds: 0,
          }),
        )
      : null;
    const expiryCheck = checkInstagramCanaryExpiry({ sendCheck, expiredRunCount });
    const isFullPass =
      sendCheck === 'passed' && (expiryCheck === 'passed' || expiryCheck === 'deferred');
    if (isFullPass) {
      recordInstagramCanaryPass({ nowMilliseconds: now.getTime() });
    } else if (sendCheck === 'failed' || expiryCheck === 'failed') {
      logger.warn(
        {
          organizationPublicId,
          instagramMessagePublicId: read.previous?.publicId,
          status: read.previous?.status,
          expiryCheck,
        },
        'app.instagram_canary.check_failed',
      );
    }
    const nextRun = await this.inSlot(() =>
      this.startNextRun({ scope, organizationId: organization.id, target: read.target, now }),
    );
    if (nextRun !== 'run_started') {
      logger.warn({ organizationPublicId, outcome: nextRun }, 'app.instagram_canary.not_started');
    }
    const result: InstagramCanaryPassResult = {
      outcome: isFullPass ? 'passed' : 'not_passed',
      sendCheck,
      expiryCheck,
      nextRun,
    };
    logger.info({ organizationPublicId, ...result }, 'app.instagram_canary.completed');
    return result;
  }

  /** The target and the previous pass's message, in one read unit; `null` when not set up. */
  private readPass({
    scope,
    organizationId,
    now,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    now: Date;
  }): Promise<{
    target: InstagramCanaryTarget;
    previous: InstagramCanaryMessageCheck | null;
  } | null> {
    return withAppDatabaseContext({
      scope,
      callback: async (databaseHandle) => {
        const repository = new InstagramCanaryRepository(
          databaseHandle as RequestScopedPostgresDatabase,
        );
        const target = await repository.findTarget({ organizationId });
        if (target === null) return null;
        const minutesAgo = (minutes: number) =>
          new Date(now.getTime() - minutes * MILLISECONDS_PER_MINUTE);
        const previous = await repository.findNewestMessageBetween({
          organizationId,
          channelAccountId: target.channelAccountId,
          createdAfter: minutesAgo(INSTAGRAM_CANARY_SETTINGS.previousPassMaximumAgeMinutes),
          createdBefore: minutesAgo(INSTAGRAM_CANARY_SETTINGS.settleMinutes),
        });
        return { target, previous };
      },
    });
  }

  /**
   * Her synthetic DM, as intake records one (her contact event, then the engine), in one unit —
   * the engine's waiting message adds its fast ticket after this commit.
   */
  private startNextRun({
    scope,
    organizationId,
    target,
    now,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    target: InstagramCanaryTarget;
    now: Date;
  }): Promise<AutomationRunHandlingOutcome> {
    const eventId = `canary.${randomUUID()}`;
    return withAppDatabaseContext({
      scope,
      callback: async (databaseHandle) => {
        const recorded = await this.dependencies.contactService.recordInboundContactEvent({
          databaseHandle,
          organizationId,
          channelAccountId: target.channelAccountId,
          providerUserId: target.instagramUserId,
          kind: 'message',
          occurredAt: now,
          username: null,
        });
        const handled = await this.dependencies.automationRunService.handleDirectMessage({
          scope,
          channelAccountPublicId: target.channelAccountPublicId,
          contact: recorded.contact,
          event: {
            eventKey: `message:${eventId}`,
            eventId,
            occurredAt: now,
            isLastAttempt: true,
            requestId: 'instagram-canary',
          },
          kind: 'message',
          text: INSTAGRAM_CANARY_SETTINGS.directMessageText,
          quickReplyPayload: null,
          attachmentEmail: null,
          isFirstMessage: recorded.isFirstMessage,
        });
        return handled.outcome;
      },
    });
  }

  /** A database unit in the process's limiter slot when one is wired. */
  private inSlot<T>(callback: () => Promise<T>): Promise<T> {
    const runInDatabaseSlot = this.dependencies.runInDatabaseSlot;
    return runInDatabaseSlot === undefined ? callback() : runInDatabaseSlot(callback);
  }
}
