import {
  META_INSIGHTS_PERMISSION,
  META_REQUIRED_PERMISSIONS,
} from '@/domains/app/sub-domains/channel-connection/channel-connection.constants.js';
import { CHANNEL_CONNECTION_TOKEN_EXPIRY_WARNING_DAYS } from '@/domains/app/sub-domains/channel-connection/workers/channel-connection-token-check.constants.js';
import { MILLISECONDS_PER_DAY } from '@/shared/constants/ttl.constants.js';
import {
  AUTOMATION_DEGRADING_KINDS,
  AUTOMATION_STOPPING_KINDS,
  type AutomationHealthStatus,
  HEALTH_CONVERSATION_ROUTING_HOLD_HOURS,
  HEALTH_DELIVERY_FAILING_MIN_SETTLED,
  HEALTH_DELIVERY_FAILING_SHARE,
  HEALTH_PROBLEM_KIND_SUBJECTS,
  HEALTH_PROBLEM_KINDS_WITH_EXISTING_NOTICE,
  type HealthProblemKind,
} from './health-problem.constants.js';
import type {
  HealthAccountFacts,
  HealthAutomationFacts,
  HealthConnectionFacts,
  HealthProblemKey,
} from './health-problem.repository.js';

/** One problem the recorded facts show now (HP3), with its key, detail and notice. */
export interface PresentHealthProblem {
  key: HealthProblemKey;
  detail: Record<string, unknown>;
  /** A check's own notice already tells the team (HP6). */
  isCoveredByExistingNotice: boolean;
}

/** The ways to start that read comments: they need the comments permission too (HP4). */
const COMMENT_TRIGGER_TYPES: ReadonlySet<string> = new Set([
  'comment',
  'live_comment',
  'ad_comment',
]);

/** The required permissions one way to start needs (HP4): messages and basic, plus comments for a comment start. */
export function permissionsNeededBy(triggerType: string): readonly string[] {
  return COMMENT_TRIGGER_TYPES.has(triggerType)
    ? META_REQUIRED_PERMISSIONS
    : META_REQUIRED_PERMISSIONS.filter((permission) => permission !== 'instagram_manage_comments');
}

/** The open-once key of a connection's, an account's or an automation's problem. */
function keyOf({
  kind,
  automationId = null,
  channelAccountId = null,
  channelConnectionId = null,
}: {
  kind: HealthProblemKind;
  automationId?: number | null;
  channelAccountId?: number | null;
  channelConnectionId?: number | null;
}): HealthProblemKey {
  return { kind, automationId, channelAccountId, channelConnectionId };
}

/** Whether `key` is the same subject and kind as `other` (the open-once key). */
export function isSameHealthProblem({
  key,
  other,
}: {
  key: HealthProblemKey;
  other: HealthProblemKey;
}): boolean {
  return (
    key.kind === other.kind &&
    key.automationId === other.automationId &&
    key.channelAccountId === other.channelAccountId &&
    key.channelConnectionId === other.channelConnectionId
  );
}

/** The connections' problems (HP3): the token ended or about to end, a required permission missing. */
function connectionProblems({
  connections,
  now,
}: {
  connections: readonly HealthConnectionFacts[];
  now: Date;
}): PresentHealthProblem[] {
  const warningEnd =
    now.getTime() + CHANNEL_CONNECTION_TOKEN_EXPIRY_WARNING_DAYS * MILLISECONDS_PER_DAY;
  const problems: PresentHealthProblem[] = [];
  for (const connection of connections) {
    const expiresAt = connection.tokenExpiresAt?.getTime() ?? null;
    const isExpired =
      connection.status === 'error' || (expiresAt !== null && expiresAt <= now.getTime());
    if (isExpired) {
      problems.push({
        key: keyOf({ kind: 'token_expired', channelConnectionId: connection.id }),
        detail: { connection_status: connection.status },
        isCoveredByExistingNotice: true,
      });
    } else if (expiresAt !== null && expiresAt <= warningEnd) {
      problems.push({
        key: keyOf({ kind: 'token_expiring', channelConnectionId: connection.id }),
        detail: { expires_at: new Date(expiresAt).toISOString() },
        isCoveredByExistingNotice: false,
      });
    }
    const missing = META_REQUIRED_PERMISSIONS.filter(
      (permission) => !connection.scopes.includes(permission),
    );
    if (missing.length > 0) {
      problems.push({
        key: keyOf({ kind: 'permission_missing', channelConnectionId: connection.id }),
        detail: { missing_permissions: missing },
        isCoveredByExistingNotice: false,
      });
    }
  }
  return problems;
}

