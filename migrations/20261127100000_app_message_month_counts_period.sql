-- migration-safety: allow rename_column_or_table reason="fix-dm-engine-hardening D41: ships in the same incompatible release as the send fence (SN12, older servers take no send tickets); old API pods fail only the sending-status read during the roll"
-- Migration: app_message_month_counts_period
-- Created: 2026-11-27T10:00:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-dm-engine-hardening R4 (D2, D41): the DM count is kept per quota period, a monthly window that
-- can start on any day (billing's readQuotaPeriod), instead of per calendar month. The key column
-- now holds the period's start date, so it is renamed and its "must be the 1st" check is dropped.
-- Existing rows (calendar months, the 1st) stay valid periods; the first period-mode read carries a
-- calendar month's count into a period that does not start on the 1st (D8, in the repository).

ALTER TABLE app.message_month_counts RENAME COLUMN month_start TO period_start;
--> statement-breakpoint
ALTER TABLE app.message_month_counts DROP CONSTRAINT IF EXISTS chk_message_month_counts_month_start;
--> statement-breakpoint
ALTER INDEX IF EXISTS app.idx_message_month_counts_month RENAME TO idx_message_month_counts_period;
