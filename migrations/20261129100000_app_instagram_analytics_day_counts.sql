-- Migration: app_instagram_analytics_day_counts
-- Created: 2026-11-29T10:00:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow create_index_without_concurrently reason="new empty table created in this file"
-- migration-safety: allow drop_table reason="the DROP TABLE is inside fn_manage_time_partitions' body, copied unchanged from 20261128115200_app_dm_engine_review_fixes.sql (the upkeep's part drop past the keep days); this migration drops nothing"
--
-- feat-instagram-insights-2026-11-26-cwae, ROUTE row R1 (routes-final § 1.3, AN1–AN6, N-D3): our own
-- numbers of each Instagram account per day of its organization's time zone — per automation,
-- broadcast and the post a run started from, spread over 8 slot rows — split by month of `day_date`
-- and kept 13 months: the shared partition upkeep makes and drops the parts — its CASE gains the
-- table as a month table. app.fn_create_monthly_partitions accepts a date split key too (`day_date`,
-- and the insight snapshots' `snapshot_date`), as the daily maker already does; a timestamptz key
-- keeps its UTC month bounds unchanged.

CREATE TABLE IF NOT EXISTS app.instagram_analytics_day_counts (
  organization_id BIGINT NOT NULL,
  channel_account_id BIGINT NOT NULL,
  day_date DATE NOT NULL,
  automation_id BIGINT,
  broadcast_id BIGINT,
  instagram_media_id VARCHAR(64),
  slot SMALLINT NOT NULL,
  dms_sent INTEGER NOT NULL DEFAULT 0,
  replies_received INTEGER NOT NULL DEFAULT 0,
  links_tapped INTEGER NOT NULL DEFAULT 0,
  emails_collected INTEGER NOT NULL DEFAULT 0,
  phones_collected INTEGER NOT NULL DEFAULT 0,
  new_contacts INTEGER NOT NULL DEFAULT 0,
  responses INTEGER NOT NULL DEFAULT 0,
  response_seconds_total BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT instagram_analytics_day_counts_organization_id_organizations_id_fk FOREIGN KEY (organization_id) REFERENCES tenancy.organizations (id) ON DELETE CASCADE,
  CONSTRAINT instagram_analytics_day_counts_channel_account_fk FOREIGN KEY (organization_id, channel_account_id) REFERENCES app.channel_accounts (organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_instagram_analytics_day_counts_slot CHECK (slot >= 0 AND slot < 8),
  CONSTRAINT chk_instagram_analytics_day_counts_instagram_media_id CHECK (instagram_media_id IS NULL OR instagram_media_id ~ '^[0-9]{1,64}$'),
  CONSTRAINT chk_instagram_analytics_day_counts_counts CHECK (
    dms_sent >= 0 AND replies_received >= 0 AND links_tapped >= 0
    AND emails_collected >= 0 AND phones_collected >= 0 AND new_contacts >= 0
    AND responses >= 0 AND response_seconds_total >= 0
  )
) PARTITION BY RANGE (day_date);
--> statement-breakpoint
-- One row per account, day, automation, broadcast, post and slot (AN2) — the upsert's target and
-- route 182's read; a split table's unique index carries the split key. NULLS NOT DISTINCT makes the
-- empty automation, broadcast and post count as equal.
CREATE UNIQUE INDEX IF NOT EXISTS idx_instagram_analytics_day_counts_once ON app.instagram_analytics_day_counts USING btree (organization_id, channel_account_id, day_date, automation_id, broadcast_id, instagram_media_id, slot) NULLS NOT DISTINCT;
--> statement-breakpoint
-- Route 183's read: one automation's days.
CREATE INDEX IF NOT EXISTS idx_instagram_analytics_day_counts_automation ON app.instagram_analytics_day_counts USING btree (organization_id, automation_id, day_date) WHERE automation_id IS NOT NULL;
--> statement-breakpoint
-- Route 184's read: one broadcast's days.
CREATE INDEX IF NOT EXISTS idx_instagram_analytics_day_counts_broadcast ON app.instagram_analytics_day_counts USING btree (organization_id, broadcast_id, day_date) WHERE broadcast_id IS NOT NULL;
--> statement-breakpoint
-- "DMs started from this post" (routes 186–187).
CREATE INDEX IF NOT EXISTS idx_instagram_analytics_day_counts_media ON app.instagram_analytics_day_counts USING btree (organization_id, channel_account_id, instagram_media_id, day_date) WHERE instagram_media_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE app.instagram_analytics_day_counts OWNER TO meepzo_be_owner;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.instagram_analytics_day_counts TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
ALTER TABLE app.instagram_analytics_day_counts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.instagram_analytics_day_counts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS instagram_analytics_day_counts_tenant_isolation ON app.instagram_analytics_day_counts;
--> statement-breakpoint
CREATE POLICY instagram_analytics_day_counts_tenant_isolation ON app.instagram_analytics_day_counts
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
-- The monthly part maker takes a date split key too (CREATE OR REPLACE keeps its owner and grants).
CREATE OR REPLACE FUNCTION app.fn_create_monthly_partitions (
  parent_table_param REGCLASS,
  from_month_param DATE,
  to_month_param DATE
) RETURNS INTEGER
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  parent_schema_name TEXT;
  parent_table_name TEXT;
  partition_key_type REGTYPE;
  partition_month DATE;
  last_month DATE;
  partition_name TEXT;
  lower_bound TEXT;
  upper_bound TEXT;
  created_count INTEGER := 0;
BEGIN
  SELECT namespace.nspname, class.relname, attribute.atttypid::regtype
    INTO parent_schema_name, parent_table_name, partition_key_type
    FROM pg_class AS class
    JOIN pg_namespace AS namespace ON namespace.oid = class.relnamespace
    JOIN pg_partitioned_table AS partitioned ON partitioned.partrelid = class.oid
    JOIN pg_attribute AS attribute
      ON attribute.attrelid = class.oid AND attribute.attnum = partitioned.partattrs[0]
   WHERE class.oid = parent_table_param
     AND class.relkind = 'p'
     AND partitioned.partstrat = 'r'
     AND partitioned.partnatts = 1;
  IF parent_table_name IS NULL OR parent_schema_name <> 'app' THEN
    RAISE EXCEPTION 'fn_create_monthly_partitions: % is not a range-partitioned app table', parent_table_param;
  END IF;
  IF partition_key_type NOT IN ('date'::regtype, 'timestamp with time zone'::regtype) THEN
    RAISE EXCEPTION 'fn_create_monthly_partitions: % is not split by a date or timestamptz column', parent_table_param;
  END IF;
  partition_month := date_trunc('month', from_month_param)::date;
  last_month := date_trunc('month', to_month_param)::date;
  IF last_month < partition_month OR last_month > (partition_month + INTERVAL '36 months')::date THEN
    RAISE EXCEPTION 'fn_create_monthly_partitions: month range % to % refused', from_month_param, to_month_param;
  END IF;

  WHILE partition_month <= last_month LOOP
    partition_name := parent_table_name || '_p' || to_char(partition_month, 'YYYYMM');
    IF to_regclass(format('%I.%I', parent_schema_name, partition_name)) IS NULL THEN
      IF partition_key_type = 'date'::regtype THEN
        lower_bound := to_char(partition_month, 'YYYY-MM-DD');
        upper_bound := to_char((partition_month + INTERVAL '1 month')::date, 'YYYY-MM-DD');
      ELSE
        -- UTC months: an explicit offset, never the session's TimeZone.
        lower_bound := to_char(partition_month, 'YYYY-MM-DD') || ' 00:00:00+00';
        upper_bound := to_char((partition_month + INTERVAL '1 month')::date, 'YYYY-MM-DD') || ' 00:00:00+00';
      END IF;
      EXECUTE format(
        'CREATE TABLE %I.%I PARTITION OF %I.%I FOR VALUES FROM (%L) TO (%L)',
        parent_schema_name, partition_name, parent_schema_name, parent_table_name,
        lower_bound, upper_bound
      );
      -- A part is reached only through its parent (whose policy applies): no direct grant.
      EXECUTE format(
        'REVOKE ALL ON TABLE %I.%I FROM PUBLIC, meepzo_be_app, meepzo_be_maintenance',
        parent_schema_name, partition_name
      );
      EXECUTE format('ALTER TABLE %I.%I OWNER TO meepzo_be_owner', parent_schema_name, partition_name);
      -- The day counts are a counter table updated in every source commit: leave room for HOT
      -- updates, as the other counters (fillfactor 80, 20261124143012).
      IF parent_schema_name = 'app' AND parent_table_name = 'instagram_analytics_day_counts' THEN
        EXECUTE format('ALTER TABLE %I.%I SET (fillfactor = 80)', parent_schema_name, partition_name);
      END IF;
      created_count := created_count + 1;
    END IF;
    partition_month := (partition_month + INTERVAL '1 month')::date;
  END LOOP;
  RETURN created_count;
END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.fn_create_monthly_partitions (REGCLASS, DATE, DATE) FROM PUBLIC;
--> statement-breakpoint
-- The month parts: thirteen back (the one-time fill's reach), three ahead (the upkeep keeps them
-- ahead from here), and the DEFAULT part.
SELECT app.fn_create_monthly_partitions('app.instagram_analytics_day_counts'::regclass, ((now() AT TIME ZONE 'UTC')::date - INTERVAL '13 months')::date, ((now() AT TIME ZONE 'UTC')::date + INTERVAL '3 months')::date);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS app.instagram_analytics_day_counts_default PARTITION OF app.instagram_analytics_day_counts DEFAULT;
ALTER TABLE app.instagram_analytics_day_counts_default SET (fillfactor = 80);
--> statement-breakpoint
REVOKE ALL ON TABLE app.instagram_analytics_day_counts_default FROM PUBLIC, meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
ALTER TABLE app.instagram_analytics_day_counts_default OWNER TO meepzo_be_owner;
--> statement-breakpoint

-- The partition upkeep visits it as a month table: the body below is
-- 20261128115200_app_dm_engine_review_fixes.sql's (fix-dm-engine-hardening: one part per commit, a
-- limited call ends at its first lock timeout) with the comments' and mentions' entries
-- (20261128100000, 20261128110000 — which ran before it) and this one added; CREATE OR REPLACE keeps
-- its owner and grants.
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
SET lock_timeout = '2s'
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
  -- AW2: with a limit, at most that many parts are made or dropped in this call (this transaction),
  -- each drop tried once, and the call ends at its first lock timeout (no second 2 s wait on the
  -- parent); the parts left are counted for the caller's next call.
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
    WHEN 'automation_run_events' THEN 'month'
    WHEN 'automation_runs' THEN 'month'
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

  -- 1–2. Make the coming parts, one at a time.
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
    part_name := parent_table_name || '_p' || part_suffix;
    IF to_regclass(format('app.%I', part_name)) IS NULL AND is_limited
       AND (created_count + dropped_count >= part_change_limit_param OR lock_timeout_count > 0) THEN
      -- AW2: this call's part is spent, or a lock timed out (a second wait would stall the parent's
      -- writes again); a later call (its own transaction) makes it.
      remaining_count := remaining_count + 1;
    ELSIF to_regclass(format('app.%I', part_name)) IS NULL THEN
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
          IF is_referenced THEN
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
                -- Counted, so a limited call stops here; the rows stay in the DEFAULT part.
                lock_timeout_count := lock_timeout_count + 1;
                blocked_parts := blocked_parts || part_name;
              WHEN OTHERS THEN
                RAISE WARNING 'fn_manage_time_partitions: moving the DEFAULT rows of % failed: %', part_name, SQLERRM;
                blocked_parts := blocked_parts || part_name;
            END;
          END IF;
        WHEN lock_not_available THEN
          lock_timeout_count := lock_timeout_count + 1;
        WHEN duplicate_table THEN
          -- Another worker made it first.
          NULL;
      END;
    END IF;
    unit_start := unit_end;
  END LOOP;

  -- 3. Drop the parts past their keep time, oldest first.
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

      -- AW2: the call's part is spent, or a lock (a make's or an earlier drop's) timed out.
      IF is_limited
         AND (created_count + dropped_count >= part_change_limit_param OR lock_timeout_count > 0) THEN
        remaining_count := remaining_count + 1;
        CONTINUE;
      END IF;

      attempt_number := 1;
      LOOP
        BEGIN
          EXECUTE format('ALTER TABLE app.%I DETACH PARTITION app.%I', parent_table_name, part_record.name);
          EXECUTE format('DROP TABLE IF EXISTS app.%I', part_record.name);
          dropped_count := dropped_count + 1;
          EXIT;
        EXCEPTION
          WHEN lock_not_available THEN
            lock_timeout_count := lock_timeout_count + 1;
            IF attempt_number >= drop_attempts THEN
              failed_drops := failed_drops || part_record.name::TEXT;
              EXIT;
            END IF;
            attempt_number := attempt_number + 1;
            PERFORM pg_sleep(0.5);
          WHEN OTHERS THEN
            -- e.g. a row elsewhere still points into it (a leftover open-run key): next hour.
            RAISE WARNING 'fn_manage_time_partitions: dropping % failed: %', part_record.name, SQLERRM;
            failed_drops := failed_drops || part_record.name::TEXT;
            EXIT;
        END;
      END LOOP;
    END LOOP;
  END IF;

  -- 4. The report.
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
