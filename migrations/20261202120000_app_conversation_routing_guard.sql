-- Migration: app_conversation_routing_guard
-- Created: 2026-12-02T12:00:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow alter_column_type reason="instagram_send_attempts.result_group widens varchar(20) to varchar(30) for conversation_owned_elsewhere (28 characters); a varchar widening is a catalog-only change in Postgres (no table rewrite, no data scan)"
-- migration-safety: allow add_check_without_not_valid reason="app.instagram_send_attempts, app.instagram_outgoing_messages and app.automation_outcome_day_counts are partitioned (no NOT VALID CHECK); each CHECK is replaced by a wider one (one value added, none removed), so every existing row satisfies it; each table's drop and add run in ONE ALTER TABLE (one scan per partition). The two unpartitioned tables use NOT VALID + VALIDATE"
--
-- feat-never-silent-2026-12-02-cvwd, ROUTE row R3 (routes-final § 3, RG1–RG4): Meta's refusal 100 / 2534037
-- ("another app or Meta's Business Agent owns this conversation") gets its own result group and skipped
-- reason `conversation_owned_elsewhere` instead of `other_app` · `person_error`; the Instagram account keeps
-- when Instagram last said so (`routing_owned_elsewhere_at`, a refusal or a hand-off notice) and the notice's
-- `last_handoff_reason`; the account problem kind `conversation_routing`. Old rows keep `person_error`
-- (no backfill).
--
--   app.instagram_send_attempts          result_group varchar(20 → 30), its shape CHECK to 30
--   app.instagram_outgoing_messages      chk_instagram_outgoing_messages_reason        + 'conversation_owned_elsewhere'
--   app.automation_outcome_day_counts    chk_automation_outcome_day_counts_reason      + it (skipped / expired and failed arms)
--   app.instagram_accounts               + routing_owned_elsewhere_at, last_handoff_reason (+ CHECK)
--   app.health_problems                  chk_health_problems_kind_subject              + 'conversation_routing' (instagram_account)

ALTER TABLE app.instagram_send_attempts ALTER COLUMN result_group TYPE VARCHAR(30);
--> statement-breakpoint
ALTER TABLE app.instagram_send_attempts
  DROP CONSTRAINT IF EXISTS chk_instagram_send_attempts_result_group,
  ADD CONSTRAINT chk_instagram_send_attempts_result_group CHECK (result_group ~ '^[a-z_]{1,30}$');
--> statement-breakpoint
ALTER TABLE app.instagram_outgoing_messages
  DROP CONSTRAINT IF EXISTS chk_instagram_outgoing_messages_reason,
  ADD CONSTRAINT chk_instagram_outgoing_messages_reason CHECK (
    reason IN ('opted_out', 'hour_limit', 'duplicate', 'window_closed', 'deleted_comment', 'person_error', 'wrong_permission', 'once_per_post', 'broadcast_cancelled', 'recent_broadcast', 'owner_chat', 'plan_feature_off', 'contact_excluded', 'automation_deleted', 'contact_deleted', 'restore', 'cancelled_by_owner', 'answered', 'replaced', 'wait_expired', 'expired', 'reply_too_old', 'live_ended', 'plan_limit', 'plan_downgrade', 'bad_text', 'tries_used_up', 'attachment_failed', 'no_answer', 'worker_lost', 'assumed_following', 'following', 'not_following', 'unsent', 'conversation_owned_elsewhere')
  );
--> statement-breakpoint
ALTER TABLE app.automation_outcome_day_counts
  DROP CONSTRAINT IF EXISTS chk_automation_outcome_day_counts_reason,
  ADD CONSTRAINT chk_automation_outcome_day_counts_reason CHECK (
    (outcome IN ('triggered', 'sent', 'unknown', 'replied') AND reason = '')
    OR (outcome IN ('ignored') AND reason IN ('once_per_post', 'once_per_story', 'once_per_day', 'once_per_mention', 'once_per_ad', 'once_per_person', 'once_per_tag_event', 'run_in_progress', 'already_waiting', 'waiting_for_other_email', 'contact_excluded', 'opted_out', 'contact_deleted', 'own_comment', 'thread_reply_off', 'automation_not_live', 'tag_chain_limit', 'window_closed', 'no_message_path', 'unknown_button', 'empty_tap_value', 'run_not_found', 'run_not_waiting', 'button_not_matching', 'tap_not_awaited', 'tap_already_kept'))
    OR (outcome IN ('skipped', 'expired') AND reason IN ('opted_out', 'hour_limit', 'duplicate', 'window_closed', 'deleted_comment', 'person_error', 'wrong_permission', 'once_per_post', 'broadcast_cancelled', 'recent_broadcast', 'owner_chat', 'plan_feature_off', 'contact_excluded', 'automation_deleted', 'contact_deleted', 'restore', 'cancelled_by_owner', 'answered', 'replaced', 'wait_expired', 'expired', 'reply_too_old', 'live_ended', 'plan_limit', 'plan_downgrade', 'bad_text', 'tries_used_up', 'attachment_failed', 'no_answer', 'worker_lost', 'assumed_following', 'following', 'not_following', 'unsent', 'conversation_owned_elsewhere'))
    OR (outcome IN ('failed') AND reason IN ('too_fast', 'blocked', 'account_flagged', 'login_expired', 'account_not_shared', 'access_off', 'app_not_approved', 'app_limit', 'comment_gone', 'live_ended', 'attachment', 'other_app', 'conversation_owned_elsewhere', 'window_closed', 'person', 'wrong_permission', 'bad_text', 'hide_failed', 'check_not_possible', 'try_later', 'no_answer', 'never_connected', 'already_sent_first'))
  );
--> statement-breakpoint
ALTER TABLE app.instagram_accounts
  ADD COLUMN IF NOT EXISTS routing_owned_elsewhere_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_handoff_reason VARCHAR(20);
--> statement-breakpoint
ALTER TABLE app.instagram_accounts DROP CONSTRAINT IF EXISTS chk_instagram_accounts_last_handoff_reason;
--> statement-breakpoint
ALTER TABLE app.instagram_accounts
  ADD CONSTRAINT chk_instagram_accounts_last_handoff_reason CHECK (
    last_handoff_reason IS NULL OR last_handoff_reason IN ('purchase_intent', 'payment_received', 'human_requested', 'other')
  ) NOT VALID;
--> statement-breakpoint
ALTER TABLE app.instagram_accounts VALIDATE CONSTRAINT chk_instagram_accounts_last_handoff_reason;
--> statement-breakpoint
ALTER TABLE app.health_problems DROP CONSTRAINT IF EXISTS chk_health_problems_kind_subject;
--> statement-breakpoint
ALTER TABLE app.health_problems
  ADD CONSTRAINT chk_health_problems_kind_subject CHECK (
    (subject = 'automation' AND kind IN ('delivery_failing', 'delivery_stopped'))
    OR (subject = 'instagram_account' AND kind IN ('insights_refused', 'webhooks_silent', 'account_disconnected', 'conversation_routing'))
    OR (subject = 'channel_connection' AND kind IN ('token_expiring', 'token_expired', 'permission_missing'))
  ) NOT VALID;
--> statement-breakpoint
ALTER TABLE app.health_problems VALIDATE CONSTRAINT chk_health_problems_kind_subject;