/** The account's webhook silence (AH4): the missed-comment look's mark first, else the messages one. */
function silenceOf(account: HealthAccountFacts): { source: string; since: Date } | null {
  if (account.webhooksSilentSince !== null) {
    return { source: 'missed_comments', since: account.webhooksSilentSince };
  }
  if (account.messagesWebhookMissingAt !== null) {
    return { source: 'messages_webhook_missing', since: account.messagesWebhookMissingAt };
  }
  return null;
}

/**
 * Whether `conversation_routing` is present (feat-never-silent RG4): Instagram said another app owns
 * a chat (within the kept attempts), and either no send got through since or it said so within
 * {@link HEALTH_CONVERSATION_ROUTING_HOLD_HOURS}.
 */
function isRoutingProblemPresent({
  account,
  now,
}: {
  account: HealthAccountFacts;
  now: Date;
}): boolean {
  if (account.routingOwnedElsewhereAt === null) return false;
  if (!account.isSentAfterRouting) return true;
  const holdMilliseconds = HEALTH_CONVERSATION_ROUTING_HOLD_HOURS * 60 * 60 * 1000;
  return now.getTime() - account.routingOwnedElsewhereAt.getTime() < holdMilliseconds;
}

/**
 * The accounts' problems (HP3): the connection broken, the insights refused, a conversation owned by
 * another app (feat-never-silent RG4, held 24 hours), the webhooks silent.
 */
function accountProblems({
  accounts,
  now,
}: {
  accounts: readonly HealthAccountFacts[];
  now: Date;
}): PresentHealthProblem[] {
  const problems: PresentHealthProblem[] = [];
  for (const account of accounts) {
    if (account.connectionStatus === 'error') {
      problems.push({
        key: keyOf({ kind: 'account_disconnected', channelAccountId: account.id }),
        detail: { connection_status: account.connectionStatus },
        isCoveredByExistingNotice: true,
      });
    }
    if (account.scopes !== null && !account.scopes.includes(META_INSIGHTS_PERMISSION)) {
      problems.push({
        key: keyOf({ kind: 'insights_refused', channelAccountId: account.id }),
        detail: { missing_permissions: [META_INSIGHTS_PERMISSION] },
        isCoveredByExistingNotice: false,
      });
    }
    const routingSince = account.routingOwnedElsewhereAt;
    if (routingSince !== null && isRoutingProblemPresent({ account, now })) {
      // feat-never-silent RG4: Instagram said another app owns her chats — nothing got through since,
      // or it said so within the hold (one episode, one notice, never flapping).
      problems.push({
        key: keyOf({ kind: 'conversation_routing', channelAccountId: account.id }),
        detail: {
          since: routingSince.toISOString(),
          last_handoff_reason: account.lastHandoffReason,
        },
        isCoveredByExistingNotice: false,
      });
    }
    const silence = silenceOf(account);
    if (silence !== null) {
      // The missed-comment look's and the subscription check's own notices told the team (AH4, HP6).
      problems.push({
        key: keyOf({ kind: 'webhooks_silent', channelAccountId: account.id }),
        detail: { source: silence.source, since: silence.since.toISOString() },
        isCoveredByExistingNotice: true,
      });
    }
  }
  return problems;
}

/**
 * The automations' delivery problems (HP4): at least {@link HEALTH_DELIVERY_FAILING_MIN_SETTLED}
 * settled with {@link HEALTH_DELIVERY_FAILING_SHARE} or more failed → `delivery_failing`; runs
 * started (before the grace) but nothing sent → `delivery_stopped`.
 */
function deliveryProblems(automations: readonly HealthAutomationFacts[]): PresentHealthProblem[] {
  const problems: PresentHealthProblem[] = [];
  for (const automation of automations) {
    const keys = { automationId: automation.id, channelAccountId: automation.channelAccountId };
    if (automation.runCount > 0 && automation.sentCount === 0) {
      problems.push({
        key: keyOf({ kind: 'delivery_stopped', ...keys }),
        detail: { run_count: automation.runCount, settled_count: automation.settledCount },
        isCoveredByExistingNotice: false,
      });
    } else if (
      automation.settledCount >= HEALTH_DELIVERY_FAILING_MIN_SETTLED &&
      automation.failedCount / automation.settledCount >= HEALTH_DELIVERY_FAILING_SHARE
    ) {
      problems.push({
        key: keyOf({ kind: 'delivery_failing', ...keys }),
        detail: {
          settled_count: automation.settledCount,
          failed_count: automation.failedCount,
        },
        isCoveredByExistingNotice: false,
      });
    }
  }
  return problems;
}

/**
 * The automations' gone targets (feat-instagram-collabs-and-media HL2): a live automation whose
 * `specific` or linked `next` post read as gone (`app.instagram_media.unavailable_at`) →
 * `post_unavailable`, detail `{ instagram_media_id, unavailable_since }`. The repository keeps the
 * fact only for those two scopes.
 */
