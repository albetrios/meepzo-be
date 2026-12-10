-- Migration: app_tracked_links
-- Created: 2026-12-10T17:10:41.848Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow create_index_without_concurrently reason="new empty tables created in this file"
-- migration-safety: allow drop_table reason="the DROP TABLE is inside fn_manage_time_partitions' body, copied unchanged from 20261207135229_app_partition_upkeep_locks_up_front.sql (the upkeep's part drop past the keep days); this migration drops nothing"
--
-- feat-notifications-links-tags-and-inbox-2026-12-10-xhug, ROUTE row R1 (routes-final § 1.A.3,
-- § 1.B.3, TL1, TL9): the tracked links and their clicks.
--
--   app.tracked_links        one short link per owner-typed URL of one sent message — kept forever,
--                            not split; the code is globally unique (the public redirect's key)
--     (organization_id, channel_account_id) -> app.channel_accounts ON DELETE RESTRICT
--     (organization_id, contact_id)         -> app.contacts         ON DELETE RESTRICT (CT7: erased in place)
--     the outgoing message, run, automation and broadcast are copies without a reference
--   app.tracked_link_clicks  every open, split by month of clicked_at, kept 13 months by the shared
--                            partition upkeep (its CASE gains the table as a month table)
--   app.resolve_organization_public_id_for_tracked_link(code)
--                            SECURITY DEFINER — the organization's public id only (never the URL),
--                            for the public redirect before its VERIFIED unit (TL1); EXECUTE to the
--                            app and maintenance roles only

CREATE TABLE IF NOT EXISTS app.tracked_links (
  id BIGSERIAL PRIMARY KEY,
  organization_id BIGINT NOT NULL,
  channel_account_id BIGINT NOT NULL,
  code VARCHAR(12) NOT NULL,
  instagram_outgoing_message_public_id VARCHAR(28) NOT NULL,
  slot VARCHAR(24) NOT NULL,
  contact_id BIGINT NOT NULL,
  automation_id BIGINT,
  automation_run_public_id VARCHAR(28),
  broadcast_id BIGINT,
  target_url VARCHAR(2048) NOT NULL,
  first_clicked_at TIMESTAMPTZ,
  counted_click_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT tracked_links_organization_id_organizations_id_fk FOREIGN KEY (organization_id) REFERENCES tenancy.organizations (id) ON DELETE CASCADE,
  CONSTRAINT tracked_links_channel_account_fk FOREIGN KEY (organization_id, channel_account_id) REFERENCES app.channel_accounts (organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT tracked_links_contact_fk FOREIGN KEY (organization_id, contact_id) REFERENCES app.contacts (organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_tracked_links_code CHECK (code ~ '^[a-z0-9]{12}$'),
  CONSTRAINT chk_tracked_links_slot CHECK (slot ~ '^(button_[0-9]{1,2}|card_[0-9]{1,2}(_button_[0-9]{1,2})?)$'),
  CONSTRAINT chk_tracked_links_target_url CHECK (target_url ~ '^https?://'),
  CONSTRAINT chk_tracked_links_source CHECK (
    num_nonnulls(automation_id, broadcast_id) = 1
    AND (automation_id IS NULL) = (automation_run_public_id IS NULL)
  ),
  CONSTRAINT chk_tracked_links_counted_click_count CHECK (counted_click_count >= 0),
  CONSTRAINT chk_tracked_links_first_clicked CHECK ((first_clicked_at IS NULL) = (counted_click_count = 0))
);
--> statement-breakpoint
-- The redirect's look-up (the definer resolver and the read under RLS).
CREATE UNIQUE INDEX IF NOT EXISTS idx_tracked_links_code ON app.tracked_links USING btree (code);
--> statement-breakpoint
-- The compose step's upsert: one link per (message, slot) — a retry reuses its code (TL4).
CREATE UNIQUE INDEX IF NOT EXISTS idx_tracked_links_message_slot ON app.tracked_links USING btree (organization_id, instagram_outgoing_message_public_id, slot);
--> statement-breakpoint
-- The contact's link_clicks (sub-domain 5); it also leads with the contact key's columns.
CREATE INDEX IF NOT EXISTS idx_tracked_links_contact_clicked ON app.tracked_links USING btree (organization_id, contact_id) WHERE first_clicked_at IS NOT NULL;
--> statement-breakpoint
-- The contact key's index (RESTRICT checks and the contact erase).
CREATE INDEX IF NOT EXISTS idx_tracked_links_contact ON app.tracked_links USING btree (organization_id, contact_id);
--> statement-breakpoint
-- The account key's index.
CREATE INDEX IF NOT EXISTS idx_tracked_links_channel_account ON app.tracked_links USING btree (organization_id, channel_account_id);
--> statement-breakpoint
-- The clicked_link segment condition by automation, then by broadcast (sub-domain 5).
CREATE INDEX IF NOT EXISTS idx_tracked_links_automation_clicked ON app.tracked_links USING btree (organization_id, automation_id, first_clicked_at) WHERE automation_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_tracked_links_broadcast_clicked ON app.tracked_links USING btree (organization_id, broadcast_id, first_clicked_at) WHERE broadcast_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE app.tracked_links OWNER TO meepzo_be_owner;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.tracked_links TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
GRANT USAGE, SELECT ON SEQUENCE app.tracked_links_id_seq TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
ALTER TABLE app.tracked_links ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.tracked_links FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tracked_links_tenant_isolation ON app.tracked_links;
--> statement-breakpoint
CREATE POLICY tracked_links_tenant_isolation ON app.tracked_links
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
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS app.tracked_link_clicks (
  id BIGSERIAL NOT NULL,
  organization_id BIGINT NOT NULL,
  tracked_link_id BIGINT NOT NULL,
  clicked_at TIMESTAMPTZ NOT NULL,
  is_counted BOOLEAN NOT NULL DEFAULT false,
  client VARCHAR(8) NOT NULL,
  CONSTRAINT tracked_link_clicks_pkey PRIMARY KEY (id, clicked_at),
  CONSTRAINT tracked_link_clicks_organization_id_organizations_id_fk FOREIGN KEY (organization_id) REFERENCES tenancy.organizations (id) ON DELETE CASCADE,
  CONSTRAINT chk_tracked_link_clicks_client CHECK (client IN ('person', 'crawler')),
  CONSTRAINT chk_tracked_link_clicks_counted_person CHECK (NOT is_counted OR client = 'person')
) PARTITION BY RANGE (clicked_at);
--> statement-breakpoint
-- A link's opens, newest last.
CREATE INDEX IF NOT EXISTS idx_tracked_link_clicks_link ON app.tracked_link_clicks USING btree (organization_id, tracked_link_id, clicked_at);
--> statement-breakpoint
ALTER TABLE app.tracked_link_clicks OWNER TO meepzo_be_owner;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.tracked_link_clicks TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
GRANT USAGE, SELECT ON SEQUENCE app.tracked_link_clicks_id_seq TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
ALTER TABLE app.tracked_link_clicks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.tracked_link_clicks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tracked_link_clicks_tenant_isolation ON app.tracked_link_clicks;
--> statement-breakpoint
CREATE POLICY tracked_link_clicks_tenant_isolation ON app.tracked_link_clicks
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
--> statement-breakpoint
-- The month parts: three back, three ahead (the upkeep keeps them ahead from here), and the DEFAULT part.
SELECT app.fn_create_monthly_partitions('app.tracked_link_clicks'::regclass, ((now() AT TIME ZONE 'UTC')::date - INTERVAL '3 months')::date, ((now() AT TIME ZONE 'UTC')::date + INTERVAL '3 months')::date);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS app.tracked_link_clicks_default PARTITION OF app.tracked_link_clicks DEFAULT;
--> statement-breakpoint
REVOKE ALL ON TABLE app.tracked_link_clicks_default FROM PUBLIC, meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
ALTER TABLE app.tracked_link_clicks_default OWNER TO meepzo_be_owner;
--> statement-breakpoint

-- TL1: the organization whose tracked link has this code — the public redirect's only read before its
-- VERIFIED unit. The public id only (never the URL or the link), NULL when no link has the code.
CREATE OR REPLACE FUNCTION app.resolve_organization_public_id_for_tracked_link (
  code_param TEXT
) RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = app, tenancy, public
AS $$
  SELECT o.public_id
  FROM app.tracked_links AS l
  INNER JOIN tenancy.organizations AS o ON o.id = l.organization_id
  WHERE l.code = code_param
  LIMIT 1;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.resolve_organization_public_id_for_tracked_link (TEXT) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.resolve_organization_public_id_for_tracked_link (TEXT) TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint

-- The partition upkeep visits the clicks as a month table: the body below is
-- 20261207135229_app_partition_upkeep_locks_up_front.sql's, with the one entry added; CREATE OR
-- REPLACE keeps its owner and grants.
CREATE OR REPLACE FUNCTION app.fn_manage_time_partitions (
  parent_table_param REGCLASS,
  make_ahead_days_param INTEGER,
  keep_days_param INTEGER,
  drop_parts_param BOOLEAN,
  part_change_limit_param INTEGER
) RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET lock_timeout = '300ms'
AS $$
DECLARE
  parent_table_name TEXT;
  part_unit TEXT;
  partition_key_name TEXT;
  partition_key_type REGTYPE;
  today_date DATE := (now() AT TIME ZONE 'UTC')::date;
  unit_start DATE;
  unit_end DATE;
  last_ahead_day DATE;
  part_name TEXT;
  part_suffix TEXT;
  default_part_name TEXT;
  lower_bound TEXT;
  upper_bound TEXT;
  column_list TEXT;
  is_referenced BOOLEAN;
  has_open_run BOOLEAN;
  part_has_rows BOOLEAN;
  attempt_number INTEGER;
  moved_count BIGINT;
  created_count INTEGER := 0;
  moved_row_count BIGINT := 0;
  dropped_count INTEGER := 0;
  lock_timeout_count INTEGER := 0;
  blocked_parts TEXT[] := ARRAY[]::TEXT[];
  held_parts TEXT[] := ARRAY[]::TEXT[];
  failed_drops TEXT[] := ARRAY[]::TEXT[];
  ready_until DATE;
  default_row_count BIGINT := 0;
  overdue_seconds BIGINT := 0;
  part_record RECORD;
  -- fix-lock-order-upkeep-keys (2D): what this call changes is planned before any lock is taken.
  make_starts DATE[] := ARRAY[]::DATE[];
  drop_names TEXT[] := ARRAY[]::TEXT[];
  drop_part_name TEXT;
  lock_budget_ms INTEGER;
  lock_started_at TIMESTAMPTZ;
  lock_left_ms INTEGER;
  lock_item RECORD;
  referenced_mode TEXT;
  referencing_mode TEXT;
  -- Whether a planned make may move DEFAULT rows: only then are the referenced tables taken
  -- EXCLUSIVE, so a row lock on them cannot stall the move's foreign-key check.
  make_moves_rows BOOLEAN := false;
  locks_held BOOLEAN := false;
  stop_now BOOLEAN := false;
  -- AW2: with a limit, at most that many parts are made or dropped in this call (this transaction),
  -- its locks tried once, and the call ends at its first lock timeout; the parts left are counted
  -- for the caller's next call. Without one, the locks are tried three times.
  is_limited BOOLEAN := part_change_limit_param IS NOT NULL;
  drop_attempts INTEGER := CASE WHEN part_change_limit_param IS NULL THEN 3 ELSE 1 END;
  remaining_count INTEGER := 0;
BEGIN
  SELECT class.relname, attribute.attname, attribute.atttypid::regtype
    INTO parent_table_name, partition_key_name, partition_key_type
    FROM pg_class AS class
    JOIN pg_namespace AS namespace ON namespace.oid = class.relnamespace
    JOIN pg_partitioned_table AS partitioned ON partitioned.partrelid = class.oid
    JOIN pg_attribute AS attribute
      ON attribute.attrelid = class.oid AND attribute.attnum = partitioned.partattrs[0]
   WHERE class.oid = parent_table_param
     AND namespace.nspname = 'app'
     AND class.relkind = 'p';
  part_unit := CASE parent_table_name
    WHEN 'instagram_webhook_events' THEN 'day'
    WHEN 'instagram_webhook_event_keys' THEN 'day'
    WHEN 'instagram_send_attempts' THEN 'day'
    WHEN 'instagram_outgoing_messages' THEN 'week'
    WHEN 'broadcast_recipients' THEN 'week'
    WHEN 'automation_comment_logs' THEN 'month'
    WHEN 'instagram_conversation_messages' THEN 'month'
    WHEN 'instagram_comments' THEN 'month'
    WHEN 'instagram_mentions' THEN 'month'
    WHEN 'instagram_analytics_day_counts' THEN 'month'
    WHEN 'instagram_insight_snapshots' THEN 'month'
    WHEN 'instagram_story_insights' THEN 'month'
    WHEN 'automation_outcome_day_counts' THEN 'month'
    WHEN 'automation_run_events' THEN 'month'
    WHEN 'automation_runs' THEN 'month'
    WHEN 'tracked_link_clicks' THEN 'month'
  END;
  IF part_unit IS NULL THEN
    RAISE EXCEPTION 'fn_manage_time_partitions: % is not one of the time-split app tables', parent_table_param;
  END IF;
  -- S17: never fewer than 14 days ahead; never a keep time below the shortest one (8 days, D15).
  IF make_ahead_days_param IS NULL OR make_ahead_days_param < 14 OR make_ahead_days_param > 400 THEN
    RAISE EXCEPTION 'fn_manage_time_partitions: make_ahead_days % refused', make_ahead_days_param;
  END IF;
  IF keep_days_param IS NULL OR keep_days_param < 8 OR keep_days_param > 400 THEN
    RAISE EXCEPTION 'fn_manage_time_partitions: keep_days % refused', keep_days_param;
  END IF;
  IF part_change_limit_param IS NOT NULL AND (part_change_limit_param < 1 OR part_change_limit_param > 400) THEN
    RAISE EXCEPTION 'fn_manage_time_partitions: part_change_limit % refused', part_change_limit_param;
  END IF;
  default_part_name := parent_table_name || '_default';
  is_referenced := EXISTS (
    SELECT 1 FROM pg_constraint WHERE contype = 'f' AND confrelid = parent_table_param AND conparentid = 0
  );

  -- fix-lock-order-upkeep-keys: the lock budget of one try — a quarter of deadlock_timeout, at most
  -- 300 ms (250 ms with the default 1 s) — so a try ends before a waiting unit's deadlock check runs.
  lock_budget_ms := least(
    300, greatest(10, floor(extract(epoch FROM current_setting('deadlock_timeout')::interval) * 250))
  )::int;
  PERFORM set_config('lock_timeout', lock_budget_ms::text || 'ms', true);

  -- 1. Plan the coming parts to make (AW2: the limit counts makes first).
  last_ahead_day := today_date + make_ahead_days_param;
  unit_start := CASE part_unit
    WHEN 'day' THEN today_date
    WHEN 'week' THEN date_trunc('week', today_date)::date
    ELSE date_trunc('month', today_date)::date
  END;
  WHILE unit_start <= last_ahead_day LOOP
    unit_end := CASE part_unit
      WHEN 'day' THEN unit_start + 1
      WHEN 'week' THEN unit_start + 7
      ELSE (unit_start + INTERVAL '1 month')::date
    END;
    part_suffix := CASE part_unit
      WHEN 'day' THEN to_char(unit_start, 'YYYYMMDD')
      WHEN 'week' THEN to_char(unit_start, 'IYYY') || 'w' || to_char(unit_start, 'IW')
      ELSE to_char(unit_start, 'YYYYMM')
    END;
    IF to_regclass(format('app.%I', parent_table_name || '_p' || part_suffix)) IS NULL THEN
      IF is_limited AND cardinality(make_starts) >= part_change_limit_param THEN
        -- AW2: this call's part is spent; a later call (its own transaction) makes it.
        remaining_count := remaining_count + 1;
      ELSE
        make_starts := make_starts || unit_start;
      END IF;
    END IF;
    unit_start := unit_end;
  END LOOP;

  -- 2. Plan the parts past their keep time to drop, oldest first.
  IF drop_parts_param THEN
    FOR part_record IN
      SELECT child.relname AS name, substr(child.relname, length(parent_table_name) + 3) AS suffix
        FROM pg_inherits AS inheritance
        JOIN pg_class AS child ON child.oid = inheritance.inhrelid
       WHERE inheritance.inhparent = parent_table_param
         AND child.relname <> default_part_name
       ORDER BY child.relname
    LOOP
      unit_start := CASE
        WHEN part_unit = 'day' AND part_record.suffix ~ '^[0-9]{8}$' THEN to_date(part_record.suffix, 'YYYYMMDD')
        WHEN part_unit = 'week' AND part_record.suffix ~ '^[0-9]{4}w[0-9]{2}$' THEN to_date(part_record.suffix, 'IYYY"w"IW')
        WHEN part_unit = 'month' AND part_record.suffix ~ '^[0-9]{6}$' THEN to_date(part_record.suffix, 'YYYYMM')
      END;
      CONTINUE WHEN unit_start IS NULL;
      unit_end := CASE part_unit
        WHEN 'day' THEN unit_start + 1
        WHEN 'week' THEN unit_start + 7
        ELSE (unit_start + INTERVAL '1 month')::date
      END;
      CONTINUE WHEN (unit_end::timestamp AT TIME ZONE 'UTC') + make_interval(days => keep_days_param) > now();

      -- AU36 (5): a runs part (and its run-events part) that still holds an open run is kept.
      IF parent_table_name IN ('automation_runs', 'automation_run_events')
         AND to_regclass(format('app.%I', 'automation_runs_p' || part_record.suffix)) IS NOT NULL THEN
        EXECUTE format(
          'SELECT EXISTS (SELECT 1 FROM app.%I WHERE status IN (''running'', ''waiting''))',
          'automation_runs_p' || part_record.suffix
        ) INTO has_open_run;
        IF has_open_run THEN
          held_parts := held_parts || part_record.name::TEXT;
          CONTINUE;
        END IF;
      END IF;

      IF is_limited AND cardinality(make_starts) + cardinality(drop_names) >= part_change_limit_param THEN
        remaining_count := remaining_count + 1;
        CONTINUE;
      END IF;
      drop_names := drop_names || part_record.name::TEXT;
    END LOOP;
  END IF;

  -- 3. Every lock the plan needs, before any change (fix-lock-order-upkeep-keys, 2D). Tenant units
  -- take a referenced table and a time-split parent in either order (an RLS read of
  -- tenancy.organizations first, or an insert whose foreign-key check comes after), so no fixed
  -- order is safe. Each try takes the locks one at a time, in the modes the DDL takes (measured on
  -- PostgreSQL 17.10), against one deadline. First the roots: the tables the parent's foreign keys
  -- point at (ACCESS EXCLUSIVE to drop; to make, EXCLUSIVE when DEFAULT rows may move, so no row
  -- lock of theirs can stall the move's foreign-key check, else SHARE ROW EXCLUSIVE) and the tables
  -- whose foreign keys point at the parent (ACCESS EXCLUSIVE to drop, SHARE ROW EXCLUSIVE to make).
  -- Then, their part lists read while the roots are held: the referenced tables' parts (the same
  -- mode), the referencing tables' parts (ACCESS SHARE, to drop), the parts to drop, the DEFAULT part
  -- and the parent (ACCESS EXCLUSIVE). Past the deadline, or on a part another call dropped
  -- meanwhile, the try's subtransaction gives every lock back; it pauses holding nothing and plans
  -- again. If no try gets them all, nothing changes: the drops are reported failed and the makes
  -- left for the next round. Once it holds them, its makes and drops wait for no tenant unit.
  IF cardinality(make_starts) > 0 AND NOT is_referenced
     AND to_regclass(format('app.%I', default_part_name)) IS NOT NULL THEN
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM app.%I)', default_part_name) INTO make_moves_rows;
  END IF;
  attempt_number := 1;
  WHILE cardinality(make_starts) + cardinality(drop_names) > 0 LOOP
    referenced_mode := CASE
      WHEN cardinality(drop_names) > 0 THEN 'ACCESS EXCLUSIVE'
      WHEN make_moves_rows THEN 'EXCLUSIVE'
      ELSE 'SHARE ROW EXCLUSIVE'
    END;
    referencing_mode := CASE
      WHEN cardinality(drop_names) > 0 THEN 'ACCESS EXCLUSIVE'
      ELSE 'SHARE ROW EXCLUSIVE'
    END;
    BEGIN
      lock_started_at := clock_timestamp();
      -- The roots.
      FOR lock_item IN
        SELECT DISTINCT ON (roots.rank, roots.relation_name) roots.relation_name, roots.lock_mode
          FROM (
            SELECT 1 AS rank, target.oid::regclass::text AS relation_name, referenced_mode AS lock_mode
              FROM pg_constraint AS constraint_row
              JOIN pg_class AS target ON target.oid = constraint_row.confrelid
             WHERE constraint_row.contype = 'f'
               AND constraint_row.conrelid = parent_table_param
               AND constraint_row.confrelid <> parent_table_param
               AND NOT target.relispartition
            UNION ALL
            SELECT 2, source.oid::regclass::text, referencing_mode
              FROM pg_constraint AS constraint_row
              JOIN pg_class AS source ON source.oid = constraint_row.conrelid
             WHERE constraint_row.contype = 'f'
               AND constraint_row.confrelid = parent_table_param
               AND constraint_row.conrelid <> parent_table_param
               AND NOT source.relispartition
          ) AS roots
         ORDER BY roots.rank, roots.relation_name
      LOOP
        lock_left_ms := lock_budget_ms
          - floor(extract(epoch FROM clock_timestamp() - lock_started_at) * 1000)::int;
        IF lock_left_ms < 1 THEN
          RAISE EXCEPTION USING ERRCODE = 'lock_not_available', MESSAGE = 'fn_manage_time_partitions: lock budget spent';
        END IF;
        PERFORM set_config('lock_timeout', lock_left_ms::text || 'ms', true);
        EXECUTE format('LOCK TABLE ONLY %s IN %s MODE', lock_item.relation_name, lock_item.lock_mode);
      END LOOP;
      -- The parts, listed now that their roots are held (the list's own reads wait within the
      -- time left too).
      lock_left_ms := lock_budget_ms
        - floor(extract(epoch FROM clock_timestamp() - lock_started_at) * 1000)::int;
      IF lock_left_ms < 1 THEN
        RAISE EXCEPTION USING ERRCODE = 'lock_not_available', MESSAGE = 'fn_manage_time_partitions: lock budget spent';
      END IF;
      PERFORM set_config('lock_timeout', lock_left_ms::text || 'ms', true);
      FOR lock_item IN
        WITH
          referenced AS (
            SELECT DISTINCT target.oid
              FROM pg_constraint AS constraint_row
              JOIN pg_class AS target ON target.oid = constraint_row.confrelid
             WHERE constraint_row.contype = 'f'
               AND constraint_row.conrelid = parent_table_param
               AND constraint_row.confrelid <> parent_table_param
               AND NOT target.relispartition
          ),
          referencing AS (
            SELECT DISTINCT source.oid
              FROM pg_constraint AS constraint_row
              JOIN pg_class AS source ON source.oid = constraint_row.conrelid
             WHERE constraint_row.contype = 'f'
               AND constraint_row.confrelid = parent_table_param
               AND constraint_row.conrelid <> parent_table_param
               AND NOT source.relispartition
          ),
          planned AS (
            SELECT 1 AS rank, tree.relid AS relation, referenced_mode AS lock_mode
              FROM referenced
              CROSS JOIN LATERAL pg_partition_tree(referenced.oid) AS tree
             WHERE tree.relid <> referenced.oid::regclass
            UNION ALL
            SELECT 2, tree.relid, 'ACCESS SHARE'
              FROM referencing
              CROSS JOIN LATERAL pg_partition_tree(referencing.oid) AS tree
             WHERE cardinality(drop_names) > 0
               AND tree.relid <> referencing.oid::regclass
            UNION ALL
            SELECT 3, to_regclass(format('app.%I', planned_part)), 'ACCESS EXCLUSIVE'
              FROM unnest(drop_names) AS planned_part
            UNION ALL
            SELECT 4, to_regclass(format('app.%I', default_part_name)), 'ACCESS EXCLUSIVE'
            UNION ALL
            SELECT 5, parent_table_param, 'ACCESS EXCLUSIVE'
          )
        SELECT DISTINCT ON (planned.rank, planned.relation::text) planned.relation::text AS relation_name, planned.lock_mode
          FROM planned
         WHERE planned.relation IS NOT NULL
         ORDER BY planned.rank, planned.relation::text
      LOOP
        lock_left_ms := lock_budget_ms
          - floor(extract(epoch FROM clock_timestamp() - lock_started_at) * 1000)::int;
        IF lock_left_ms < 1 THEN
          RAISE EXCEPTION USING ERRCODE = 'lock_not_available', MESSAGE = 'fn_manage_time_partitions: lock budget spent';
        END IF;
        PERFORM set_config('lock_timeout', lock_left_ms::text || 'ms', true);
        EXECUTE format('LOCK TABLE ONLY %s IN %s MODE', lock_item.relation_name, lock_item.lock_mode);
      END LOOP;
      -- A planned drop part that is gone was dropped by another call: none of this call's.
      IF EXISTS (SELECT 1 FROM unnest(drop_names) AS planned_part
                  WHERE to_regclass(format('app.%I', planned_part)) IS NULL) THEN
        RAISE EXCEPTION USING ERRCODE = 'undefined_table', MESSAGE = 'fn_manage_time_partitions: a planned part is gone';
      END IF;
      locks_held := true;
    EXCEPTION
      WHEN lock_not_available OR undefined_table THEN
        IF SQLSTATE = '55P03' THEN
          lock_timeout_count := lock_timeout_count + 1;
        END IF;
    END;
    EXIT WHEN locks_held OR attempt_number >= drop_attempts;
    attempt_number := attempt_number + 1;
    -- Holding nothing while it pauses; then plan again what is still to do.
    PERFORM pg_sleep(0.5);
    drop_names := ARRAY(
      SELECT planned_part FROM unnest(drop_names) AS planned_part
       WHERE to_regclass(format('app.%I', planned_part)) IS NOT NULL
    );
  END LOOP;
  PERFORM set_config('lock_timeout', lock_budget_ms::text || 'ms', true);
  IF NOT locks_held THEN
    drop_names := ARRAY(
      SELECT planned_part FROM unnest(drop_names) AS planned_part
       WHERE to_regclass(format('app.%I', planned_part)) IS NOT NULL
    );
    failed_drops := failed_drops || drop_names;
    make_starts := ARRAY[]::DATE[];
    drop_names := ARRAY[]::TEXT[];
  END IF;

  -- 4. Make the planned parts, one at a time.
  FOREACH unit_start IN ARRAY make_starts LOOP
    IF stop_now THEN
      remaining_count := remaining_count + 1;
      CONTINUE;
    END IF;
    unit_end := CASE part_unit
      WHEN 'day' THEN unit_start + 1
      WHEN 'week' THEN unit_start + 7
      ELSE (unit_start + INTERVAL '1 month')::date
    END;
    part_suffix := CASE part_unit
      WHEN 'day' THEN to_char(unit_start, 'YYYYMMDD')
      WHEN 'week' THEN to_char(unit_start, 'IYYY') || 'w' || to_char(unit_start, 'IW')
      ELSE to_char(unit_start, 'YYYYMM')
    END;
    part_name := parent_table_name || '_p' || part_suffix;
    CONTINUE WHEN to_regclass(format('app.%I', part_name)) IS NOT NULL;
    BEGIN
      PERFORM CASE part_unit
        WHEN 'day' THEN app.fn_create_daily_partitions(parent_table_param, unit_start, unit_start)
        WHEN 'week' THEN app.fn_create_weekly_partitions(parent_table_param, unit_start, unit_start)
        ELSE app.fn_create_monthly_partitions(parent_table_param, unit_start, unit_start)
      END;
      created_count := created_count + 1;
    EXCEPTION
      WHEN check_violation THEN
        -- The DEFAULT part holds rows of this range: move them into the new part, unless
        -- something points into this table (deleting them would cascade or be refused).
        IF is_referenced OR NOT (make_moves_rows OR cardinality(drop_names) > 0) THEN
          -- Something points into this table, or the rows came after the plan and the
          -- referenced tables are not held EXCLUSIVE: the move waits for the next round.
          blocked_parts := blocked_parts || part_name;
        ELSE
          BEGIN
            IF partition_key_type = 'date'::regtype THEN
              lower_bound := to_char(unit_start, 'YYYY-MM-DD');
              upper_bound := to_char(unit_end, 'YYYY-MM-DD');
            ELSE
              lower_bound := to_char(unit_start, 'YYYY-MM-DD') || ' 00:00:00+00';
              upper_bound := to_char(unit_end, 'YYYY-MM-DD') || ' 00:00:00+00';
            END IF;
            -- Generated columns are computed again on the insert.
            SELECT string_agg(quote_ident(attribute.attname), ', ' ORDER BY attribute.attnum)
              INTO column_list
              FROM pg_attribute AS attribute
             WHERE attribute.attrelid = parent_table_param
               AND attribute.attnum > 0
               AND NOT attribute.attisdropped
               AND attribute.attgenerated = '';
            EXECUTE format(
              'CREATE TEMP TABLE app_partition_upkeep_moved_rows ON COMMIT DROP AS SELECT %s FROM app.%I WITH NO DATA',
              column_list, default_part_name
            );
            EXECUTE format(
              'WITH moved AS (DELETE FROM app.%I WHERE %I >= %L AND %I < %L RETURNING %s) '
              || 'INSERT INTO pg_temp.app_partition_upkeep_moved_rows (%s) SELECT %s FROM moved',
              default_part_name, partition_key_name, lower_bound, partition_key_name, upper_bound,
              column_list, column_list, column_list
            );
            GET DIAGNOSTICS moved_count = ROW_COUNT;
            PERFORM CASE part_unit
              WHEN 'day' THEN app.fn_create_daily_partitions(parent_table_param, unit_start, unit_start)
              WHEN 'week' THEN app.fn_create_weekly_partitions(parent_table_param, unit_start, unit_start)
              ELSE app.fn_create_monthly_partitions(parent_table_param, unit_start, unit_start)
            END;
            EXECUTE format(
              'INSERT INTO app.%I (%s) SELECT %s FROM pg_temp.app_partition_upkeep_moved_rows',
              part_name, column_list, column_list
            );
            DROP TABLE IF EXISTS pg_temp.app_partition_upkeep_moved_rows;
            created_count := created_count + 1;
            moved_row_count := moved_row_count + moved_count;
          EXCEPTION
            WHEN lock_not_available THEN
              -- Counted, and the call stops here; the rows stay in the DEFAULT part.
              lock_timeout_count := lock_timeout_count + 1;
              blocked_parts := blocked_parts || part_name;
              stop_now := true;
            WHEN OTHERS THEN
              RAISE WARNING 'fn_manage_time_partitions: moving the DEFAULT rows of % failed: %', part_name, SQLERRM;
              blocked_parts := blocked_parts || part_name;
          END;
        END IF;
      WHEN lock_not_available THEN
        lock_timeout_count := lock_timeout_count + 1;
        stop_now := true;
      WHEN duplicate_table THEN
        -- Another worker made it first.
        NULL;
    END;
  END LOOP;

  -- 5. Drop the planned parts, oldest first.
  FOREACH drop_part_name IN ARRAY drop_names LOOP
    IF stop_now THEN
      -- With a limit the caller's next call takes it; without one it is reported failed, so the
      -- failed-drop alert sees it (fix-lock-order-upkeep-keys).
      IF is_limited THEN
        remaining_count := remaining_count + 1;
      ELSE
        failed_drops := failed_drops || drop_part_name;
      END IF;
      CONTINUE;
    END IF;
    BEGIN
      EXECUTE format('ALTER TABLE app.%I DETACH PARTITION app.%I', parent_table_name, drop_part_name);
      EXECUTE format('DROP TABLE IF EXISTS app.%I', drop_part_name);
      dropped_count := dropped_count + 1;
    EXCEPTION
      WHEN lock_not_available THEN
        lock_timeout_count := lock_timeout_count + 1;
        failed_drops := failed_drops || drop_part_name;
        stop_now := true;
      WHEN OTHERS THEN
        -- e.g. a row elsewhere still points into it (a leftover open-run key): next hour.
        RAISE WARNING 'fn_manage_time_partitions: dropping % failed: %', drop_part_name, SQLERRM;
        failed_drops := failed_drops || drop_part_name;
    END;
  END LOOP;

  -- 6. The report.
  ready_until := today_date;
  LOOP
    unit_start := CASE part_unit
      WHEN 'day' THEN ready_until
      WHEN 'week' THEN date_trunc('week', ready_until)::date
      ELSE date_trunc('month', ready_until)::date
    END;
    part_suffix := CASE part_unit
      WHEN 'day' THEN to_char(unit_start, 'YYYYMMDD')
      WHEN 'week' THEN to_char(unit_start, 'IYYY') || 'w' || to_char(unit_start, 'IW')
      ELSE to_char(unit_start, 'YYYYMM')
    END;
    EXIT WHEN to_regclass(format('app.%I', parent_table_name || '_p' || part_suffix)) IS NULL;
    ready_until := CASE part_unit
      WHEN 'day' THEN unit_start + 1
      WHEN 'week' THEN unit_start + 7
      ELSE (unit_start + INTERVAL '1 month')::date
    END;
    EXIT WHEN ready_until - today_date > 400;
  END LOOP;

  IF to_regclass(format('app.%I', default_part_name)) IS NOT NULL THEN
    EXECUTE format('SELECT count(*) FROM (SELECT 1 FROM app.%I LIMIT 1000) AS capped', default_part_name)
      INTO default_row_count;
  END IF;

  -- The oldest kept part that still holds a row, measured from its drop time (part granularity).
  FOR part_record IN
    SELECT child.relname AS name, substr(child.relname, length(parent_table_name) + 3) AS suffix
      FROM pg_inherits AS inheritance
      JOIN pg_class AS child ON child.oid = inheritance.inhrelid
     WHERE inheritance.inhparent = parent_table_param
       AND child.relname <> default_part_name
     ORDER BY child.relname
  LOOP
    unit_start := CASE
      WHEN part_unit = 'day' AND part_record.suffix ~ '^[0-9]{8}$' THEN to_date(part_record.suffix, 'YYYYMMDD')
      WHEN part_unit = 'week' AND part_record.suffix ~ '^[0-9]{4}w[0-9]{2}$' THEN to_date(part_record.suffix, 'IYYY"w"IW')
      WHEN part_unit = 'month' AND part_record.suffix ~ '^[0-9]{6}$' THEN to_date(part_record.suffix, 'YYYYMM')
    END;
    CONTINUE WHEN unit_start IS NULL;
    unit_end := CASE part_unit
      WHEN 'day' THEN unit_start + 1
      WHEN 'week' THEN unit_start + 7
      ELSE (unit_start + INTERVAL '1 month')::date
    END;
    EXIT WHEN (unit_end::timestamp AT TIME ZONE 'UTC') + make_interval(days => keep_days_param) > now();
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM app.%I)', part_record.name) INTO part_has_rows;
    IF part_has_rows THEN
      overdue_seconds := floor(extract(epoch FROM (
        now() - ((unit_end::timestamp AT TIME ZONE 'UTC') + make_interval(days => keep_days_param))
      )))::BIGINT;
      EXIT;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'table', parent_table_name,
    'created_parts', created_count,
    'moved_rows', moved_row_count,
    'blocked_parts', to_jsonb(blocked_parts),
    'dropped_parts', dropped_count,
    'held_parts', to_jsonb(held_parts),
    'failed_drops', to_jsonb(failed_drops),
    'lock_timeouts', lock_timeout_count,
    'ready_days', ready_until - today_date,
    'default_rows', default_row_count,
    'oldest_overdue_seconds', overdue_seconds,
    'remaining_parts', remaining_count
  );
END;
$$;
