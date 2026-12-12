/**
 * The health problems' fixed lists and thresholds (feat-automation-health routes-final § 2, HP2–HP11):
 * the subjects, the kinds with their subject, the automation statuses and the deciding order, the
 * evaluation's thresholds and the retention of resolved episodes.
 */

/** What a problem is about (HP2). Mirrors `chk_health_problems_subject`. */
export const HEALTH_PROBLEM_SUBJECTS = [
  'automation',
  'instagram_account',
  'channel_connection',
] as const;

/** One value of {@link HEALTH_PROBLEM_SUBJECTS}. */
export type HealthProblemSubject = (typeof HEALTH_PROBLEM_SUBJECTS)[number];

/**
 * Every kind with its one subject (HP2): a connection's token about to end or ended and its missing
 * permission; an account's refused insights, silent webhooks, broken connection and conversations
 * owned by another app (feat-never-silent RG4); an automation's failing or stopped delivery and its
 * targeted post gone (feat-instagram-collabs-and-media HL1). Mirrors `chk_health_problems_kind_subject`.
 */
export const HEALTH_PROBLEM_KIND_SUBJECTS = {
  token_expiring: 'channel_connection',
  token_expired: 'channel_connection',
  permission_missing: 'channel_connection',
  insights_refused: 'instagram_account',
  webhooks_silent: 'instagram_account',
  account_disconnected: 'instagram_account',
  // feat-never-silent RG4: Instagram said another app or Meta's Business Agent owns her chats.
  conversation_routing: 'instagram_account',
  delivery_failing: 'automation',
  delivery_stopped: 'automation',
  // feat-instagram-collabs-and-media HL1: the post the automation answers is gone (Meta's "does not exist").
  post_unavailable: 'automation',
} as const satisfies Record<string, HealthProblemSubject>;

/** One problem kind (HP2). */
export type HealthProblemKind = keyof typeof HEALTH_PROBLEM_KIND_SUBJECTS;

/** Every kind of {@link HEALTH_PROBLEM_KIND_SUBJECTS}, in its order. */
export const HEALTH_PROBLEM_KINDS = Object.keys(HEALTH_PROBLEM_KIND_SUBJECTS) as [
  HealthProblemKind,
  ...HealthProblemKind[],
];

/**
 * How long `conversation_routing` stays present after Instagram last said another app owns a chat
 * of the account (feat-never-silent RG4, the pre-merge review): 24 hours — even while other chats'
 * sends get through.
 *
 * @remarks
 * Rationale: one chat owned by Meta's Business Agent refuses on and off while the rest send; without
 * a hold the problem would open, resolve and reopen with an email each cycle. With it, repeat refusals
 * stay one episode with one notice, and it resolves once a send got through and 24 quiet hours passed.
 * Consequences of change: shorter → faster to resolve, noisier; longer → slower. Last reviewed:
 * 2026-12-02.
 */
export const HEALTH_CONVERSATION_ROUTING_HOLD_HOURS = 24;

/** A live automation's health (HP4). Mirrors `chk_automations_health_status`. */
export const AUTOMATION_HEALTH_STATUSES = ['healthy', 'degraded', 'stopped'] as const;

/** One value of {@link AUTOMATION_HEALTH_STATUSES}. */
export type AutomationHealthStatus = (typeof AUTOMATION_HEALTH_STATUSES)[number];

/**
 * The open problems that stop an automation, in deciding order (HP4): its own stopped delivery, then
 * its connection's ended token, its account's broken connection, its connection's missing permission
 * (one its trigger needs) and its account's silent webhooks — the first open one is the reason.
 */
export const AUTOMATION_STOPPING_KINDS = [
  'delivery_stopped',
  'token_expired',
  'account_disconnected',
  'permission_missing',
  'webhooks_silent',
] as const satisfies readonly HealthProblemKind[];

/**
 * The open problems that degrade an automation (HP4) — when nothing stops it; the first open one is
 * the reason. `post_unavailable` never stops one (feat-instagram-collabs-and-media HL1): it may still
 * match other comments, and the team decides.
 */
export const AUTOMATION_DEGRADING_KINDS = [
  'delivery_failing',
  'post_unavailable',
] as const satisfies readonly HealthProblemKind[];

/**
 * The kinds a check already tells the team about (HP6): the reconnect notice for a broken token or
 * a broken account (`instagram.reconnect_required`) and the subscription check's
 * messages-webhook-missing notice — their episodes record `notified_by_existing_notice` and send no
 * second notice.
 */
export const HEALTH_PROBLEM_KINDS_WITH_EXISTING_NOTICE: ReadonlySet<HealthProblemKind> = new Set([
  'token_expired',
  'account_disconnected',
]);

/**
 * The window the delivery problems read (HP4): the exact last 24 hours of the automation's runs and
 * messages.
 *
 * @remarks
 * Rationale: the brief's "24 hours"; long enough for a quiet automation, short enough that a fixed
 * one turns healthy within a day. Consequences of change: longer → slower to open and to resolve.
 * Last reviewed: 2026-12-01.
 */
export const HEALTH_DELIVERY_WINDOW_HOURS = 24;

/**
 * The fewest settled automation messages in the window before `delivery_failing` can open (HP4,
 * H-D13).
 *
 * @remarks
 * Rationale: below 20, one or two failures swing the share. Consequences of change: lower → noisier
 * alerts for small automations; higher → a small automation never degrades. Last reviewed: 2026-12-01.
 */
export const HEALTH_DELIVERY_FAILING_MIN_SETTLED = 20;

/**
 * The failed share of the settled messages at which `delivery_failing` opens (HP4, H-D13): 25 %.
 *
 * @remarks
 * Rationale: a healthy automation fails a few percent (people who block or never consented); a
 * quarter means something systematic. Consequences of change: lower → earlier, noisier; higher →
 * later. Last reviewed: 2026-12-01.
 */
export const HEALTH_DELIVERY_FAILING_SHARE = 0.25;

/**
 * How old a run must be before its missing send counts towards `delivery_stopped` (HP4): a run that
 * started a minute ago may still be waiting for its first message.
 *
 * @remarks
 * Rationale: the lanes send most first messages within minutes; 30 minutes keeps a fresh run from
 * opening a false stop. Consequences of change: lower → false stops on busy lanes; higher → a real
 * stop is seen later. Last reviewed: 2026-12-01.
 */
export const HEALTH_DELIVERY_STOPPED_GRACE_MINUTES = 30;

/**
 * How long a resolved episode is kept (HP11): deleted 90 days after `resolved_at` by the daily
 * clean-up.
 *
 * @remarks
 * Rationale: three months of history for the problem list. Consequences of change: longer → a
 * bigger table; shorter → less history. Last reviewed: 2026-12-01.
 */
export const HEALTH_PROBLEM_RESOLVED_KEEP_DAYS = 90;

/** The problem list's page size (§ 2.5): 1–100, default 25. */
export const HEALTH_PROBLEM_LIST_LIMIT_DEFAULT = 25;

/** The problem list's largest page (§ 2.5). */
export const HEALTH_PROBLEM_LIST_LIMIT_MAX = 100;

/** The list's `state` filter (§ 2.8): open (default), resolved or all. */
export const HEALTH_PROBLEM_STATES = ['open', 'resolved', 'all'] as const;

/** One value of {@link HEALTH_PROBLEM_STATES}. */
export type HealthProblemState = (typeof HEALTH_PROBLEM_STATES)[number];

/** The audience every health notice goes to is the `automation_problem` kind's (HP8). */
export const HEALTH_PROBLEM_DEDUPE_KEY_PREFIX = 'health_problem';
