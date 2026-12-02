import type {
  AutomationHealthStatus,
  HealthProblemKind,
  HealthProblemState,
  HealthProblemSubject,
} from './health-problem.constants.js';

/** The Health problem object (routes-final § 2.6). */
export interface HealthProblemOutput {
  id: string;
  subject: HealthProblemSubject;
  kind: HealthProblemKind;
  automation: { id: string; name: string } | null;
  channel_account_id: string | null;
  channel_connection_id: string | null;
  detail: Record<string, unknown>;
  opened_at: string;
  last_seen_at: string;
  resolved_at: string | null;
  notified_at: string | null;
  is_open: boolean;
}

/** One funnel period's numbers (§ 2.6): a count per outcome, the four with reasons split by reason. */
export interface AutomationHealthFunnelOutput {
  triggered: number;
  ignored: AutomationHealthReasonCountOutput;
  sent: number;
  unknown: number;
  skipped: AutomationHealthReasonCountOutput;
  failed: AutomationHealthReasonCountOutput;
  expired: AutomationHealthReasonCountOutput;
  replied: number;
}

/** A total with its split by reason, largest first. */
export interface AutomationHealthReasonCountOutput {
  total: number;
  by_reason: Array<{ reason: string; count: number }>;
}

/** The Automation health object (route 4, § 2.6). */
export interface AutomationHealthOutput {
  status: {
    health_status: AutomationHealthStatus | null;
    health_reason: HealthProblemKind | null;
    health_since: string | null;
    last_delivered_at: string | null;
    last_failed_at: string | null;
  };
  funnel: {
    today: AutomationHealthFunnelOutput;
    last_7_days: AutomationHealthFunnelOutput;
    last_30_days: AutomationHealthFunnelOutput;
  };
  open_problems: HealthProblemOutput[];
}

/** Route 3's parsed query (§ 2.8). */
export interface HealthProblemListQuery {
  state: HealthProblemState;
  subjects: HealthProblemSubject[];
  kinds: HealthProblemKind[];
  automationPublicId: string | undefined;
  channelAccountPublicId: string | undefined;
  limit: number;
  after: string | undefined;
}

/** Route 3's page: the problems and the live automations counted by status. */
export interface HealthProblemPageOutput {
  items: HealthProblemOutput[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
  totals: Record<AutomationHealthStatus, number>;
}

/** What one organization's evaluation did (HP3) — counts for the run log. */
export interface HealthEvaluationResult {
  openedCount: number;
  resolvedCount: number;
  automationChangedCount: number;
  notifiedCount: number;
}
