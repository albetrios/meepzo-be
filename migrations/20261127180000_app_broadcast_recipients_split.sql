-- migration-safety: allow drop_table reason="app.broadcast_recipients is new and undeployed (feat-instagram-dm-sending, not on main): the plain table is dropped and made again split by time, its rows copied across in this same transaction"
-- migration-safety: allow create_index_without_concurrently reason="the split app.broadcast_recipients is created in this same migration, and a partitioned index cannot be built CONCURRENTLY"
-- Migration: app_broadcast_recipients_split
-- Created: 2026-11-27T18:00:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-dm-engine-hardening R16 (routes-final § 7 BC3, BCC1; § 9 AW4; WC-18; F36): the broadcast
-- recipients leave by time-split parts instead of 2M-row batch deletes.
--
--   app.broadcast_recipients   SPLIT by the ISO week (UTC, Monday) of its broadcast's start
--                              (`broadcast_started_at` = the broadcast's `started_at`, its
--                              `created_at` for one never started), the weekly parts of
--                              `app.fn_create_weekly_partitions` (as `app.instagram_outgoing_messages`) plus a
--                              DEFAULT part. Every recipient of a broadcast shares one part, so the
--                              once-per-person key stays a real unique key:
--                              (organization_id, broadcast_id, contact_id, broadcast_started_at) —
--                              the split key is a copy of the broadcast's, never two values for one
--                              broadcast. Parts are made 60 days ahead and dropped 98 days after
--                              their week ends (90-day keep, P75, + the 7-day "when her chat opens"
--                              wait + a day) by the shared upkeep (`app.fn_manage_time_partitions`,
--                              WC-16) while `SCALED_SWEEPS_ENABLED` is on; with it off the hourly
--                              clean-up still batch-deletes by `created_at` (WC-53).
--
-- Why drop and make again: a plain table cannot become a partitioned one in place. The table is
-- undeployed, so its rows (local and preview databases only) are copied across in this transaction
-- — one INSERT … SELECT under the runner's 5-minute statement cap, ids and the id sequence kept.
--
-- Keys (unchanged, each composite with organization_id; nothing points INTO this table, so a part
-- drops freely and the upkeep may move DEFAULT rows into a new part):
--   (organization_id, broadcast_id) -> app.broadcasts  ON DELETE CASCADE (the purge takes them)
--   (organization_id, contact_id)   -> app.contacts    ON DELETE RESTRICT (contacts are erased in place)
--
-- Row-level security (unchanged): ENABLE + FORCE on the parent, one
-- `broadcast_recipients_tenant_isolation` policy FOR ALL — USING the organization arm plus the
-- retention sweep arm bound to the maintenance role, WITH CHECK the organization arm only. The parts
-- carry no grant: they are reached only through the parent, whose policy applies. The copy reads
-- the old table and app.broadcasts, and the new rows' keys name app.contacts and
-- tenancy.organizations, so each sits between NO FORCE and FORCE ROW LEVEL SECURITY.

ALTER TABLE app.broadcast_recipients NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.broadcasts NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.contacts NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tenancy.organizations NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TEMP TABLE IF NOT EXISTS broadcast_recipients_unsplit ON COMMIT DROP AS
SELECT recipient.id, recipient.organization_id, recipient.channel_account_id, recipient.broadcast_id,
  recipient.contact_id, recipient.status, recipient.reason, recipient.version_number, recipient.sent_at,
  recipient.replied_at, recipient.created_at, recipient.updated_at,
  COALESCE(broadcast.started_at, broadcast.created_at) AS broadcast_started_at
FROM app.broadcast_recipients AS recipient
JOIN app.broadcasts AS broadcast
  ON broadcast.organization_id = recipient.organization_id AND broadcast.id = recipient.broadcast_id;
