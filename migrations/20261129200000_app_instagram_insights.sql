-- Migration: app_instagram_insights
-- Created: 2026-11-29T20:00:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow create_index_without_concurrently reason="new empty tables created in this file"
-- migration-safety: allow drop_table reason="the DROP TABLE is inside fn_manage_time_partitions' body, copied from 20261129100000 (the day counts' migration, feat-instagram-insights R1) with two entries added (the upkeep's part drop past the keep days); this migration drops nothing"
--
-- feat-instagram-insights-2026-11-26-cwae, ROUTE rows R2 and R3 (routes-final § 2.3, IN2–IN6, INC1):
-- the daily Meta snapshots of an account and its posts, and the ended stories' final numbers — both
-- split by month and kept 13 months; the shared partition upkeep makes and drops the parts (its CASE
-- gains both as month tables).
--
-- app.fn_create_monthly_partitions takes the snapshots' date split key (`snapshot_date`) since
-- 20261129100000 (the day counts' `day_date`).
--
--   app.instagram_insight_snapshots (organization_id, channel_account_id) -> app.channel_accounts ON DELETE RESTRICT
--   app.instagram_story_insights    (organization_id, channel_account_id) -> app.channel_accounts ON DELETE RESTRICT

CREATE TABLE IF NOT EXISTS app.instagram_insight_snapshots (
  id BIGSERIAL NOT NULL,
  public_id VARCHAR(28) NOT NULL,
  organization_id BIGINT NOT NULL,
  channel_account_id BIGINT NOT NULL,
  subject VARCHAR(10) NOT NULL,
  instagram_media_id VARCHAR(64),
  snapshot_date DATE NOT NULL,
  metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
  demographics JSONB,
  taken_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT instagram_insight_snapshots_pkey PRIMARY KEY (id, snapshot_date),
  CONSTRAINT instagram_insight_snapshots_organization_id_organizations_id_fk FOREIGN KEY (organization_id) REFERENCES tenancy.organizations (id) ON DELETE CASCADE,
  CONSTRAINT instagram_insight_snapshots_channel_account_fk FOREIGN KEY (organization_id, channel_account_id) REFERENCES app.channel_accounts (organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_instagram_insight_snapshots_subject CHECK (subject IN ('account', 'media')),
  CONSTRAINT chk_instagram_insight_snapshots_media CHECK ((subject = 'media') = (instagram_media_id IS NOT NULL)),
  CONSTRAINT chk_instagram_insight_snapshots_instagram_media_id CHECK (instagram_media_id IS NULL OR instagram_media_id ~ '^[0-9]{1,64}$'),
  CONSTRAINT chk_instagram_insight_snapshots_metrics_object CHECK (jsonb_typeof(metrics) = 'object'),
  CONSTRAINT chk_instagram_insight_snapshots_demographics CHECK (demographics IS NULL OR (subject = 'account' AND jsonb_typeof(demographics) = 'object'))
) PARTITION BY RANGE (snapshot_date);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_instagram_insight_snapshots_public_id ON app.instagram_insight_snapshots USING btree (public_id, snapshot_date);
--> statement-breakpoint
-- Once per day per subject: the account, or one post (the daily write's upsert target).
CREATE UNIQUE INDEX IF NOT EXISTS idx_instagram_insight_snapshots_once ON app.instagram_insight_snapshots USING btree (organization_id, channel_account_id, subject, (coalesce(instagram_media_id, '')), snapshot_date);
--> statement-breakpoint
-- Routes 185–186's reads: one subject's days of the account, newest first.
CREATE INDEX IF NOT EXISTS idx_instagram_insight_snapshots_read ON app.instagram_insight_snapshots USING btree (organization_id, channel_account_id, subject, snapshot_date DESC);
--> statement-breakpoint
ALTER TABLE app.instagram_insight_snapshots OWNER TO meepzo_be_owner;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.instagram_insight_snapshots TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
GRANT USAGE, SELECT ON SEQUENCE app.instagram_insight_snapshots_id_seq TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
ALTER TABLE app.instagram_insight_snapshots ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.instagram_insight_snapshots FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS instagram_insight_snapshots_tenant_isolation ON app.instagram_insight_snapshots;
--> statement-breakpoint
CREATE POLICY instagram_insight_snapshots_tenant_isolation ON app.instagram_insight_snapshots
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
SELECT app.fn_create_monthly_partitions('app.instagram_insight_snapshots'::regclass, ((now() AT TIME ZONE 'UTC')::date - INTERVAL '3 months')::date, ((now() AT TIME ZONE 'UTC')::date + INTERVAL '3 months')::date);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS app.instagram_insight_snapshots_default PARTITION OF app.instagram_insight_snapshots DEFAULT;
--> statement-breakpoint
REVOKE ALL ON TABLE app.instagram_insight_snapshots_default FROM PUBLIC, meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
ALTER TABLE app.instagram_insight_snapshots_default OWNER TO meepzo_be_owner;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS app.instagram_story_insights (
  id BIGSERIAL NOT NULL,
  public_id VARCHAR(28) NOT NULL,
  organization_id BIGINT NOT NULL,
  channel_account_id BIGINT NOT NULL,
  instagram_story_id VARCHAR(64) NOT NULL,
  permalink TEXT,
  media_type VARCHAR(20),
  metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
  story_posted_at TIMESTAMPTZ,
  received_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT instagram_story_insights_pkey PRIMARY KEY (id, received_at),
  CONSTRAINT instagram_story_insights_organization_id_organizations_id_fk FOREIGN KEY (organization_id) REFERENCES tenancy.organizations (id) ON DELETE CASCADE,
  CONSTRAINT instagram_story_insights_channel_account_fk FOREIGN KEY (organization_id, channel_account_id) REFERENCES app.channel_accounts (organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT chk_instagram_story_insights_instagram_story_id CHECK (instagram_story_id ~ '^[0-9]{1,64}$'),
  CONSTRAINT chk_instagram_story_insights_metrics_object CHECK (jsonb_typeof(metrics) = 'object')
) PARTITION BY RANGE (received_at);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_instagram_story_insights_public_id ON app.instagram_story_insights USING btree (public_id, received_at);
--> statement-breakpoint
-- Once per story, and the once look-up by account and story (a split table's unique index carries the split key).
CREATE UNIQUE INDEX IF NOT EXISTS idx_instagram_story_insights_once ON app.instagram_story_insights USING btree (organization_id, channel_account_id, instagram_story_id, received_at);
--> statement-breakpoint
-- Route 188's keyset: newest first, then id.
CREATE INDEX IF NOT EXISTS idx_instagram_story_insights_list ON app.instagram_story_insights USING btree (organization_id, channel_account_id, received_at DESC, id DESC);
--> statement-breakpoint
ALTER TABLE app.instagram_story_insights OWNER TO meepzo_be_owner;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.instagram_story_insights TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
GRANT USAGE, SELECT ON SEQUENCE app.instagram_story_insights_id_seq TO meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
ALTER TABLE app.instagram_story_insights ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.instagram_story_insights FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS instagram_story_insights_tenant_isolation ON app.instagram_story_insights;
--> statement-breakpoint
CREATE POLICY instagram_story_insights_tenant_isolation ON app.instagram_story_insights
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
SELECT app.fn_create_monthly_partitions('app.instagram_story_insights'::regclass, ((now() AT TIME ZONE 'UTC')::date - INTERVAL '3 months')::date, ((now() AT TIME ZONE 'UTC')::date + INTERVAL '3 months')::date);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS app.instagram_story_insights_default PARTITION OF app.instagram_story_insights DEFAULT;
--> statement-breakpoint
REVOKE ALL ON TABLE app.instagram_story_insights_default FROM PUBLIC, meepzo_be_app, meepzo_be_maintenance;
--> statement-breakpoint
ALTER TABLE app.instagram_story_insights_default OWNER TO meepzo_be_owner;
--> statement-breakpoint

-- The partition upkeep visits both as month tables: the body below is
-- 20261129100000's (the day counts' entry, R1), with the two entries added; CREATE OR REPLACE
-- keeps its owner and grants.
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
    WHEN 'instagram_insight_snapshots' THEN 'month'
    WHEN 'instagram_story_insights' THEN 'month'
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
