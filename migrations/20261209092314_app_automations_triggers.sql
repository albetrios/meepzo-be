-- Migration: app_automations_triggers
-- Created: 2026-12-09T09:23:14.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-automation-triggers-2026-12-09-kgvj, ROUTE row R1 (routes-final § 1.A.3, AT4, AT5, AT7, AT8):
--
--   app.automations.keyword_match      + VARCHAR(10) NOT NULL DEFAULT 'contains' — how the keywords
--                                        match: contains · exact · similar · any (AT4)
--   app.automations.active_starts_at   + TIMESTAMPTZ — runs start from here (AT5); NULL = no start
--   app.automations.active_ends_at     + TIMESTAMPTZ — runs stop here (AT5); NULL = no end
--   chk_automations_keyword_match      + the four modes
--   chk_automations_active_dates       + the end after the start when both are set
--   chk_automations_target_scope       ~ adds from_post (AT7)
--   chk_automations_live_trigger_fields ~ an ad automation without ad_id = any ad (AT8); a keyword
--                                        DM needs a keyword unless keyword_match is any. The other
--                                        keyword ways to start still take no keywords as "any"
--                                        (T-D28), so a client that never sends keyword_match keeps
--                                        working
--   chk_automations_live_target        ~ story_reply may use between (AT5); from_post (comment only)
--                                        needs its post, its publish time and no end (AT7)
--
-- Back-fill (T-D7): every automation keeps the matching it had. With keywords → similar (the one
-- rule before this iteration: substring, then one letter off); without keywords on a way to start
-- that took none as "any" (comment, live_comment, ad_comment, story_reply, shared_post) → any; the
-- rest keeps the default. app.automations is FORCE RLS, so the write sits between NO FORCE and
-- FORCE ROW LEVEL SECURITY (the owner's own write; every policy stays as built). No trigger stamps
-- updated_at, so an open editor's expected_updated_at is untouched.
--
-- Every changed check is re-added NOT VALID (it accepts every row the back-fill leaves) and
-- validated in 20261209092315, a SHARE UPDATE EXCLUSIVE scan of its own. The previous release
-- never reads or writes the new columns; its saves leave keyword_match at the default, which the
-- relaxed live checks accept.
--> statement-breakpoint
ALTER TABLE app.automations ADD COLUMN IF NOT EXISTS keyword_match VARCHAR(10) NOT NULL DEFAULT 'contains';
--> statement-breakpoint
ALTER TABLE app.automations ADD COLUMN IF NOT EXISTS active_starts_at TIMESTAMPTZ;
--> statement-breakpoint
ALTER TABLE app.automations ADD COLUMN IF NOT EXISTS active_ends_at TIMESTAMPTZ;
--> statement-breakpoint
ALTER TABLE app.automations NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE app.automations SET keyword_match = 'similar' WHERE cardinality(keywords) > 0 AND keyword_match = 'contains';
--> statement-breakpoint
UPDATE app.automations SET keyword_match = 'any' WHERE cardinality(keywords) = 0 AND trigger_type IN ('comment', 'live_comment', 'ad_comment', 'story_reply', 'shared_post') AND keyword_match = 'contains';
--> statement-breakpoint
ALTER TABLE app.automations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.automations ADD CONSTRAINT chk_automations_keyword_match CHECK (keyword_match IN ('contains', 'exact', 'similar', 'any')) NOT VALID;
--> statement-breakpoint
ALTER TABLE app.automations ADD CONSTRAINT chk_automations_active_dates CHECK (active_ends_at > active_starts_at) NOT VALID;
--> statement-breakpoint
ALTER TABLE app.automations DROP CONSTRAINT IF EXISTS chk_automations_target_scope;
--> statement-breakpoint
ALTER TABLE app.automations ADD CONSTRAINT chk_automations_target_scope CHECK (target_scope IN ('any', 'specific', 'next', 'between', 'from_post')) NOT VALID;
--> statement-breakpoint
ALTER TABLE app.automations DROP CONSTRAINT IF EXISTS chk_automations_live_trigger_fields;
--> statement-breakpoint
ALTER TABLE app.automations ADD CONSTRAINT chk_automations_live_trigger_fields CHECK (status = 'draft' OR (
  (trigger_type <> 'ref_link' OR ref_code IS NOT NULL)
  AND (trigger_type <> 'starter_question' OR cardinality(starter_questions) BETWEEN 1 AND 4)
  AND (trigger_type NOT IN ('tag_added', 'tag_removed') OR trigger_tag IS NOT NULL)
  AND (trigger_type <> 'default_reply' OR default_reply_mode IS NOT NULL)
  AND (trigger_type <> 'dm_keyword' OR keyword_match = 'any' OR cardinality(keywords) >= 1)
)) NOT VALID;
--> statement-breakpoint
ALTER TABLE app.automations DROP CONSTRAINT IF EXISTS chk_automations_live_target;
--> statement-breakpoint
ALTER TABLE app.automations ADD CONSTRAINT chk_automations_live_target CHECK (status = 'draft' OR (
  (trigger_type = 'comment' OR target_scope IN ('any', 'specific') OR (trigger_type = 'story_reply' AND target_scope = 'between'))
  AND (trigger_type IN ('comment', 'story_reply', 'shared_post') OR target_scope = 'any')
  AND (target_scope <> 'specific' OR trigger_type = 'story_reply' OR (target_instagram_media_id IS NOT NULL AND target_instagram_story_id IS NULL))
  AND (target_scope <> 'specific' OR trigger_type <> 'story_reply' OR (target_instagram_story_id IS NOT NULL AND target_instagram_media_id IS NULL))
  AND (target_scope NOT IN ('any', 'between') OR (target_instagram_media_id IS NULL AND target_instagram_story_id IS NULL))
  AND (target_scope <> 'next' OR target_instagram_story_id IS NULL)
  AND (target_scope <> 'from_post' OR (target_instagram_media_id IS NOT NULL AND target_instagram_story_id IS NULL AND target_starts_at IS NOT NULL AND target_ends_at IS NULL))
)) NOT VALID;
