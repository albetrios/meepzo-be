-- Migration: app_contact_exports_s3_key_not_null
-- Created: 2026-12-09T17:01:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow set_not_null_on_existing_column reason="every insert has set s3_key since the table was created (20261209134317); rows live 24 hours, so the check scans a small table"
--
-- feat-audience-2026-12-09-fqns, ROUTE row R11 (routes-final § 1.D.3, CE7 — pre-merge review): an
-- export's object key (contact-export/<org_…>/<cexp_…>.csv) is set when its row is inserted and never
-- cleared, so the column is required. No fill: no row was ever written without one. Indexes, checks
-- and the organization policy are unchanged.

ALTER TABLE app.contact_exports ALTER COLUMN s3_key SET NOT NULL;
