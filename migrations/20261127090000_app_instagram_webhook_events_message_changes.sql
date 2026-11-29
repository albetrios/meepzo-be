-- Migration: app_instagram_webhook_events_message_changes
-- Created: 2026-11-27T09:00:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow add_check_without_not_valid reason="the kind CHECK is replaced by a wider one in the same transaction (more kinds, none removed); a partitioned table takes no NOT VALID CHECK, and its 8-day rows all satisfy the new list"
--
-- feat-instagram-inbox-2026-11-26-bcar, ROUTE R11 (worker-changes WC-2, WC-15; routes-final CV9):
-- the team inbox takes in her edits, unsends and read receipts, so the receiver saves them
-- `received` instead of skipping them.
--
--   app.instagram_webhook_events.event_kind   + 'unsent' (her unsend, `is_deleted`)
--                                             + 'seen'   (her read receipt, `messaging_seen`)
--
-- 'edit' was already a kind (saved skipped `edit`); it is now saved `received`. The skip reason
-- 'edit' stays in its CHECK for the rows already saved. The previous release never writes the
-- new kinds, so it runs against the wider CHECK unchanged.
--
-- 'unsend' (fix-dm-engine-hardening WH5, 20261127160000 — the same `is_deleted` item, taken in with
-- SCALED_SWEEPS_ENABLED on) is kept in the list: that migration is deployed before this one, so a
-- database it already ran on may hold 'unsend' rows, and a fresh database gets it here first.

ALTER TABLE app.instagram_webhook_events DROP CONSTRAINT IF EXISTS chk_instagram_webhook_events_kind;
--> statement-breakpoint
ALTER TABLE app.instagram_webhook_events
  ADD CONSTRAINT chk_instagram_webhook_events_kind CHECK (event_kind IN ('comment', 'live_comment', 'message', 'story_reply', 'story_mention', 'shared_post', 'postback', 'ice_breaker', 'referral', 'reaction', 'echo', 'edit', 'unsend', 'unsent', 'seen', 'unknown'));
