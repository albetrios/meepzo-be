/** Qualified Postgres table reference (`<schemaName>.<tableName>`) used for FORCE-RLS lookups. */
export type ForceRlsTableRef = {
  schemaName: string;
  tableName: string;
};

/**
 * Tables with `FORCE ROW LEVEL SECURITY` enabled (tenant isolation, user-scoped isolation, or
 * retention bypass). This is the **intentional** set: adding or removing a table here must be a
 * deliberate change paired with a migration. The runtime guard
 * {@link diffForceRlsTables} asserts the live database matches this set exactly (no missing, extra,
 * or disabled tables), so the list can no longer silently drift from migration truth (audit #16).
 *
 * @remarks
 * - Includes partitioned parents (`audit.logs`, `notify.notifications`, `app.instagram_webhook_events`,
 *   `app.instagram_webhook_event_keys`, `app.automation_runs`, `app.automation_run_events`,
 *   `app.automation_comment_logs`, `app.instagram_outgoing_messages`, `app.instagram_send_attempts`,
 *   `app.broadcast_recipients` — split since fix-dm-engine-hardening R16): PostgreSQL records
 *   `relforcerowsecurity` on the parent (`relkind = 'p'`), and the policy cascades to partitions.
 * - Keep alphabetical within each schema for reviewability.
 */
export const EXPECTED_FORCE_RLS_TABLES: ForceRlsTableRef[] = [
  { schemaName: 'app', tableName: 'automation_backfills' },
  { schemaName: 'app', tableName: 'automation_comment_logs' },
  { schemaName: 'app', tableName: 'automation_counts' },
  { schemaName: 'app', tableName: 'automation_outcome_day_counts' },
  { schemaName: 'app', tableName: 'automation_reply_states' },
  { schemaName: 'app', tableName: 'automation_run_events' },
  { schemaName: 'app', tableName: 'automation_run_open_keys' },
  { schemaName: 'app', tableName: 'automation_runs' },
  { schemaName: 'app', tableName: 'automations' },
  { schemaName: 'app', tableName: 'channel_accounts' },
  { schemaName: 'app', tableName: 'channel_connection_checks' },
  { schemaName: 'app', tableName: 'channel_connection_tokens' },
  { schemaName: 'app', tableName: 'channel_connection_usages' },
  { schemaName: 'app', tableName: 'channel_connections' },
  { schemaName: 'app', tableName: 'contact_activities' },
  { schemaName: 'app', tableName: 'contact_bulk_actions' },
  { schemaName: 'app', tableName: 'contact_exports' },
  { schemaName: 'app', tableName: 'contact_properties' },
  { schemaName: 'app', tableName: 'contact_property_values' },
  { schemaName: 'app', tableName: 'contact_tag_counts' },
  { schemaName: 'app', tableName: 'contact_tag_count_deltas' },
  { schemaName: 'app', tableName: 'contact_tag_events' },
  { schemaName: 'app', tableName: 'contact_tags' },
  { schemaName: 'app', tableName: 'contacts' },
  { schemaName: 'app', tableName: 'health_problems' },
  { schemaName: 'app', tableName: 'instagram_account_settings' },
  { schemaName: 'app', tableName: 'instagram_accounts' },
  { schemaName: 'app', tableName: 'instagram_analytics_day_counts' },
  { schemaName: 'app', tableName: 'instagram_attachments' },
  { schemaName: 'app', tableName: 'instagram_comments' },
  { schemaName: 'app', tableName: 'instagram_conversation_messages' },
  { schemaName: 'app', tableName: 'instagram_conversation_notes' },
  { schemaName: 'app', tableName: 'instagram_conversations' },
  { schemaName: 'app', tableName: 'instagram_insight_snapshots' },
  { schemaName: 'app', tableName: 'instagram_media' },
  { schemaName: 'app', tableName: 'instagram_mentions' },
  { schemaName: 'app', tableName: 'instagram_outgoing_messages' },
  { schemaName: 'app', tableName: 'instagram_send_attempts' },
  { schemaName: 'app', tableName: 'instagram_send_day_counts' },
  { schemaName: 'app', tableName: 'instagram_send_lanes' },
  { schemaName: 'app', tableName: 'instagram_send_minute_counts' },
  { schemaName: 'app', tableName: 'instagram_send_stops' },
  { schemaName: 'app', tableName: 'instagram_story_insights' },
  { schemaName: 'app', tableName: 'instagram_unmatched_echoes' },
  { schemaName: 'app', tableName: 'instagram_webhook_event_keys' },
  { schemaName: 'app', tableName: 'instagram_webhook_events' },
  { schemaName: 'app', tableName: 'message_month_counts' },
  { schemaName: 'app', tableName: 'saved_replies' },
  { schemaName: 'app', tableName: 'segments' },
  { schemaName: 'app', tableName: 'broadcasts' },
  { schemaName: 'app', tableName: 'broadcast_recipients' },
  { schemaName: 'app', tableName: 'sending_states' },
  { schemaName: 'app', tableName: 'tracked_link_clicks' },
  { schemaName: 'app', tableName: 'tracked_links' },
  { schemaName: 'audit', tableName: 'dead_letter_jobs' },
  { schemaName: 'audit', tableName: 'logs' },
  { schemaName: 'audit', tableName: 'outbox' },
  { schemaName: 'auth', tableName: 'auth_methods' },
  { schemaName: 'auth', tableName: 'mail_outbox' },
  { schemaName: 'auth', tableName: 'mfa_methods' },
  { schemaName: 'auth', tableName: 'mfa_recovery_codes' },
  { schemaName: 'auth', tableName: 'sessions' },
  { schemaName: 'auth', tableName: 'trusted_devices' },
  { schemaName: 'auth', tableName: 'user_bug_reports' },
  { schemaName: 'auth', tableName: 'user_data_exports' },
  { schemaName: 'auth', tableName: 'user_notification_preferences' },
  { schemaName: 'auth', tableName: 'user_settings' },
  { schemaName: 'auth', tableName: 'users' },
  { schemaName: 'auth', tableName: 'verification_tokens' },
  { schemaName: 'auth', tableName: 'webauthn_credentials' },
  { schemaName: 'billing', tableName: 'plan_prices' },
  { schemaName: 'billing', tableName: 'plans' },
  { schemaName: 'billing', tableName: 'stripe_subscription_tombstones' },
  { schemaName: 'billing', tableName: 'stripe_webhook_events' },
  { schemaName: 'billing', tableName: 'subscriptions' },
  { schemaName: 'billing', tableName: 'trial_accounts' },
  { schemaName: 'billing', tableName: 'organization_entitlement_overrides' },
  { schemaName: 'notify', tableName: 'notifications' },
  { schemaName: 'notify', tableName: 'webhook_delivery_attempts' },
  { schemaName: 'notify', tableName: 'webhooks' },
  { schemaName: 'tenancy', tableName: 'api_keys' },
  { schemaName: 'tenancy', tableName: 'membership_invitations' },
  { schemaName: 'tenancy', tableName: 'membership_additional_roles' },
  { schemaName: 'tenancy', tableName: 'memberships' },
  { schemaName: 'tenancy', tableName: 'organization_notification_policies' },
  { schemaName: 'tenancy', tableName: 'organization_settings' },
  { schemaName: 'tenancy', tableName: 'organizations' },
  { schemaName: 'tenancy', tableName: 'permissions' },
  { schemaName: 'tenancy', tableName: 'role_permissions' },
  { schemaName: 'tenancy', tableName: 'roles' },
  { schemaName: 'upload', tableName: 'uploads' },
];

