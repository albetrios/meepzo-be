-- Migration: billing_entitlement_overrides_audit_log_retired_limits
-- Created: 2026-12-08T17:56:03.000Z
-- Reference: docs/reference/data/migrations.md
--
-- Iteration change-flowdm-no-limits-2026-12-08-rmdc, routes-final § 2 EN2–EN4 (decisions D12, D23, D26):
--
-- 1. The override key check takes the stored-keys list (`ENTITLEMENT_OVERRIDE_STORED_KEYS`): the 11 plan
--    feature switches, the new core switch `audit_log`, and the two limit keys `message_month_limit` and
--    `channel_accounts_max`, which this release retires from the registry but the running previous release
--    may still write during the rollout (expand / contract — release 2 narrows the check to the live keys).
--    The new list is a superset of the old one, so every stored row passes; it is added NOT VALID and then
--    validated.
-- 2. Every live override on a retired limit key is soft-deleted (expired ones too): no plan reads a limit
--    after this release. The new read skips such a row with a warning, so a row the previous release writes
--    after this file ran does not break the organization's plan read. No event is emitted and no audit row
--    is written (a migration); the affected organizations are the rows this UPDATE counts.
--
-- billing.organization_entitlement_overrides is FORCE RLS, so the update sits between NO FORCE and FORCE in
-- this transactional file.

ALTER TABLE billing.organization_entitlement_overrides
  DROP CONSTRAINT IF EXISTS chk_organization_entitlement_overrides_key;
--> statement-breakpoint
ALTER TABLE billing.organization_entitlement_overrides
  ADD CONSTRAINT chk_organization_entitlement_overrides_key CHECK (key IN ('email_ask', 'phone_ask', 'reply_like_person', 'multiple_public_reply_lines', 'message_versions', 'broadcasts', 'segments', 'past_comments', 'extra_delay', 'starter_questions', 'mark_seen', 'audit_log', 'message_month_limit', 'channel_accounts_max')) NOT VALID;
--> statement-breakpoint
ALTER TABLE billing.organization_entitlement_overrides
  VALIDATE CONSTRAINT chk_organization_entitlement_overrides_key;
--> statement-breakpoint
ALTER TABLE billing.organization_entitlement_overrides NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE billing.organization_entitlement_overrides
SET
  deleted_at = now(),
  updated_at = GREATEST(now(), created_at)
WHERE key IN ('message_month_limit', 'channel_accounts_max')
  AND deleted_at IS NULL;
--> statement-breakpoint
ALTER TABLE billing.organization_entitlement_overrides FORCE ROW LEVEL SECURITY;
