-- Migration: app_automations_health_reason_post_unavailable
-- Created: 2026-12-11T10:02:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-instagram-collabs-and-media-2026-12-11-cvzp, ROUTE row R1 (routes-final § 3, HL5, HLC4): an automation's
-- `health_reason` may be `post_unavailable`. The check is rebuilt from the whole kind list
-- (`HEALTH_PROBLEM_KINDS`), so it also gains `conversation_routing`, which the Drizzle schema already lists
-- (feat-never-silent RG4 rewrote only the health problems' check). A value-list widening that every existing
-- row passes; added NOT VALID here and validated in 20261211100300, so the validating scan holds only a SHARE UPDATE EXCLUSIVE lock.
--
--   app.automations   chk_automations_health_reason   + 'conversation_routing', + 'post_unavailable'

ALTER TABLE app.automations
  DROP CONSTRAINT IF EXISTS chk_automations_health_reason,
  ADD CONSTRAINT chk_automations_health_reason CHECK (
    health_reason IS NULL OR health_reason IN ('token_expiring', 'token_expired', 'permission_missing', 'insights_refused', 'webhooks_silent', 'account_disconnected', 'conversation_routing', 'delivery_failing', 'delivery_stopped', 'post_unavailable')
  ) NOT VALID;
