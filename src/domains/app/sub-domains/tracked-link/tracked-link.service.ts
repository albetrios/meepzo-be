import {
  type OrganizationPrincipalDatabaseScope,
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { generateRandomLowercaseAlphanumeric } from '@/shared/utils/identity/public-id.util.js';
import { isPostgresUniqueViolation } from '@/shared/utils/infrastructure/postgres-error.util.js';
import { NotFoundError, ServiceUnavailableError } from '@/shared/errors/index.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  TRACKED_LINK_CRAWLER_AGENTS,
  type TrackedLinkClickClient,
} from './tracked-link-click/tracked-link-click.constants.js';
import type { TrackedLinkClickRecordLimiter } from './tracked-link-click/tracked-link-click-record-limiter.js';
import {
  TRACKED_LINK_CODE_INSERT_ATTEMPTS,
  TRACKED_LINK_CODE_LENGTH,
  TRACKED_LINK_CODE_PATTERN,
} from './tracked-link.constants.js';
import type { TrackedLinkRepository } from './tracked-link.repository.js';
import type {
  TrackedLinkEnsureInput,
  TrackedLinkEnsurePort,
  TrackedLinkForOpen,
  TrackedLinkOpenInput,
  TrackedLinkOpenResult,
} from './tracked-link.types.js';

const CODE_REGULAR_EXPRESSION = new RegExp(TRACKED_LINK_CODE_PATTERN);
const CRAWLER_AGENTS_LOWERCASE = TRACKED_LINK_CRAWLER_AGENTS.map((agent) => agent.toLowerCase());

/**
 * 404 `tracked_link_not_found` — a malformed or unknown code (routes-final § 1.9).
 *
 * @remarks
 * One answer for both cases, so a probe cannot tell a malformed code from an unused one.
 */
export function trackedLinkNotFoundError(): NotFoundError {
  return new NotFoundError('Tracked link').withReason('tracked_link_not_found');
}

/**
 * 503 `tracked_link_unavailable` — the link could not be read (TL8).
 *
 * @remarks
 * Only before the link is read: once its URL is known the redirect always happens (fail-open).
 */
export function trackedLinkUnavailableError(): ServiceUnavailableError {
  return new ServiceUnavailableError('errors:trackedLinkUnavailable').withReason(
    'tracked_link_unavailable',
  );
}

/**
 * `crawler` for a `HEAD` request or a known link-preview agent, else `person` (TL6).
 *
 * @remarks
 * A case-insensitive substring match against `TRACKED_LINK_CRAWLER_AGENTS`; a missing agent is a
 * person. Only a person's first open is counted.
 */
export function classifyTrackedLinkClient({
  isHeadRequest,
  userAgent,
}: {
  isHeadRequest: boolean;
  userAgent: string | undefined;
}): TrackedLinkClickClient {
  if (isHeadRequest) return 'crawler';
  const agent = (userAgent ?? '').toLowerCase();
  return CRAWLER_AGENTS_LOWERCASE.some((crawler) => agent.includes(crawler)) ? 'crawler' : 'person';
}

/**
 * The tracked links (feat-notifications-links-tags-and-inbox routes-final § 1, TL1–TL8): the public
 * redirect's open — find the organization, read the link, record the click, answer the stored URL —
 * and the contacts' opened-link counts (§ 5, BT3).
 *
 * @remarks
 * - **Algorithm:** a malformed code is a 404 with no database read; the SECURITY DEFINER resolver
 *   names the organization (TL1), then one `PRINCIPAL_SCOPE.VERIFIED` unit reads the link under RLS
 *   and, unless the address is over the soft limit (TL7), a second records the click (TL6).
 * - **Failure modes:** the resolver or the read failing → 503 `tracked_link_unavailable` (nowhere to
 *   send, TL8); an unknown code → 404 `tracked_link_not_found`; the record failing is logged and the
 *   redirect still happens (fail-open, TL8).
 * - **Side effects:** the click writes of {@link TrackedLinkRepository.recordClick}; one Redis count.
 * - **Notes:** the destination is only ever the stored `target_url` — nothing from the request is
 *   used (§ 1.10, no open redirect).
 */
export class TrackedLinkService implements TrackedLinkEnsurePort {
  constructor(
    private readonly repository: TrackedLinkRepository,
    private readonly recordLimiter: TrackedLinkClickRecordLimiter,
  ) {}

