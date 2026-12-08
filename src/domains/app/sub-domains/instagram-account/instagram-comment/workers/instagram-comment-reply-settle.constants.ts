import { INSTAGRAM_INTAKE_LOW_PRIORITY } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.constants.js';

/**
 * The reply settle's names and priority (change-instagram-ux-polish CM3, WC-5): a repair duty on the
 * sending repair queue lists the comments whose unconfirmed reply is due a read and hands each one a
 * task on `instagram-tasks`.
 */

/**
 * Job name of the reply settle's due-date duty on `instagram-sending-repair` (routes-final § 4 CM3's
 * `comment-reply-settle`, with the repair duties' `repair-` prefix, as the mention text repair) —
 * one of `INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES`, every minute.
 */
export const INSTAGRAM_COMMENT_REPLY_SETTLE_DUTY_JOB_NAME = 'repair-comment-reply-settle';

/**
 * Job name of one comment's settle read on `instagram-tasks` — the key of
 * `instagramSendWork.taskHandlers` the app container registers the handler under.
 */
export const INSTAGRAM_COMMENT_REPLY_SETTLE_JOB_NAME = 'comment-reply-settle';

/**
 * BullMQ priority of a settle read on `instagram-tasks` (CM3): the intake's low priority — a person
 * waits on it (the comment shows `unconfirmed` and a second reply is refused meanwhile), so it runs
 * before the insight snapshot and the mention text repair, after the intake's own work.
 */
export const INSTAGRAM_COMMENT_REPLY_SETTLE_PRIORITY = INSTAGRAM_INTAKE_LOW_PRIORITY;
