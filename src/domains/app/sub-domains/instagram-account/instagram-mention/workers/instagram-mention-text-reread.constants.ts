import { INSTAGRAM_MISSED_COMMENT_ROUND_USAGE_STOP_PERCENT } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.constants.js';
import { INSTAGRAM_INSIGHT_SNAPSHOT_PRIORITY } from '@/domains/app/sub-domains/instagram-account/instagram-insight/workers/instagram-insight-snapshot.constants.js';

/**
 * The mention text repair's names and pace (change-instagram-ux-polish MN4, WC-4): a repair duty on
 * the sending repair queue lists the mentions whose text read is due and hands each one a task on
 * `instagram-tasks`.
 */

/**
 * Job name of the text repair's due-date duty on `instagram-sending-repair` (routes-final § 3 MN4's
 * `mention-text-reread`, with the repair duties' `repair-` prefix) — one of
 * `INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES`, every minute.
 */
export const INSTAGRAM_MENTION_TEXT_REREAD_DUTY_JOB_NAME = 'repair-mention-text-reread';

/**
 * Job name of one mention's text read on `instagram-tasks` — the key of
 * `instagramSendWork.taskHandlers` the app container registers the handler under.
 */
export const INSTAGRAM_MENTION_TEXT_REREAD_JOB_NAME = 'mention-text-reread';

/**
 * BullMQ priority of a text read on `instagram-tasks`: the insight snapshot's, the lowest there (a
 * larger number runs later) — nobody waits on it (U-D12).
 */
export const INSTAGRAM_MENTION_TEXT_REREAD_PRIORITY = INSTAGRAM_INSIGHT_SNAPSHOT_PRIORITY;

/**
 * Meta usage percentage at or above which a text read is moved on without counting (K5): the
 * background line of the missed-comment look, below the senders' wait, so DMs always win.
 */
export const INSTAGRAM_MENTION_TEXT_REREAD_USAGE_STOP_PERCENT =
  INSTAGRAM_MISSED_COMMENT_ROUND_USAGE_STOP_PERCENT;
