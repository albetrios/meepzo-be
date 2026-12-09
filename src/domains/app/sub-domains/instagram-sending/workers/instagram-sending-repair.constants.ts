import { REPAIR_DUTY_BUDGET_MILLISECONDS } from '@/infrastructure/queue/worker-runtime/repair-duty.util.js';
import { INSTAGRAM_PLAN_STOP_BACKUP_MINUTES } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';
import { INSTAGRAM_CANARY_SETTINGS } from '@/domains/app/sub-domains/instagram-sending/instagram-canary.util.js';

/**
 * BullMQ queue of the sending repair duties (routes-final § 6 SN6, P94): one repeat job per duty,
 * each its own scheduled run, run by one worker. ROUTE row R52 adds the month wake's check and the
 * plan-stop backup; the other duties (lost turns, stuck sends, the expiry, … — WC-13–WC-20) join at
 * R47.
 */
export const INSTAGRAM_SENDING_REPAIR_QUEUE_NAME = 'instagram-sending-repair';

/**
 * Every minute (WC-37's check): the organizations whose accounts hold `plan_limit` get one
 * `month-wake` task each — drains `plan_limit`, release 1 only (change-flowdm-no-limits IS6, D27):
 * nothing writes the stop any more, so every holder is handed its task whatever the day of the
 * month. Release 2 removes the duty.
 */
export const INSTAGRAM_REPAIR_MONTH_WAKE_JOB_NAME = 'repair-month-wake';

/** The month wake check's cron: every minute. */
export const INSTAGRAM_REPAIR_MONTH_WAKE_CRON = '* * * * *';

/**
 * Every {@link INSTAGRAM_PLAN_STOP_BACKUP_MINUTES} minutes (WC-38's backup): the organizations whose
 * accounts hold `plan_ended` — and `plan_downgrade`, release 1 only (change-flowdm-no-limits IS12,
 * D27: the old account cap's holds, released within 15 minutes of the deploy) — get one
 * `plan-change` task each, which ends the stop once the plan is live again. Release 2 drops
 * `plan_downgrade` from the duty.
 */
export const INSTAGRAM_REPAIR_PLAN_STOPS_JOB_NAME = 'repair-plan-stops';

/** The plan-stop backup's cron. */
export const INSTAGRAM_REPAIR_PLAN_STOPS_CRON = `*/${INSTAGRAM_PLAN_STOP_BACKUP_MINUTES} * * * *`;

/** Organizations one repair page reads. */
export const INSTAGRAM_REPAIR_PAGE_SIZE = 500;

/** Each duty works until this budget is spent (SN6, P94: no fixed cap), then the next run goes on. */
export const INSTAGRAM_REPAIR_BUDGET_MILLISECONDS = REPAIR_DUTY_BUDGET_MILLISECONDS;

/**
 * Every {@link INSTAGRAM_CANARY_SETTINGS.passEveryMinutes} minutes (fix-dm-engine-hardening WC-2,
 * D36; ROUTE row R8b): the synthetic DM canary's pass (`InstagramCanaryService.runCanaryPass`) — a
 * duty on the repair queue, a no-op while `BACKLOG_ALERTS_ENABLED` is off or no canary organization
 * is named.
 */
export const INSTAGRAM_CANARY_PASS_JOB_NAME = 'canary-pass';

/** The canary pass's cron. */
export const INSTAGRAM_CANARY_PASS_CRON = `*/${INSTAGRAM_CANARY_SETTINGS.passEveryMinutes} * * * *`;
