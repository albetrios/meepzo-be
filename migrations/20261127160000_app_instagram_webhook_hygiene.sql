-- migration-safety: allow create_index_without_concurrently reason="app.instagram_webhook_events is new and undeployed (feat-instagram-dm-sending, not on main) and a partitioned index cannot be built CONCURRENTLY"
-- migration-safety: allow add_check_without_not_valid reason="app.instagram_webhook_events, app.automation_runs and app.instagram_outgoing_messages are new and undeployed (feat-instagram-dm-sending, not on main), a partitioned table takes no NOT VALID check, and every widened check accepts every row the previous one accepted"
-- Migration: app_instagram_webhook_hygiene
-- Created: 2026-11-27T16:00:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-dm-engine-hardening R15 (routes-final § 8 WH4–WH6, WH10, WHC1; WC-17; F28, F30, F37):
--   app.instagram_webhook_events + payload_expires_at   when a done event's masked payload goes
--                                                         (processed + 72 h, D7); NULL on existing rows
--                                chk_..._body            a done event (processed / skipped) holds no
--                                                         body, or its masked copy with its expiry
--                                chk_..._kind            + 'unsend' (her message taken back, WH5)
--                                chk_..._skip_reason     + 'erased' (WH6), 'unsent' (WH5)
--                                idx_..._payload_expires_at        the hourly clean-up's due read
--                                idx_..._waiting_conversation      waiting events per conversation
--                                                         (account, her id, received time — WH10)
--   app.automation_runs          chk_automation_runs_cancel_reason  + 'unsent' (WH5)
--   app.instagram_outgoing_messages       chk_instagram_outgoing_messages_reason      + 'unsent' (WH5)

ALTER TABLE app.instagram_webhook_events
  ADD COLUMN IF NOT EXISTS payload_expires_at TIMESTAMPTZ;
--> statement-breakpoint
ALTER TABLE app.instagram_webhook_events DROP CONSTRAINT IF EXISTS chk_instagram_webhook_events_body;
--> statement-breakpoint
ALTER TABLE app.instagram_webhook_events ADD CONSTRAINT chk_instagram_webhook_events_body CHECK (
  (status IN ('received', 'queued', 'failed') AND payload IS NOT NULL)
  OR (status IN ('processed', 'skipped') AND (payload IS NULL) = (payload_expires_at IS NULL))
);
--> statement-breakpoint
ALTER TABLE app.instagram_webhook_events DROP CONSTRAINT IF EXISTS chk_instagram_webhook_events_kind;
--> statement-breakpoint
ALTER TABLE app.instagram_webhook_events ADD CONSTRAINT chk_instagram_webhook_events_kind CHECK (event_kind IN ('comment', 'live_comment', 'message', 'story_reply', 'story_mention', 'shared_post', 'postback', 'ice_breaker', 'referral', 'reaction', 'echo', 'edit', 'unsend', 'unknown'));
--> statement-breakpoint
ALTER TABLE app.instagram_webhook_events DROP CONSTRAINT IF EXISTS chk_instagram_webhook_events_skip_reason;
--> statement-breakpoint
ALTER TABLE app.instagram_webhook_events ADD CONSTRAINT chk_instagram_webhook_events_skip_reason CHECK (skip_reason IS NULL OR skip_reason IN ('automation_disabled', 'account_disconnected', 'own_comment', 'edit', 'unsupported', 'flood', 'erased', 'unsent'));
--> statement-breakpoint
-- The hourly clean-up (WC-17): done events whose masked payload is kept, by when it goes.
CREATE INDEX IF NOT EXISTS idx_instagram_webhook_events_payload_expires_at ON app.instagram_webhook_events USING btree (payload_expires_at) WHERE payload_expires_at IS NOT NULL AND status IN ('processed', 'skipped');
--> statement-breakpoint
-- Waiting events per conversation (WH10): her oldest waiting event per account.
CREATE INDEX IF NOT EXISTS idx_instagram_webhook_events_waiting_conversation ON app.instagram_webhook_events USING btree (channel_account_id, contact_instagram_user_id, created_at) WHERE status IN ('received', 'queued');
--> statement-breakpoint
ALTER TABLE app.automation_runs DROP CONSTRAINT IF EXISTS chk_automation_runs_cancel_reason;
--> statement-breakpoint
ALTER TABLE app.automation_runs ADD CONSTRAINT chk_automation_runs_cancel_reason CHECK (cancel_reason IN ('automation_deleted', 'wait_expired', 'contact_deleted', 'contact_excluded', 'opted_out', 'expired', 'window_closed', 'replaced', 'unsent'));
--> statement-breakpoint
ALTER TABLE app.instagram_outgoing_messages DROP CONSTRAINT IF EXISTS chk_instagram_outgoing_messages_reason;
--> statement-breakpoint
ALTER TABLE app.instagram_outgoing_messages ADD CONSTRAINT chk_instagram_outgoing_messages_reason CHECK (
  reason IN ('opted_out', 'hour_limit', 'duplicate', 'window_closed', 'deleted_comment', 'person_error', 'wrong_permission', 'once_per_post', 'broadcast_cancelled', 'recent_broadcast', 'owner_chat', 'plan_feature_off', 'contact_excluded', 'automation_deleted', 'contact_deleted', 'restore', 'cancelled_by_owner', 'answered', 'replaced', 'wait_expired', 'expired', 'reply_too_old', 'live_ended', 'plan_limit', 'plan_downgrade', 'bad_text', 'tries_used_up', 'attachment_failed', 'no_answer', 'worker_lost', 'assumed_following', 'following', 'not_following', 'unsent')
);
