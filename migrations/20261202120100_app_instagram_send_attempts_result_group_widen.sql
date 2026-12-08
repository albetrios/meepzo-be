-- Migration: app_instagram_send_attempts_result_group_widen
-- Created: 2026-12-02T12:01:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow alter_column_type reason="instagram_send_attempts.result_group widens varchar(20) to varchar(30) for conversation_owned_elsewhere (28 characters); no table rewrite, but Postgres re-checks the CHECKs on the column, so the CHECK swap shares ONE ALTER TABLE (one scan of the 8 kept day partitions). Its own file, so the lock on the send path's table is not held through other tables' changes"
-- migration-safety: allow add_check_without_not_valid reason="a shape CHECK widened from 20 to 30 characters, which every existing row passes; in the same single ALTER TABLE as the type change, so the partitions are read once"
--
-- feat-never-silent-2026-12-02-cvwd, ROUTE row R3 (routes-final § 3, RG1): Meta's 100 / 2534037 refusal gets its
-- own result group `conversation_owned_elsewhere`; an attempt's `result_group` widens to hold it.

ALTER TABLE app.instagram_send_attempts
  DROP CONSTRAINT IF EXISTS chk_instagram_send_attempts_result_group,
  ALTER COLUMN result_group TYPE VARCHAR(30),
  ADD CONSTRAINT chk_instagram_send_attempts_result_group CHECK (result_group ~ '^[a-z_]{1,30}$');
