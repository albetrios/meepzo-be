import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { NotFoundError } from '@/shared/errors/index.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { assertTeamOrganizationForRead } from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import { channelAccountNotFoundError } from '@/domains/app/sub-domains/channel-account/channel-account-error.util.js';
import { ChannelAccountRepository } from '@/domains/app/sub-domains/channel-account/channel-account.repository.js';
import { ChannelConnectionRepository } from '@/domains/app/sub-domains/channel-connection/channel-connection.repository.js';
import type { ChannelConnectionTokenService } from '@/domains/app/sub-domains/channel-connection/channel-connection-token.service.js';
import { ChannelConnectionUsageRepository } from '@/domains/app/sub-domains/channel-connection/channel-connection-usage.repository.js';
import { META_REQUIRED_PERMISSIONS } from '@/domains/app/sub-domains/channel-connection/channel-connection.constants.js';
import { HealthProblemRepository } from '@/domains/app/sub-domains/health-problem/health-problem.repository.js';
import { permissionsNeededBy } from '@/domains/app/sub-domains/health-problem/health-problem-evaluation.util.js';
import { serializeHealthProblem } from '@/domains/app/sub-domains/health-problem/health-problem.serializer.js';
import { InstagramAccountRepository } from '@/domains/app/sub-domains/instagram-account/instagram-account.repository.js';
import type { InstagramSendingService } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.service.js';
import type { SendingStateService } from '@/domains/app/sub-domains/instagram-sending/sending-state.service.js';
import {
  checkErrorCodeOf,
  daysUntil,
  isoOrNull,
  metaUsageBandOf,
} from './instagram-account-health.serializer.js';
import type { InstagramAccountHealthOutput } from './instagram-account-health.types.js';

/**
 * One Instagram account's health in one read (feat-automation-health routes-final § 3, AH1–AH6,
 * route 7): it composes what the checks and services already record — nothing is computed twice.
 *
 * @remarks
 * - **Algorithm:** one unit — the team check, the account of any status (a disconnected or revoked
 *   one still answers, § 3.10; another organization's or a non-Instagram one `404
 *   channel_account_not_found`), its Instagram row (webhooks, message access), its connection and
 *   token end, Meta's usage readings, the needed permissions from its live automations, its open
 *   problems; then route 63's sending status (`null` when the account is not connected) and the app-wide
 *   stop (AH5).
 * - **Failure modes:** the `404`s above; database errors propagate.
 * - **Side effects:** none — never calls Meta (§ 3.10).
 * - **Notes:** the last check error is a code, never Meta's message (AH6).
 */
export class InstagramAccountHealthService {
  constructor(
    private readonly dependencies: {
      organizationService: Pick<OrganizationService, 'requireOrganizationByPublicId'>;
      sendingService: Pick<InstagramSendingService, 'getSendingStatus'>;
      sendingStateService: Pick<SendingStateService, 'readSendingState'>;
      /** The token's end only (MC9: the token is read through its service). */
      tokenService: Pick<ChannelConnectionTokenService, 'findAccessToken'>;
    },
  ) {}

  /**
   * Route 7: one account's health.
   *
   * @remarks
   * Algorithm: as the class says. Failure modes: as the class says. Side effects: none.
   */
  async getAccountHealth({
    scope,
    channelAccountPublicId,
    now = new Date(),
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    channelAccountPublicId: string;
    now?: Date;
  }): Promise<InstagramAccountHealthOutput> {
    const read = await readAccountHealthFacts({
      organizationService: this.dependencies.organizationService,
      scope,
      channelAccountPublicId,
    });
    const connectionId = read.account.channel_connection_id;
    const token =
      connectionId === null
        ? null
        : await this.dependencies.tokenService.findAccessToken({
            scope,
            channelConnection: {
              organizationId: read.organizationId,
              channelConnectionId: connectionId,
            },
          });
    const sending = await this.readSendingStatus({ scope, channelAccountPublicId });
    const sendingState = await this.dependencies.sendingStateService.readSendingState();
    return buildInstagramAccountHealthOutput({
      read,
      tokenExpiresAt: token?.expiresAt ?? null,
      sending,
      sendingState,
      now,
    });
  }

  /** Route 63's object, or `null` when the account is not connected (its `404 instagram_not_connected`). */
  private async readSendingStatus({
    scope,
    channelAccountPublicId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    channelAccountPublicId: string;
  }): Promise<InstagramAccountHealthOutput['sending']> {
    try {
      return await this.dependencies.sendingService.getSendingStatus({
        scope,
        channelAccountPublicId,
      });
    } catch (error) {
      if (error instanceof NotFoundError) return null;
      throw error;
    }
  }
}

/** What route 7's read unit returns (the account, its Instagram row and connection, usage, problems). */
type AccountHealthRead = Awaited<ReturnType<typeof readAccountHealthFacts>>;

/**
 * Route 7's object from the read unit and the sending reads (feat-automation-health § 3.6): the
 * needed and missing permissions, Meta's usage band and wait, the routing state (feat-never-silent
 * RG4). Pure — split out of {@link InstagramAccountHealthService.getAccountHealth}
 * (fix-selection-and-debt R4).
 */
