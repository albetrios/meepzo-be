/**
 * The old every-minute backup check of the month notices (WC-56), on the intake queue (no payload).
 *
 * @remarks
 * Release 1 only (change-flowdm-no-limits IS4, NT3, D34): the check and its scheduler are gone; the
 * name stays so a job left in Redis at the deploy reaches the intake worker's no-op branch and its
 * plan-gate declaration. Release 2 removes it.
 */
export const MESSAGE_MONTH_NOTICE_CHECK_JOB_NAME = 'check-month-limit-notices';
