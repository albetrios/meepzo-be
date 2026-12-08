-- Migration: app_health_problems_automation_index_partial
-- Created: 2026-12-02T10:00:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow create_index_without_concurrently reason="app.health_problems was created by 20261201110000 on this same unmerged branch and holds no rows anywhere yet"
-- migration-safety: allow drop_index_without_concurrently reason="the full index it replaces was created by 20261201110002 on this same unmerged branch, on an empty table"
--
-- fix-automation-leftovers-2026-12-02-xxmg, ROUTE row R3 (L-D12): the automation index covers the
-- automation problems only (`automation_id IS NOT NULL`), like the account and connection indexes
-- beside it — the account and connection problems (most rows) never sit in it. It still serves the
-- automation key's ON DELETE CASCADE (`automation_id = …` implies the predicate) and route 4's read.

DROP INDEX IF EXISTS app.idx_health_problems_automation;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_health_problems_automation ON app.health_problems USING btree (organization_id, automation_id) WHERE automation_id IS NOT NULL;
