import type { HealthProblemOutput } from '@/domains/app/sub-domains/health-problem/health-problem.types.js';
import type { InstagramSendingStatusOutput } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';

/** Meta's usage band of a connection (§ 3.6): `normal` < 80 %, `slow` 80–94 %, `wait` ≥ 95 %. */
export type MetaUsageBand = 'normal' | 'slow' | 'wait';

/** The Instagram account health object (feat-automation-health route 7, routes-final § 3.6). */
export interface InstagramAccountHealthOutput {
  channel_account_id: string;
  connection: {
    status: string | null;
    status_changed_at: string | null;
    token_expires_at: string | null;
    token_expires_in_days: number | null;
    last_checked_at: string | null;
    /** A code only — never Meta's raw message (AH6). */
    last_check_error: string | null;
  };
  permissions: { granted: string[]; needed: string[]; missing: string[]; fix: 'reconnect' | null };
  webhooks: {
    subscribed_at: string | null;
    last_event_received_at: string | null;
    messages_webhook_seen_at: string | null;
    messages_webhook_missing_at: string | null;
    silent_since: string | null;
  };
  message_access: { state: string; checked_at: string | null };
  /**
   * Whether another app or Meta's Business Agent owns her conversations (feat-never-silent RG4): the
   * open `conversation_routing` problem's start, the last hand-off notice's reason, and the fix.
   */
  conversation_routing: {
    owned_elsewhere_since: string | null;
    last_handoff_reason: string | null;
    fix: 'check_conversation_routing' | null;
  };
  /** Route 63's sending status as is; `null` while the account is not connected. */
  sending: InstagramSendingStatusOutput | null;
  meta_usage: { percent: number; band: MetaUsageBand; wait_until: string | null };
  /** The app-wide stop (AH5) — Meta's state, never the account's — or `null`. */
  meta_state: { stop_reason: string; until: string | null } | null;
  open_problems: HealthProblemOutput[];
}