--> statement-breakpoint
DROP TABLE IF EXISTS app.broadcast_recipients;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS app.broadcast_recipients (
  id BIGSERIAL NOT NULL,
  organization_id BIGINT NOT NULL,
  channel_account_id BIGINT NOT NULL,
  broadcast_id BIGINT NOT NULL,
  contact_id BIGINT NOT NULL,
  broadcast_started_at TIMESTAMPTZ NOT NULL,
  status VARCHAR(7) NOT NULL DEFAULT 'waiting',
  reason VARCHAR(30),
  version_number SMALLINT,
  sent_at TIMESTAMPTZ,
  replied_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT broadcast_recipients_pkey PRIMARY KEY (id, broadcast_started_at),
  CONSTRAINT broadcast_recipients_organization_id_organizations_id_fk FOREIGN KEY (organization_id) REFERENCES tenancy.organizations (id) ON DELETE CASCADE,
  CONSTRAINT broadcast_recipients_broadcast_fk FOREIGN KEY (organization_id, broadcast_id) REFERENCES app.broadcasts (organization_id, id) ON DELETE CASCADE,
  CONSTRAINT broadcast_recipients_contact_fk FOREIGN KEY (organization_id, contact_id) REFERENCES app.contacts (organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_broadcast_recipients_status CHECK (status IN ('waiting', 'sent', 'skipped', 'failed', 'unknown')),
  -- 7.C.3: a reason exactly with skipped and failed (an unknown may keep the channel's), none with
  -- waiting or sent; the shape only — the message reasons are each channel's (BC18).
  CONSTRAINT chk_broadcast_recipients_reason CHECK (
    (reason IS NULL OR reason ~ '^[a-z][a-z_]{0,29}$')
    AND (status NOT IN ('skipped', 'failed') OR reason IS NOT NULL)
    AND (status NOT IN ('waiting', 'sent') OR reason IS NULL)
  ),
  CONSTRAINT chk_broadcast_recipients_sent_at CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  CONSTRAINT chk_broadcast_recipients_version_number CHECK (version_number IS NULL OR version_number BETWEEN 1 AND 3),
  CONSTRAINT chk_broadcast_recipients_updated CHECK (updated_at >= created_at)
) PARTITION BY RANGE (broadcast_started_at);
--> statement-breakpoint
-- Once per person per broadcast (BC16) — the split key is the broadcast's own, so this is the old
-- key; also the broadcast key's cascade.
CREATE UNIQUE INDEX IF NOT EXISTS idx_broadcast_recipients_broadcast_contact ON app.broadcast_recipients USING btree (organization_id, broadcast_id, contact_id, broadcast_started_at);
--> statement-breakpoint
-- The end duty and the numbers (R47).
CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_broadcast_status ON app.broadcast_recipients USING btree (organization_id, broadcast_id, status);
--> statement-breakpoint
-- The contact key, her erasure and pause, her reply.
CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_contact ON app.broadcast_recipients USING btree (organization_id, contact_id);
--> statement-breakpoint
-- The 90-day batch clean-up while SCALED_SWEEPS_ENABLED is off (WC-53, R50), and its overdue gauge.
CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_created_at ON app.broadcast_recipients USING btree (created_at);
--> statement-breakpoint
ALTER TABLE app.broadcast_recipients OWNER TO meepzo_be_owner;
--> statement-breakpoint
-- The first parts: 98 days back (the drop time) to 60 ahead (AW1), plus the DEFAULT part — a
-- recipient whose week has no part lands there instead of failing the write; the upkeep alerts
-- while it holds rows and moves them into the week's part once it is made.
SELECT app.fn_create_weekly_partitions('app.broadcast_recipients'::regclass, (now() AT TIME ZONE 'UTC')::date - 98, (now() AT TIME ZONE 'UTC')::date + 60);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS app.broadcast_recipients_default PARTITION OF app.broadcast_recipients DEFAULT;
--> statement-breakpoint
REVOKE ALL ON TABLE app.broadcast_recipients_default FROM PUBLIC, meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
ALTER TABLE app.broadcast_recipients_default OWNER TO meepzo_be_owner;
--> statement-breakpoint
INSERT INTO app.broadcast_recipients (id, organization_id, channel_account_id, broadcast_id, contact_id,
  broadcast_started_at, status, reason, version_number, sent_at, replied_at, created_at, updated_at)
SELECT id, organization_id, channel_account_id, broadcast_id, contact_id, broadcast_started_at, status,
  reason, version_number, sent_at, replied_at, created_at, updated_at
FROM pg_temp.broadcast_recipients_unsplit;
--> statement-breakpoint
SELECT setval(
  'app.broadcast_recipients_id_seq',
  COALESCE((SELECT max(id) FROM pg_temp.broadcast_recipients_unsplit), 1),
  (SELECT max(id) FROM pg_temp.broadcast_recipients_unsplit) IS NOT NULL
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.broadcast_recipients TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
GRANT USAGE, SELECT ON SEQUENCE app.broadcast_recipients_id_seq TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
ALTER TABLE app.broadcast_recipients ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.broadcast_recipients FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.broadcasts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.contacts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tenancy.organizations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS broadcast_recipients_tenant_isolation ON app.broadcast_recipients;
--> statement-breakpoint
CREATE POLICY broadcast_recipients_tenant_isolation ON app.broadcast_recipients
  AS PERMISSIVE
  FOR ALL
  TO PUBLIC
  USING (
    organization_id = (
      SELECT organizations.id FROM tenancy.organizations
      WHERE organizations.public_id = (SELECT current_setting('app.current_organization_public_id', true))
    )
    OR (
      (SELECT current_setting('app.global_retention_cleanup', true)) = 'true'
      AND (SELECT current_user) = 'meepzo_be_maintenance'
    )
  )
  WITH CHECK (
    organization_id = (
      SELECT organizations.id FROM tenancy.organizations
      WHERE organizations.public_id = (SELECT current_setting('app.current_organization_public_id', true))
    )
  );