function buildInstagramAccountHealthOutput({
  read,
  tokenExpiresAt,
  sending,
  sendingState,
  now,
}: {
  read: AccountHealthRead;
  tokenExpiresAt: Date | null;
  sending: InstagramAccountHealthOutput['sending'];
  sendingState: { all_stop_reason?: string | null; all_stop_until?: Date | null } | null;
  now: Date;
}): InstagramAccountHealthOutput {
  const granted = read.account.scopes ?? read.connection?.scopes ?? [];
  const needed = [
    ...new Set(
      read.triggerTypes.length === 0
        ? [...META_REQUIRED_PERMISSIONS]
        : read.triggerTypes.flatMap((type) => [...permissionsNeededBy(type)]),
    ),
  ].sort((left, right) => left.localeCompare(right));
  const missing = needed.filter((permission) => !granted.includes(permission));
  const percent = Math.max(0, ...read.usage.map((entry) => entry.usagePercent));
  const waits = read.usage
    .map((entry) => entry.waitUntil)
    .filter((at): at is Date => at !== null && at.getTime() > now.getTime());
  const routingProblem = read.openProblems.find(
    (problem) => problem.kind === 'conversation_routing',
  );
  return {
    channel_account_id: read.account.public_id,
    connection: {
      status: read.connection?.status ?? null,
      status_changed_at: isoOrNull(read.connection?.status_changed_at),
      token_expires_at: isoOrNull(tokenExpiresAt),
      token_expires_in_days: daysUntil({ at: tokenExpiresAt, now }),
      last_checked_at: isoOrNull(read.connection?.last_checked_at),
      last_check_error: checkErrorCodeOf(read.connection?.last_check_error ?? null),
    },
    permissions: {
      granted: [...granted].sort((left, right) => left.localeCompare(right)),
      needed,
      missing,
      fix: missing.length > 0 ? 'reconnect' : null,
    },
    webhooks: {
      subscribed_at: isoOrNull(read.instagram?.webhook_subscribed_at),
      last_event_received_at: isoOrNull(read.instagram?.last_event_received_at),
      messages_webhook_seen_at: isoOrNull(read.instagram?.messages_webhook_seen_at),
      messages_webhook_missing_at: isoOrNull(read.instagram?.messages_webhook_missing_at),
      silent_since: isoOrNull(read.instagram?.webhooks_silent_since),
    },
    message_access: {
      state: read.instagram?.message_access ?? 'unknown',
      checked_at: isoOrNull(read.instagram?.message_access_checked_at),
    },
    conversation_routing: {
      owned_elsewhere_since: isoOrNull(routingProblem?.opened_at),
      last_handoff_reason: read.instagram?.last_handoff_reason ?? null,
      fix: routingProblem === undefined ? null : 'check_conversation_routing',
    },
    sending,
    meta_usage: {
      percent,
      band: metaUsageBandOf(percent),
      wait_until:
        waits.length === 0
          ? null
          : new Date(Math.max(...waits.map((at) => at.getTime()))).toISOString(),
    },
    meta_state:
      sendingState?.all_stop_reason == null
        ? null
        : {
            stop_reason: sendingState.all_stop_reason,
            until: isoOrNull(sendingState.all_stop_until),
          },
    open_problems: read.openProblems.map(serializeHealthProblem),
  };
}

/**
 * Route 7's read unit (feat-automation-health § 3): the team check, the account of any status (a
 * disconnected or revoked one still answers; another organization's or a non-Instagram one `404
 * channel_account_not_found`), its Instagram row, its connection, Meta's usage readings, its live
 * automations' trigger types and its open problems. Split out of the service
 * (fix-selection-and-debt R4).
 */
async function readAccountHealthFacts({
  organizationService,
  scope,
  channelAccountPublicId,
}: {
  organizationService: Pick<OrganizationService, 'requireOrganizationByPublicId'>;
  scope: OrganizationPrincipalDatabaseScope;
  channelAccountPublicId: string;
}) {
  return withAppDatabaseContext({
    scope,
    callback: async () => {
      const organization = await organizationService.requireOrganizationByPublicId(
        scope.organizationPublicId,
      );
      assertTeamOrganizationForRead({ organization });
      const account = await new ChannelAccountRepository().findByPublicId({
        organizationId: organization.id,
        channelAccountPublicId,
      });
      if (account === null || account.channel !== 'instagram') throw channelAccountNotFoundError();
      const [instagram] = await new InstagramAccountRepository().findByChannelAccountIds({
        organizationId: organization.id,
        channelAccountIds: [account.id],
      });
      const connectionId = account.channel_connection_id;
      const [connection] =
        connectionId === null
          ? []
          : await new ChannelConnectionRepository().findByIds({
              organizationId: organization.id,
              channelConnectionIds: [connectionId],
            });
      const usage =
        connection === undefined
          ? []
          : await new ChannelConnectionUsageRepository().listEntries({
              organizationPublicId: scope.organizationPublicId,
              channelConnectionPublicId: connection.public_id,
            });
      const problems = new HealthProblemRepository();
      const triggerTypes = await problems.listLiveTriggerTypes({
        organizationId: organization.id,
        channelAccountId: account.id,
      });
      const openProblems = await problems.listOpenForAccount({
        organizationId: organization.id,
        channelAccountId: account.id,
        channelConnectionId: connectionId,
      });
      return {
        organizationId: organization.id,
        account,
        instagram,
        connection,
        usage,
        triggerTypes,
        openProblems,
      };
    },
  });
}
