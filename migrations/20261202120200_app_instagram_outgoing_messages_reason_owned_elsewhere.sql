-- Migration: app_instagram_outgoing_messages_reason_owned_elsewhere
-- Created: 2026-12-02T12:02:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow add_check_without_not_valid reason="a value-list widening (conversation_owned_elsewhere added, none removed) that every existing row passes; the drop and add share ONE ALTER TABLE (one scan per weekly partition)"
--
-- feat-never-silent-2026-12-02-cvwd, ROUTE row R3 (routes-final § 3, RG1): Meta's 100 / 2534037 refusal settles a
-- message skipped with its own reason `conversation_owned_elsewhere`. A table on the send path, in its own file so
-- its lock is never held through another table's change.

ALTER TABLE app.instagram_outgoing_messages
  DROP CONSTRAINT IF EXISTS chk_instagram_outgoing_messages_reason,
  ADD CONSTRAINT chk_instagram_outgoing_messages_reason CHECK (
    reason IN ('opted_out', 'hour_limit', 'duplicate', 'window_closed', 'deleted_comment', 'person_error', 'wrong_permission', 'once_per_post', 'broadcast_cancelled', 'recent_broadcast', 'owner_chat', 'plan_feature_off', 'contact_excluded', 'automation_deleted', 'contact_deleted', 'restore', 'cancelled_by_owner', 'answered', 'replaced', 'wait_expired', 'expired', 'reply_too_old', 'live_ended', 'plan_limit', 'plan_downgrade', 'bad_text', 'tries_used_up', 'attachment_failed', 'no_answer', 'worker_lost', 'assumed_following', 'following', 'not_following', 'unsent', 'conversation_owned_elsewhere')
  );
