import type { AutomationCommentTraceOutput } from '@/domains/app/sub-domains/automation-outcome/automation-trace.types.js';
import type {
  AutomationHealthFunnelOutput,
  HealthProblemOutput,
} from '@/domains/app/sub-domains/health-problem/health-problem.types.js';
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

/** Route 1's comment trace without the comment's text (feat-never-silent SD2). */
export type InstagramAccountDiagnosticsCommentTrace = Omit<
  AutomationCommentTraceOutput,
  'comment'
> & {
  comment: Pick<AutomationCommentTraceOutput['comment'], 'id' | 'media_id' | 'commented_at'>;
};

/**
 * The account diagnostics object (feat-never-silent route 4, routes-final § 4.6): ids, counts, reason
 * codes, Meta's numbers and times only — no text, username or name (SD2).
 */
export interface InstagramAccountDiagnosticsOutput {
  generated_at: string;
  channel_account_id: string;
  /** Route 5's object, unchanged. */
  account_health: InstagramAccountHealthOutput;
  /** The account's, its automations' and its connection's open problems (route 5's list). */
  open_problems: HealthProblemOutput[];
  /** The account's outcomes for today and the last 7 days (the organization's days). */
  funnel: { today: AutomationHealthFunnelOutput; last_7_days: AutomationHealthFunnelOutput };
  /** With `instagram_comment_id`: its trace without the text; else `null`. */
  comment_trace: InstagramAccountDiagnosticsCommentTrace | null;
}