function targetProblems(automations: readonly HealthAutomationFacts[]): PresentHealthProblem[] {
  const problems: PresentHealthProblem[] = [];
  for (const automation of automations) {
    if (automation.targetUnavailableAt === null || automation.targetInstagramMediaId === null) {
      continue;
    }
    problems.push({
      key: keyOf({
        kind: 'post_unavailable',
        automationId: automation.id,
        channelAccountId: automation.channelAccountId,
      }),
      detail: {
        instagram_media_id: automation.targetInstagramMediaId,
        unavailable_since: automation.targetUnavailableAt.toISOString(),
      },
      isCoveredByExistingNotice: false,
    });
  }
  return problems;
}

/**
 * Every problem the recorded facts show now (HP3) — pure: the connections', the accounts', the
 * automations' gone targets (feat-instagram-collabs-and-media HL3 — never skipped: the fact comes only
 * from Meta's explicit "does not exist") and, unless Meta is down for every account (`isMetaDown`,
 * § 2.10), the automations' delivery problems.
 *
 * @remarks
 * Algorithm: one pass per fact list. Failure modes: none. Side effects: none. Notes: the token and
 * the account checks, the subscription check and the insights read keep writing the facts; nothing
 * here calls Meta.
 */
export function decidePresentHealthProblems({
  connections,
  accounts,
  automations,
  isMetaDown,
  now,
}: {
  connections: readonly HealthConnectionFacts[];
  accounts: readonly HealthAccountFacts[];
  automations: readonly HealthAutomationFacts[];
  isMetaDown: boolean;
  now: Date;
}): PresentHealthProblem[] {
  return [
    ...connectionProblems({ connections, now }),
    ...accountProblems({ accounts, now }),
    ...targetProblems(automations),
    ...(isMetaDown ? [] : deliveryProblems(automations)),
  ];
}

/**
 * Whether a kind is one an automation's delivery opens (skipped while Meta is down) — every automation
 * kind but `post_unavailable`, whose fact is not a delivery count (feat-instagram-collabs-and-media HL3).
 */
export function isDeliveryKind(kind: string): boolean {
  return (
    HEALTH_PROBLEM_KIND_SUBJECTS[kind as HealthProblemKind] === 'automation' &&
    kind !== 'post_unavailable'
  );
}

/** The kinds a check's own notice covers (HP6) — whatever the episode's source. */
export function isKindCoveredByExistingNotice(kind: HealthProblemKind): boolean {
  return HEALTH_PROBLEM_KINDS_WITH_EXISTING_NOTICE.has(kind);
}

/**
 * A live automation's status from the open problems (HP4): stopped by the first open stopping kind
 * (its own delivery stop, its connection's ended token or missing permission its trigger needs, its
 * account's broken connection or silent webhooks), degraded by its failing delivery or its gone post
 * (feat-instagram-collabs-and-media HL1), else healthy.
 *
 * @remarks
 * Algorithm: the stopping kinds in order, then the degrading ones. Failure modes: none. Side effects:
 * none.
 */
export function decideAutomationHealth({
  automation,
  channelConnectionId,
  openProblems,
}: {
  automation: Pick<HealthAutomationFacts, 'id' | 'channelAccountId' | 'triggerType'>;
  channelConnectionId: number | null;
  openProblems: readonly { key: HealthProblemKey; detail: Record<string, unknown> }[];
}): { status: AutomationHealthStatus; reason: HealthProblemKind | null } {
  const concerns = (problem: {
    key: HealthProblemKey;
    detail: Record<string, unknown>;
  }): boolean => {
    const { key } = problem;
    if (key.automationId !== null) return key.automationId === automation.id;
    if (key.channelConnectionId !== null) {
      if (key.channelConnectionId !== channelConnectionId) return false;
      if (key.kind !== 'permission_missing') return true;
      const missing = (problem.detail.missing_permissions as string[] | undefined) ?? [];
      return permissionsNeededBy(automation.triggerType).some((needed) => missing.includes(needed));
    }
    return key.channelAccountId === automation.channelAccountId;
  };
  const mine = openProblems.filter(concerns).map((problem) => problem.key.kind);
  const stopping = AUTOMATION_STOPPING_KINDS.find((kind) => mine.includes(kind));
  if (stopping !== undefined) return { status: 'stopped', reason: stopping };
  const degrading = AUTOMATION_DEGRADING_KINDS.find((kind) => mine.includes(kind));
  if (degrading !== undefined) return { status: 'degraded', reason: degrading };
  return { status: 'healthy', reason: null };
}
