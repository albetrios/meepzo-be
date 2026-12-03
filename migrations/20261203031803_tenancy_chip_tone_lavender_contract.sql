-- Migration: tenancy_chip_tone_lavender_contract
-- Created: 2026-12-03T03:18:03.567Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-loose-ends-2026-12-03-acof, ROUTE R6 (P202, decision L-D8): the contract step of
-- 20261124062834_tenancy_chip_tone_lavender.sql. That file kept two expand-phase triggers that
-- rewrite a written `lav` tone to `lavender`, for a previous release still writing `lav`. This
-- branch was never released, so no running code writes `lav` (the code writes `CHIP_TONE.LAVENDER`
-- only), and the two CHECKs (`chk_roles_tone`, `chk_memberships_tone`) already refuse `lav`.
--
--   tenancy.roles         trigger trg_roles_tone_lavender dropped
--   tenancy.memberships   trigger trg_memberships_tone_lavender dropped
--   tenancy.fn_chip_tone_lavender()   dropped once no trigger uses it
--
-- No row changes: the expand file already rewrote every stored `lav`.

DROP TRIGGER IF EXISTS trg_roles_tone_lavender ON tenancy.roles;
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_memberships_tone_lavender ON tenancy.memberships;
--> statement-breakpoint
DROP FUNCTION IF EXISTS tenancy.fn_chip_tone_lavender();