const FORCE_RLS_TABLE_KEYS = new Set(
  EXPECTED_FORCE_RLS_TABLES.map((table) => `${table.schemaName}.${table.tableName}`),
);

/** Canonical `<schema>.<table>` lookup key for the FORCE-RLS set in {@link EXPECTED_FORCE_RLS_TABLES}. */
export function forceRlsTableKey({
  schemaName,
  tableName,
}: {
  schemaName: string;
  tableName: string;
}): string {
  return `${schemaName}.${tableName}`;
}

/**
 * Returns true when the given schema/table has `FORCE ROW LEVEL SECURITY` enabled.
 * Worker context wrappers consult this before letting a job touch a tenant-scoped
 * or retention-protected table.
 */
export function isForceRlsTable({
  schemaName,
  tableName,
}: {
  schemaName: string;
  tableName: string;
}): boolean {
  return FORCE_RLS_TABLE_KEYS.has(forceRlsTableKey({ schemaName, tableName }));
}

/** Drift between the live database FORCE-RLS set and {@link EXPECTED_FORCE_RLS_TABLES}. */
export type ForceRlsRegistryDiff = {
  /** Tables expected to be FORCE-RLS but not enforced in the database (missing or disabled). */
  missing: string[];
  /** Tables FORCE-RLS in the database but absent from {@link EXPECTED_FORCE_RLS_TABLES}. */
  extra: string[];
};

/**
 * Computes the drift between the live-database FORCE-RLS set and the intentional
 * {@link EXPECTED_FORCE_RLS_TABLES} registry.
 *
 * @remarks
 * - **Algorithm:** set difference both directions on the canonical `<schema>.<table>` key.
 * - **Failure modes:** none — pure function; the caller decides how to surface a non-empty diff.
 * - **Side effects:** none.
 * - **Notes:** `databaseTables` should be queried from `pg_class.relforcerowsecurity` joined to
 *   `pg_namespace` with `relkind IN ('r','p')` so partitioned parents are included. Any non-empty
 *   `missing` or `extra` means the registry drifted from migration truth and must be reconciled.
 */
export function diffForceRlsTables({
  databaseTables,
  expected = EXPECTED_FORCE_RLS_TABLES,
}: {
  databaseTables: ForceRlsTableRef[];
  expected?: ForceRlsTableRef[] | undefined;
}): ForceRlsRegistryDiff {
  const databaseKeys = new Set(
    databaseTables.map((table) =>
      forceRlsTableKey({ schemaName: table.schemaName, tableName: table.tableName }),
    ),
  );
  const expectedKeys = new Set(
    expected.map((table) =>
      forceRlsTableKey({ schemaName: table.schemaName, tableName: table.tableName }),
    ),
  );
  const missing = [...expectedKeys]
    .filter((key) => !databaseKeys.has(key))
    .sort((a, b) => a.localeCompare(b));
  const extra = [...databaseKeys]
    .filter((key) => !expectedKeys.has(key))
    .sort((a, b) => a.localeCompare(b));
  return { missing, extra };
}
