-- Migration: app_health_problems_automation_index
-- Created: 2026-12-01T11:00:02.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow create_index_without_concurrently reason="app.health_problems was created by 20261201110000 in this same iteration and holds no rows anywhere yet"
-- migration-safety: allow drop_index_without_concurrently reason="the partial index it replaces was created by 20261201110000 in this same iteration, on an empty table"
--
-- feat-automation-health-2026-12-01-wegr, ROUTE row R2 (HPC1): the automation key's ON DELETE CASCADE
-- needs a full index on (organization_id, automation_id) — the open-only partial index of
-- 20261201110000 cannot serve it (index hygiene); the full one serves route 4's read too.

DROP INDEX IF EXISTS app.idx_health_problems_automation_open;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_health_problems_automation ON app.health_problems USING btree (organization_id, automation_id);
