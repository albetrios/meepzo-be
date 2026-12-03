-- Migration: app_conversation_routing_guard
-- Created: 2026-12-02T12:00:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow add_check_without_not_valid reason="app.instagram_accounts' CHECK is on a column added in the same ALTER TABLE (all NULL); app.health_problems' kind CHECK only adds a value and the table is small. The send path's tables each get their own file (20261202120100 attempts, 20261202120200 outgoing messages, 20261202120300 outcome counts), so this file never holds their locks"
--
-- feat-never-silent-2026-12-02-cvwd, ROUTE row R3 (routes-final § 3, RG1–RG4): Meta's refusal 100 / 2534037
-- ("another app or Meta's Business Agent owns this conversation") gets its own result group and skipped
-- reason `conversation_owned_elsewhere` instead of `other_app` · `person_error`; the Instagram account keeps
-- when Instagram last said so (`routing_owned_elsewhere_at`, a refusal or a hand-off notice) and the notice's
-- `last_handoff_reason`; the account problem kind `conversation_routing`. Old rows keep `person_error`
-- (no backfill).
--
--   (the send path's tables, each in its own file: 20261202120100 attempts' result_group, 20261202120200 outgoing
--    messages' reason, 20261202120300 outcome counts' reason)
--   app.instagram_accounts               + routing_owned_elsewhere_at, last_handoff_reason (+ CHECK)
--   app.health_problems                  chk_health_problems_kind_subject              + 'conversation_routing' (instagram_account)

ALTER TABLE app.instagram_accounts
  ADD COLUMN IF NOT EXISTS routing_owned_elsewhere_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_handoff_reason VARCHAR(20),
  DROP CONSTRAINT IF EXISTS chk_instagram_accounts_last_handoff_reason,
  ADD CONSTRAINT chk_instagram_accounts_last_handoff_reason CHECK (
    last_handoff_reason IS NULL OR last_handoff_reason IN ('purchase_intent', 'payment_received', 'human_requested', 'other')
  );
--> statement-breakpoint
ALTER TABLE app.health_problems
  DROP CONSTRAINT IF EXISTS chk_health_problems_kind_subject,
  ADD CONSTRAINT chk_health_problems_kind_subject CHECK (
    (subject = 'automation' AND kind IN ('delivery_failing', 'delivery_stopped'))
    OR (subject = 'instagram_account' AND kind IN ('insights_refused', 'webhooks_silent', 'account_disconnected', 'conversation_routing'))
    OR (subject = 'channel_connection' AND kind IN ('token_expiring', 'token_expired', 'permission_missing'))
  );
