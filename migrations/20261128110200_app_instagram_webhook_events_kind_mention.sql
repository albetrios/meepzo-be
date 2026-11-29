-- Migration: app_instagram_webhook_events_kind_mention
-- Created: 2026-11-28T11:02:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow add_check_without_not_valid reason="app.instagram_webhook_events is partitioned (no NOT VALID CHECK); the event-kind CHECK is replaced by a wider one (one more value, none removed) and every existing row satisfies it. In a file of its own so its ACCESS EXCLUSIVE lock is held for this table's scan only (engage pre-merge review)"
--
-- feat-instagram-engage-2026-11-26-suzw, ROUTE row R6 (IM1, WC-2, WC-3): the `mention` event kind (the
-- `mentions` webhook field). The previous release never writes the new value, so it runs against the
-- wider CHECK unchanged.
-- 'unsend' (fix-dm-engine-hardening WH5, 20261127160000) stays in the list.

--> statement-breakpoint
ALTER TABLE app.instagram_webhook_events DROP CONSTRAINT IF EXISTS chk_instagram_webhook_events_kind;
--> statement-breakpoint
ALTER TABLE app.instagram_webhook_events
  ADD CONSTRAINT chk_instagram_webhook_events_kind CHECK (event_kind IN ('comment', 'live_comment', 'mention', 'message', 'story_reply', 'story_mention', 'shared_post', 'postback', 'ice_breaker', 'referral', 'reaction', 'echo', 'edit', 'unsend', 'unsent', 'seen', 'unknown'));
