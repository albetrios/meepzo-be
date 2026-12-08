import { REPAIR_DUTY_BUDGET_MILLISECONDS } from '@/infrastructure/queue/worker-runtime/repair-duty.util.js';

/**
 * The team inbox's window-closing check (feat-instagram-inbox WC-9, ROUTE row R12), on the intake
 * queue (no payload) like the month notices' check.
 */
export const INSTAGRAM_CONVERSATION_WINDOW_CHECK_JOB_NAME = 'check-conversation-window-closing';

/** The check's time budget per run, in milliseconds (the repair duties' 40 s). */
export const INSTAGRAM_CONVERSATION_WINDOW_CHECK_BUDGET_MILLISECONDS =
  REPAIR_DUTY_BUDGET_MILLISECONDS;
