/**
 * The automation outcomes' fixed lists (feat-automation-health routes-final § 1, AO2, AO5, AO6): the
 * eight outcomes, the reasons each takes, the count rows' slots and the lookup's cap.
 */
import { AUTOMATION_RUN_IGNORED_REASONS } from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';
import { INSTAGRAM_MESSAGE_REASONS } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.constants.js';
import { INSTAGRAM_SEND_RESULT_GROUPS } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';

/**
 * Every outcome of an automation for one person (AO2), each a stored value: a run started
 * (`triggered`) or did not (`ignored`); its message `sent`, `unknown` (Meta did not answer — it may
 * have arrived), `skipped`, `failed` or `expired`; she answered after the automation's DM
 * (`replied`). Mirrors `chk_automation_outcome_day_counts_outcome`.
 */
export const AUTOMATION_OUTCOMES = [
  'triggered',
  'ignored',
  'sent',
  'unknown',
  'skipped',
  'failed',
  'expired',
  'replied',
] as const;

/** One value of {@link AUTOMATION_OUTCOMES}. */
export type AutomationOutcome = (typeof AUTOMATION_OUTCOMES)[number];

/**
 * The failure groups a `failed` outcome takes as its reason (AO2): every send result group but
 * `sent` — rate-limited, recipient unavailable, token, … (`INSTAGRAM_SEND_RESULT_GROUPS`).
 */
export const AUTOMATION_OUTCOME_FAILED_REASONS = INSTAGRAM_SEND_RESULT_GROUPS.filter(
  (group) => group !== 'sent',
);

/** The reason list of an outcome that takes none (its reason is `''`). */
const NO_REASONS: readonly string[] = [];

/**
 * The reasons each outcome takes (AO2): the run-ignored reasons for `ignored`, the message reasons
 * for `skipped` and `expired`, the failure groups for `failed`; none for the other four — their
 * reason is the empty string. Mirrors the per-outcome arms of `chk_automation_outcome_day_counts_reason`.
 *
 * @remarks
 * Rationale: derived from the lists that already name each reason, so a reason added there is
 * allowed here in the same change (the migration's CHECK is pinned to this map by a policy test).
 * Consequences of change: a new reason needs the CHECK restated in a migration. Last reviewed:
 * 2026-12-01.
 */
export const AUTOMATION_OUTCOME_REASONS: Readonly<Record<AutomationOutcome, readonly string[]>> = {
  triggered: NO_REASONS,
  ignored: AUTOMATION_RUN_IGNORED_REASONS,
  sent: NO_REASONS,
  unknown: NO_REASONS,
  skipped: INSTAGRAM_MESSAGE_REASONS,
  failed: AUTOMATION_OUTCOME_FAILED_REASONS,
  expired: INSTAGRAM_MESSAGE_REASONS,
  replied: NO_REASONS,
};

/**
 * The slot rows one count is spread over (AO5): a count lands in `contact id mod 8`, and every read
 * sums the slots — as the analytics day counts do.
 *
 * @remarks
 * Rationale: a busy automation's sends then never queue on one row. Consequences of change: the
 * column's CHECK (`chk_automation_outcome_day_counts_slot`) must match. Last reviewed: 2026-12-01.
 */
export const AUTOMATION_OUTCOME_SLOTS = 8;

/**
 * The most entries one lookup answers (AO6): the newest 100 across the four sources, with
 * `is_truncated` when more were found.
 *
 * @remarks
 * Rationale: a contact's or comment's history is short; the sources are merged, so no cursor.
 * Consequences of change: a bigger answer, each source read with the same limit. Last reviewed:
 * 2026-12-01.
 */
export const AUTOMATION_OUTCOME_LOOKUP_LIMIT = 100;

/** Where one lookup entry came from (§ 1.6). */
export const AUTOMATION_OUTCOME_SOURCES = ['run', 'message', 'event', 'comment_log'] as const;

/** One value of {@link AUTOMATION_OUTCOME_SOURCES}. */
export type AutomationOutcomeSource = (typeof AUTOMATION_OUTCOME_SOURCES)[number];
