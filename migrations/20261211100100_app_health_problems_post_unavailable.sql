-- Migration: app_health_problems_post_unavailable
-- Created: 2026-12-11T10:01:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-instagram-collabs-and-media-2026-12-11-cvzp, ROUTE row R1 (routes-final § 3, HL1, HL5, HLC4): the
-- automation problem kind `post_unavailable` (the post an automation answers is gone, degrading). A value-list
-- widening that every existing row passes; added NOT VALID here and validated in 20261211100300, so the validating scan holds only a SHARE UPDATE EXCLUSIVE lock. The automations' health-reason
-- check is its own file (20261211100200), so this file never holds that table's lock.
--
--   app.health_problems   chk_health_problems_kind_subject   + 'post_unavailable' (automation)

ALTER TABLE app.health_problems
  DROP CONSTRAINT IF EXISTS chk_health_problems_kind_subject,
  ADD CONSTRAINT chk_health_problems_kind_subject CHECK (
    (subject = 'automation' AND kind IN ('delivery_failing', 'delivery_stopped', 'post_unavailable'))
    OR (subject = 'instagram_account' AND kind IN ('insights_refused', 'webhooks_silent', 'account_disconnected', 'conversation_routing'))
    OR (subject = 'channel_connection' AND kind IN ('token_expiring', 'token_expired', 'permission_missing'))
  ) NOT VALID;
