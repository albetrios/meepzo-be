-- Migration: app_automations_messages
-- Created: 2026-12-10T05:38:55.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-automation-messages-2026-12-10-dfga, ROUTE row R1 (routes-final § 1.A.3, AMC1, AM9, M-D16, M-D24):
--
--   chk_automations_target_scope   ~ adds any_live (every Live) and next_live (the next Live, then locked)
--   chk_automations_live_target    ~ any_live / next_live belong to live_comment only; any_live carries no
--                                    post or story; next_live no story. live_comment keeps accepting the
--                                    previous release's any for this release (expand / contract, M-D24) —
--                                    the app writes only any_live / next_live and reads any as any_live
--   chk_automations_live_next_post ~ next_live follows the next rules: next_post_status set, a start and
--                                    no end, linked ⇔ the locked Live's media id
--
-- Back-fill (M-D16): every live_comment automation, soft-deleted ones included (a restore stays valid), is
-- stored as any_live — what it did before (every Live). One fill statement, between NO FORCE and FORCE ROW
-- LEVEL SECURITY (app.automations is FORCE RLS; the owner's own write, every policy stays as built). No
-- trigger stamps updated_at, so an open editor's expected_updated_at is untouched.
--
-- Every changed check is re-added NOT VALID (it accepts every row the back-fill leaves and everything the
-- previous release writes) and validated in 20261210053856, a SHARE UPDATE EXCLUSIVE scan of its own.
--> statement-breakpoint
ALTER TABLE app.automations NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE app.automations SET target_scope = 'any_live' WHERE trigger_type = 'live_comment' AND target_scope <> 'any_live';
--> statement-breakpoint
ALTER TABLE app.automations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.automations DROP CONSTRAINT IF EXISTS chk_automations_target_scope;
--> statement-breakpoint
ALTER TABLE app.automations ADD CONSTRAINT chk_automations_target_scope CHECK (target_scope IN ('any', 'specific', 'next', 'between', 'from_post', 'any_live', 'next_live')) NOT VALID;
--> statement-breakpoint
ALTER TABLE app.automations DROP CONSTRAINT IF EXISTS chk_automations_live_target;
--> statement-breakpoint
ALTER TABLE app.automations ADD CONSTRAINT chk_automations_live_target CHECK (status = 'draft' OR (
  (trigger_type = 'comment' OR target_scope IN ('any', 'specific') OR (trigger_type = 'story_reply' AND target_scope = 'between') OR (trigger_type = 'live_comment' AND target_scope IN ('any_live', 'next_live')))
  AND (trigger_type IN ('comment', 'story_reply', 'shared_post') OR target_scope = 'any' OR (trigger_type = 'live_comment' AND target_scope IN ('any_live', 'next_live')))
  AND (target_scope NOT IN ('any_live', 'next_live') OR trigger_type = 'live_comment')
  AND (target_scope <> 'specific' OR trigger_type = 'story_reply' OR (target_instagram_media_id IS NOT NULL AND target_instagram_story_id IS NULL))
  AND (target_scope <> 'specific' OR trigger_type <> 'story_reply' OR (target_instagram_story_id IS NOT NULL AND target_instagram_media_id IS NULL))
  AND (target_scope NOT IN ('any', 'between', 'any_live') OR (target_instagram_media_id IS NULL AND target_instagram_story_id IS NULL))
  AND (target_scope NOT IN ('next', 'next_live') OR target_instagram_story_id IS NULL)
  AND (target_scope <> 'from_post' OR (target_instagram_media_id IS NOT NULL AND target_instagram_story_id IS NULL AND target_starts_at IS NOT NULL AND target_ends_at IS NULL))
)) NOT VALID;
--> statement-breakpoint
ALTER TABLE app.automations DROP CONSTRAINT IF EXISTS chk_automations_live_next_post;
--> statement-breakpoint
ALTER TABLE app.automations ADD CONSTRAINT chk_automations_live_next_post CHECK (status = 'draft' OR (
  (target_scope IN ('next', 'next_live')) = (next_post_status IS NOT NULL)
  AND (target_scope NOT IN ('next', 'next_live') OR (target_starts_at IS NOT NULL AND target_ends_at IS NULL))
  AND (target_scope NOT IN ('next', 'next_live') OR (next_post_status = 'linked') = (target_instagram_media_id IS NOT NULL))
)) NOT VALID;
