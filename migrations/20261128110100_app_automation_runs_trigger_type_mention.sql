-- Migration: app_automation_runs_trigger_type_mention
-- Created: 2026-11-28T11:01:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow add_check_without_not_valid reason="app.automation_runs is partitioned (no NOT VALID CHECK); the trigger-type CHECK is replaced by a wider one (one more value, none removed) and every existing row satisfies it. In a file of its own so its ACCESS EXCLUSIVE lock is held for this table's scan only (engage pre-merge review)"
--
-- feat-instagram-engage-2026-11-26-suzw, ROUTE row R4 (IM3): `mention` is the 16th way a run starts.
-- The previous release never writes the new value, so it runs against the wider CHECK unchanged.

--> statement-breakpoint
ALTER TABLE app.automation_runs DROP CONSTRAINT IF EXISTS chk_automation_runs_trigger_type;
--> statement-breakpoint
ALTER TABLE app.automation_runs
  ADD CONSTRAINT chk_automation_runs_trigger_type CHECK (trigger_type IN ('comment', 'live_comment', 'story_reply', 'story_mention', 'story_repost', 'mention', 'dm_keyword', 'first_message', 'shared_post', 'starter_question', 'ref_link', 'default_reply', 'ad_comment', 'ad_message', 'tag_added', 'tag_removed'));
