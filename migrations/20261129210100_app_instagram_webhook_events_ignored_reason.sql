-- Migration: app_instagram_webhook_events_ignored_reason
-- Created: 2026-11-29T21:01:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow add_check_without_not_valid reason="app.instagram_webhook_events is partitioned (no NOT VALID CHECK); both CHECKs are on a new column that is NULL on every existing row, so every row satisfies them. In a file of its own so its ACCESS EXCLUSIVE lock is held for this table's scan only"
--
-- fix-instagram-automation-test-run-2026-11-29-diec, ROUTE row R2 (routes-final § 3 WH1, WHC1; D4 —
-- schema part; the intake writes it at R10):
--
--   app.instagram_webhook_events   + ignored_reason                    why a processed event started or
--                                                                        moved no run; NULL on existing rows
--                                  chk_..._ignored_reason              its allowed values (the engine's
--                                                                        AUTOMATION_RUN_IGNORED_REASONS)
--                                  chk_..._ignored                     only on a `processed` event
--
-- Added on the parent: every day part inherits the column and both CHECKs. The table's RLS policy
-- is unchanged. The previous release never writes the column, so it runs unchanged.

ALTER TABLE app.instagram_webhook_events
  ADD COLUMN IF NOT EXISTS ignored_reason VARCHAR(30);
--> statement-breakpoint
ALTER TABLE app.instagram_webhook_events DROP CONSTRAINT IF EXISTS chk_instagram_webhook_events_ignored_reason;
--> statement-breakpoint
ALTER TABLE app.instagram_webhook_events
  ADD CONSTRAINT chk_instagram_webhook_events_ignored_reason CHECK (ignored_reason IS NULL OR ignored_reason IN ('once_per_post', 'once_per_story', 'once_per_day', 'once_per_mention', 'once_per_ad', 'once_per_person', 'once_per_tag_event', 'run_in_progress', 'already_waiting', 'waiting_for_other_email', 'contact_excluded', 'opted_out', 'contact_deleted', 'own_comment', 'thread_reply_off', 'automation_not_live', 'tag_chain_limit', 'window_closed', 'no_message_path', 'unknown_button', 'empty_tap_value', 'run_not_found', 'run_not_waiting', 'button_not_matching', 'tap_not_awaited', 'tap_already_kept'));
--> statement-breakpoint
ALTER TABLE app.instagram_webhook_events DROP CONSTRAINT IF EXISTS chk_instagram_webhook_events_ignored;
--> statement-breakpoint
ALTER TABLE app.instagram_webhook_events
  ADD CONSTRAINT chk_instagram_webhook_events_ignored CHECK (ignored_reason IS NULL OR status = 'processed');
