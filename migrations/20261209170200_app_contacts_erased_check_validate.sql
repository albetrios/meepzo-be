-- Migration: app_contacts_erased_check_validate
-- Created: 2026-12-09T17:02:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-audience-2026-12-09-fqns, ROUTE row R8 (routes-final § 1.A CT11, CT12; AU-D23, AU-D36): validates
-- the erased-contact CHECK 20261209114035_app_contacts_is_followed_by_account.sql re-added NOT VALID on
-- app.contacts — in a file of its own, so this file's transaction takes only the SHARE UPDATE
-- EXCLUSIVE lock VALIDATE CONSTRAINT needs: reads and writes of the contacts keep flowing while the
-- scan runs. In the same transaction as that file's ADD / DROP / ADD it would scan under their ACCESS
-- EXCLUSIVE lock, and every query on the contacts would wait for the whole scan. Every existing row
-- passes: the new column is NULL on every row, and the rest of the CHECK is the one it replaced.
--   chk_contacts_erased  an erased contact holds none of the personal columns, is_followed_by_account
--                        among them

ALTER TABLE app.contacts VALIDATE CONSTRAINT chk_contacts_erased;