  /**
   * The message's link codes by slot, made before its Meta call (TL4): a retry or resend of the
   * same message gets the same codes, never a second link.
   *
   * @remarks
   * Algorithm: draw one 12-character `[a-z0-9]` code per slot, upsert them in the organization's
   * unit; a drawn code another link already holds (a unique violation) draws again, up to
   * `TRACKED_LINK_CODE_INSERT_ATTEMPTS` units. Failure modes: any other database error, or the
   * last collision, propagates — the send is retried as for any compose read. Side effects: writes
   * `app.tracked_links`.
   */
  async ensureTrackedLinks({
    scope,
    input,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    input: TrackedLinkEnsureInput;
  }): Promise<ReadonlyMap<string, string>> {
    if (input.links.length === 0) return new Map();
    for (let attempt = 1; ; attempt += 1) {
      const codes = input.links.map(() =>
        generateRandomLowercaseAlphanumeric(TRACKED_LINK_CODE_LENGTH),
      );
      try {
        return await withAppDatabaseContext({
          scope,
          callback: () => this.repository.upsertLinks({ input, codes }),
        });
      } catch (error) {
        if (!isPostgresUniqueViolation(error) || attempt >= TRACKED_LINK_CODE_INSERT_ATTEMPTS) {
          throw error;
        }
      }
    }
  }

  /**
   * How many of our links each of the page's contacts opened — `counts.link_clicks` of the contact
   * list and detail (feat-notifications-links-tags-and-inbox BT3).
   *
   * @remarks
   * Algorithm: one batched read for the whole page (never one per contact), in the caller's unit of
   * work and organization scope; a contact who opened none is absent (the caller reads 0). A link
   * whose message was purged still counts (links are kept forever, § 5.10). Failure modes: database
   * errors propagate (the caller's read fails as any of its reads). Side effects: none.
   */
  countContactLinkClicks(input: {
    organizationId: number;
    contactIds: readonly number[];
  }): Promise<ReadonlyMap<number, number>> {
    return this.repository.countClickedLinksByContact(input);
  }

  /** Opens a tracked link: where to send the person, and the click recorded on the way. */
  async openTrackedLink(input: TrackedLinkOpenInput): Promise<TrackedLinkOpenResult> {
    if (!CODE_REGULAR_EXPRESSION.test(input.code)) throw trackedLinkNotFoundError();
    const found = await this.readLink(input.code);
    if (found === null) throw trackedLinkNotFoundError();
    const recorded = await this.recordOpen({ ...found, input });
    return { targetUrl: found.link.targetUrl, recorded };
  }

  /** The organization and its link for the code, or `null`; a database failure is the 503. */
  private async readLink(
    code: string,
  ): Promise<{ organizationPublicId: string; link: TrackedLinkForOpen } | null> {
    try {
      const organizationPublicId = await this.repository.resolveOrganizationPublicIdForCode(code);
      if (organizationPublicId === null) return null;
      // The SECURITY DEFINER resolver named the organization of this code (TL1) — VERIFIED (ledgered).
      const link = await withAppDatabaseContext({
        scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId }),
        callback: () => this.repository.findLinkForOpen({ organizationPublicId, code }),
      });
      return link === null ? null : { organizationPublicId, link };
    } catch (error) {
      logger.error({ err: error }, 'tracked_link.read_failed');
      throw trackedLinkUnavailableError();
    }
  }

  /** Records the open unless the address is over the soft limit; never fails the redirect. */
  private async recordOpen({
    organizationPublicId,
    link,
    input,
  }: {
    organizationPublicId: string;
    link: TrackedLinkForOpen;
    input: TrackedLinkOpenInput;
  }): Promise<TrackedLinkOpenResult['recorded']> {
    try {
      if (!(await this.recordLimiter.mayRecord(input.ipAddress))) return null;
      const client = classifyTrackedLinkClient(input);
      const { isCounted } = await withAppDatabaseContext({
        scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId }),
        callback: () => this.repository.recordClick({ link, client }),
      });
      return { client, isCounted };
    } catch (error) {
      logger.warn({ err: error, trackedLinkId: link.id }, 'tracked_link.click_record_failed');
      return null;
    }
  }
}
