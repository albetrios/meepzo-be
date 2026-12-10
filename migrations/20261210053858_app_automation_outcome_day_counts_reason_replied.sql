-- Migration: app_automation_outcome_day_counts_reason_replied
-- Created: 2026-12-10T05:38:58.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow add_check_without_not_valid reason="a value-list widening (replied added to the skipped / expired arm, none removed) that every existing row passes; the drop and add share ONE ALTER TABLE (one scan per monthly partition)"
--
-- feat-automation-messages-2026-12-10-dfga, ROUTE row R1 (routes-final § 2, ASC1): a `no_reply` message skipped
-- `replied` is counted under its own reason (the skipped arm takes INSTAGRAM_MESSAGE_REASONS, pinned by
-- automation-outcome-reasons.policy.unit.test.ts). A table on the send path, in its own file so its lock is never
-- held through another table's change.

ALTER TABLE app.automation_outcome_day_counts
  DROP CONSTRAINT IF EXISTS chk_automation_outcome_day_counts_reason,
  ADD CONSTRAINT chk_automation_outcome_day_counts_reason CHECK (
    (outcome IN ('triggered', 'sent', 'unknown', 'replied') AND reason = '')
    OR (outcome IN ('ignored') AND reason IN ('once_per_post', 'once_per_story', 'once_per_day', 'once_per_mention', 'once_per_ad', 'once_per_person', 'once_per_tag_event', 'run_in_progress', 'already_waiting', 'waiting_for_other_email', 'contact_excluded', 'opted_out', 'contact_deleted', 'own_comment', 'thread_reply_off', 'automation_not_live', 'tag_chain_limit', 'window_closed', 'no_message_path', 'unknown_button', 'empty_tap_value', 'run_not_found', 'run_not_waiting', 'button_not_matching', 'tap_not_awaited', 'tap_already_kept'))
    OR (outcome IN ('skipped', 'expired') AND reason IN ('opted_out', 'hour_limit', 'duplicate', 'window_closed', 'deleted_comment', 'person_error', 'wrong_permission', 'once_per_post', 'broadcast_cancelled', 'recent_broadcast', 'owner_chat', 'plan_feature_off', 'contact_excluded', 'automation_deleted', 'contact_deleted', 'restore', 'cancelled_by_owner', 'answered', 'replaced', 'wait_expired', 'expired', 'reply_too_old', 'live_ended', 'plan_limit', 'plan_downgrade', 'bad_text', 'tries_used_up', 'attachment_failed', 'no_answer', 'worker_lost', 'assumed_following', 'following', 'not_following', 'unsent', 'conversation_owned_elsewhere', 'replied'))
    OR (outcome IN ('failed') AND reason IN ('too_fast', 'blocked', 'account_flagged', 'login_expired', 'account_not_shared', 'access_off', 'app_not_approved', 'app_limit', 'comment_gone', 'live_ended', 'attachment', 'other_app', 'conversation_owned_elsewhere', 'window_closed', 'person', 'wrong_permission', 'bad_text', 'hide_failed', 'check_not_possible', 'try_later', 'no_answer', 'never_connected', 'already_sent_first'))
  );
